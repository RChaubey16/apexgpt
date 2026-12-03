/**
 * The animated lap's car (F11.2): a stylised F1 car built from boxes and
 * cylinders, no model file. Dimensions are in metres, close to a real car
 * (about 5.5 m long, 2 m wide); the 3D view scales it up as it does the
 * track's width, or it would be a speck at circuit scale.
 *
 * Axes: x across (the car is symmetric), y up, z forwards (the nose at +z),
 * so three.js's `lookAt` points it along the track.
 */

import { trackWidth, type Point3 } from "./track";

export type CarFinish = "body" | "dark";

export interface CarBox {
  kind: "box";
  /** Width (x), height (y), length (z). */
  size: [number, number, number];
  /** Centre. */
  at: [number, number, number];
  finish: CarFinish;
}

export interface CarWheel {
  kind: "wheel";
  radius: number;
  width: number;
  at: [number, number, number];
  finish: "dark";
}

export type CarPart = CarBox | CarWheel;

const box = (
  size: [number, number, number],
  at: [number, number, number],
  finish: CarFinish,
): CarBox => ({ kind: "box", size, at, finish });

const wheel = (
  radius: number,
  width: number,
  at: [number, number, number],
): CarWheel => ({
  kind: "wheel",
  radius,
  width,
  at,
  finish: "dark",
});

/** The car, nose forwards (+z), its floor at y = 0. */
export const CAR_PARTS: readonly CarPart[] = [
  box([0.9, 0.5, 3.2], [0, 0.45, -0.2], "body"), // the tub
  box([1.6, 0.45, 1.5], [0, 0.4, -0.3], "body"), // sidepods
  box([0.5, 0.45, 1.4], [0, 0.85, -0.9], "body"), // engine cover
  box([0.35, 0.3, 1.4], [0, 0.35, 1.9], "body"), // nose
  box([0.45, 0.15, 0.6], [0, 0.75, 0.5], "dark"), // cockpit
  box([1.9, 0.08, 0.45], [0, 0.12, 2.55], "dark"), // front wing
  box([1.3, 0.1, 0.4], [0, 1.0, -2.45], "dark"), // rear wing
  box([0.06, 0.6, 0.45], [0.65, 0.75, -2.45], "dark"), // rear wing endplates
  box([0.06, 0.6, 0.45], [-0.65, 0.75, -2.45], "dark"),
  wheel(0.36, 0.36, [0.82, 0.36, 1.6]), // front
  wheel(0.36, 0.36, [-0.82, 0.36, 1.6]),
  wheel(0.36, 0.42, [0.82, 0.36, -1.55]), // rear, wider
  wheel(0.36, 0.42, [-0.82, 0.36, -1.55]),
];

/** The car's length, nose to rear wing, in metres. */
export function carLength(): number {
  let front = -Infinity;
  let back = Infinity;
  for (const part of CAR_PARTS) {
    const half = part.kind === "box" ? part.size[2] / 2 : part.radius;
    front = Math.max(front, part.at[2] + half);
    back = Math.min(back, part.at[2] - half);
  }
  return front - back;
}

/** Drawn length as a multiple of the drawn track width (itself drawn wider
 * than life): big enough to read
 * as a car at the default zoom. */
export const CAR_LENGTH_IN_TRACK_WIDTHS = 4;

/** Metres (of the car) to scene units. */
export function carScale(): number {
  return (trackWidth() * CAR_LENGTH_IN_TRACK_WIDTHS) / carLength();
}

/** Where the car looks: a point a step ahead along the track. */
export function lookAhead(points: Point3[], index: number, fraction: number): Point3 {
  const n = points.length;
  const a = points[(((index + 1) % n) + n) % n];
  const b = points[(((index + 2) % n) + n) % n];
  return [
    a[0] + (b[0] - a[0]) * fraction,
    a[1] + (b[1] - a[1]) * fraction,
    a[2] + (b[2] - a[2]) * fraction,
  ];
}
