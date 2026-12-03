/** For tests: stand-ins for `fetchQuota` (backend F10.1). */

import type { Quota, fetchQuota } from "@/lib/quota";

/** No allowance to show (no limit, or it couldn't be read). */
export const noQuota: typeof fetchQuota = async () => null;

/** Midnight UTC after 2026-12-03 18:30 UTC. */
export const RESETS_AT = new Date("2026-12-04T00:00:00Z");

export const quota = (remaining: number, limit = 3): Quota => ({
  limit,
  remaining,
  resetsAt: RESETS_AT,
});
