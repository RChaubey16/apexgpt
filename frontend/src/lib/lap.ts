/**
 * The modelled lap (F11.1, served in each circuit's layout) and what the
 * animated lap (F11.2) draws from it: when the car reaches each point, where
 * it is at a given moment, the turn it's at, and the speed colours.
 *
 * Pure functions, no React or three.js. The speeds are modelled from the
 * track's shape, not telemetry; the page says so.
 */

import type { Corner } from "./track";

export interface Lap {
  /** Over the official length; each step counts as length_m / points. */
  lap_time_ms: number;
  /** km/h at each point of the layout. */
  speeds_kph: number[];
}

/** Playback rates the visitor can pick; the first is the default (settled
 * with the user: ×4, with a switch to real time). */
export const PLAYBACK_RATES = [4, 1] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

/** A turn counts as "at" when the car is this many points (~10 m each) or
 * fewer from its apex. */
export const AT_TURN_POINTS = 4;

function isSpeed(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 && v < 500;
}

/** Validates an untrusted lap (from the API) against its layout's points. */
export function isLap(v: unknown, points: number): v is Lap {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.lap_time_ms === "number" &&
    Number.isFinite(o.lap_time_ms) &&
    o.lap_time_ms > 0 &&
    Array.isArray(o.speeds_kph) &&
    o.speeds_kph.length === points &&
    o.speeds_kph.every(isSpeed)
  );
}

export interface LapTimeline {
  /** ms at which the car passes each point; one more than the points, the
   * last being the whole lap (back at the line). */
  times: number[];
  speeds: number[];
  stepM: number;
  totalMs: number;
}

/**
 * When the car passes each point, at the modelled speeds. Each step is
 * length_m / points metres, driven at the mean of its two ends' speeds: the
 * same sum the generator uses, so the total matches the modelled lap time.
 */
export function lapTimeline(lap: Lap, lengthM: number): LapTimeline {
  const speeds = lap.speeds_kph;
  const n = speeds.length;
  const stepM = lengthM / n;
  const times = [0];
  for (let i = 0; i < n; i++) {
    const mean = (speeds[i] + speeds[(i + 1) % n]) / 2 / 3.6; // m/s
    times.push(times[i] + (stepM / mean) * 1000);
  }
  return { times, speeds, stepM, totalMs: times[n] };
}

export interface LapPosition {
  /** The point the car last passed, and how far on (0–1) to the next. */
  index: number;
  fraction: number;
  speedKph: number;
  distanceM: number;
  /** Into the current lap. */
  timeMs: number;
}

/** Where the car is `timeMs` into the drive (laps repeat). */
export function lapPosition(timeline: LapTimeline, timeMs: number): LapPosition {
  const { times, speeds, stepM, totalMs } = timeline;
  const n = speeds.length;
  const t = ((timeMs % totalMs) + totalMs) % totalMs;
  // The last point passed: binary search over the increasing times.
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  const span = times[lo + 1] - times[lo];
  const fraction = span > 0 ? Math.min(1, (t - times[lo]) / span) : 0;
  const speedKph = speeds[lo] + (speeds[(lo + 1) % n] - speeds[lo]) * fraction;
  return { index: lo, fraction, speedKph, distanceM: (lo + fraction) * stepM, timeMs: t };
}

export type TurnReadout =
  | { at: number }
  /** The next turn, or null after the last one (heading for the line). */
  | { next: number | null };

/** The turn the car is at (its apex within AT_TURN_POINTS), else the next. */
export function turnAt(corners: Corner[], points: number, index: number): TurnReadout {
  let nearest: Corner | null = null;
  let nearestGap = Infinity;
  for (const corner of corners) {
    const ahead = Math.abs(corner.index - index);
    const gap = Math.min(ahead, points - ahead);
    if (gap < nearestGap) {
      nearest = corner;
      nearestGap = gap;
    }
  }
  if (nearest && nearestGap <= AT_TURN_POINTS) return { at: nearest.number };
  const next = corners.find((c) => c.index > index);
  return { next: next ? next.number : null };
}

export function describeTurn(turn: TurnReadout): string {
  if ("at" in turn) return `Turn ${turn.at}`;
  return turn.next === null ? "To the line" : `Next: Turn ${turn.next}`;
}

/** The speed colours, slow to fast: F1 red through amber to pale, so the
 * braking zones stand out and the lightness rises with the speed (checked
 * against the dark surface: monotone, slow end 3.3:1). */
export const SPEED_STOPS = ["#e10600", "#f07a12", "#f5c242", "#fff4d6"] as const;

function hexChannels(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** The colour (hex) for a speed within [min, max]. */
export function speedColor(kph: number, min: number, max: number): string {
  const share = max > min ? Math.min(1, Math.max(0, (kph - min) / (max - min))) : 1;
  const pos = share * (SPEED_STOPS.length - 1);
  const i = Math.min(SPEED_STOPS.length - 2, Math.floor(pos));
  const f = pos - i;
  const a = hexChannels(SPEED_STOPS[i]);
  const b = hexChannels(SPEED_STOPS[i + 1]);
  const mix = a.map((c, k) => Math.round(c + (b[k] - c) * f));
  return `#${mix.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

export interface SpeedRange {
  min: number;
  max: number;
  /** The index of the slowest point. */
  slowest: number;
}

export function speedRange(lap: Lap): SpeedRange {
  const s = lap.speeds_kph;
  let slowest = 0;
  s.forEach((v, i) => {
    if (v < s[slowest]) slowest = i;
  });
  return { min: s[slowest], max: Math.max(...s), slowest };
}

/** A lap time to a tenth: "1:25.7" (the readout ticks too fast for ms). */
export function formatLapClock(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

/** The speed trace as an SVG path: distance across `width`, speed up to
 * `topKph` across `height` (0 at the bottom). */
export function tracePath(
  lap: Lap,
  width: number,
  height: number,
  topKph: number,
): string {
  const s = lap.speeds_kph;
  const n = s.length;
  const fmt = (v: number) => (Math.round(v * 10) / 10).toString();
  const y = (kph: number) => height - (kph / topKph) * height;
  const parts = s.map(
    (kph, i) => `${i === 0 ? "M" : "L"}${fmt((i / n) * width)} ${fmt(y(kph))}`,
  );
  // Close the lap at the line, at the first point's speed.
  parts.push(`L${fmt(width)} ${fmt(y(s[0]))}`);
  return parts.join(" ");
}
