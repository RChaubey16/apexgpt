import { describe, expect, it } from "vitest";

import {
  CAR_LENGTH_IN_TRACK_WIDTHS,
  CAR_PARTS,
  carLength,
  carScale,
  lookAhead,
} from "./car";
import { trackWidth, type Point3 } from "./track";

describe("the stylised car", () => {
  it("is about the size of an F1 car", () => {
    expect(carLength()).toBeGreaterThan(5);
    expect(carLength()).toBeLessThan(6);
    const width = Math.max(
      ...CAR_PARTS.map((p) =>
        p.kind === "box"
          ? Math.abs(p.at[0]) + p.size[0] / 2
          : Math.abs(p.at[0]) + p.width / 2,
      ),
    );
    expect(width * 2).toBeLessThanOrEqual(2.1);
  });

  it("sits on its floor, with four wheels and its nose forwards", () => {
    for (const p of CAR_PARTS) {
      const half = p.kind === "box" ? p.size[1] / 2 : p.radius;
      expect(p.at[1] - half).toBeGreaterThanOrEqual(-1e-9);
    }
    const wheels = CAR_PARTS.filter((p) => p.kind === "wheel");
    expect(wheels).toHaveLength(4);
    const frontWing = CAR_PARTS.reduce((a, b) => (b.at[2] > a.at[2] ? b : a));
    expect(frontWing.at[2]).toBeGreaterThan(2); // the front wing leads
  });

  it("is mirror-symmetric", () => {
    const key = (x: number, p: (typeof CAR_PARTS)[number]) =>
      `${p.kind}:${x.toFixed(3)}:${p.at[1]}:${p.at[2]}`;
    const keys = new Set(CAR_PARTS.map((p) => key(p.at[0], p)));
    for (const p of CAR_PARTS) expect(keys.has(key(-p.at[0], p))).toBe(true);
  });

  it("is drawn a set number of track widths long", () => {
    expect(carScale() * carLength()).toBeCloseTo(
      trackWidth() * CAR_LENGTH_IN_TRACK_WIDTHS,
      9,
    );
  });
});

describe("lookAhead", () => {
  const square: Point3[] = [
    [0, 0, 0],
    [10, 0, 0],
    [10, 2, 10],
    [0, 0, 10],
  ];

  it("looks one point further on than the car", () => {
    expect(lookAhead(square, 0, 0)).toEqual([10, 0, 0]);
    expect(lookAhead(square, 0, 0.5)).toEqual([10, 1, 5]);
  });

  it("wraps past the line", () => {
    expect(lookAhead(square, 3, 0)).toEqual([0, 0, 0]);
    expect(lookAhead(square, 2, 0.5)).toEqual([0, 0, 5]);
  });
});
