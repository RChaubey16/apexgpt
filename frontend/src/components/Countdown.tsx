"use client";

/**
 * The F1-app boxed countdown (F8.6), shared by /season and the circuit pages
 * (F9.4): DAYS / HRS / MINS / SECS, ticking every second. Hidden from screen
 * readers; pages state the start time in words next to it.
 */

import { useEffect, useState } from "react";

import type { Countdown as Left } from "@/lib/season";

/** Re-renders every second while mounted. */
export function useClock(now: () => number): number {
  const [time, setTime] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), 1000);
    return () => clearInterval(timer);
  }, [now]);
  return time;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** One boxed figure, as on the F1 app: "02" over "days". */
function CountdownBox({ value, unit }: { value: string; unit: string }) {
  return (
    <span className="flex w-14 flex-col items-center rounded-md bg-raised py-1.5">
      <span className="text-2xl leading-none font-bold tabular-nums">{value}</span>
      <span className="mt-1 text-[0.7rem] font-semibold tracking-wide text-muted uppercase">
        {unit}
      </span>
    </span>
  );
}

export function CountdownBoxes({ left }: { left: Left }) {
  return (
    <p className="flex gap-1.5" aria-hidden="true" data-testid="countdown">
      <CountdownBox value={pad(left.days)} unit="days" />
      <CountdownBox value={pad(left.hours)} unit="hrs" />
      <CountdownBox value={pad(left.minutes)} unit="mins" />
      <CountdownBox value={pad(left.seconds)} unit="secs" />
    </p>
  );
}
