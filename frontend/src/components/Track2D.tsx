/**
 * The track from above, north up (F9.3): the fallback when WebGL isn't
 * available, and what shows while the 3D view loads. Same colours as the 3D
 * view: tarmac line, chequered start, numbered turns.
 */

import { TRACK_COLORS, planView, trackWidth, type CircuitLayout } from "@/lib/track";

export function Track2D({
  layout,
  showLabels,
}: {
  layout: CircuitLayout;
  showLabels: boolean;
}) {
  const plan = planView(layout);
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
      <path
        d={plan.path}
        fill="none"
        stroke={TRACK_COLORS.kerbRed}
        strokeOpacity={0.35}
        strokeWidth={width * 0.35}
        strokeLinejoin="round"
      />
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
