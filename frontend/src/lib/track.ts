/**
 * Circuit layouts (F9.1, served by GET /api/circuits/{id} in F9.2) and the
 * geometry the track views draw from them (F9.3).
 *
 * Pure functions, no three.js: the 3D view turns these arrays into meshes,
 * the 2D view into an SVG path, and the tests check them directly.
 *
 * Scene units: the circuit's longest side is SCENE_SIZE units. Axes as three.js
 * uses them: x east, y up, z south (so north is away from a camera on the south).
 */

import { isLap, type Lap } from "./lap";

export type Point3 = [number, number, number];

export interface Corner {
  number: number;
  /** Index into `points` of the turn's apex. */
  index: number;
}

export interface CircuitLayout {
  circuit_id: string;
  length_m: number;
  turns: number;
  direction: "clockwise" | "anticlockwise";
  step_m: number;
  /** [x east, y north, z above the lowest point] in metres, from the start line. */
  points: Point3[];
  corners: Corner[];
  elevation: { flat: boolean; min_m: number | null; max_m: number | null };
  /** The modelled lap (F11.1); absent from an older layout. */
  lap?: Lap;
}

export const SCENE_SIZE = 100;
/** Drawn width as a share of the circuit's longest side (wider than life, or
 * the track would be a hairline at circuit scale). */
export const TRACK_WIDTH_SHARE = 0.011;
/** Kerbs run this many points (~10 m each) either side of a turn's apex. */
export const KERB_HALF_POINTS = 3;
/** Points per kerb stripe (red, then white). */
export const KERB_STRIPE_POINTS = 1;

function isNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Validates an untrusted layout (from the API) before anything draws it. */
export function isCircuitLayout(v: unknown): v is CircuitLayout {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  const elevation = o.elevation as Record<string, unknown> | null | undefined;
  if (
    typeof o.circuit_id !== "string" ||
    !isNumber(o.length_m) ||
    !isNumber(o.turns) ||
    (o.direction !== "clockwise" && o.direction !== "anticlockwise") ||
    !isNumber(o.step_m) ||
    !Array.isArray(o.points) ||
    o.points.length < 3 ||
    !Array.isArray(o.corners) ||
    typeof elevation !== "object" ||
    elevation === null ||
    typeof elevation.flat !== "boolean"
  ) {
    return false;
  }
  const points = o.points as unknown[];
  const pointsOk = points.every(
    (p) => Array.isArray(p) && p.length === 3 && p.every(isNumber),
  );
  const cornersOk = (o.corners as unknown[]).every((c) => {
    const corner = c as Record<string, unknown> | null;
    return (
      corner !== null &&
      typeof corner === "object" &&
      isNumber(corner.number) &&
      isNumber(corner.index) &&
      corner.index >= 0 &&
      corner.index < points.length
    );
  });
  const lapOk = o.lap === undefined || isLap(o.lap, points.length);
  return pointsOk && cornersOk && lapOk;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  maxZ: number;
}

export function bounds(points: Point3[]): Bounds {
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, maxZ: 0 };
  for (const [x, y, z] of points) {
    b.minX = Math.min(b.minX, x);
    b.maxX = Math.max(b.maxX, x);
    b.minY = Math.min(b.minY, y);
    b.maxY = Math.max(b.maxY, y);
    b.maxZ = Math.max(b.maxZ, z);
  }
  return b;
}

/** Metres to scene units for this circuit. */
export function sceneScale(b: Bounds): number {
  const longest = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  return longest > 0 ? SCENE_SIZE / longest : 1;
}

/** The climb from the lowest to the highest point, in metres. */
export function climb(layout: CircuitLayout): number {
  return layout.elevation.flat ? 0 : bounds(layout.points).maxZ;
}

/**
 * The centre line in scene units: [x, y (up), z (south)], centred on the
 * circuit, heights multiplied by `exaggeration`.
 */
export function scenePoints(layout: CircuitLayout, exaggeration: number): Point3[] {
  const b = bounds(layout.points);
  const s = sceneScale(b);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const lift = layout.elevation.flat ? 0 : exaggeration;
  return layout.points.map(([x, y, z]) => [(x - cx) * s, z * s * lift, -(y - cy) * s]);
}

/** Unit vector pointing left of the direction of travel at point i (in x/z). */
export function leftNormal(points: Point3[], i: number): [number, number] {
  const n = points.length;
  const a = points[(i - 1 + n) % n];
  const b = points[(i + 1) % n];
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dz) || 1;
  // Travelling along +x (east), left is north: -z in scene axes.
  return [dz / len, -dx / len];
}

/** Triangles as flat arrays, ready for a three.js BufferGeometry. */
export interface Strip {
  positions: Float32Array;
  /** RGBA per vertex, 0–1. */
  colors: Float32Array;
  indices: Uint32Array;
}

type RGBA = [number, number, number, number];

/** sRGB (as written in CSS) to the linear values three.js expects in vertex
 * colours; without this, every colour renders washed out. */
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function hexToRgba(hex: string, alpha = 1): RGBA {
  const v = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => srgbToLinear(((v >> shift) & 255) / 255);
  return [channel(16), channel(8), channel(0), alpha];
}

export const TRACK_COLORS = {
  tarmac: "#a0a0ae",
  kerbRed: "#e10600",
  kerbWhite: "#f2f2f5",
  curtain: "#e10600",
  ground: "#2f2f3b",
  chequerDark: "#14141c",
  chequerLight: "#f2f2f5",
  /** Cyan: clear of the speed colours at both ends (red and pale). */
  car: "#2ad4ff",
  /** The car's wheels, wings and cockpit. */
  carDark: "#1c1c26",
} as const;

/**
 * A band along the loop between two offsets from the centre line (left
 * positive), at the track's height plus `lift`. `color(i)` colours point i's
 * pair of vertices.
 */
function band(
  points: Point3[],
  from: number,
  to: number,
  lift: number,
  range: number[],
  color: (i: number, k: number) => RGBA,
  closed: boolean,
): Strip {
  const count = range.length;
  const positions = new Float32Array(count * 2 * 3);
  const colors = new Float32Array(count * 2 * 4);
  range.forEach((i, k) => {
    const [x, y, z] = points[i];
    const [nx, nz] = leftNormal(points, i);
    positions.set([x + nx * from, y + lift, z + nz * from], k * 6);
    positions.set([x + nx * to, y + lift, z + nz * to], k * 6 + 3);
    const c = color(i, k);
    colors.set(c, k * 8);
    colors.set(c, k * 8 + 4);
  });
  const quads = closed ? count : count - 1;
  const indices = new Uint32Array(quads * 6);
  for (let k = 0; k < quads; k++) {
    const a = k * 2;
    const b = ((k + 1) % count) * 2;
    indices.set([a, a + 1, b, a + 1, b + 1, b], k * 6);
  }
  return { positions, colors, indices };
}

export function trackWidth(): number {
  return SCENE_SIZE * TRACK_WIDTH_SHARE;
}

/** The tarmac ribbon around the whole lap, or coloured point by point (the
 * speed colours, as hex). */
export function ribbon(points: Point3[], colors?: string[]): Strip {
  const w = trackWidth() / 2;
  const all = points.map((_, i) => i);
  const tarmac = hexToRgba(TRACK_COLORS.tarmac);
  const color = colors ? (i: number) => hexToRgba(colors[i]) : () => tarmac;
  return band(points, w, -w, 0, all, color, true);
}

/** The point `fraction` of the way from point `index` to the next. */
export function pointBetween(points: Point3[], index: number, fraction: number): Point3 {
  const n = points.length;
  const a = points[((index % n) + n) % n];
  const b = points[(((index + 1) % n) + n) % n];
  return [
    a[0] + (b[0] - a[0]) * fraction,
    a[1] + (b[1] - a[1]) * fraction,
    a[2] + (b[2] - a[2]) * fraction,
  ];
}

/** Trail length behind the car, in points (~10 m each). */
export const TRAIL_POINTS = 14;

/**
 * The car's trail: a narrow band on the track from TRAIL_POINTS behind the car
 * up to it, fading out at its tail. Written into `into` (the same buffers every
 * frame, so nothing is allocated while the car drives).
 */
export function writeTrail(
  points: Point3[],
  index: number,
  fraction: number,
  into: { positions: Float32Array; colors: Float32Array },
): void {
  const w = trackWidth() * 0.32;
  const [r, g, b] = hexToRgba(TRACK_COLORS.car);
  for (let k = 0; k <= TRAIL_POINTS; k++) {
    // k = 0 at the tail, TRAIL_POINTS at the car.
    const back = TRAIL_POINTS - k;
    const p =
      back === 0
        ? pointBetween(points, index, fraction)
        : pointBetween(points, index - back + 1, 0);
    const i = (((index - back + 1) % points.length) + points.length) % points.length;
    const [nx, nz] = leftNormal(points, i);
    const lift = 0.06;
    into.positions.set([p[0] + nx * w, p[1] + lift, p[2] + nz * w], k * 6);
    into.positions.set([p[0] - nx * w, p[1] + lift, p[2] - nz * w], k * 6 + 3);
    const alpha = 0.85 * (k / TRAIL_POINTS) ** 1.5;
    into.colors.set([r, g, b, alpha], k * 8);
    into.colors.set([r, g, b, alpha], k * 8 + 4);
  }
}

/** The trail's triangles (fixed: only its positions and colours change). */
export function trailIndices(): Uint32Array {
  const indices = new Uint32Array(TRAIL_POINTS * 6);
  for (let k = 0; k < TRAIL_POINTS; k++) {
    const a = k * 2;
    const b = a + 2;
    indices.set([a, a + 1, b, a + 1, b + 1, b], k * 6);
  }
  return indices;
}

/**
 * Red-and-white kerbs at each numbered turn: a band a little wider than the
 * track, just under it, so a striped edge shows on both sides. Each stripe is
 * its own quad (no shared vertices), so the colours change sharply.
 */
export function kerbs(points: Point3[], corners: Corner[]): Strip[] {
  const n = points.length;
  const w = (trackWidth() / 2) * 1.35;
  return corners.map(({ index }) => {
    const quads = 2 * KERB_HALF_POINTS;
    const positions = new Float32Array(quads * 4 * 3);
    const colors = new Float32Array(quads * 4 * 4);
    const indices = new Uint32Array(quads * 6);
    for (let q = 0; q < quads; q++) {
      const ends = [index - KERB_HALF_POINTS + q, index - KERB_HALF_POINTS + q + 1];
      const stripe = Math.floor(q / KERB_STRIPE_POINTS) % 2;
      const c = hexToRgba(stripe === 0 ? TRACK_COLORS.kerbRed : TRACK_COLORS.kerbWhite);
      ends.forEach((raw, e) => {
        const i = ((raw % n) + n) % n;
        const [x, y, z] = points[i];
        const [nx, nz] = leftNormal(points, i);
        const v = q * 4 + e * 2;
        positions.set([x + nx * w, y - 0.02, z + nz * w], v * 3);
        positions.set([x - nx * w, y - 0.02, z - nz * w], (v + 1) * 3);
        colors.set(c, v * 4);
        colors.set(c, (v + 1) * 4);
      });
      const a = q * 4;
      indices.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], q * 6);
    }
    return { positions, colors, indices };
  });
}

/**
 * The curtain: a wall from the track down to the ground, F1 red fading out
 * towards the ground, so every climb reads at a glance. Empty when the circuit
 * is drawn flat.
 */
export function curtain(points: Point3[]): Strip {
  const n = points.length;
  const positions = new Float32Array(n * 2 * 3);
  const colors = new Float32Array(n * 2 * 4);
  points.forEach(([x, y, z], i) => {
    positions.set([x, y - 0.03, z], i * 6);
    positions.set([x, 0, z], i * 6 + 3);
    colors.set(hexToRgba(TRACK_COLORS.curtain, 0.55), i * 8);
    colors.set(hexToRgba(TRACK_COLORS.curtain, 0), i * 8 + 4);
  });
  const indices = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = ((i + 1) % n) * 2;
    indices.set([a, a + 1, b, a + 1, b + 1, b], i * 6);
  }
  return { positions, colors, indices };
}

/** The chequered start line: two rows of squares across the track at point 0. */
export function startLine(points: Point3[], squares = 8): Strip {
  const w = trackWidth() / 2;
  const [x, y, z] = points[0];
  const [nx, nz] = leftNormal(points, 0);
  const [tx, tz] = [-nz, nx]; // direction of travel
  const size = (2 * w) / squares;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < squares; col++) {
      const across0 = w - col * size;
      const across1 = across0 - size;
      const along0 = (row - 1) * size;
      const along1 = along0 + size;
      const base = positions.length / 3;
      for (const [a, b] of [
        [across0, along0],
        [across1, along0],
        [across0, along1],
        [across1, along1],
      ]) {
        positions.push(x + nx * a + tx * b, y + 0.02, z + nz * a + tz * b);
        const dark = (row + col) % 2 === 0;
        colors.push(
          ...hexToRgba(dark ? TRACK_COLORS.chequerDark : TRACK_COLORS.chequerLight),
        );
      }
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  return {
    positions: new Float32Array(positions),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
  };
}

/** How far above its apex a turn's label floats, in track widths: high
 * enough that the animated car (F11.2) passes under it, not behind it. */
export const LABEL_LIFT = 3.2;

/** Where each numbered turn's label sits: above its apex. */
export function cornerAnchors(points: Point3[], corners: Corner[]): Point3[] {
  return corners.map(({ index }) => {
    const [x, y, z] = points[index];
    return [x, y + trackWidth() * LABEL_LIFT, z];
  });
}

// --- 2D (the fallback, and the view while the 3D one loads) -------------------------

export interface PlanView {
  viewBox: string;
  path: string;
  start: { x: number; y: number; angle: number };
  corners: { number: number; x: number; y: number }[];
}

/** A top-down view, north up, in scene units with a margin for the labels. */
export function planView(layout: CircuitLayout): PlanView {
  const pts = scenePoints(layout, 0);
  const margin = 6;
  const half = SCENE_SIZE / 2 + margin;
  const fmt = (v: number) => (Math.round(v * 10) / 10).toString();
  const path =
    pts.map(([x, , z], i) => `${i === 0 ? "M" : "L"}${fmt(x)} ${fmt(z)}`).join(" ") +
    " Z";
  const [sx, , sz] = pts[0];
  const [nx, nz] = leftNormal(pts, 0);
  const angle = (Math.atan2(nz, nx) * 180) / Math.PI;
  return {
    viewBox: `${-half} ${-half} ${2 * half} ${2 * half}`,
    path,
    start: { x: sx, y: sz, angle },
    corners: layout.corners.map(({ number, index }) => ({
      number,
      x: pts[index][0],
      y: pts[index][2],
    })),
  };
}

/** The plan's points (scene x, and z downwards as SVG draws it). */
export function planPoints(layout: CircuitLayout): [number, number][] {
  return scenePoints(layout, 0).map(([x, , z]) => [x, z]);
}

/** One SVG line per step, for drawing the plan in the speed colours. */
export function planSegments(
  layout: CircuitLayout,
): { x1: number; y1: number; x2: number; y2: number }[] {
  const pts = planPoints(layout);
  const n = pts.length;
  return pts.map(([x1, y1], i) => {
    const [x2, y2] = pts[(i + 1) % n];
    return { x1, y1, x2, y2 };
  });
}

export function lengthKm(layout: CircuitLayout): string {
  return (layout.length_m / 1000).toFixed(3);
}

/** A sentence describing the circuit, for screen readers. */
export function describeLayout(name: string, layout: CircuitLayout): string {
  const height = climb(layout);
  const elevation = layout.elevation.flat
    ? "drawn flat"
    : `${Math.round(height)} metres from its lowest to its highest point`;
  return (
    `Map of ${name}: ${lengthKm(layout)} km, ${layout.turns} turns, ` +
    `run ${layout.direction}, ${elevation}.`
  );
}
