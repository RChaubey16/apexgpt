"use client";

/**
 * A circuit's page body (F9.4): the Grand Prix and circuit, the track in 3D
 * (TrackView, F9.3) beside the race (a countdown, or the date once raced) and
 * the circuit's key figures, then its history from the 1950–2025 data.
 *
 * - Loaded in the browser from GET /api/circuits/{id}.
 * - No race known right now (the live calendar unreachable): the page shows
 *   the track and history without it, with a note.
 * - Facts missing: a circuit new since 2025 says so; a database hiccup says
 *   to try again later.
 */

import Link from "next/link";
import { useEffect, useState } from "react";

import { CountdownBoxes, useClock } from "@/components/Countdown";
import { ErrorNotice } from "@/components/CircuitsView";
import { TrackView } from "@/components/TrackView";
import {
  CircuitError,
  fetchCircuit,
  formatLapTime,
  place,
  poleConversion,
  raceFinished,
  type CircuitDetail,
  type CircuitFacts,
  type CircuitRace,
  type WinCount,
} from "@/lib/circuits";
import {
  countdown,
  formatSessionDate,
  formatSessionTime,
  localTimeZone,
} from "@/lib/season";
import { climb, lengthKm } from "@/lib/track";

type Load =
  | { state: "loading" }
  | { state: "error"; message: string; retry: boolean }
  | { state: "ready"; circuit: CircuitDetail };

interface CircuitViewProps {
  apiBaseUrl: string | null;
  circuitId: string;
  /** Shown while loading and in errors. */
  fallbackName: string;
  /** For tests. */
  load?: typeof fetchCircuit;
  now?: () => number;
  timeZone?: string;
  trackMode?: "auto" | "2d";
}

export function CircuitView({
  apiBaseUrl,
  circuitId,
  fallbackName,
  load = fetchCircuit,
  now = Date.now,
  timeZone,
  trackMode = "auto",
}: CircuitViewProps) {
  const [result, setResult] = useState<Load>(
    apiBaseUrl
      ? { state: "loading" }
      : {
          state: "error",
          message: "This page is misconfigured (no backend URL).",
          retry: false,
        },
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!apiBaseUrl) return;
    const controller = new AbortController();
    load(apiBaseUrl, circuitId, { signal: controller.signal }).then(
      (circuit) => {
        if (!controller.signal.aborted) setResult({ state: "ready", circuit });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const known = error instanceof CircuitError;
        setResult({
          state: "error",
          message: known
            ? error.message
            : "Something went wrong loading the circuit. Try again.",
          retry: !(known && error.notFound),
        });
      },
    );
    return () => controller.abort();
  }, [apiBaseUrl, circuitId, attempt, load]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <Link
          href="/circuits"
          className="self-start text-sm text-muted hover:text-foreground"
        >
          All circuits
        </Link>
        {result.state === "loading" && (
          <p role="status" className="text-soft">
            Loading {fallbackName}…
          </p>
        )}
        {result.state === "error" && (
          <ErrorNotice
            message={result.message}
            onRetry={
              result.retry
                ? () => {
                    setResult({ state: "loading" });
                    setAttempt((n) => n + 1);
                  }
                : undefined
            }
          />
        )}
        {result.state === "ready" && (
          <Circuit
            circuit={result.circuit}
            now={now}
            timeZone={timeZone}
            trackMode={trackMode}
          />
        )}
      </div>
    </div>
  );
}

function Circuit({
  circuit,
  now,
  timeZone,
  trackMode,
}: {
  circuit: CircuitDetail;
  now: () => number;
  timeZone?: string;
  trackMode: "auto" | "2d";
}) {
  const { race, layout, facts } = circuit;
  return (
    <>
      <div className="flex flex-col gap-0.5">
        {race && (
          <p className="text-xs font-semibold text-accent-text">
            {race.season} season, round {race.round}
          </p>
        )}
        <h1 className="text-xl leading-tight font-bold">{race?.name ?? circuit.name}</h1>
        <p className="text-muted">
          {race ? circuit.name : null}
          {race && place(circuit) ? ", " : null}
          {place(circuit)}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[3fr_2fr]">
        <TrackView
          layout={layout}
          name={circuit.name}
          mode={trackMode}
          record={facts?.lap_record ?? null}
        />
        <div className="flex flex-col gap-4">
          {race ? (
            <RaceCard race={race} now={now} timeZone={timeZone} />
          ) : (
            <p role="status" className="rounded-lg bg-surface px-4 py-3 text-soft">
              This season&apos;s race date can&apos;t be loaded right now.
            </p>
          )}
          <dl className="grid grid-cols-2 gap-2">
            <Figure label="Lap length" value={`${lengthKm(layout)} km`} />
            <Figure label="Turns" value={String(layout.turns)} />
            <Figure
              label="Direction"
              value={layout.direction === "clockwise" ? "Clockwise" : "Anticlockwise"}
            />
            <Figure
              label="Height change"
              value={layout.elevation.flat ? "Flat" : `${Math.round(climb(layout))} m`}
            />
            {facts?.lap_record && (
              <div className="col-span-2 flex flex-col gap-0.5 rounded-lg bg-surface px-3 py-2">
                <dt className="text-xs text-muted">
                  Lap record (race, since {facts.lap_record.layout_since})
                </dt>
                <dd className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-lg font-bold tabular-nums">
                    {formatLapTime(facts.lap_record.time_ms)}
                  </span>
                  <span className="text-soft">
                    {facts.lap_record.driver}, {facts.lap_record.constructor},{" "}
                    {facts.lap_record.season}
                  </span>
                </dd>
              </div>
            )}
          </dl>
        </div>
      </div>

      <History circuit={circuit} />

      <p className="text-xs text-muted">
        Track outline: bacinger/f1-circuits (MIT licence). Elevation: NASA SRTM, via
        OpenTopoData. Race dates from the Jolpica-F1 API; history from the Formula 1 data
        to {facts?.data_through ?? 2025}.
      </p>
    </>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg bg-surface px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-lg font-bold tabular-nums">{value}</dd>
    </div>
  );
}

function RaceCard({
  race,
  now,
  timeZone,
}: {
  race: CircuitRace;
  now: () => number;
  timeZone?: string;
}) {
  const time = useClock(now);
  const left = race.start ? countdown(race.start, time) : null;

  let body: React.ReactNode;
  if (raceFinished(race, time)) {
    body = <p className="text-soft">Raced on {formatSessionDate(race.date)}.</p>;
  } else if (race.start === null) {
    body = (
      <p className="text-soft">
        Race on {formatSessionDate(race.date)}; start time to be confirmed.
      </p>
    );
  } else if (left) {
    body = (
      <div className="flex flex-col gap-1.5">
        <CountdownBoxes left={left} />
        <p className="text-muted">
          until the race starts, {formatSessionTime(race.start, { timeZone })} (
          {timeZone ?? localTimeZone()})
        </p>
      </div>
    );
  } else {
    body = <p className="font-semibold">The race is under way.</p>;
  }

  return (
    <section
      aria-label={`The ${race.name}`}
      className={`flex flex-col gap-2 rounded-lg border-l-4 bg-surface p-4 ${
        raceFinished(race, time) ? "border-line" : "border-accent"
      }`}
    >
      {body}
      <Link
        href="/season"
        className="self-start text-sm font-semibold text-info-text underline-offset-2 hover:underline"
      >
        The weekend&apos;s sessions and standings
      </Link>
    </section>
  );
}

function History({ circuit }: { circuit: CircuitDetail }) {
  const { facts } = circuit;
  if (circuit.facts_unavailable) {
    return (
      <p role="status" className="rounded-lg bg-surface px-4 py-3 text-soft">
        This circuit&apos;s history can&apos;t be loaded right now. Try again later.
      </p>
    );
  }
  if (!facts) {
    return (
      <p className="rounded-lg bg-surface px-4 py-3 text-soft">
        {circuit.name} is new: its first Grand Prix came after 2025, where ApexGPT&apos;s
        history ends.
      </p>
    );
  }
  return <Facts facts={facts} />;
}

function Facts({ facts }: { facts: CircuitFacts }) {
  return (
    <section aria-labelledby="history" className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id="history" className="text-lg font-bold">
          History
        </h2>
        <p className="text-muted">
          {facts.grands_prix} Grands Prix since {facts.first_grand_prix}
          {facts.pole && <>. Won from pole: {poleConversion(facts.pole)}</>}.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Ranking title="Most wins: drivers" rows={facts.top_drivers} />
        <Ranking title="Most wins: teams" rows={facts.top_constructors} />
        <div className="flex flex-col gap-1.5">
          <h3 className="text-sm font-semibold text-soft">Recent winners</h3>
          <table className="w-full border-collapse">
            <caption className="sr-only">Recent winners</caption>
            <tbody>
              {facts.recent_winners.map((w) => (
                <tr key={w.season} className="border-b border-line last:border-b-0">
                  <th
                    scope="row"
                    className="py-1.5 pr-3 text-left font-semibold tabular-nums"
                  >
                    {w.season}
                  </th>
                  <td className="py-1.5">
                    {w.drivers.join(" and ")}
                    <span className="text-muted">, {w.constructor}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function Ranking({ title, rows }: { title: string; rows: WinCount[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-sm font-semibold text-soft">{title}</h3>
      <ol className="flex flex-col gap-1">
        {rows.map((row, i) => (
          <li
            key={row.name}
            className="flex items-center gap-3 rounded-md bg-surface px-3 py-1.5"
          >
            <span className="w-4 text-muted tabular-nums">{i + 1}</span>
            <span className="flex-1 font-semibold">{row.name}</span>
            <span className="tabular-nums">
              {row.wins} {row.wins === 1 ? "win" : "wins"}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
