import { readdirSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  CIRCUITS,
  CircuitError,
  circuitName,
  fetchCircuit,
  fetchCircuits,
  formatLapTime,
  hasCircuitPage,
  isCircuitDetail,
  isCircuitList,
  nextRaceIndex,
  place,
  poleConversion,
  raceFinished,
} from "@/lib/circuits";
import { SITEMAP_PAGES, circuitMetadata } from "@/lib/metadata";
import { NOW, circuitDetail, circuitList } from "@/test/circuits";

const BASE = "http://backend.test";

const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
        headers,
      }),
  );

describe("the circuits with a page", () => {
  it("match the backend's layout files, one page each", () => {
    // Tests run from frontend/ (CI checks out the whole repository).
    const dir = resolve(process.cwd(), "../backend/app/circuits/layouts");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.replace(".json", ""));
    expect(CIRCUITS.map((c) => c.id).sort()).toEqual(files.sort());
  });

  it("are named and in the sitemap", () => {
    expect(circuitName("yas_marina")).toBe("Yas Marina");
    expect(circuitName("imola")).toBeNull();
    expect(hasCircuitPage("spa")).toBe(true);
    expect(SITEMAP_PAGES).toContain("/circuits/yas_marina");
    expect(SITEMAP_PAGES.filter((p) => p.startsWith("/circuits/"))).toHaveLength(23);
    const meta = circuitMetadata("yas_marina", "Yas Marina");
    expect(meta.title).toBe("Yas Marina in 3D");
    expect(meta.alternates?.canonical).toBe("/circuits/yas_marina");
  });
});

describe("validation", () => {
  it("accepts the API's shapes", () => {
    expect(isCircuitList(circuitList())).toBe(true);
    expect(isCircuitDetail(circuitDetail())).toBe(true);
    expect(isCircuitDetail(circuitDetail({ race: null, facts: null }))).toBe(true);
  });

  it.each([
    ["a list without circuits", { ...circuitList(), circuits: null }],
    [
      "a bad race date",
      circuitList({
        circuits: [
          {
            ...circuitList().circuits[0],
            race: { ...circuitList().circuits[0].race, date: "19 July" },
          },
        ],
      }),
    ],
  ])("rejects %s", (_label, value) => {
    expect(isCircuitList(value)).toBe(false);
  });

  it.each([
    ["no layout", { ...circuitDetail(), layout: null }],
    [
      "a bad lap record",
      circuitDetail({
        facts: {
          ...circuitDetail().facts!,
          lap_record: { ...circuitDetail().facts!.lap_record!, time_ms: -1 },
        },
      }),
    ],
    [
      "a winner without drivers",
      circuitDetail({
        facts: {
          ...circuitDetail().facts!,
          recent_winners: [{ season: 2025, drivers: [1], constructor: "X" }] as never,
        },
      }),
    ],
    ["no facts flag", { ...circuitDetail(), facts_unavailable: undefined }],
  ])("rejects a circuit with %s", (_label, value) => {
    expect(isCircuitDetail(value)).toBe(false);
  });
});

describe("the client", () => {
  it("fetches the list and a circuit", async () => {
    const list = respond(200, circuitList());
    await expect(fetchCircuits(BASE, { fetchImpl: list })).resolves.toEqual(
      circuitList(),
    );
    expect(list.mock.calls[0][0]).toBe(`${BASE}/api/circuits`);
    const one = respond(200, circuitDetail());
    await expect(fetchCircuit(BASE, "yas_marina", { fetchImpl: one })).resolves.toEqual(
      circuitDetail(),
    );
    expect(one.mock.calls[0][0]).toBe(`${BASE}/api/circuits/yas_marina`);
  });

  it.each([
    [404, {}, "There's no page for this circuit.", true],
    [503, {}, "Circuit data is unavailable right now. Try again later.", false],
    [
      500,
      {},
      "The server sent circuit data this page can't read. Try again later.",
      false,
    ],
    [
      200,
      { nope: 1 },
      "The server sent circuit data this page can't read. Try again later.",
      false,
    ],
    [
      200,
      "not json",
      "The server sent circuit data this page can't read. Try again later.",
      false,
    ],
  ])("turns HTTP %s into a message", async (status, body, message, notFound) => {
    const error = await fetchCircuit(BASE, "spa", {
      fetchImpl: respond(status, body),
    }).catch((e) => e);
    expect(error).toBeInstanceOf(CircuitError);
    expect(error.message).toBe(message);
    expect(error.notFound).toBe(notFound);
  });

  it("says when to retry after a 429", async () => {
    const error = await fetchCircuits(BASE, {
      fetchImpl: respond(429, {}, { "Retry-After": "30" }),
    }).catch((e) => e);
    expect(error.message).toBe("Too many requests. Try again in 30 seconds.");
  });

  it("explains an unreachable server, but not a cancelled request", async () => {
    const down = vi.fn<typeof fetch>(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(fetchCircuits(BASE, { fetchImpl: down })).rejects.toThrow(
      "Can't reach the server.",
    );
    const controller = new AbortController();
    controller.abort();
    const aborted = vi.fn<typeof fetch>(async () => {
      throw new DOMException("Aborted", "AbortError");
    });
    await expect(
      fetchCircuits(BASE, { fetchImpl: aborted, signal: controller.signal }),
    ).rejects.toThrow("Aborted");
  });
});

describe("helpers", () => {
  it("formats lap times as F1 does", () => {
    expect(formatLapTime(85_637)).toBe("1:25.637");
    expect(formatLapTime(72_909)).toBe("1:12.909");
    expect(formatLapTime(65_005)).toBe("1:05.005");
    expect(formatLapTime(104_701)).toBe("1:44.701");
  });

  it("states the pole conversion", () => {
    expect(poleConversion({ wins_from_pole: 12, races: 17 })).toBe("12 of 17 (71%)");
  });

  it("knows which race is next", () => {
    const { circuits } = circuitList();
    expect(raceFinished(circuits[1].race, NOW)).toBe(true); // Qatar, yesterday
    expect(nextRaceIndex(circuits, NOW)).toBe(2); // Abu Dhabi
    expect(nextRaceIndex(circuits, Date.parse("2026-12-07T00:00:00Z"))).toBe(-1);
    // A race stays next while it runs.
    expect(raceFinished(circuits[2].race, Date.parse("2026-12-06T15:00:00Z"))).toBe(
      false,
    );
    // Without a start time, until the end of its day.
    const untimed = { ...circuits[2].race, start: null };
    expect(raceFinished(untimed, Date.parse("2026-12-06T23:00:00Z"))).toBe(false);
  });

  it("joins the known parts of a place", () => {
    expect(place({ locality: "Spa", country: "Belgium" })).toBe("Spa, Belgium");
    expect(place({ locality: null, country: "Belgium" })).toBe("Belgium");
    expect(place({ locality: null, country: null })).toBe("");
  });
});
