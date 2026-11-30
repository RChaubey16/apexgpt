"use client";

/**
 * The /circuits page body (F9.4): this season's circuits as cards in calendar
 * order. The next race's card has the F1-red edge; finished races are dimmed.
 * Each card opens the circuit's page.
 */

import Link from "next/link";
import { useEffect, useState } from "react";

import {
  CircuitError,
  fetchCircuits,
  hasCircuitPage,
  nextRaceIndex,
  place,
  raceFinished,
  type CircuitList,
  type CircuitSummary,
} from "@/lib/circuits";
import { formatSessionDate } from "@/lib/season";

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; list: CircuitList };

interface CircuitsViewProps {
  /** Validated backend URL, or null if config is invalid. */
  apiBaseUrl: string | null;
  /** For tests: the client and the clock (epoch ms). */
  load?: typeof fetchCircuits;
  now?: () => number;
}

export function CircuitsView({
  apiBaseUrl,
  load = fetchCircuits,
  now = Date.now,
}: CircuitsViewProps) {
  const [result, setResult] = useState<Load>(
    apiBaseUrl
      ? { state: "loading" }
      : { state: "error", message: "This page is misconfigured (no backend URL)." },
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!apiBaseUrl) return;
    const controller = new AbortController();
    load(apiBaseUrl, { signal: controller.signal }).then(
      (list) => {
        if (!controller.signal.aborted) setResult({ state: "ready", list });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          error instanceof CircuitError
            ? error.message
            : "Something went wrong loading the circuits. Try again.";
        setResult({ state: "error", message });
      },
    );
    return () => controller.abort();
  }, [apiBaseUrl, attempt, load]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {result.state === "loading" && (
          <p role="status" className="text-soft">
            Loading the circuits…
          </p>
        )}
        {result.state === "error" && (
          <ErrorNotice
            message={result.message}
            onRetry={
              apiBaseUrl
                ? () => {
                    setResult({ state: "loading" });
                    setAttempt((n) => n + 1);
                  }
                : undefined
            }
          />
        )}
        {result.state === "ready" && <Calendar list={result.list} now={now()} />}
      </div>
    </div>
  );
}

export function ErrorNotice({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-md border border-danger-line bg-danger-bg px-4 py-3 text-danger-text"
    >
      <span>{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border border-control px-3 py-1 text-sm text-soft hover:border-foreground hover:text-foreground"
        >
          Retry
        </button>
      )}
    </div>
  );
}

function Calendar({ list, now }: { list: CircuitList; now: number }) {
  const next = nextRaceIndex(list.circuits, now);
  return (
    <>
      <div className="flex flex-col gap-0.5">
        <h1 className="text-xl font-bold">{list.season} circuits</h1>
        <p className="text-muted">
          {list.circuits.length} rounds. Open a circuit to see its track in 3D and its
          history.
        </p>
        {list.stale && (
          <p
            role="status"
            className="mt-2 rounded-md border border-warning/40 bg-warning-bg px-3 py-2 text-warning-text"
          >
            The live calendar can&apos;t be reached, so dates may be out of date.
          </p>
        )}
      </div>
      <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {list.circuits.map((circuit, i) => (
          <li key={circuit.circuit_id}>
            <CircuitCard
              circuit={circuit}
              isNext={i === next}
              finished={raceFinished(circuit.race, now)}
            />
          </li>
        ))}
      </ol>
    </>
  );
}

function CircuitCard({
  circuit,
  isNext,
  finished,
}: {
  circuit: CircuitSummary;
  isNext: boolean;
  finished: boolean;
}) {
  const { race } = circuit;
  const body = (
    <>
      <span className="flex items-baseline justify-between gap-3 text-xs">
        <span className={`font-semibold ${isNext ? "text-accent-text" : "text-muted"}`}>
          Round {race.round}
          {isNext && ", next race"}
        </span>
        <span className="text-muted tabular-nums">{formatSessionDate(race.date)}</span>
      </span>
      <span
        className={`leading-tight font-bold ${finished ? "text-soft" : "text-foreground"}`}
      >
        {race.name}
      </span>
      <span className="text-sm text-muted">
        {circuit.name}
        {place(circuit) && `, ${place(circuit)}`}
      </span>
    </>
  );
  const classes = `flex h-full flex-col gap-1 rounded-lg border-l-4 bg-surface px-4 py-3 ${
    isNext ? "border-accent" : "border-transparent"
  }`;
  return hasCircuitPage(circuit.circuit_id) ? (
    <Link
      href={`/circuits/${circuit.circuit_id}`}
      className={`${classes} hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground`}
    >
      {body}
    </Link>
  ) : (
    <div className={classes}>{body}</div>
  );
}
