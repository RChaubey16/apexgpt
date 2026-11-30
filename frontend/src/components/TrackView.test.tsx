import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { rectangleLayout } from "@/test/track";

import { TrackView, resetWebglCheck, webglAvailable } from "./TrackView";

// The WebGL scene can't run in jsdom: stand in for it, recording its props.
const track3d = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("next/dynamic", () => ({
  default: () =>
    function Track3DStub(props: Record<string, unknown>) {
      track3d.props.push(props);
      return (
        <div data-testid="track-3d" data-labels={String(props.showLabels)}>
          <button type="button" onClick={() => (props.onContextLost as () => void)()}>
            lose context
          </button>
        </div>
      );
    },
}));

function mockWebgl(available: boolean) {
  resetWebglCheck();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => (available ? ({} as RenderingContext) : null) as never,
  );
}

function mockReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: reduce,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
}

beforeEach(() => {
  track3d.props = [];
  mockReducedMotion(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetWebglCheck();
});

describe("TrackView without WebGL", () => {
  beforeEach(() => mockWebgl(false));

  it("draws the 2D plan with a description for screen readers", () => {
    render(<TrackView layout={rectangleLayout()} name="Test Ring" />);
    const view = screen.getByRole("img", {
      name: /Map of Test Ring: 1\.200 km, 4 turns, run anticlockwise/,
    });
    expect(view).toHaveAttribute("data-mode", "2d");
    expect(screen.getByTestId("track-2d")).toBeInTheDocument();
    expect(screen.queryByTestId("track-3d")).not.toBeInTheDocument();
    expect(screen.getByText("Seen from above, north up.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset view" })).not.toBeInTheDocument();
  });

  it("switches turn numbers off and on", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <TrackView layout={rectangleLayout()} name="Test Ring" />,
    );
    const toggle = screen.getByRole("button", { name: "Turn numbers" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelectorAll("svg text")).toHaveLength(4);
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelectorAll("svg text")).toHaveLength(0);
  });

  it("can start with turn numbers off", () => {
    render(<TrackView layout={rectangleLayout()} name="Test Ring" showLabels={false} />);
    expect(screen.getByRole("button", { name: "Turn numbers" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("says when a circuit is drawn flat", () => {
    const flat = rectangleLayout({ elevation: { flat: true, min_m: null, max_m: null } });
    render(<TrackView layout={flat} name="Test Ring" />);
    expect(
      screen.getByText(/Drawn flat: no reliable height data here\./),
    ).toBeInTheDocument();
  });
});

describe("TrackView with WebGL", () => {
  beforeEach(() => mockWebgl(true));

  it("shows the 3D view with heights x3 and a slow turn", () => {
    render(<TrackView layout={rectangleLayout()} name="Test Ring" />);
    expect(screen.getByTestId("track-view")).toHaveAttribute("data-mode", "3d");
    expect(screen.getByTestId("track-3d")).toBeInTheDocument();
    expect(
      screen.getByText("Drag to turn the track, scroll or pinch to zoom. Heights ×3."),
    ).toBeInTheDocument();
    const props = track3d.props.at(-1)!;
    expect(props).toMatchObject({
      exaggeration: 3,
      view: "three-quarter",
      autoRotate: true,
    });
  });

  it("doesn't turn by itself when reduced motion is asked for", () => {
    mockReducedMotion(true);
    render(<TrackView layout={rectangleLayout()} name="Test Ring" />);
    expect(track3d.props.at(-1)).toMatchObject({ autoRotate: false });
  });

  it("resets the view and passes the turn numbers switch on", async () => {
    const user = userEvent.setup();
    render(<TrackView layout={rectangleLayout()} name="Test Ring" />);
    const before = track3d.props.at(-1)!.resetKey as number;
    await user.click(screen.getByRole("button", { name: "Reset view" }));
    expect(track3d.props.at(-1)!.resetKey).toBe(before + 1);
    await user.click(screen.getByRole("button", { name: "Turn numbers" }));
    expect(screen.getByTestId("track-3d")).toHaveAttribute("data-labels", "false");
  });

  it("drops back to the 2D plan when the WebGL context is lost", async () => {
    const user = userEvent.setup();
    render(<TrackView layout={rectangleLayout()} name="Test Ring" />);
    await user.click(screen.getByRole("button", { name: "lose context" }));
    expect(screen.getByTestId("track-view")).toHaveAttribute("data-mode", "2d");
  });

  it("can be forced to 2D", () => {
    render(<TrackView layout={rectangleLayout()} name="Test Ring" mode="2d" />);
    expect(screen.getByTestId("track-view")).toHaveAttribute("data-mode", "2d");
  });

  it("checks WebGL once and remembers it", () => {
    const spy = HTMLCanvasElement.prototype.getContext as unknown as ReturnType<
      typeof vi.fn
    >;
    act(() => {
      webglAvailable();
      webglAvailable();
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
