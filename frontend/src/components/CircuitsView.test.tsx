import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { CircuitsView } from "@/components/CircuitsView";
import { CircuitError, type fetchCircuits } from "@/lib/circuits";
import { NOW, circuitList } from "@/test/circuits";

const BASE = "http://backend.test";
const now = () => NOW;

describe("CircuitsView", () => {
  it("lists the calendar as cards linking to each circuit", async () => {
    render(<CircuitsView apiBaseUrl={BASE} load={async () => circuitList()} now={now} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading the circuits…");
    expect(
      await screen.findByRole("heading", { level: 1, name: "2026 circuits" }),
    ).toBeInTheDocument();
    const cards = screen.getAllByRole("listitem");
    expect(cards).toHaveLength(3);
    const yas = within(cards[2]).getByRole("link");
    expect(yas).toHaveAttribute("href", "/circuits/yas_marina");
    expect(yas).toHaveTextContent("Round 23, next race");
    expect(yas).toHaveTextContent("Abu Dhabi Grand Prix");
    expect(yas).toHaveTextContent("Yas Marina Circuit, Abu Dhabi, UAE");
    expect(yas).toHaveTextContent("Sun 6 Dec");
    expect(within(cards[0]).getByRole("link")).not.toHaveTextContent("next race");
  });

  it("warns when the calendar may be out of date", async () => {
    render(
      <CircuitsView
        apiBaseUrl={BASE}
        load={async () => circuitList({ stale: true })}
        now={now}
      />,
    );
    expect(
      await screen.findByText(/can't be reached, so dates may be out of date/),
    ).toBeInTheDocument();
  });

  it("shows the error and retries", async () => {
    const user = userEvent.setup();
    const load = vi
      .fn<typeof fetchCircuits>()
      .mockRejectedValueOnce(
        new CircuitError("Circuit data is unavailable right now. Try again later."),
      )
      .mockResolvedValueOnce(circuitList());
    render(<CircuitsView apiBaseUrl={BASE} load={load} now={now} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Circuit data is unavailable",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("heading", { name: "2026 circuits" }),
    ).toBeInTheDocument();
  });

  it("never shows an unexpected error's details", async () => {
    render(
      <CircuitsView
        apiBaseUrl={BASE}
        load={async () => {
          throw new Error("secret stack");
        }}
        now={now}
      />,
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Something went wrong loading the circuits. Try again.",
    );
    expect(alert).not.toHaveTextContent("secret");
  });

  it("explains a misconfigured page without fetching", () => {
    const load = vi.fn<typeof fetchCircuits>();
    render(<CircuitsView apiBaseUrl={null} load={load} now={now} />);
    expect(screen.getByRole("alert")).toHaveTextContent("misconfigured");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(load).not.toHaveBeenCalled();
  });
});
