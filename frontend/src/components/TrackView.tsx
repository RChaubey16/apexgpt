"use client";

/**
 * A circuit's track, in 3D where the browser can (F9.3).
 *
 * - The 2D plan (Track2D) renders first: on the server, in tests, and while
 *   the 3D code loads, so the box never sits empty or jumps.
 * - The 3D view (Track3D) is loaded on demand when WebGL is available, and
 *   drops back to 2D if the WebGL context is lost.
 * - Reduced motion: still 3D, but no slow turn; the visitor moves it.
 *
 * The box keeps its aspect ratio (wider on desktop), so the page around it
 * doesn't move when the 3D view arrives.
 *
 * The animated lap (F11.2), when the layout has its modelled lap: a car waits
 * on the line until Play (never on its own), then drives at the modelled
 * speeds, ×4 by default or in real time, in 3D or on the 2D plan. A readout
 * (speed, lap time, the turn), the speed trace, the modelled lap time beside
 * the record, and the track in speed colours (with a switch).
 */

import dynamic from "next/dynamic";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";

import { formatLapTime } from "@/lib/circuits";
import {
  PLAYBACK_RATES,
  SPEED_STOPS,
  describeTurn,
  formatLapClock,
  lapPosition,
  lapTimeline,
  speedColor,
  speedRange,
  turnAt,
  type Lap,
  type PlaybackRate,
} from "@/lib/lap";
import { describeLayout, type CircuitLayout } from "@/lib/track";

import { SpeedTrace } from "./SpeedTrace";
import { Car2D, Track2D } from "./Track2D";
import type { CameraView } from "./Track3D";
import { useLapClock } from "./useLapClock";

const Track3D = dynamic(() => import("./Track3D"), { ssr: false, loading: () => null });

const BUTTON =
  "rounded-md border border-control px-2.5 py-1 text-soft hover:border-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

/** Defaults settled with the user in F9.3: heights ×3, a three-quarter view,
 * turn numbers on (with a switch). */
export const DEFAULT_EXAGGERATION = 3;
export const DEFAULT_VIEW: CameraView = "three-quarter";

let webglChecked: boolean | null = null;

/** Tests only: forget the remembered answer. */
export function resetWebglCheck(): void {
  webglChecked = null;
}

/** Whether the browser can draw WebGL (checked once, then remembered). */
export function webglAvailable(): boolean {
  if (webglChecked === null) {
    try {
      const canvas = document.createElement("canvas");
      webglChecked = Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
    } catch {
      webglChecked = false;
    }
  }
  return webglChecked;
}

const noSubscription = () => () => {};

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

export interface TrackViewProps {
  layout: CircuitLayout;
  /** The circuit's name, for screen readers. */
  name: string;
  exaggeration?: number;
  view?: CameraView;
  /** Whether turn numbers start on (visitors can switch them). */
  showLabels?: boolean;
  /** Force the 2D plan (tests, previews). */
  mode?: "auto" | "2d";
  /** The lap record on this layout, shown beside the modelled lap. */
  record?: { time_ms: number; driver: string; season: number } | null;
}

export function TrackView({
  layout,
  name,
  exaggeration = DEFAULT_EXAGGERATION,
  view = DEFAULT_VIEW,
  showLabels = true,
  mode = "auto",
  record = null,
}: TrackViewProps) {
  // False on the server and in the first render, so hydration matches.
  const webgl = useSyncExternalStore(noSubscription, webglAvailable, () => false);
  const [lost, setLost] = useState(false);
  const [labels, setLabels] = useState(showLabels);
  const [resetKey, setResetKey] = useState(0);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    prefersReducedMotion,
    () => false,
  );

  const threeD = mode === "auto" && webgl && !lost;
  const lifted = !layout.elevation.flat && exaggeration !== 1;
  const onContextLost = useCallback(() => setLost(true), []);

  const lap = layout.lap ?? null;
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState<PlaybackRate>(PLAYBACK_RATES[0]);
  const [colouredOn, setColouredOn] = useState(true);
  const clock = useLapClock(playing && lap !== null, rate);

  const timeline = useMemo(
    () => (lap ? lapTimeline(lap, layout.length_m) : null),
    [lap, layout.length_m],
  );
  const range = useMemo(() => (lap ? speedRange(lap) : null), [lap]);
  const speedColors = useMemo(
    () =>
      lap && range && colouredOn
        ? lap.speeds_kph.map((kph) => speedColor(kph, range.min, range.max))
        : null,
    [lap, range, colouredOn],
  );
  const { timeRef } = clock;
  const car = useMemo(
    () => (timeline ? { timeline, timeRef } : null),
    [timeline, timeRef],
  );
  const at = timeline ? lapPosition(timeline, clock.timeMs) : null;

  return (
    <div className="flex flex-col gap-3">
      <figure className="flex flex-col gap-2">
        <div
          role="img"
          aria-label={describeLayout(name, layout)}
          className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-surface sm:aspect-[16/10]"
          data-testid="track-view"
          data-mode={threeD ? "3d" : "2d"}
        >
          {!threeD && (
            <Track2D layout={layout} showLabels={labels} speedColors={speedColors} />
          )}
          {!threeD && at && (
            <Car2D layout={layout} index={at.index} fraction={at.fraction} />
          )}
          {threeD && (
            <Track3D
              layout={layout}
              exaggeration={exaggeration}
              view={view}
              showLabels={labels}
              autoRotate={!reducedMotion}
              resetKey={resetKey}
              onContextLost={onContextLost}
              speedColors={speedColors}
              car={car}
              driving={playing}
            />
          )}
        </div>
        <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted">
          <span>
            {threeD
              ? "Drag to turn the track, scroll or pinch to zoom."
              : "Seen from above, north up."}
            {threeD && lifted && ` Heights ×${exaggeration}.`}
            {layout.elevation.flat && " Drawn flat: no reliable height data here."}
          </span>
          {speedColors && range && <SpeedLegend min={range.min} max={range.max} />}
          <span className="flex flex-wrap gap-2">
            {lap && (
              <button
                type="button"
                aria-pressed={colouredOn}
                onClick={() => setColouredOn((on) => !on)}
                className={`${BUTTON} ${colouredOn ? "border-foreground text-foreground" : ""}`}
              >
                Speed colours
              </button>
            )}
            <button
              type="button"
              aria-pressed={labels}
              onClick={() => setLabels((on) => !on)}
              className={`${BUTTON} ${labels ? "border-foreground text-foreground" : ""}`}
            >
              Turn numbers
            </button>
            {threeD && (
              <button
                type="button"
                onClick={() => setResetKey((k) => k + 1)}
                className={BUTTON}
              >
                Reset view
              </button>
            )}
          </span>
        </figcaption>
      </figure>
      {lap && at && range && (
        <LapPanel
          name={name}
          layout={layout}
          lap={lap}
          at={at}
          slowest={range.slowest}
          playing={playing}
          onPlay={() => setPlaying((on) => !on)}
          rate={rate}
          onRate={setRate}
          record={record}
        />
      )}
    </div>
  );
}

/** The speed colours' scale: slowest to fastest on this lap. */
function SpeedLegend({ min, max }: { min: number; max: number }) {
  return (
    <span className="flex items-center gap-1.5 tabular-nums" data-testid="speed-legend">
      <span>{Math.round(min)}</span>
      <span
        aria-hidden="true"
        className="h-1.5 w-16 rounded-full"
        style={{ background: `linear-gradient(to right, ${SPEED_STOPS.join(", ")})` }}
      />
      <span>{Math.round(max)} km/h</span>
    </span>
  );
}

function PlayIcon({ playing }: { playing: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true" fill="currentColor">
      {playing ? (
        <path d="M4 2.5h3v11H4zM9 2.5h3v11H9z" />
      ) : (
        <path d="M4.5 2.2v11.6a.6.6 0 0 0 .9.5l9-5.8a.6.6 0 0 0 0-1l-9-5.8a.6.6 0 0 0-.9.5z" />
      )}
    </svg>
  );
}

function LapPanel({
  name,
  layout,
  lap,
  at,
  slowest,
  playing,
  onPlay,
  rate,
  onRate,
  record,
}: {
  name: string;
  layout: CircuitLayout;
  lap: Lap;
  at: ReturnType<typeof lapPosition>;
  slowest: number;
  playing: boolean;
  onPlay: () => void;
  rate: PlaybackRate;
  onRate: (rate: PlaybackRate) => void;
  record: TrackViewProps["record"];
}) {
  const n = lap.speeds_kph.length;
  const turn = describeTurn(turnAt(layout.corners, n, at.index));
  const top = Math.max(...lap.speeds_kph);
  const slowTurn = turnAt(layout.corners, n, slowest);
  const summary =
    `Modelled speed around ${name}: up to ${Math.round(top)} km/h, slowest ` +
    `${Math.round(lap.speeds_kph[slowest])} km/h` +
    ("at" in slowTurn ? ` at Turn ${slowTurn.at}` : "") +
    `; a modelled lap of ${formatLapTime(lap.lap_time_ms)}.`;

  return (
    <div
      className="flex flex-col gap-3 rounded-lg bg-surface px-3 py-3"
      data-testid="lap-panel"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onPlay}
            className="flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground"
          >
            <PlayIcon playing={playing} />
            {playing ? "Pause" : at.timeMs > 0 ? "Play" : "Play lap"}
          </button>
          <div role="group" aria-label="Playback speed" className="flex">
            {PLAYBACK_RATES.map((r, i) => (
              <button
                key={r}
                type="button"
                aria-pressed={rate === r}
                onClick={() => onRate(r)}
                className={`border border-control px-2.5 py-1 text-xs tabular-nums focus-visible:relative focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground ${
                  i === 0 ? "rounded-l-md" : "-ml-px rounded-r-md"
                } ${
                  rate === r
                    ? "border-foreground bg-raised text-foreground"
                    : "text-soft hover:text-foreground"
                }`}
              >
                {r === 1 ? "Real time" : `×${r}`}
              </button>
            ))}
          </div>
        </div>
        <dl
          className="flex items-baseline gap-x-4 tabular-nums"
          data-testid="lap-readout"
        >
          <div className="flex items-baseline gap-1">
            <dt className="sr-only">Speed</dt>
            <dd className="w-[3ch] text-right text-xl leading-none font-bold">
              {Math.round(at.speedKph)}
            </dd>
            <span className="text-xs text-muted" aria-hidden="true">
              km/h
            </span>
          </div>
          <div className="flex items-baseline gap-1">
            <dt className="text-xs text-muted">Lap</dt>
            <dd className="text-sm">{formatLapClock(at.timeMs)}</dd>
          </div>
          <div className="flex items-baseline gap-1">
            <dt className="sr-only">Where</dt>
            <dd className="text-sm font-semibold">{turn}</dd>
          </div>
        </dl>
      </div>

      <SpeedTrace
        lap={lap}
        lengthM={layout.length_m}
        corners={layout.corners}
        car={at}
        summary={summary}
      />

      <p className="text-xs text-muted" data-testid="lap-times">
        <span className="text-soft">
          Modelled lap{" "}
          <span className="font-semibold tabular-nums">
            {formatLapTime(lap.lap_time_ms)}
          </span>
        </span>
        {record && (
          <>
            {" · "}
            Record <span className="tabular-nums">{formatLapTime(record.time_ms)}</span> (
            {record.driver}, {record.season})
          </>
        )}
        . Speeds are modelled from the track&apos;s shape, not measured.
      </p>
    </div>
  );
}
