import { describe, expect, it } from "vitest";

import { rectangleLap, rectangleLayout } from "@/test/track";

import {
  AT_TURN_POINTS,
  SPEED_STOPS,
  describeTurn,
  formatLapClock,
  isLap,
  lapPosition,
  lapTimeline,
  speedColor,
  speedRange,
  tracePath,
  turnAt,
} from "./lap";

const layout = rectangleLayout();
const n = layout.points.length; // 120 points, 10 m apart

describe("isLap", () => {
  it("accepts a speed for every point", () => {
    expect(isLap(rectangleLap(), n)).toBe(true);
  });

  it.each([
    ["nothing", null],
    ["one speed short", { lap_time_ms: 1000, speeds_kph: Array(n - 1).fill(200) }],
    ["a stop", { lap_time_ms: 1000, speeds_kph: [0, ...Array(n - 1).fill(200)] }],
    [
      "an impossible speed",
      { lap_time_ms: 1000, speeds_kph: [900, ...Array(n - 1).fill(200)] },
    ],
    ["no lap time", { lap_time_ms: 0, speeds_kph: Array(n).fill(200) }],
    ["a string", { lap_time_ms: 1000, speeds_kph: ["200", ...Array(n - 1).fill(200)] }],
  ])("rejects %s", (_, lap) => {
    expect(isLap(lap, n)).toBe(false);
  });
});

describe("lapTimeline", () => {
  it("at a constant speed, every step takes the same time", () => {
    // 1,200 m at 216 km/h (60 m/s): 20 s, 10 m (1/6 s) a step.
    const t = lapTimeline({ lap_time_ms: 20_000, speeds_kph: Array(n).fill(216) }, 1200);
    expect(t.totalMs).toBeCloseTo(20_000, 6);
    expect(t.times).toHaveLength(n + 1);
    expect(t.times[1]).toBeCloseTo(1000 / 6, 6);
    expect(t.stepM).toBe(10);
  });

  it("matches the modelled lap time (the same sum as the generator)", () => {
    const lap = rectangleLap();
    expect(lapTimeline(lap, layout.length_m).totalMs).toBeCloseTo(lap.lap_time_ms, -1);
  });

  it("spends longer on a slow step", () => {
    const { times } = lapTimeline(rectangleLap(), layout.length_m);
    const step = (i: number) => times[i + 1] - times[i];
    expect(step(20)).toBeGreaterThan(step(10) * 2); // the corner vs the straight
  });
});

describe("lapPosition", () => {
  const timeline = lapTimeline(
    { lap_time_ms: 20_000, speeds_kph: Array(n).fill(216) },
    1200,
  );

  it("is on the line at the start", () => {
    expect(lapPosition(timeline, 0)).toMatchObject({
      index: 0,
      fraction: 0,
      distanceM: 0,
      speedKph: 216,
    });
  });

  it("finds the point passed and how far on", () => {
    const at = lapPosition(timeline, 5_000 + 1000 / 12); // a quarter, plus half a step
    expect(at.index).toBe(30);
    expect(at.fraction).toBeCloseTo(0.5, 6);
    expect(at.distanceM).toBeCloseTo(305, 6);
  });

  it("starts again after a lap", () => {
    const at = lapPosition(timeline, 25_050);
    expect(at.index).toBe(30);
    expect(at.timeMs).toBeCloseTo(5_050, 6);
  });

  it("interpolates the speed between points", () => {
    const t = lapTimeline(rectangleLap(), layout.length_m);
    // Point 17 is the last at 250 km/h before turn 1's slow zone (18–22).
    const mid = (t.times[17] + t.times[18]) / 2;
    const speed = lapPosition(t, mid).speedKph;
    expect(speed).toBeGreaterThan(100);
    expect(speed).toBeLessThan(250);
  });
});

describe("turnAt", () => {
  const { corners } = layout; // apexes at 20, 40, 80, 100

  it("names the turn the car is at", () => {
    expect(turnAt(corners, n, 20)).toEqual({ at: 1 });
    expect(turnAt(corners, n, 20 + AT_TURN_POINTS)).toEqual({ at: 1 });
    expect(turnAt(corners, n, 98)).toEqual({ at: 4 });
  });

  it("names the next turn between them", () => {
    expect(turnAt(corners, n, 5)).toEqual({ next: 1 });
    expect(turnAt(corners, n, 60)).toEqual({ next: 3 });
  });

  it("heads for the line after the last turn", () => {
    expect(turnAt(corners, n, 110)).toEqual({ next: null });
  });

  it("reads as text", () => {
    expect(describeTurn({ at: 6 })).toBe("Turn 6");
    expect(describeTurn({ next: 7 })).toBe("Next: Turn 7");
    expect(describeTurn({ next: null })).toBe("To the line");
  });
});

describe("speed colours", () => {
  it("runs from the first stop (slowest) to the last (fastest)", () => {
    expect(speedColor(80, 80, 330)).toBe(SPEED_STOPS[0]);
    expect(speedColor(330, 80, 330)).toBe(SPEED_STOPS[SPEED_STOPS.length - 1]);
    expect(speedColor(10, 80, 330)).toBe(SPEED_STOPS[0]); // clamped
  });

  it("blends between stops", () => {
    const mid = speedColor(120, 100, 400); // a fifth: between stops 0 and 1
    expect(mid).toMatch(/^#[0-9a-f]{6}$/);
    expect(mid).not.toBe(SPEED_STOPS[0]);
    expect(mid).not.toBe(SPEED_STOPS[1]);
  });

  it("is the fastest colour when every speed is the same", () => {
    expect(speedColor(200, 200, 200)).toBe(SPEED_STOPS[SPEED_STOPS.length - 1]);
  });

  it("finds the lap's range and its slowest point", () => {
    expect(speedRange(rectangleLap())).toEqual({ min: 100, max: 250, slowest: 18 });
  });
});

describe("text and paths", () => {
  it("formats the lap clock to a tenth", () => {
    expect(formatLapClock(0)).toBe("0:00.0");
    expect(formatLapClock(85_755)).toBe("1:25.7");
    expect(formatLapClock(9_999)).toBe("0:09.9");
  });

  it("draws the speed trace from the line back to the line", () => {
    const path = tracePath(
      { lap_time_ms: 1, speeds_kph: [100, 200, 300, 200] },
      400,
      100,
      300,
    );
    expect(path).toBe("M0 66.7 L100 33.3 L200 0 L300 33.3 L400 66.7");
  });
});
