"use client";

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { AnswerActions } from "@/components/AnswerActions";
import { AnswerContent } from "@/components/AnswerContent";
import { StarterQuestions } from "@/components/StarterQuestions";
import { ChatError, MAX_QUESTION_CHARS, streamChat } from "@/lib/chat";
import type { sendFeedback } from "@/lib/feedback";
import {
  afterAnswer,
  allowanceLine,
  fetchQuota,
  formatResetTime,
  usedUpMessage,
  type Quota,
} from "@/lib/quota";
import {
  conversationReducer,
  historyFor,
  initialConversation,
  isAnswering,
  type AssistantMessage,
  type Message,
} from "@/lib/conversation";

const TOOL_LABELS: Record<string, string> = {
  query_stats: "Checking the stats…",
  search_f1_knowledge: "Searching F1 history…",
};
const COUNTER_FROM = MAX_QUESTION_CHARS - 100;

let counter = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++counter}`;

interface ChatProps {
  /** Validated backend URL, or null if config is invalid. */
  apiBaseUrl: string | null;
  /** A saved conversation to continue (read once, on mount). */
  initialMessages?: Message[];
  /**
   * Called when the messages change: on each question, when an answer ends,
   * and once on unmount if anything changed since (a part-streamed answer).
   * Not on every streamed token.
   */
  onMessagesChange?: (messages: Message[]) => void;
  /** For tests: the streaming client. */
  stream?: typeof streamChat;
  /** For tests: the feedback client. */
  feedback?: typeof sendFeedback;
  /** For tests: reads the daily answer allowance. */
  loadQuota?: typeof fetchQuota;
}

export function Chat({
  apiBaseUrl,
  initialMessages,
  onMessagesChange,
  stream = streamChat,
  feedback,
  loadQuota = fetchQuota,
}: ChatProps) {
  const [conversation, dispatch] = useReducer(
    conversationReducer,
    initialMessages,
    (messages) => (messages ? { messages } : initialConversation),
  );
  const [draft, setDraft] = useState("");
  const [blockedUntil, setBlockedUntil] = useState<number | null>(null);
  // The daily answer allowance (F10.2): null when it can't be shown.
  const [quota, setQuota] = useState<Quota | null>(null);
  // Set by a daily-limit 429 when the allowance wasn't known (or was stale).
  const [limitHitUntil, setLimitHitUntil] = useState<Date | null>(null);
  const controller = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const answering = isAnswering(conversation);

  // Report changes, skipping the tokens of an answer still streaming.
  const reported = useRef(conversation.messages);
  const latest = useRef(conversation.messages);
  const onChange = useRef(onMessagesChange);
  useEffect(() => {
    onChange.current = onMessagesChange;
    latest.current = conversation.messages;
    const messages = conversation.messages;
    if (messages === reported.current) return;
    if (answering && messages.length === reported.current.length) return;
    reported.current = messages;
    onChange.current?.(messages);
  }, [conversation.messages, answering, onMessagesChange]);

  // Stop a running answer when the chat goes away, keeping what has arrived.
  useEffect(
    () => () => {
      controller.current?.abort();
      if (latest.current !== reported.current) {
        reported.current = latest.current;
        onChange.current?.(latest.current);
      }
    },
    [],
  );

  // Read the allowance when the chat opens.
  useEffect(() => {
    if (!apiBaseUrl) return;
    const abort = new AbortController();
    void loadQuota(apiBaseUrl, { signal: abort.signal }).then((q) => {
      if (!abort.signal.aborted) setQuota(q);
    });
    return () => abort.abort();
  }, [apiBaseUrl, loadQuota]);

  // Out of answers until midnight UTC: then read the allowance again.
  const usedUpUntil =
    quota !== null && quota.remaining === 0 ? quota.resetsAt : limitHitUntil;
  useEffect(() => {
    if (usedUpUntil === null || !apiBaseUrl) return;
    const abort = new AbortController();
    // A second late, so the backend's day has turned too. setTimeout's limit
    // is ~24.8 days; the reset is never more than a day away.
    const wait = Math.min(
      Math.max(0, usedUpUntil.getTime() - Date.now()) + 1000,
      2 ** 31 - 1,
    );
    const timer = setTimeout(() => {
      void loadQuota(apiBaseUrl, { signal: abort.signal }).then((q) => {
        if (abort.signal.aborted) return;
        setLimitHitUntil(null);
        setQuota(q);
      });
    }, wait);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [usedUpUntil, apiBaseUrl, loadQuota]);

  // Re-enable sending once a rate limit has passed.
  useEffect(() => {
    if (blockedUntil === null) return;
    const timer = setTimeout(
      () => setBlockedUntil(null),
      Math.max(0, blockedUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [blockedUntil]);

  // Follow the answer as it streams.
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [conversation]);

  const ask = useCallback(
    async (question: string) => {
      if (!apiBaseUrl) return;
      const history = historyFor(conversation.messages);
      const answerId = nextId("a");
      const abort = new AbortController();
      controller.current = abort;
      dispatch({ type: "ask", userId: nextId("q"), answerId, question });
      try {
        for await (const event of stream(
          apiBaseUrl,
          { question, history },
          { signal: abort.signal },
        )) {
          dispatch({ type: "event", answerId, event });
          if (event.type === "done" && event.info.answersLeft !== null) {
            const left = event.info.answersLeft;
            setQuota((q) => (q ? afterAnswer(q, left) : q));
          }
        }
      } catch (error) {
        if (abort.signal.aborted) {
          dispatch({ type: "stop", answerId });
        } else if (error instanceof ChatError && error.kind === "daily_limit") {
          const resetsAt = error.resetsAt ?? new Date(Date.now() + 3_600_000);
          dispatch({
            type: "fail",
            answerId,
            message: usedUpMessage(quota?.limit ?? null, resetsAt),
          });
          setQuota((q) => (q ? { ...q, remaining: 0, resetsAt } : q));
          setLimitHitUntil(resetsAt);
        } else if (error instanceof ChatError) {
          dispatch({
            type: "fail",
            answerId,
            message: error.message,
            retryAfterSeconds: error.retryAfterSeconds,
          });
          if (error.retryAfterSeconds) {
            setBlockedUntil(Date.now() + error.retryAfterSeconds * 1000);
          }
        } else {
          dispatch({
            type: "fail",
            answerId,
            message: "Something went wrong. Please try again.",
          });
        }
      } finally {
        if (controller.current === abort) controller.current = null;
      }
    },
    [apiBaseUrl, conversation.messages, stream, quota?.limit],
  );

  const question = draft.trim();
  const blocked = blockedUntil !== null;
  const usedUp = usedUpUntil !== null;
  const ready = apiBaseUrl !== null && !answering && !blocked && !usedUp;
  const canSend = ready && question.length > 0 && question.length <= MAX_QUESTION_CHARS;

  const submit = () => {
    if (!canSend) return;
    setDraft("");
    void ask(question);
  };

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col">
      <div
        className="flex-1 overflow-y-auto"
        role="log"
        aria-label="Conversation"
        aria-live="polite"
      >
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 px-4 py-5">
          {conversation.messages.length === 0 ? (
            <div className="my-auto flex w-full flex-col gap-4 py-4">
              <div className="flex flex-col gap-1">
                <h2 className="text-xl leading-tight font-bold">
                  What do you want to know?
                </h2>
                <p className="max-w-[60ch] text-muted">
                  Ask about any driver, team, circuit, season or rivalry from 1950 to
                  2025.
                </p>
              </div>
              {/* Shown only before the first question, so only `ready` can block it. */}
              <StarterQuestions onPick={(q) => void ask(q)} disabled={!ready} />
            </div>
          ) : (
            conversation.messages.map((m, i) =>
              m.role === "user" ? (
                <UserMessageView key={m.id} content={m.content} />
              ) : (
                <AnswerView key={m.id} answer={m}>
                  <AnswerActions
                    answer={m}
                    question={questionBefore(conversation.messages, i)}
                    apiBaseUrl={apiBaseUrl}
                    onRated={(rating) =>
                      dispatch({ type: "rate", answerId: m.id, rating })
                    }
                    send={feedback}
                  />
                </AnswerView>
              ),
            )
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="border-t border-line bg-background pb-[env(safe-area-inset-bottom)]">
        <form
          className="mx-auto w-full max-w-3xl px-3 py-2.5 sm:px-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="flex items-end gap-2">
            <label htmlFor="question" className="sr-only">
              Your question
            </label>
            <textarea
              id="question"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={1}
              maxLength={MAX_QUESTION_CHARS + 50}
              placeholder={
                !apiBaseUrl
                  ? "Chat is unavailable (frontend misconfigured)"
                  : usedUpUntil
                    ? `Back at ${formatResetTime(usedUpUntil)}`
                    : "Ask about Formula 1…"
              }
              disabled={apiBaseUrl === null || usedUp}
              className="max-h-40 min-h-10 min-w-0 flex-1 resize-none rounded-md border border-line bg-raised px-3 py-2 text-base text-foreground placeholder:text-muted focus:border-control disabled:cursor-not-allowed disabled:opacity-50"
            />
            {answering ? (
              <button
                type="button"
                onClick={() => controller.current?.abort()}
                className="h-10 shrink-0 rounded-md border border-control px-4 text-sm font-semibold text-soft hover:border-foreground hover:text-foreground"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSend}
                className="h-10 shrink-0 rounded-md bg-accent px-5 text-sm font-bold text-on-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-raised disabled:text-muted"
              >
                Send
              </button>
            )}
          </div>
          <AllowanceRow
            quota={quota}
            usedUpUntil={usedUpUntil}
            counter={
              question.length > COUNTER_FROM && (
                <span
                  className={
                    question.length > MAX_QUESTION_CHARS
                      ? "text-danger-text"
                      : "text-muted"
                  }
                >
                  {question.length}/{MAX_QUESTION_CHARS}
                </span>
              )
            }
          />
        </form>
      </div>
    </div>
  );
}

/**
 * Under the input: the day's allowance on the left ("2 of 3 answers left
 * today", or when they're back), the character counter on the right. Takes
 * no space when there's neither.
 */
function AllowanceRow({
  quota,
  usedUpUntil,
  counter,
}: {
  quota: Quota | null;
  usedUpUntil: Date | null;
  counter: ReactNode;
}) {
  const allowance = usedUpUntil
    ? usedUpMessage(quota?.limit ?? null, usedUpUntil)
    : quota
      ? allowanceLine(quota)
      : null;
  if (!allowance && !counter) return null;
  return (
    <div className="mt-1 flex items-baseline justify-between gap-3 text-xs">
      <p
        className={usedUpUntil ? "text-soft" : "text-muted"}
        aria-live="polite"
        data-testid="allowance"
      >
        {allowance}
      </p>
      {counter && <p className="shrink-0">{counter}</p>}
    </div>
  );
}

function questionBefore(messages: Message[], index: number): string {
  const previous = messages[index - 1];
  return previous?.role === "user" ? previous.content : "";
}

/** A question: a compact bubble on the right, with a red edge (F8.6). */
function UserMessageView({ content }: { content: string }) {
  return (
    <p className="ml-auto max-w-[85%] rounded-lg rounded-br-sm border-r-2 border-accent bg-raised px-3 py-2 font-semibold break-words whitespace-pre-wrap text-foreground">
      <span className="sr-only">You asked: </span>
      <span>{content}</span>
    </p>
  );
}

function statusLine(answer: AssistantMessage): string | null {
  if (answer.status !== "streaming") return null;
  if (answer.activeTool) return TOOL_LABELS[answer.activeTool] ?? "Working…";
  return answer.content ? null : "Thinking…";
}

function AnswerView({
  answer,
  children,
}: {
  answer: AssistantMessage;
  /** The actions under the answer. */
  children: ReactNode;
}) {
  const status = statusLine(answer);
  // An answer card. Its left edge shows the answer's state: yellow while it
  // streams, none once done, red on an error, dashed when stopped.
  return (
    <article
      className="flex max-w-full min-w-0 flex-col gap-2 rounded-lg border-l-2 border-transparent bg-surface px-3 py-3 transition-colors duration-500 sm:px-4 data-[status=error]:border-accent data-[status=stopped]:border-dashed data-[status=stopped]:border-control data-[status=streaming]:border-warning"
      aria-busy={answer.status === "streaming"}
      data-status={answer.status}
    >
      {answer.standaloneQuestion && (
        <p className="text-xs text-muted">Answering: {answer.standaloneQuestion}</p>
      )}
      <AnswerContent
        text={answer.content}
        citations={answer.citations}
        tables={answer.tables}
        complete={answer.status !== "streaming"}
      />
      {status && (
        <p className="flex items-center gap-2 text-sm text-soft" role="status">
          <span
            className="h-2 w-2 animate-pulse rounded-full bg-warning"
            aria-hidden="true"
          />
          {status}
        </p>
      )}
      {answer.status === "stopped" && <p className="text-sm text-muted">Stopped.</p>}
      {answer.status === "error" && (
        <p
          className="rounded-md border border-danger-line bg-danger-bg px-3 py-2 text-sm text-danger-text"
          role="alert"
        >
          {answer.error}
        </p>
      )}
      {answer.done?.cached && <p className="text-xs text-muted">Answered from cache</p>}
      {children}
    </article>
  );
}
