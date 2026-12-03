import { describe, expect, it, vi } from "vitest";

import {
  afterAnswer,
  allowanceLine,
  fetchQuota,
  formatResetTime,
  usedUpMessage,
} from "./quota";

const BASE = "http://backend.test";
const RESETS_AT = new Date("2026-12-04T00:00:00Z");
const BODY = { limit: 3, used: 1, remaining: 2, resets_at: "2026-12-04T00:00:00Z" };

const json = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );

describe("fetchQuota", () => {
  it("reads the allowance", async () => {
    const fetchImpl = json(BODY);

    expect(await fetchQuota(BASE, { fetchImpl })).toEqual({
      limit: 3,
      remaining: 2,
      resetsAt: RESETS_AT,
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${BASE}/api/quota`);
    expect(init).toMatchObject({ method: "GET", cache: "no-store" });
  });

  it("never shows more left than the limit", async () => {
    const quota = await fetchQuota(BASE, { fetchImpl: json({ ...BODY, remaining: 9 }) });
    expect(quota?.remaining).toBe(3);
  });

  it.each([
    ["no limit", json({ limit: 0, used: 0, remaining: null, resets_at: null })],
    ["a 503", json({ detail: "The daily answer count can't be read right now" }, 503)],
    ["a 404 (an older backend)", json({ detail: "Not Found" }, 404)],
    ["a missing count", json({ ...BODY, remaining: null })],
    ["a negative count", json({ ...BODY, remaining: -1 })],
    ["a fractional limit", json({ ...BODY, limit: 2.5 })],
    ["an odd time", json({ ...BODY, resets_at: "midnight" })],
    ["not an object", json([1, 2, 3])],
    ["not JSON", vi.fn<typeof fetch>().mockResolvedValue(new Response("<html>"))],
    ["a network error", vi.fn<typeof fetch>().mockRejectedValue(new TypeError("x"))],
  ])("is null for %s", async (_, fetchImpl) => {
    expect(await fetchQuota(BASE, { fetchImpl })).toBeNull();
  });
});

describe("wording", () => {
  const quota = { limit: 3, remaining: 2, resetsAt: RESETS_AT };

  it("says how many are left", () => {
    expect(allowanceLine(quota)).toBe("2 of 3 answers left today");
    expect(allowanceLine({ ...quota, remaining: 1 })).toBe("1 of 3 answers left today");
    expect(allowanceLine({ ...quota, limit: 1, remaining: 1 })).toBe(
      "1 of 1 answer left today",
    );
  });

  it("shows midnight UTC in the visitor's own time", () => {
    expect(formatResetTime(RESETS_AT, "en-GB", "Asia/Kolkata")).toBe("05:30");
    expect(formatResetTime(RESETS_AT, "en-GB", "Europe/London")).toBe("00:00");
    expect(formatResetTime(RESETS_AT, "en-US", "America/New_York")).toBe("07:00 PM");
  });

  it("says when more are available", () => {
    expect(usedUpMessage(3, RESETS_AT, "en-GB", "Asia/Kolkata")).toBe(
      "You've used today's 3 answers. More at 05:30.",
    );
    expect(usedUpMessage(1, RESETS_AT, "en-GB", "Asia/Kolkata")).toBe(
      "You've used today's 1 answer. More at 05:30.",
    );
    expect(usedUpMessage(null, RESETS_AT, "en-GB", "Asia/Kolkata")).toBe(
      "You've used today's answers. More at 05:30.",
    );
  });

  it("counts down from each answer's answers_left", () => {
    expect(afterAnswer(quota, 1).remaining).toBe(1);
    expect(afterAnswer(quota, 7).remaining).toBe(3);
  });
});
