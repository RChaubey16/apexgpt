"""`POST /api/chat`: a grounded, cited answer streamed as Server-Sent Events (F4.1).

Request: `{"question": "...", "history": [{"role": "user"|"assistant",
"content": "..."}, ...]}`. The question is 1-500 characters; `history` (F4.2,
optional) is the recent conversation, oldest first, up to 20 messages of up to
8,000 characters, and is used only to turn a follow-up into a standalone
question. Unknown fields are rejected, so a client can't send something it
thinks is used. A bad body is a normal 422 before anything streams, and a
client over its rate limit (RATE_LIMIT_CHAT, F4.4) gets a 429 with Retry-After.

A repeated question may be answered from the cache (F4.4): the same events,
with `cached: true` in `done` (and the tokens this request spent, usually 0).

Daily answer limit (F10.1, app/quota): each new answer takes one of the
visitor's ANSWER_LIMIT_PER_DAY, before any LLM work. One answered from the
cache, or ending in `error`, is given back (an answer the client walks away
from still counts: the LLM ran). Over the limit, a 429 before anything streams:

    {"detail": "...", "code": "daily_limit", "resets_at": "2026-12-04T00:00:00Z"}

with Retry-After (seconds to midnight UTC). `done` gains `answers_left`: the
visitor's new answers left today, or null when they aren't counted (no limit,
the smoke test's bypass header, or the count's database unreachable).

Response: `text/event-stream`. Each event is `event: <type>` plus one JSON
`data:` line:

| event    | data                                                        | when |
|----------|-------------------------------------------------------------|------|
| question | {"text"}                                                     | a follow-up was rewritten; the question answered |
| tool    | {"name", "status": "started"/"finished", "ok"}               | a tool runs (so the UI can say "Searching…") |
| table    | {"columns": [...], "rows": [[...]], "note"?}                 | a stats query returned rows |
| token    | {"text"}                                                     | the next piece of the answer (markdown) |
| citation | {"id", "title", "url", "section", "season"}                 | a source is cited for the first time |
| done     | {"question", "provider", "model", "sources": [ids], "tools", | the answer is complete |
|          |  "latency_ms", "prompt_tokens", "completion_tokens",         | |
|          |  "cached", "answers_left"}                                   | |
| error    | {"message"}                                                  | no answer (safe to show); the stream ends |

The plan lists token/citation/table/done/error; `tool` is added because the
tool rounds take 1-4 s with nothing else to show, and `question` so the UI can
show how a follow-up was understood.
"""

import json
import logging
import time
from collections.abc import Iterator, Sequence
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Header, Request, status
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from app.answer.followups import (
    MAX_HISTORY_CHARS,
    MAX_HISTORY_MESSAGES,
    HistoryMessage,
)
from app.answer.orchestrator import (
    AnswerUnavailableError,
    CitationEvent,
    DoneEvent,
    Orchestrator,
    QuestionEvent,
    TableEvent,
    TokenEvent,
    ToolEvent,
)
from app.core.rate_limit import client_key, rate_limit
from app.quota import (
    BYPASS_HEADER,
    AnswerQuota,
    DailyLimitExceeded,
    Ticket,
    iso_utc,
)
from app.retrieval.search import MAX_QUERY_CHARS

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["chat"])

SSE_HEADERS = {
    "Cache-Control": "no-cache",
    # Stop proxies (nginx, Traefik/Coolify) from buffering the stream.
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}
GENERIC_ERROR = "Something went wrong while answering; please try again"
DAILY_LIMIT_CODE = "daily_limit"


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=MAX_HISTORY_CHARS)


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    question: str = Field(min_length=1, max_length=MAX_QUERY_CHARS)
    history: list[ChatMessage] = Field(
        default_factory=list, max_length=MAX_HISTORY_MESSAGES
    )

    def history_messages(self) -> list[HistoryMessage]:
        return [HistoryMessage(m.role, m.content) for m in self.history]


def get_orchestrator(request: Request) -> Orchestrator:
    return request.app.state.orchestrator


def get_answer_quota(request: Request) -> AnswerQuota:
    return request.app.state.answer_quota


def daily_limit_response(exc: DailyLimitExceeded) -> JSONResponse:
    noun = "answer" if exc.limit == 1 else "answers"
    return JSONResponse(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        content={
            "detail": (
                f"You've used today's {exc.limit} {noun}; more are available "
                "at midnight UTC"
            ),
            "code": DAILY_LIMIT_CODE,
            "resets_at": iso_utc(exc.resets_at),
        },
        headers={"Retry-After": str(exc.retry_after)},
    )


def sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _log_chat(record: dict[str, Any]) -> None:
    """The one structured `chat` event of a request (see app/core/logging)."""
    outcome = record["outcome"]
    level = logging.WARNING if outcome == "error" else logging.INFO
    logger.log(level, "Chat %s", outcome, extra={"event": "chat", **record})


def event_frames(
    orchestrator: Orchestrator,
    question: str,
    history: Sequence[HistoryMessage] = (),
    quota: AnswerQuota | None = None,
    ticket: Ticket | None = None,
) -> Iterator[str]:
    """SSE frames for one question; always ends with `done` or `error`. Logs
    one `chat` event when the stream ends (or the client goes away). The
    `ticket` (the answer taken from the daily limit) is given back to `quota`
    if the answer is cached or fails."""

    def refund() -> None:
        nonlocal ticket
        if quota is not None and ticket is not None:
            ticket = quota.refund(ticket)
            record["refunded"] = True

    started = time.perf_counter()
    record: dict[str, Any] = {
        "outcome": "disconnected",  # unless the stream reaches done or error
        "question": question,
        "history_messages": len(history),
    }
    try:
        for event in orchestrator.stream(question, history):
            if isinstance(event, TokenEvent):
                yield sse("token", {"text": event.text})
            elif isinstance(event, CitationEvent):
                s = event.source
                yield sse(
                    "citation",
                    {"id": s.id, "title": s.title, "url": s.url,
                     "section": s.section, "season": s.season},
                )  # fmt: skip
            elif isinstance(event, TableEvent):
                data: dict[str, Any] = {
                    "columns": list(event.columns),
                    "rows": [list(r) for r in event.rows],
                }
                if event.note:
                    data["note"] = event.note
                yield sse("table", data)
            elif isinstance(event, ToolEvent):
                data = {"name": event.name, "status": event.status}
                if event.ok is not None:
                    data["ok"] = event.ok
                yield sse("tool", data)
            elif isinstance(event, QuestionEvent):
                record["standalone_question"] = event.text
                yield sse("question", {"text": event.text})
            elif isinstance(event, DoneEvent):
                a = event.answer
                tools = [{"name": c.name, "ok": c.ok} for c in a.tool_calls]
                record.update(
                    outcome="ok",
                    provider=a.provider,
                    model=a.model,
                    tools=tools,
                    sources=len(a.sources),
                    answer_chars=len(a.text),
                    prompt_tokens=a.prompt_tokens,
                    completion_tokens=a.completion_tokens,
                    llm_calls=a.llm_calls,
                    cached=a.cached,
                )
                if a.cached:
                    refund()
                yield sse(
                    "done",
                    {
                        "question": a.question,
                        "provider": a.provider,
                        "model": a.model,
                        "sources": [s.id for s in a.sources],
                        "tools": tools,
                        "latency_ms": a.latency_ms,
                        "prompt_tokens": a.prompt_tokens,
                        "completion_tokens": a.completion_tokens,
                        "cached": a.cached,
                        "answers_left": (
                            ticket.remaining if ticket is not None else None
                        ),
                    },
                )
    except AnswerUnavailableError as exc:
        record.update(outcome="error", error=str(exc))
        refund()
        yield sse("error", {"message": str(exc)})
    except (
        ValueError
    ) as exc:  # the question failed normalisation (e.g. only control chars)
        record.update(outcome="error", error=str(exc))
        refund()
        yield sse("error", {"message": str(exc)})
    except Exception as exc:  # never a traceback in the stream
        logger.exception("Chat stream failed")
        record.update(
            outcome="error", error=GENERIC_ERROR, error_type=type(exc).__name__
        )
        refund()
        yield sse("error", {"message": GENERIC_ERROR})
    finally:
        record["latency_ms"] = round((time.perf_counter() - started) * 1000)
        _log_chat(record)


@router.post(
    "/chat",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {}}}, 429: {}},
    dependencies=[Depends(rate_limit("chat"))],
)
def chat(
    body: ChatRequest,
    request: Request,
    orchestrator: Annotated[Orchestrator, Depends(get_orchestrator)],
    quota: Annotated[AnswerQuota, Depends(get_answer_quota)],
    bypass: Annotated[str | None, Header(alias=BYPASS_HEADER)] = None,
) -> Response:
    # Taken here, after the body is validated, so a 422 costs nothing.
    ticket = None
    if not quota.bypassed(bypass):
        try:
            ticket = quota.take(client_key(request))
        except DailyLimitExceeded as exc:
            return daily_limit_response(exc)
    # A sync generator: Starlette iterates it in a worker thread, and closes it
    # (ending the LLM stream) if the client disconnects.
    return StreamingResponse(
        event_frames(
            orchestrator, body.question, body.history_messages(), quota, ticket
        ),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )
