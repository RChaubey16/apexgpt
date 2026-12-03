"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/** A frame longer than this (a background tab, a stall) counts as this long,
 * so the car never jumps ahead when the page comes back. */
export const MAX_FRAME_MS = 100;

export interface LapClock {
  /** Modelled lap time driven so far, in ms (it keeps counting across laps). */
  timeMs: number;
  /** The same, for code that reads it every frame without re-rendering. */
  timeRef: RefObject<number>;
}

/**
 * The animated lap's clock: while `playing`, it advances `rate` modelled ms
 * per real ms, on animation frames. Paused, it holds where it stopped.
 */
export function useLapClock(playing: boolean, rate: number): LapClock {
  const [timeMs, setTimeMs] = useState(0);
  const timeRef = useRef(0);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      if (last !== null) {
        const elapsed = Math.min(MAX_FRAME_MS, Math.max(0, now - last));
        timeRef.current += elapsed * rate;
        setTimeMs(timeRef.current);
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, rate]);

  return { timeMs, timeRef };
}
