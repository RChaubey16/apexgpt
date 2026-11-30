"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { CameraView } from "@/components/Track3D";
import { TrackView } from "@/components/TrackView";
import { isCircuitLayout, type CircuitLayout } from "@/lib/track";

interface Options {
  circuit: string;
  exaggeration: number;
  view: CameraView;
  labels: boolean;
  mode: "auto" | "2d";
}

const noSubscription = () => () => {};

function readOptions(search: string): Options {
  const q = new URLSearchParams(search);
  const view = q.get("view");
  return {
    circuit: q.get("circuit") ?? "yas_marina",
    exaggeration: Number(q.get("x") ?? 3) || 3,
    view: view === "low" || view === "high" ? view : "three-quarter",
    labels: q.get("labels") !== "0",
    mode: q.get("mode") === "2d" ? "2d" : "auto",
  };
}

export function TrackPreview({ apiBaseUrl }: { apiBaseUrl: string | null }) {
  const search = useSyncExternalStore(
    noSubscription,
    () => window.location.search,
    () => null,
  );
  const options = useMemo(() => (search === null ? null : readOptions(search)), [search]);
  const [data, setData] = useState<{ name: string; layout: CircuitLayout } | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const error = apiBaseUrl ? fetchError : "NEXT_PUBLIC_API_URL is not set";

  useEffect(() => {
    if (!apiBaseUrl || !options) return;
    fetch(`${apiBaseUrl}/api/circuits/${encodeURIComponent(options.circuit)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((body: { name?: unknown; layout?: unknown }) => {
        if (typeof body.name !== "string" || !isCircuitLayout(body.layout)) {
          throw new Error("unexpected response");
        }
        setData({ name: body.name, layout: body.layout });
      })
      .catch((e: Error) => setFetchError(e.message));
  }, [apiBaseUrl, options]);

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-3 px-4 py-5">
      <h1 className="text-lg font-bold">{data?.name ?? "Track preview"}</h1>
      {error && (
        <p className="text-danger-text">Couldn&apos;t load the circuit: {error}</p>
      )}
      {data && options && (
        <TrackView
          layout={data.layout}
          name={data.name}
          exaggeration={options.exaggeration}
          view={options.view}
          showLabels={options.labels}
          mode={options.mode}
        />
      )}
    </main>
  );
}
