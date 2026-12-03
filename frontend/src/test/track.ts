/** Test fixture for the track views (F9.3). */

import { lapTimeline, type Lap } from "@/lib/lap";
import type { CircuitLayout, Point3 } from "@/lib/track";

/** A 400 m × 200 m rectangle driven anticlockwise from the middle of the south
 * side, 10 m a point, climbing 20 m along the north side. */
export function rectangleLayout(overrides: Partial<CircuitLayout> = {}): CircuitLayout {
  const points: Point3[] = [];
  const push = (x: number, y: number) => points.push([x, y, y > 99 ? 20 : 0]);
  for (let x = 0; x < 200; x += 10) push(x, -100);
  for (let y = -100; y < 100; y += 10) push(200, y);
  for (let x = 200; x > -200; x -= 10) push(x, 100);
  for (let y = 100; y > -100; y -= 10) push(-200, y);
  for (let x = -200; x < 0; x += 10) push(x, -100);
  return {
    circuit_id: "test_ring",
    length_m: 1200,
    turns: 4,
    direction: "anticlockwise",
    step_m: 10,
    points,
    corners: [
      { number: 1, index: 20 },
      { number: 2, index: 40 },
      { number: 3, index: 80 },
      { number: 4, index: 100 },
    ],
    elevation: { flat: false, min_m: 5, max_m: 25 },
    ...overrides,
  };
}

/** A modelled lap for `rectangleLayout`: 100 km/h within 2 points of each of
 * its four corners, 250 km/h elsewhere. */
export function rectangleLap(): Lap {
  const layout = rectangleLayout();
  const n = layout.points.length;
  const near = (i: number) =>
    layout.corners.some(
      (c) => Math.min(Math.abs(c.index - i), n - Math.abs(c.index - i)) <= 2,
    );
  const speeds_kph = layout.points.map((_, i) => (near(i) ? 100 : 250));
  const lap = { lap_time_ms: 1, speeds_kph };
  return { ...lap, lap_time_ms: Math.round(lapTimeline(lap, layout.length_m).totalMs) };
}

/** `rectangleLayout` with its modelled lap. */
export function lappedLayout(overrides: Partial<CircuitLayout> = {}): CircuitLayout {
  return rectangleLayout({ lap: rectangleLap(), ...overrides });
}
