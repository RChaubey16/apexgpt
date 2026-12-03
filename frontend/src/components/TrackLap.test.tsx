import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lapTimeline } from "@/lib/lap";
import { lappedLayout, rectangleLap, rectangleLayout } from "@/test/track";

import { SpeedTrace } from "./SpeedTrace";
import { TrackView, resetWebglCheck } from "./TrackView";
import { MAX_FRAME_MS } from "./useLapClock";

// The WebGL scene can't run in jsdom: stand in for it, recording its props.
const track3d = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("next/dynamic", () => ({
  default: () =>
    function Track3DStub(props: Record<string, unknown>) {
      track3d.props.push(props);
      return <div data-testid="track-3d" />;
    },
}));

// Animation frames on demand: `frame(ms)` runs the waiting callbacks `ms` later.
let waiting = new Map<number, FrameRequestCallback>();
let nextId = 1;
let now = 0;

function frame(ms: number) {
  act(() => {
    now += ms;
    const run = [...waiting.values()];
    waiting = new Map();
    run.forEach((cb) => cb(now));
  });
}

/** `ms` of real time, in 50 ms frames (the first frame only starts the clock). */
function play(ms: number) {
  for (let t = 0; t < ms; t += 50) frame(50);
}

function mockWebgl(available: boolean) {
  resetWebglCheck();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => (available ? ({} as RenderingContext) : null) as never,
  );
}

beforeEach(() => {
  track3d.props = [];
  waiting = new Map();
  now = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = nextId++;
    waiting.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => waiting.delete(id));
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetWebglCheck();
});

const RECORD = { time_ms: 85_637, driver: "Kevin Magnussen", season: 2024 };
const readout = () => screen.getByTestId("lap-readout");
const playButton = () => screen.getByRole("button", { name: /Play|Pause/ });

describe("TrackView's animated lap (2D)", () => {
  beforeEach(() => mockWebgl(false));

  it("isn't offered for a layout without its modelled lap", () => {
    render(<TrackView layout={rectangleLayout()} name="Test Ring" />);
    expect(screen.queryByTestId("lap-panel")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Speed colours" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("car-2d")).not.toBeInTheDocument();
  });

  it("waits on the line until Play, with the modelled lap beside the record", () => {
    const layout = lappedLayout();
    render(<TrackView layout={layout} name="Test Ring" record={RECORD} />);

    expect(playButton()).toHaveTextContent("Play lap");
    expect(readout()).toHaveTextContent("250km/h");
    expect(readout()).toHaveTextContent("Lap0:00.0");
    expect(readout()).toHaveTextContent("Next: Turn 1");
    expect(screen.getByTestId("car-2d")).toBeInTheDocument();
    expect(waiting.size).toBe(0); // no frames until Play

    const times = screen.getByTestId("lap-times");
    const modelled = rectangleLap().lap_time_ms;
    expect(times).toHaveTextContent(
      `Modelled lap 0:${(modelled / 1000).toFixed(3).padStart(6, "0")}`,
    );
    expect(times).toHaveTextContent("Record 1:25.637 (Kevin Magnussen, 2024)");
    expect(times).toHaveTextContent("modelled from the track's shape, not measured");
    expect(
      screen.getByRole("img", {
        name: /Modelled speed around Test Ring: up to 250 km\/h, slowest 100 km\/h at Turn 1/,
      }),
    ).toBeInTheDocument();
  });

  it("leaves the record out when there's none", () => {
    render(<TrackView layout={lappedLayout()} name="Test Ring" />);
    expect(screen.getByTestId("lap-times")).not.toHaveTextContent("Record");
  });

  it("drives at ×4, pauses, and plays in real time", async () => {
    const user = userEvent.setup();
    render(<TrackView layout={lappedLayout()} name="Test Ring" />);
    const car = () => screen.getByTestId("car-2d").querySelector("circle")!;
    const start = car().getAttribute("cx");

    await user.click(playButton());
    expect(playButton()).toHaveTextContent("Pause");
    play(1000); // 1 s of real time: 4 s of the lap (less the first frame)
    expect(readout()).toHaveTextContent("Lap0:03.8");
    expect(car().getAttribute("cx")).not.toBe(start);

    await user.click(playButton());
    expect(playButton()).toHaveTextContent("Play");
    play(1000);
    expect(readout()).toHaveTextContent("Lap0:03.8");

    const realTime = screen.getByRole("button", { name: "Real time" });
    await user.click(realTime);
    expect(realTime).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "×4" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await user.click(playButton());
    play(1000);
    expect(readout()).toHaveTextContent("Lap0:04.7");
  });

  it("never jumps after a long frame (a background tab)", async () => {
    const user = userEvent.setup();
    render(<TrackView layout={lappedLayout()} name="Test Ring" />);
    await user.click(playButton());
    frame(16);
    frame(60_000);
    expect(readout()).toHaveTextContent(
      `Lap0:00.${Math.floor((MAX_FRAME_MS * 4) / 100)}`,
    );
  });

  it("names the turn the car reaches and slows for it", async () => {
    const user = userEvent.setup();
    const layout = lappedLayout();
    render(<TrackView layout={layout} name="Test Ring" />);
    // Turn 1's apex is point 20: play until just past it, in real time.
    await user.click(screen.getByRole("button", { name: "Real time" }));
    await user.click(playButton());
    const timeline = lapTimeline(layout.lap!, layout.length_m);
    play(timeline.times[20] + 100);
    expect(readout()).toHaveTextContent("Turn 1");
    expect(readout()).toHaveTextContent("100km/h");
  });

  it("colours the plan by speed, with a scale, and switches it off", async () => {
    const user = userEvent.setup();
    render(<TrackView layout={lappedLayout()} name="Test Ring" />);
    const toggle = screen.getByRole("button", { name: "Speed colours" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("speed-colours").querySelectorAll("line")).toHaveLength(
      120,
    );
    expect(screen.getByTestId("speed-legend")).toHaveTextContent("100250 km/h");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("speed-colours")).not.toBeInTheDocument();
    expect(screen.queryByTestId("speed-legend")).not.toBeInTheDocument();
  });
});

describe("TrackView's animated lap (3D)", () => {
  beforeEach(() => mockWebgl(true));

  it("hands the scene the car, the speed colours and whether it's driving", async () => {
    const user = userEvent.setup();
    const layout = lappedLayout();
    render(<TrackView layout={layout} name="Test Ring" />);
    let props = track3d.props.at(-1)!;
    expect(props.driving).toBe(false);
    expect(props.speedColors).toHaveLength(120);
    const car = props.car as {
      timeline: { totalMs: number };
      timeRef: { current: number };
    };
    expect(car.timeline.totalMs).toBeCloseTo(layout.lap!.lap_time_ms, -1);

    await user.click(playButton());
    play(500);
    props = track3d.props.at(-1)!;
    expect(props.driving).toBe(true);
    expect(car.timeRef.current).toBeGreaterThan(1000);
    expect(props.autoRotate).toBe(true); // the scene pauses its own turn

    await user.click(screen.getByRole("button", { name: "Speed colours" }));
    expect(track3d.props.at(-1)!.speedColors).toBeNull();
  });

  it("keeps the scene's props the same objects frame to frame (it's memoised)", async () => {
    const user = userEvent.setup();
    render(<TrackView layout={lappedLayout()} name="Test Ring" />);
    await user.click(playButton());
    play(100);
    const before = track3d.props.at(-1)!;
    play(1000);
    const after = track3d.props.at(-1)!;
    expect(after).not.toBe(before); // the page did re-render (its readout)...
    for (const key of Object.keys(before)) {
      expect(after[key], key).toBe(before[key]); // ...but nothing the scene sees changed
    }
  });
});

describe("SpeedTrace", () => {
  const layout = lappedLayout();
  const lap = layout.lap!;

  function trace(index = 60) {
    return render(
      <SpeedTrace
        lap={lap}
        lengthM={layout.length_m}
        corners={layout.corners}
        car={{ index, fraction: 0, speedKph: 100 }}
        summary="Modelled speed around Test Ring"
      />,
    );
  }

  it("marks where the car is", () => {
    trace(60);
    const marker = screen.getByTestId("trace-car");
    expect(marker.style.left).toBe("50%");
    expect(marker.style.top).toBe("60%"); // 100 of 250 km/h
    expect(screen.getByTestId("trace-readout")).toHaveTextContent(
      "0–250 km/h over 1.20 km",
    );
  });

  it("reads out the speed under the pointer", () => {
    trace();
    const plot = screen.getByRole("img", { name: "Modelled speed around Test Ring" });
    vi.spyOn(plot, "getBoundingClientRect").mockReturnValue({
      left: 0,
      width: 600,
    } as DOMRect);
    fireEvent.pointerMove(plot, { clientX: 100 }); // a sixth: point 20, turn 1
    expect(screen.getByTestId("trace-readout")).toHaveTextContent(
      "0.20 km · 100 km/h · Turn 1",
    );
    expect(within(plot).getByTestId("trace-crosshair").style.left).toMatch(/^16\.66/);

    fireEvent.pointerLeave(plot);
    expect(screen.queryByTestId("trace-crosshair")).not.toBeInTheDocument();
  });
});
