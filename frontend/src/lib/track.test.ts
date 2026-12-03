import { describe, expect, it } from "vitest";

import {
  SCENE_SIZE,
  TRACK_COLORS,
  TRAIL_POINTS,
  bounds,
  climb,
  cornerAnchors,
  curtain,
  describeLayout,
  hexToRgba,
  isCircuitLayout,
  kerbs,
  leftNormal,
  lengthKm,
  planPoints,
  planSegments,
  planView,
  pointBetween,
  ribbon,
  scenePoints,
  startLine,
  trackWidth,
  trailIndices,
  writeTrail,
  type Point3,
} from "./track";
import { lappedLayout, rectangleLayout } from "@/test/track";

describe("isCircuitLayout", () => {
  it("accepts a layout, with or without its modelled lap", () => {
    expect(isCircuitLayout(rectangleLayout())).toBe(true);
    expect(isCircuitLayout(lappedLayout())).toBe(true);
  });

  it.each([
    ["null", null],
    ["a string", "spa"],
    ["no points", { ...rectangleLayout(), points: [] }],
    [
      "a bad point",
      {
        ...rectangleLayout(),
        points: [
          [0, 0],
          [1, 1, 1],
          [2, 2, 2],
        ],
      },
    ],
    [
      "a non-number",
      {
        ...rectangleLayout(),
        points: [
          [0, 0, "1"],
          [1, 1, 1],
          [2, 2, 2],
        ],
      },
    ],
    ["a bad direction", { ...rectangleLayout(), direction: "sideways" }],
    [
      "a corner beyond the points",
      { ...rectangleLayout(), corners: [{ number: 1, index: 999 }] },
    ],
    ["no elevation", { ...rectangleLayout(), elevation: null }],
    [
      "a lap with a speed missing",
      lappedLayout({
        lap: {
          lap_time_ms: 1000,
          speeds_kph: rectangleLayout()
            .points.slice(1)
            .map(() => 200),
        },
      }),
    ],
    ["a lap that isn't one", { ...rectangleLayout(), lap: "fast" }],
  ])("rejects %s", (_label, value) => {
    expect(isCircuitLayout(value)).toBe(false);
  });
});

describe("scene geometry", () => {
  it("fits the longest side to the scene and centres it", () => {
    const pts = scenePoints(rectangleLayout(), 1);
    const b = bounds(pts.map(([x, , z]) => [x, -z, 0] as Point3));
    expect(b.maxX - b.minX).toBeCloseTo(SCENE_SIZE);
    expect(b.minX).toBeCloseTo(-SCENE_SIZE / 2);
    expect(b.maxY - b.minY).toBeCloseTo(SCENE_SIZE / 2);
  });

  it("puts north away from the camera (negative z) and heights up", () => {
    const layout = rectangleLayout();
    const pts = scenePoints(layout, 1);
    const north = pts[40]; // on the north side, raised 20 m
    expect(north[2]).toBeLessThan(0);
    expect(north[1]).toBeCloseTo(20 * (SCENE_SIZE / 400));
    expect(scenePoints(layout, 3)[40][1]).toBeCloseTo(3 * north[1]);
  });

  it("draws a flat circuit flat, whatever the exaggeration", () => {
    const flat = rectangleLayout({
      elevation: { flat: true, min_m: null, max_m: null },
    });
    expect(scenePoints(flat, 3).every(([, y]) => y === 0)).toBe(true);
    expect(climb(flat)).toBe(0);
    expect(climb(rectangleLayout())).toBe(20);
  });

  it("finds the left of the direction of travel", () => {
    // Heading east along the south side: left is north (negative z).
    const pts = scenePoints(rectangleLayout(), 1);
    const [nx, nz] = leftNormal(pts, 5);
    expect(nx).toBeCloseTo(0);
    expect(nz).toBeCloseTo(-1);
  });

  it("builds a closed ribbon of the track's width", () => {
    const pts = scenePoints(rectangleLayout(), 1);
    const strip = ribbon(pts);
    expect(strip.positions.length).toBe(pts.length * 2 * 3);
    expect(strip.indices.length).toBe(pts.length * 6); // closed: one quad per point
    const [x0, , z0, x1, , z1] = strip.positions;
    expect(Math.hypot(x1 - x0, z1 - z0)).toBeCloseTo(trackWidth());
    expect(Math.max(...strip.indices)).toBe(pts.length * 2 - 1);
  });

  it("stripes the kerbs red and white with hard edges", () => {
    const pts = scenePoints(rectangleLayout(), 1);
    const strips = kerbs(pts, rectangleLayout().corners);
    expect(strips).toHaveLength(4);
    const k = strips[0];
    const red = hexToRgba("#e10600");
    const white = hexToRgba("#f2f2f5");
    // Quad 0's four vertices are red, quad 1's white: no shared vertex blends them.
    // Stored as 32-bit floats.
    expect(k.colors.slice(0, 4)).toEqual(Float32Array.from(red));
    expect(k.colors.slice(12, 16)).toEqual(Float32Array.from(red));
    expect(k.colors.slice(16, 20)).toEqual(Float32Array.from(white));
  });

  it("fades the curtain from the track to the ground", () => {
    const pts = scenePoints(rectangleLayout(), 3);
    const c = curtain(pts);
    expect(c.positions[1 * 3 + 1]).toBe(0); // bottom vertex on the ground
    expect(c.colors[3]).toBeGreaterThan(0); // top: visible
    expect(c.colors[7]).toBe(0); // bottom: transparent
  });

  it("lays the chequered start line across the track at the first point", () => {
    const pts = scenePoints(rectangleLayout(), 1);
    const s = startLine(pts, 8);
    expect(s.indices.length).toBe(2 * 8 * 6);
    const xs = Array.from(s.positions).filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeGreaterThan(pts[0][0] - trackWidth());
  });

  it("anchors each turn's label above its apex", () => {
    const pts = scenePoints(rectangleLayout(), 1);
    const [first] = cornerAnchors(pts, rectangleLayout().corners);
    expect(first[0]).toBeCloseTo(pts[20][0]);
    expect(first[1]).toBeGreaterThan(pts[20][1]);
  });

  it("converts colours to linear for three.js", () => {
    expect(hexToRgba("#ffffff")).toEqual([1, 1, 1, 1]);
    expect(hexToRgba("#000000", 0.5)).toEqual([0, 0, 0, 0.5]);
    // sRGB mid-grey is ~0.21 linear, not 0.5.
    expect(hexToRgba("#808080")[0]).toBeCloseTo(0.216, 2);
  });
});

describe("plan view", () => {
  it("draws the loop north up with the turns", () => {
    const plan = planView(rectangleLayout());
    expect(plan.path.startsWith("M")).toBe(true);
    expect(plan.path.endsWith(" Z")).toBe(true);
    expect(plan.corners.map((c) => c.number)).toEqual([1, 2, 3, 4]);
    // Turn 2 (north-east corner) is up (negative y) and right.
    expect(plan.corners[1].y).toBeLessThan(0);
    expect(plan.corners[1].x).toBeGreaterThan(0);
    expect(plan.viewBox).toBe("-56 -56 112 112");
  });
});

describe("text", () => {
  it("describes the circuit for screen readers", () => {
    expect(lengthKm(rectangleLayout())).toBe("1.200");
    expect(describeLayout("Test Ring", rectangleLayout())).toBe(
      "Map of Test Ring: 1.200 km, 4 turns, run anticlockwise, " +
        "20 metres from its lowest to its highest point.",
    );
    const flat = rectangleLayout({ elevation: { flat: true, min_m: null, max_m: null } });
    expect(describeLayout("Test Ring", flat)).toContain("drawn flat");
  });
});

describe("the animated lap's geometry", () => {
  const f32 = (values: number[]) => Array.from(new Float32Array(values));
  const pts = scenePoints(rectangleLayout(), 1);

  it("colours the ribbon point by point", () => {
    const colours = pts.map((_, i) => (i < 60 ? "#e10600" : "#fff4d6"));
    const strip = ribbon(pts, colours);
    // Each point has two vertices of 4 channels.
    expect(Array.from(strip.colors.slice(0, 4))).toEqual(f32(hexToRgba("#e10600")));
    expect(Array.from(strip.colors.slice(60 * 8, 60 * 8 + 4))).toEqual(
      f32(hexToRgba("#fff4d6")),
    );
    // Without colours: tarmac.
    expect(Array.from(ribbon(pts).colors.slice(0, 4))).toEqual(
      f32(hexToRgba(TRACK_COLORS.tarmac)),
    );
  });

  it("finds a point between two, wrapping round the lap", () => {
    const [ax, , az] = pts[10];
    const [bx, , bz] = pts[11];
    const [x, , z] = pointBetween(pts, 10, 0.5);
    expect(x).toBeCloseTo((ax + bx) / 2);
    expect(z).toBeCloseTo((az + bz) / 2);
    expect(pointBetween(pts, pts.length - 1, 1)).toEqual(pts[0]);
    expect(pointBetween(pts, -1, 0)).toEqual(pts[pts.length - 1]);
  });

  it("writes a trail that ends at the car and fades towards its tail", () => {
    const into = {
      positions: new Float32Array((TRAIL_POINTS + 1) * 6),
      colors: new Float32Array((TRAIL_POINTS + 1) * 8),
    };
    writeTrail(pts, 5, 0.5, into); // crosses the line: starts last lap
    const head = pointBetween(pts, 5, 0.5);
    const headMid = [0, 2].map(
      (k) =>
        (into.positions[TRAIL_POINTS * 6 + k] +
          into.positions[TRAIL_POINTS * 6 + 3 + k]) /
        2,
    );
    expect(headMid[0]).toBeCloseTo(head[0], 4);
    expect(headMid[1]).toBeCloseTo(head[2], 4);
    expect(into.colors[3]).toBe(0); // the tail is transparent
    expect(into.colors[TRAIL_POINTS * 8 + 3]).toBeCloseTo(0.85);
    expect(trailIndices()).toHaveLength(TRAIL_POINTS * 6);
  });

  it("gives the plan one segment per step, closing the lap", () => {
    const layout = rectangleLayout();
    const plan = planPoints(layout);
    const segments = planSegments(layout);
    expect(segments).toHaveLength(plan.length);
    expect(segments.at(-1)).toEqual({
      x1: plan.at(-1)![0],
      y1: plan.at(-1)![1],
      x2: plan[0][0],
      y2: plan[0][1],
    });
  });
});
