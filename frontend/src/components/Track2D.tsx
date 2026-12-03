/**
 * The track from above, north up (F9.3): the fallback when WebGL isn't
 * available, and what shows while the 3D view loads. Same colours as the 3D
 * view: tarmac line, chequered start, numbered turns. With the animated lap
 * (F11.2) the line can wear the speed colours, and Car2D (an overlay, so the
 * plan isn't redrawn every frame) shows where the car is.
 */

import { memo, useMemo } from "react";

import {
  TRACK_COLORS,
  planPoints,
  planSegments,
  planView,
  pointBetween,
  trackWidth,
  type CircuitLayout,
} from "@/lib/track";

function Plan({
  layout,
  showLabels,
  speedColors = null,
}: {
  layout: CircuitLayout;
  showLabels: boolean;
  /** The speed colour (hex) of each point, or none for plain tarmac. */
  speedColors?: string[] | null;
}) {
  const plan = useMemo(() => planView(layout), [layout]);
  const segments = useMemo(
    () => (speedColors ? planSegments(layout) : null),
    [layout, speedColors],
  );
  const width = trackWidth();
  return (
    <svg
      viewBox={plan.viewBox}
      className="absolute inset-0 h-full w-full"
      aria-hidden="true"
      data-testid="track-2d"
    >
      <path
        d={plan.path}
        fill="none"
        stroke={TRACK_COLORS.tarmac}
        strokeWidth={width * 1.6}
        strokeLinejoin="round"
      />
      {segments && speedColors ? (
        <g data-testid="speed-colours" strokeWidth={width * 1.6} strokeLinecap="round">
          {segments.map((s, i) => (
            <line key={i} {...s} stroke={speedColors[i]} />
          ))}
        </g>
      ) : (
        <path
          d={plan.path}
          fill="none"
          stroke={TRACK_COLORS.kerbRed}
          strokeOpacity={0.35}
          strokeWidth={width * 0.35}
          strokeLinejoin="round"
        />
      )}
      <g
        transform={`translate(${plan.start.x} ${plan.start.y}) rotate(${plan.start.angle})`}
      >
        <rect
          x={-width * 1.1}
          y={-width * 0.35}
          width={width * 2.2}
          height={width * 0.7}
          fill={TRACK_COLORS.chequerLight}
        />
        <rect
          x={-width * 1.1}
          y={-width * 0.35}
          width={width * 1.1}
          height={width * 0.35}
          fill={TRACK_COLORS.chequerDark}
        />
        <rect
          x={0}
          y={0}
          width={width * 1.1}
          height={width * 0.35}
          fill={TRACK_COLORS.chequerDark}
        />
      </g>
      {showLabels &&
        plan.corners.map((c) => (
          <g key={c.number} transform={`translate(${c.x} ${c.y})`}>
            <circle
              r={2.6}
              fill="var(--color-raised)"
              stroke="var(--color-control)"
              strokeWidth={0.25}
            />
            <text
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={2.9}
              fontWeight={700}
              fill="var(--color-foreground)"
            >
              {c.number}
            </text>
          </g>
        ))}
    </svg>
  );
}

export const Track2D = memo(Plan);

/** The car on the plan: a cyan dot, `fraction` of the way past point `index`. */
export function Car2D({
  layout,
  index,
  fraction,
}: {
  layout: CircuitLayout;
  index: number;
  fraction: number;
}) {
  const plan = useMemo(() => planView(layout), [layout]);
  const points = useMemo(
    () => planPoints(layout).map(([x, y]): [number, number, number] => [x, y, 0]),
    [layout],
  );
  const [x, y] = pointBetween(points, index, fraction);
  const width = trackWidth();
  return (
    <svg
      viewBox={plan.viewBox}
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
      data-testid="car-2d"
    >
      <circle
        cx={x}
        cy={y}
        r={width * 1.1}
        fill={TRACK_COLORS.car}
        stroke={TRACK_COLORS.chequerDark}
        strokeWidth={width * 0.3}
      />
    </svg>
  );
}
