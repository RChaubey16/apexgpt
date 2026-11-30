/** Fixtures for the circuit pages' tests (F9.4). */

import type { CircuitDetail, CircuitList } from "@/lib/circuits";
import { rectangleLayout } from "@/test/track";

/** Fixed "now": 2026-11-30 12:00 UTC, between Qatar (round 22) and Abu Dhabi. */
export const NOW = Date.parse("2026-11-30T12:00:00Z");

export function circuitList(overrides: Partial<CircuitList> = {}): CircuitList {
  return {
    season: 2026,
    stale: false,
    circuits: [
      {
        circuit_id: "spa",
        name: "Circuit de Spa-Francorchamps",
        locality: "Spa",
        country: "Belgium",
        race: {
          season: 2026,
          round: 10,
          name: "Belgian Grand Prix",
          date: "2026-07-19",
          start: "2026-07-19T13:00:00Z",
        },
      },
      {
        circuit_id: "losail",
        name: "Lusail International Circuit",
        locality: "Lusail",
        country: "Qatar",
        race: {
          season: 2026,
          round: 22,
          name: "Qatar Grand Prix",
          date: "2026-11-29",
          start: "2026-11-29T16:00:00Z",
        },
      },
      {
        circuit_id: "yas_marina",
        name: "Yas Marina Circuit",
        locality: "Abu Dhabi",
        country: "UAE",
        race: {
          season: 2026,
          round: 23,
          name: "Abu Dhabi Grand Prix",
          date: "2026-12-06",
          start: "2026-12-06T13:00:00Z",
        },
      },
    ],
    ...overrides,
  };
}

export function circuitDetail(overrides: Partial<CircuitDetail> = {}): CircuitDetail {
  return {
    circuit_id: "yas_marina",
    name: "Yas Marina Circuit",
    locality: "Abu Dhabi",
    country: "UAE",
    race: {
      season: 2026,
      round: 23,
      name: "Abu Dhabi Grand Prix",
      date: "2026-12-06",
      start: "2026-12-06T13:00:00Z",
    },
    layout: rectangleLayout({ circuit_id: "yas_marina" }),
    facts: {
      data_through: 2025,
      first_grand_prix: 2009,
      grands_prix: 17,
      top_drivers: [
        { name: "Max Verstappen", wins: 5 },
        { name: "Lewis Hamilton", wins: 5 },
        { name: "Sebastian Vettel", wins: 3 },
      ],
      top_constructors: [
        { name: "Red Bull", wins: 8 },
        { name: "Mercedes", wins: 6 },
        { name: "McLaren", wins: 1 },
      ],
      recent_winners: [
        { season: 2025, drivers: ["Max Verstappen"], constructor: "Red Bull" },
        { season: 2024, drivers: ["Lando Norris"], constructor: "McLaren" },
      ],
      pole: { wins_from_pole: 12, races: 17 },
      lap_record: {
        time_ms: 85_637,
        driver: "Kevin Magnussen",
        constructor: "Haas F1 Team",
        season: 2024,
        layout_since: 2021,
      },
    },
    facts_unavailable: false,
    stale: false,
    ...overrides,
  };
}
