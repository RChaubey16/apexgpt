/**
 * The daily answer allowance (backend F10.1): `GET /api/quota`, and how the
 * chat words it (F10.2).
 *
 * Each visitor gets `limit` new answers per UTC day; answers from the cache and
 * answers that fail are free. The allowance is read when the chat opens and
 * updated from each answer's `answers_left`. When it can't be read (no limit,
 * an old backend, the database down), the chat simply doesn't show it: the
 * backend still answers, and still says no with a 429 at the limit.
 */

import { isNumber, isObject, isString } from "@/lib/chat";

export interface Quota {
  limit: number;
  remaining: number;
  /** Midnight UTC: when the allowance is back. */
  resetsAt: Date;
}

export const QUOTA_TIMEOUT_MS = 10_000;

interface FetchOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

const isCount = (v: unknown): v is number => isNumber(v) && Number.isInteger(v) && v >= 0;

/** A Date from the backend's ISO time, or null if it isn't one. */
export function parseTime(value: unknown): Date | null {
  if (!isString(value)) return null;
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : time;
}

/** The visitor's allowance, or null when there's none to show. Never throws. */
export async function fetchQuota(
  baseUrl: string,
  { fetchImpl = fetch, signal }: FetchOptions = {},
): Promise<Quota | null> {
  const timeout = AbortSignal.timeout(QUOTA_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${baseUrl}/api/quota`, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (!isObject(body) || !isCount(body.limit) || body.limit === 0) return null;
    const resetsAt = parseTime(body.resets_at);
    if (!isCount(body.remaining) || resetsAt === null) return null;
    return {
      limit: body.limit,
      remaining: Math.min(body.remaining, body.limit),
      resetsAt,
    };
  } catch {
    return null;
  }
}

/** The allowance after an answer that left `answersLeft`. */
export function afterAnswer(quota: Quota, answersLeft: number): Quota {
  return { ...quota, remaining: Math.max(0, Math.min(answersLeft, quota.limit)) };
}

/** "05:30" (or "5:30 AM"): a time in the visitor's own zone and style. */
export function formatResetTime(time: Date, locale?: string, timeZone?: string): string {
  return time.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
}

const answers = (n: number) => (n === 1 ? "answer" : "answers");

/** "2 of 3 answers left today" */
export function allowanceLine(quota: Quota): string {
  return `${quota.remaining} of ${quota.limit} ${answers(quota.limit)} left today`;
}

/** "You've used today's 3 answers. More at 05:30." (no count when unknown) */
export function usedUpMessage(
  limit: number | null,
  resetsAt: Date,
  locale?: string,
  timeZone?: string,
): string {
  const used = limit ? `today's ${limit} ${answers(limit)}` : "today's answers";
  return `You've used ${used}. More at ${formatResetTime(resetsAt, locale, timeZone)}.`;
}
