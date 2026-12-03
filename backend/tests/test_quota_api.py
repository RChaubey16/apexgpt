"""The daily answer limit over HTTP (F10.1): POST /api/chat takes one answer
before answering and gives it back for a cached answer or an error;
GET /api/quota reports the allowance. On an in-memory store, with a fake
orchestrator."""

from dataclasses import replace
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.answer.orchestrator import AnswerUnavailableError, DoneEvent, TokenEvent
from app.api.routes.chat import get_answer_quota, get_orchestrator
from app.main import create_app
from app.quota import AnswerQuota
from tests.conftest import make_settings
from tests.quota.fakes import MemoryQuotaStore
from tests.test_chat_api import ANSWER, EVENTS, FakeOrchestrator, frames

TOKEN = "b" * 40
NOW = datetime(2026, 12, 3, 18, 30, tzinfo=UTC)


def setup(
    orchestrator=None,  # noqa: ANN001
    limit: int = 3,
    store: MemoryQuotaStore | None = None,
    client_host: str = "203.0.113.7",
):  # noqa: ANN201
    store = store if store is not None else MemoryQuotaStore()
    quota = AnswerQuota(store, limit, b"s" * 32, TOKEN, lambda: NOW)
    orchestrator = orchestrator or FakeOrchestrator()
    app = create_app(make_settings(environment="test", rate_limit_chat=""))
    app.dependency_overrides[get_orchestrator] = lambda: orchestrator
    app.dependency_overrides[get_answer_quota] = lambda: quota
    return TestClient(app, client=(client_host, 4242)), store, orchestrator


def ask(
    client: TestClient, question: str = "How did Hunt win?", **kwargs
):  # noqa: ANN003, ANN201
    return client.post("/api/chat", json={"question": question}, **kwargs)


def done(response) -> dict:  # noqa: ANN001
    return next(data for event, data in frames(response) if event == "done")


def test_each_answer_counts_down_then_a_429_before_any_llm_work() -> None:
    client, _, fake = setup()

    left = [done(ask(client))["answers_left"] for _ in range(3)]
    response = ask(client, "a fourth")

    assert left == [2, 1, 0]
    assert response.status_code == 429
    assert response.json() == {
        "detail": "You've used today's 3 answers; more are available at midnight UTC",
        "code": "daily_limit",
        "resets_at": "2026-12-04T00:00:00Z",
    }
    assert response.headers["retry-after"] == str(5 * 3600 + 30 * 60)
    assert "a fourth" not in fake.questions  # the orchestrator never ran


def test_the_limit_of_one_says_answer() -> None:
    client, _, _ = setup(limit=1)
    ask(client)
    assert "today's 1 answer;" in ask(client).json()["detail"]


def test_a_cached_answer_is_free() -> None:
    cached = [*EVENTS[:-1], DoneEvent(replace(ANSWER, cached=True))]
    client, store, _ = setup(FakeOrchestrator(cached), limit=1)

    for _ in range(3):
        data = done(ask(client))
        assert data["cached"] is True and data["answers_left"] == 1

    assert list(store.counts.values()) == [0]


def test_a_cached_follow_up_is_free_too() -> None:
    """A follow-up's rewrite uses the LLM, but a cached answer is still free."""
    rewritten = replace(ANSWER, cached=True, llm_calls=1, prompt_tokens=300)
    client, _, _ = setup(FakeOrchestrator([DoneEvent(rewritten)]), limit=1)
    assert done(ask(client))["answers_left"] == 1


@pytest.mark.parametrize(
    "error",
    [AnswerUnavailableError("No language model is available"), RuntimeError("boom")],
)
def test_an_answer_that_fails_is_free(error: Exception) -> None:
    client, store, _ = setup(
        FakeOrchestrator([TokenEvent("Hunt")], error=error), limit=1
    )

    for _ in range(2):
        response = ask(client)
        assert frames(response)[-1][0] == "error"

    assert list(store.counts.values()) == [0]


def test_a_question_that_fails_normalisation_is_free() -> None:
    class Rejecting(FakeOrchestrator):
        def stream(self, question: str, history=()):  # noqa: ANN001, ANN201
            raise ValueError("The question has no searchable text")

    client, store, _ = setup(Rejecting(), limit=1)
    assert frames(ask(client))[-1][0] == "error"
    assert list(store.counts.values()) == [0]


def test_a_bad_body_costs_nothing() -> None:
    client, store, _ = setup()
    assert client.post("/api/chat", json={"question": ""}).status_code == 422
    assert client.post("/api/chat", json={"q": "x"}).status_code == 422
    assert store.counts == {}


def test_the_bypass_header_skips_the_limit() -> None:
    client, store, _ = setup(limit=1)
    ask(client)

    for _ in range(3):
        response = ask(client, headers={"X-Answer-Limit-Bypass": TOKEN})
        assert response.status_code == 200
        assert done(response)["answers_left"] is None
    assert list(store.counts.values()) == [1]


def test_a_wrong_bypass_token_is_counted() -> None:
    client, _, _ = setup(limit=1)
    assert ask(client, headers={"X-Answer-Limit-Bypass": "nope"}).status_code == 200
    assert ask(client, headers={"X-Answer-Limit-Bypass": "nope"}).status_code == 429


def test_ipv6_visitors_in_one_64_share_the_answers() -> None:
    store = MemoryQuotaStore()
    a, _, _ = setup(limit=1, store=store, client_host="2001:db8:1:2::10")
    b, _, _ = setup(limit=1, store=store, client_host="2001:db8:1:2::20")
    c, _, _ = setup(limit=1, store=store, client_host="2001:db8:1:3::10")

    assert ask(a).status_code == 200
    assert ask(b).status_code == 429
    assert ask(c).status_code == 200


def test_no_limit() -> None:
    client, store, _ = setup(limit=0)
    for _ in range(5):
        assert done(ask(client))["answers_left"] is None
    assert store.counts == {}


def test_an_unreachable_store_still_answers() -> None:
    store = MemoryQuotaStore()
    store.failing = True
    client, _, _ = setup(limit=1, store=store)
    for _ in range(3):
        response = ask(client)
        assert response.status_code == 200
        assert done(response)["answers_left"] is None


def test_the_429_carries_retry_after_to_the_browser() -> None:
    client, _, _ = setup(limit=1)
    ask(client)
    response = ask(client, headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 429
    assert "retry-after" in response.headers["access-control-expose-headers"].lower()


# --- GET /api/quota ---


def test_the_quota_endpoint() -> None:
    client, _, _ = setup()
    first = client.get("/api/quota")
    ask(client)
    second = client.get("/api/quota")

    assert first.json() == {
        "limit": 3, "used": 0, "remaining": 3, "resets_at": "2026-12-04T00:00:00Z",
    }  # fmt: skip
    assert second.json()["remaining"] == 2
    assert second.headers["cache-control"] == "no-store"


def test_the_quota_endpoint_without_a_limit() -> None:
    client, _, _ = setup(limit=0)
    assert client.get("/api/quota").json() == {
        "limit": 0, "used": 0, "remaining": None, "resets_at": None,
    }  # fmt: skip


def test_the_quota_endpoint_when_the_count_cant_be_read() -> None:
    store = MemoryQuotaStore()
    store.failing = True
    client, _, _ = setup(store=store)
    response = client.get("/api/quota")
    assert response.status_code == 503
    assert response.json() == {
        "detail": "The daily answer count can't be read right now"
    }


def test_the_quota_endpoint_is_rate_limited() -> None:
    app = create_app(make_settings(environment="test", rate_limit_quota="1/minute"))
    quota = AnswerQuota(MemoryQuotaStore(), 3, b"s" * 32)
    app.dependency_overrides[get_answer_quota] = lambda: quota
    client = TestClient(app)
    assert client.get("/api/quota").status_code == 200
    assert client.get("/api/quota").status_code == 429


def test_the_app_builds_a_real_quota_from_settings() -> None:
    app = create_app(
        make_settings(environment="test", answer_limit_per_day=5,
                      answer_limit_bypass_token=TOKEN)
    )  # fmt: skip
    quota: AnswerQuota = app.state.answer_quota
    assert quota.limit == 5 and quota.bypassed(TOKEN)
