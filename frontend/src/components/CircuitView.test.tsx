import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { CircuitView } from "@/components/CircuitView";
import { CircuitError, type CircuitDetail, type fetchCircuit } from "@/lib/circuits";
import { NOW, circuitDetail } from "@/test/circuits";
import { lappedLayout } from "@/test/track";

const BASE = "http://backend.test";

function view(load: typeof fetchCircuit, now = NOW) {
  return render(
    <CircuitView
      apiBaseUrl={BASE}
      circuitId="yas_marina"
      fallbackName="Yas Marina"
      load={load}
      now={() => now}
      timeZone="UTC"
      trackMode="2d"
    />,
  );
}

const loads = (circuit: CircuitDetail) => vi.fn<typeof fetchCircuit>(async () => circuit);

describe("CircuitView", () => {
  it("offers the animated lap, beside the lap record", async () => {
    view(loads(circuitDetail({ layout: lappedLayout({ circuit_id: "yas_marina" }) })));
    const times = await screen.findByTestId("lap-times");
    expect(times).toHaveTextContent(/Modelled lap 0:\d\d\.\d{3}/);
    expect(times).toHaveTextContent("Record 1:25.637 (Kevin Magnussen, 2024)");
    expect(screen.getByRole("button", { name: "Play lap" })).toBeInTheDocument();
  });

  it("shows the race, the track, the key figures and the history", async () => {
    const load = loads(circuitDetail());
    view(load);
    expect(screen.getByRole("status")).toHaveTextContent("Loading Yas Marina…");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Abu Dhabi Grand Prix" }),
    ).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith(
      BASE,
      "yas_marina",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByText("2026 season, round 23")).toBeInTheDocument();
    expect(screen.getByText("Yas Marina Circuit, Abu Dhabi, UAE")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: /Map of Yas Marina Circuit/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All circuits" })).toHaveAttribute(
      "href",
      "/circuits",
    );

    // Countdown to Sun 6 Dec 13:00 UTC from 30 Nov 12:00 UTC.
    const race = screen.getByRole("region", { name: "The Abu Dhabi Grand Prix" });
    expect(within(race).getByTestId("countdown")).toHaveTextContent(
      "06days01hrs00mins00secs",
    );
    expect(
      within(race).getByText(/until the race starts, Sun 6 Dec, 13:00 \(UTC\)/),
    ).toBeInTheDocument();

    expect(screen.getByText("1.200 km")).toBeInTheDocument();
    expect(screen.getByText("Anticlockwise")).toBeInTheDocument();
    expect(screen.getByText("20 m")).toBeInTheDocument();
    expect(screen.getByText("Lap record (race, since 2021)")).toBeInTheDocument();
    expect(screen.getByText("1:25.637")).toBeInTheDocument();
    expect(screen.getByText("Kevin Magnussen, Haas F1 Team, 2024")).toBeInTheDocument();

    expect(
      screen.getByText(/17 Grands Prix since 2009. Won from pole: 12 of 17 \(71%\)\./),
    ).toBeInTheDocument();
    const drivers = screen.getByRole("heading", {
      name: "Most wins: drivers",
    }).parentElement!;
    expect(within(drivers).getAllByRole("listitem")[0]).toHaveTextContent(
      "1Max Verstappen5 wins",
    );
    expect(
      screen.getByRole("rowheader", { name: "2025" }).parentElement,
    ).toHaveTextContent("Max Verstappen, Red Bull");
    expect(screen.getByText(/bacinger\/f1-circuits \(MIT licence\)/)).toBeInTheDocument();
  });

  it("shows a finished race's date instead of a countdown", async () => {
    view(loads(circuitDetail()), Date.parse("2026-12-07T09:00:00Z"));
    expect(await screen.findByText("Raced on Sun 6 Dec.")).toBeInTheDocument();
    expect(screen.queryByTestId("countdown")).not.toBeInTheDocument();
  });

  it("works without this season's race", async () => {
    view(loads(circuitDetail({ race: null, stale: true })));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Yas Marina Circuit" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("This season's race date can't be loaded right now."),
    ).toBeInTheDocument();
    expect(screen.getByText("Abu Dhabi, UAE")).toBeInTheDocument();
  });

  it("explains a circuit new since 2025", async () => {
    view(loads(circuitDetail({ name: "Madring", facts: null })));
    expect(
      await screen.findByText(/Madring is new: its first Grand Prix came after 2025/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Lap record/)).not.toBeInTheDocument();
  });

  it("says when the history can't be loaded", async () => {
    view(loads(circuitDetail({ facts: null, facts_unavailable: true })));
    expect(
      await screen.findByText(
        "This circuit's history can't be loaded right now. Try again later.",
      ),
    ).toBeInTheDocument();
  });

  it("says a flat circuit is flat", async () => {
    const flat = circuitDetail();
    flat.layout = { ...flat.layout, elevation: { flat: true, min_m: null, max_m: null } };
    view(loads(flat));
    expect(await screen.findByText("Flat")).toBeInTheDocument();
  });

  it("offers Retry for a failure, but not for a missing circuit", async () => {
    const user = userEvent.setup();
    const load = vi
      .fn<typeof fetchCircuit>()
      .mockRejectedValueOnce(
        new CircuitError("Circuit data is unavailable right now. Try again later."),
      )
      .mockResolvedValueOnce(circuitDetail());
    view(load);
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("heading", { name: "Abu Dhabi Grand Prix" }),
    ).toBeInTheDocument();
  });

  it("doesn't offer Retry for a circuit that doesn't exist", async () => {
    view(
      vi
        .fn<typeof fetchCircuit>()
        .mockRejectedValue(new CircuitError("There's no page for this circuit.", true)),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "There's no page for this circuit.",
    );
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});
