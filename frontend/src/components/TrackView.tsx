"use client";

/**
 * A circuit's track, in 3D where the browser can (F9.3).
 *
 * - The 2D plan (Track2D) renders first: on the server, in tests, and while
 *   the 3D code loads, so the box never sits empty or jumps.
 * - The 3D view (Track3D) is loaded on demand when WebGL is available, and
 *   drops back to 2D if the WebGL context is lost.
 * - Reduced motion: still 3D, but no slow turn; the visitor moves it.
 *
 * The box keeps its aspect ratio (wider on desktop), so the page around it
 * doesn't move when the 3D view arrives.
 */

import dynamic from "next/dynamic";
import { useState, useSyncExternalStore } from "react";

import { describeLayout, type CircuitLayout } from "@/lib/track";

import { Track2D } from "./Track2D";
import type { CameraView } from "./Track3D";

const Track3D = dynamic(() => import("./Track3D"), { ssr: false, loading: () => null });

const BUTTON =
  "rounded-md border border-control px-2.5 py-1 text-soft hover:border-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

/** Defaults settled with the user in F9.3: heights ×3, a three-quarter view,
 * turn numbers on (with a switch). */
export const DEFAULT_EXAGGERATION = 3;
export const DEFAULT_VIEW: CameraView = "three-quarter";

let webglChecked: boolean | null = null;

/** Tests only: forget the remembered answer. */
export function resetWebglCheck(): void {
  webglChecked = null;
}

/** Whether the browser can draw WebGL (checked once, then remembered). */
export function webglAvailable(): boolean {
  if (webglChecked === null) {
    try {
      const canvas = document.createElement("canvas");
      webglChecked = Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
    } catch {
      webglChecked = false;
    }
  }
  return webglChecked;
}

const noSubscription = () => () => {};

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

export interface TrackViewProps {
  layout: CircuitLayout;
  /** The circuit's name, for screen readers. */
  name: string;
  exaggeration?: number;
  view?: CameraView;
  /** Whether turn numbers start on (visitors can switch them). */
  showLabels?: boolean;
  /** Force the 2D plan (tests, previews). */
  mode?: "auto" | "2d";
}

export function TrackView({
  layout,
  name,
  exaggeration = DEFAULT_EXAGGERATION,
  view = DEFAULT_VIEW,
  showLabels = true,
  mode = "auto",
}: TrackViewProps) {
  // False on the server and in the first render, so hydration matches.
  const webgl = useSyncExternalStore(noSubscription, webglAvailable, () => false);
  const [lost, setLost] = useState(false);
  const [labels, setLabels] = useState(showLabels);
  const [resetKey, setResetKey] = useState(0);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    prefersReducedMotion,
    () => false,
  );

  const threeD = mode === "auto" && webgl && !lost;
  const lifted = !layout.elevation.flat && exaggeration !== 1;

  return (
    <figure className="flex flex-col gap-2">
      <div
        role="img"
        aria-label={describeLayout(name, layout)}
        className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-surface sm:aspect-[16/10]"
        data-testid="track-view"
        data-mode={threeD ? "3d" : "2d"}
      >
        {!threeD && <Track2D layout={layout} showLabels={labels} />}
        {threeD && (
          <Track3D
            layout={layout}
            exaggeration={exaggeration}
            view={view}
            showLabels={labels}
            autoRotate={!reducedMotion}
            resetKey={resetKey}
            onContextLost={() => setLost(true)}
          />
        )}
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted">
        <span>
          {threeD
            ? "Drag to turn the track, scroll or pinch to zoom."
            : "Seen from above, north up."}
          {threeD && lifted && ` Heights ×${exaggeration}.`}
          {layout.elevation.flat && " Drawn flat: no reliable height data here."}
        </span>
        <span className="flex gap-2">
          <button
            type="button"
            aria-pressed={labels}
            onClick={() => setLabels((on) => !on)}
            className={`${BUTTON} ${labels ? "border-foreground text-foreground" : ""}`}
          >
            Turn numbers
          </button>
          {threeD && (
            <button
              type="button"
              onClick={() => setResetKey((k) => k + 1)}
              className={BUTTON}
            >
              Reset view
            </button>
          )}
        </span>
      </figcaption>
    </figure>
  );
}
