/**
 * The circuit pages' data (F9.4), from GET /api/circuits and
 * GET /api/circuits/{circuit_id} (F9.2).
 *
 * - Every response is validated before a page sees it; failures become a
 *   CircuitError with a message the page can show.
 * - CIRCUITS lists the circuits with a page (one per layout file in the
 *   backend; a test keeps the two in step). Their pages are built at build
 *   time; any other id is a 404.
 */

import { isCircuitLayout, type CircuitLayout } from "@/lib/track";

/** Circuit ids with a page, in 2026 calendar order, with a short name for
 * titles and links. */
export const CIRCUITS: readonly { id: string; name: string }[] = [
  { id: "albert_park", name: "Albert Park" },
  { id: "shanghai", name: "Shanghai" },
  { id: "suzuka", name: "Suzuka" },
  { id: "miami", name: "Miami" },
  { id: "villeneuve", name: "Circuit Gilles Villeneuve" },
  { id: "monaco", name: "Monaco" },
  { id: "catalunya", name: "Barcelona-Catalunya" },
  { id: "red_bull_ring", name: "Red Bull Ring" },
  { id: "silverstone", name: "Silverstone" },
  { id: "spa", name: "Spa-Francorchamps" },
  { id: "hungaroring", name: "Hungaroring" },
  { id: "zandvoort", name: "Zandvoort" },
  { id: "monza", name: "Monza" },
  { id: "madring", name: "Madring" },
  { id: "baku", name: "Baku" },
  { id: "sepang", name: "Sepang" },
  { id: "marina_bay", name: "Marina Bay" },
  { id: "americas", name: "Circuit of the Americas" },
  { id: "rodriguez", name: "Autódromo Hermanos Rodríguez" },
  { id: "interlagos", name: "Interlagos" },
  { id: "vegas", name: "Las Vegas" },
  { id: "losail", name: "Lusail" },
  { id: "yas_marina", name: "Yas Marina" },
];

export function circuitName(id: string): string | null {
  return CIRCUITS.find((c) => c.id === id)?.name ?? null;
}

export function hasCircuitPage(id: string): boolean {
  return CIRCUITS.some((c) => c.id === id);
}

// --- types (the API's responses) ------------------------------------------------------

export interface CircuitRace {
  season: number;
  round: number;
  name: string;
  /** YYYY-MM-DD, the race day. */
  date: string;
  /** UTC ISO time, or null while unpublished. */
  start: string | null;
}

export interface CircuitSummary {
  circuit_id: string;
  name: string;
  locality: string | null;
  country: string | null;
  race: CircuitRace;
}

export interface CircuitList {
  season: number;
  circuits: CircuitSummary[];
  stale: boolean;
}

export interface WinCount {
  name: string;
  wins: number;
}

export interface Winner {
  season: number;
  drivers: string[];
  constructor: string;
}

export interface LapRecord {
  time_ms: number;
  driver: string;
  constructor: string;
  season: number;
  layout_since: number;
}

export interface CircuitFacts {
  data_through: number;
  first_grand_prix: number;
  grands_prix: number;
  top_drivers: WinCount[];
  top_constructors: WinCount[];
  recent_winners: Winner[];
  pole: { wins_from_pole: number; races: number } | null;
  lap_record: LapRecord | null;
}

export interface CircuitDetail {
  circuit_id: string;
  name: string;
  locality: string | null;
  country: string | null;
  race: CircuitRace | null;
  layout: CircuitLayout;
  facts: CircuitFacts | null;
  facts_unavailable: boolean;
  stale: boolean;
}

// --- validation ------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null;
const isInt = (v: unknown): v is number => Number.isInteger(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isStrOrNull = (v: unknown) => v === null || isStr(v);
const isDay = (v: unknown) => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v: unknown) => v === null || (isStr(v) && !Number.isNaN(Date.parse(v)));

function isRace(v: unknown): v is CircuitRace {
  return (
    isObj(v) &&
    isInt(v.season) &&
    isInt(v.round) &&
    isStr(v.name) &&
    isDay(v.date) &&
    isTime(v.start)
  );
}

function isPlace(v: Obj): boolean {
  return (
    isStr(v.circuit_id) &&
    isStr(v.name) &&
    isStrOrNull(v.locality) &&
    isStrOrNull(v.country)
  );
}

export function isCircuitList(v: unknown): v is CircuitList {
  return (
    isObj(v) &&
    isInt(v.season) &&
    typeof v.stale === "boolean" &&
    Array.isArray(v.circuits) &&
    v.circuits.every((c) => isObj(c) && isPlace(c) && isRace(c.race))
  );
}

const isWinCount = (v: unknown) => isObj(v) && isStr(v.name) && isInt(v.wins);

function isFacts(v: unknown): v is CircuitFacts {
  if (!isObj(v)) return false;
  const pole = v.pole;
  const record = v.lap_record;
  return (
    isInt(v.data_through) &&
    isInt(v.first_grand_prix) &&
    isInt(v.grands_prix) &&
    Array.isArray(v.top_drivers) &&
    v.top_drivers.every(isWinCount) &&
    Array.isArray(v.top_constructors) &&
    v.top_constructors.every(isWinCount) &&
    Array.isArray(v.recent_winners) &&
    v.recent_winners.every(
      (w) =>
        isObj(w) &&
        isInt(w.season) &&
        Array.isArray(w.drivers) &&
        w.drivers.every(isStr) &&
        isStr(w.constructor),
    ) &&
    (pole === null || (isObj(pole) && isInt(pole.wins_from_pole) && isInt(pole.races))) &&
    (record === null ||
      (isObj(record) &&
        isInt(record.time_ms) &&
        record.time_ms > 0 &&
        isStr(record.driver) &&
        isStr(record.constructor) &&
        isInt(record.season) &&
        isInt(record.layout_since)))
  );
}

export function isCircuitDetail(v: unknown): v is CircuitDetail {
  return (
    isObj(v) &&
    isPlace(v) &&
    (v.race === null || isRace(v.race)) &&
    isCircuitLayout(v.layout) &&
    (v.facts === null || isFacts(v.facts)) &&
    typeof v.facts_unavailable === "boolean" &&
    typeof v.stale === "boolean"
  );
}

// --- the client ---------------------------------------------------------------------

export const DEFAULT_CIRCUITS_TIMEOUT_MS = 15_000;

export class CircuitError extends Error {
  constructor(
    message: string,
    /** The circuit doesn't exist (404): not worth a retry. */
    readonly notFound = false,
  ) {
    super(message);
    this.name = "CircuitError";
  }
}

const UNREACHABLE = "Can't reach the server. Check your connection and try again.";
const UNAVAILABLE = "Circuit data is unavailable right now. Try again later.";
const BAD_DATA = "The server sent circuit data this page can't read. Try again later.";
const NOT_FOUND = "There's no page for this circuit.";

interface FetchOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

async function getJson(
  url: string,
  { timeoutMs = DEFAULT_CIRCUITS_TIMEOUT_MS, fetchImpl = fetch, signal }: FetchOptions,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: combined,
    });
  } catch (error) {
    if (signal?.aborted) throw error; // the caller went away: not an error to show
    throw new CircuitError(UNREACHABLE);
  }
  if (response.status === 429) {
    const retry = Number(response.headers.get("Retry-After"));
    throw new CircuitError(
      Number.isFinite(retry) && retry > 0
        ? `Too many requests. Try again in ${Math.ceil(retry)} seconds.`
        : "Too many requests. Try again in a minute.",
    );
  }
  if (response.status === 404) throw new CircuitError(NOT_FOUND, true);
  if (response.status === 503) throw new CircuitError(UNAVAILABLE);
  if (response.status !== 200) throw new CircuitError(BAD_DATA);
  try {
    return await response.json();
  } catch {
    throw new CircuitError(BAD_DATA);
  }
}

export async function fetchCircuits(
  baseUrl: string,
  options: FetchOptions = {},
): Promise<CircuitList> {
  const body = await getJson(`${baseUrl}/api/circuits`, options);
  if (!isCircuitList(body)) throw new CircuitError(BAD_DATA);
  return body;
}

export async function fetchCircuit(
  baseUrl: string,
  circuitId: string,
  options: FetchOptions = {},
): Promise<CircuitDetail> {
  const body = await getJson(
    `${baseUrl}/api/circuits/${encodeURIComponent(circuitId)}`,
    options,
  );
  if (!isCircuitDetail(body)) throw new CircuitError(BAD_DATA);
  return body;
}

// --- helpers for the pages ----------------------------------------------------------

/** A lap time as F1 writes it: 85637 → "1:25.637". */
export function formatLapTime(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const seconds = ((ms % 60_000) / 1000).toFixed(3).padStart(6, "0");
  return `${minutes}:${seconds}`;
}

/** "12 of 17 (71%)". */
export function poleConversion(pole: { wins_from_pole: number; races: number }): string {
  const share = Math.round((100 * pole.wins_from_pole) / pole.races);
  return `${pole.wins_from_pole} of ${pole.races} (${share}%)`;
}

/** A race is over a few hours after its start (or at the end of its day). */
const RACE_HOURS = 3;

export function raceFinished(race: CircuitRace, now: number): boolean {
  const end = race.start
    ? Date.parse(race.start) + RACE_HOURS * 3_600_000
    : Date.parse(`${race.date}T23:59:59Z`);
  return now >= end;
}

/** The index of the next race (the first not finished), or -1 after the finale. */
export function nextRaceIndex(circuits: CircuitSummary[], now: number): number {
  return circuits.findIndex((c) => !raceFinished(c.race, now));
}

/** "Melbourne, Australia" (whichever parts are known). */
export function place(c: { locality: string | null; country: string | null }): string {
  return [c.locality, c.country].filter(Boolean).join(", ");
}
