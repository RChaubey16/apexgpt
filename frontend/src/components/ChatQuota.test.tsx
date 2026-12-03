/** The daily answer allowance in the chat (F10.2). */

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatError } from "@/lib/chat";
import { formatResetTime, type fetchQuota, type Quota } from "@/lib/quota";
import { RESETS_AT, noQuota, quota } from "@/test/quota";
import { FakeStream, INFO } from "@/test/stream";

import { Chat } from "./Chat";

const BASE = "http://backend.test";
const BACK_AT = formatResetTime(RESETS_AT);
const USED_UP = `You've used today's 3 answers. More at ${BACK_AT}.`;

function setup(loadQuota: typeof fetchQuota) {
  const fake = new FakeStream();
  const user = userEvent.setup();
  render(<Chat apiBaseUrl={BASE} stream={fake.fn} loadQuota={loadQuota} />);
  return { fake, user, input: screen.getByLabelText("Your question") };
}

const returning = (...results: (Quota | null)[]) => {
  const fn = vi.fn<typeof fetchQuota>();
  for (const r of results) fn.mockResolvedValueOnce(r);
  return fn.mockResolvedValue(results.at(-1) ?? null);
};

const allowance = () => screen.getByTestId("allowance");

afterEach(() => {
  vi.useRealTimers();
});

describe("the daily answer allowance", () => {
  it("is read when the chat opens and shown under the input", async () => {
    const load = returning(quota(2));
    setup(load);

    expect(await screen.findByText("2 of 3 answers left today")).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith(BASE, expect.objectContaining({}));
  });

  it("isn't shown when it can't be read", async () => {
    const load = returning(null);
    setup(load);

    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.queryByTestId("allowance")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Your question")).toBeEnabled();
  });

  it("counts down from each answer", async () => {
    const { fake, user, input } = setup(returning(quota(3)));
    await screen.findByText("3 of 3 answers left today");

    await user.type(input, "Who won 1976?{Enter}");
    act(() => fake.push({ type: "done", info: { ...INFO, answersLeft: 2 } }));

    expect(await screen.findByText("2 of 3 answers left today")).toBeInTheDocument();
  });

  it("doesn't change for an answer that isn't counted", async () => {
    const { fake, user, input } = setup(returning(quota(2)));
    await screen.findByText("2 of 3 answers left today");

    await user.type(input, "q{Enter}");
    act(() =>
      fake.push({ type: "done", info: { ...INFO, cached: true, answersLeft: 2 } }),
    );
    await screen.findByText("Answered from cache");
    await user.type(input, "q{Enter}");
    act(() => fake.push({ type: "done", info: { ...INFO, answersLeft: null } }));

    await waitFor(() => expect(fake.requests).toHaveLength(2));
    expect(allowance()).toHaveTextContent("2 of 3 answers left today");
  });

  it("disables the input and starter questions once they're used up", async () => {
    const { fake, user, input } = setup(returning(quota(1)));
    await screen.findByText("1 of 3 answers left today");

    await user.type(input, "Who won 1976?{Enter}");
    act(() => fake.push({ type: "done", info: { ...INFO, answersLeft: 0 } }));

    expect(await screen.findByText(USED_UP)).toBeInTheDocument();
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute("placeholder", `Back at ${BACK_AT}`);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("opens used up when there are none left", async () => {
    setup(returning(quota(0)));

    expect(await screen.findByText(USED_UP)).toBeInTheDocument();
    expect(screen.getByLabelText("Your question")).toBeDisabled();
    expect(screen.getByRole("button", { name: /Abu Dhabi 2021/ })).toBeDisabled();
  });

  it("shows the daily-limit 429 differently from the per-minute one", async () => {
    const { fake, user, input } = setup(returning(quota(2)));
    await screen.findByText("2 of 3 answers left today");

    await user.type(input, "q{Enter}");
    act(() =>
      fake.push(new ChatError("daily_limit", "backend wording", undefined, RESETS_AT)),
    );

    // In the answer, the chat's own wording with the visitor's time, not
    // "try again in N seconds".
    expect(await screen.findByRole("alert")).toHaveTextContent(USED_UP);
    expect(screen.queryByText(/Try again in/)).not.toBeInTheDocument();
    expect(allowance()).toHaveTextContent(USED_UP); // another tab used them up
    expect(input).toBeDisabled();
  });

  it("locks the input on a daily-limit 429 even when the allowance was unknown", async () => {
    const { fake, user, input } = setup(noQuota);

    await user.type(input, "q{Enter}");
    act(() =>
      fake.push(new ChatError("daily_limit", "backend wording", undefined, RESETS_AT)),
    );

    const message = `You've used today's answers. More at ${BACK_AT}.`;
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(allowance()).toHaveTextContent(message);
    expect(input).toBeDisabled();
  });

  it("comes back at midnight UTC", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-03T23:59:00Z"), shouldAdvanceTime: true });
    const load = returning(quota(0), quota(3));
    setup(load);
    await screen.findByText(USED_UP);

    // Midnight and a second; the async form also settles the refetch, so the
    // check below needn't poll (polling under fake timers flaked on slow CI).
    await act(() => vi.advanceTimersByTimeAsync(61_000));

    expect(screen.getByText("3 of 3 answers left today")).toBeInTheDocument();
    expect(screen.getByLabelText("Your question")).toBeEnabled();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shares its row with the character counter", async () => {
    const { user, input } = setup(returning(quota(2)));
    await screen.findByText("2 of 3 answers left today");

    await user.click(input);
    await user.paste("x".repeat(450));

    expect(screen.getByText("450/500")).toBeInTheDocument();
    expect(allowance().parentElement).toContainElement(screen.getByText("450/500"));
  });
});
