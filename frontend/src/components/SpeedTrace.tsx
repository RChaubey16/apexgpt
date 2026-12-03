"use client";

/**
 * The modelled speed around the lap (F11.2): speed against distance from the
 * line, one series (the title names it, no legend), with the car's position
 * marked as it drives and a crosshair readout on hover.
 *
 * The line is an SVG stretched to the box (non-scaling strokes); the marker,
 * crosshair and labels are HTML over it, so they never stretch.
 */

import { memo, useMemo, useState } from "react";

import { describeTurn, tracePath, turnAt, type Lap } from "@/lib/lap";
import { TRACK_COLORS, type Corner } from "@/lib/track";

const WIDTH = 1000;
const HEIGHT = 100;
const GRID_KPH = [100, 200, 300];

/** The top of the scale: the fastest speed, rounded up to 50 km/h. */
export function traceTop(lap: Lap): number {
  return Math.ceil(Math.max(...lap.speeds_kph) / 50) * 50;
}

const TraceLine = memo(function TraceLine({
  lap,
  corners,
  top,
}: {
  lap: Lap;
  corners: Corner[];
  top: number;
}) {
  const path = useMemo(() => tracePath(lap, WIDTH, HEIGHT, top), [lap, top]);
  const n = lap.speeds_kph.length;
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className="absolute inset-0 h-full w-full overflow-visible"
      aria-hidden="true"
    >
      {GRID_KPH.filter((kph) => kph < top).map((kph) => (
        <line
          key={kph}
          x1={0}
          x2={WIDTH}
          y1={HEIGHT - (kph / top) * HEIGHT}
          y2={HEIGHT - (kph / top) * HEIGHT}
          stroke="var(--color-line)"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {corners.map((c) => (
        <line
          key={c.number}
          x1={(c.index / n) * WIDTH}
          x2={(c.index / n) * WIDTH}
          y1={HEIGHT}
          y2={HEIGHT - 8}
          stroke="var(--color-control)"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <path
        d={path}
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth={2}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
});

export interface SpeedTraceProps {
  lap: Lap;
  lengthM: number;
  corners: Corner[];
  /** Where the car is: the point it last passed, how far on, and its speed. */
  car: { index: number; fraction: number; speedKph: number };
  /** A sentence describing the trace, for screen readers. */
  summary: string;
}

export function SpeedTrace({ lap, lengthM, corners, car, summary }: SpeedTraceProps) {
  const top = useMemo(() => traceTop(lap), [lap]);
  const n = lap.speeds_kph.length;
  const [hover, setHover] = useState<number | null>(null);

  const xPct = (i: number) => (i / n) * 100;
  const yPct = (kph: number) => 100 - (kph / top) * 100;
  const carAt = car.index + car.fraction;

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const share = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    setHover(Math.min(n - 1, Math.round(share * n)));
  };

  const readout =
    hover === null
      ? null
      : `${(((hover / n) * lengthM) / 1000).toFixed(2)} km · ` +
        `${Math.round(lap.speeds_kph[hover])} km/h · ` +
        describeTurn(turnAt(corners, n, hover));

  return (
    <div className="flex flex-col gap-1" data-testid="speed-trace">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-soft">Modelled speed</span>
        <span
          className="text-muted tabular-nums"
          aria-live="off"
          data-testid="trace-readout"
        >
          {readout ?? `0–${top} km/h over ${(lengthM / 1000).toFixed(2)} km`}
        </span>
      </div>
      <div
        role="img"
        aria-label={summary}
        className="relative h-16 touch-none sm:h-20"
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHover(null)}
      >
        <TraceLine lap={lap} corners={corners} top={top} />
        {GRID_KPH.filter((kph) => kph < top).map((kph) => (
          <span
            key={kph}
            aria-hidden="true"
            className="pointer-events-none absolute left-0 -translate-y-full pb-px text-[0.6rem] leading-none text-muted tabular-nums"
            style={{ top: `${yPct(kph)}%` }}
          >
            {kph}
          </span>
        ))}
        {hover !== null && (
          <span
            aria-hidden="true"
            data-testid="trace-crosshair"
            className="pointer-events-none absolute inset-y-0 w-px bg-soft/70"
            style={{ left: `${xPct(hover)}%` }}
          />
        )}
        <span
          aria-hidden="true"
          data-testid="trace-car"
          className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background"
          style={{
            left: `${xPct(carAt)}%`,
            top: `${yPct(car.speedKph)}%`,
            background: TRACK_COLORS.car,
          }}
        />
      </div>
    </div>
  );
}
