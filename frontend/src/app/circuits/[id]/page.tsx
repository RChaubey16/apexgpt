import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CircuitView } from "@/components/CircuitView";
import { SiteHeader } from "@/components/SiteHeader";
import { CIRCUITS, circuitName } from "@/lib/circuits";
import { apiBaseUrlOrNull } from "@/lib/config";
import { circuitMetadata } from "@/lib/metadata";

// /circuits/{circuit_id} (F9.4): the track in 3D, this season's race and the
// circuit's history, loaded in the browser from GET /api/circuits/{id}. One
// page per circuit with a layout, built ahead; any other id is a 404.
//
// A blocking route (cacheComponents): the id is checked before anything is
// sent, so an unknown one gets a real 404 status rather than a streamed
// "not found" with a 200. The known circuits are prerendered, so they're
// served at once all the same.
export const instant = false;

export function generateStaticParams() {
  return CIRCUITS.map(({ id }) => ({ id }));
}

export async function generateMetadata({
  params,
}: PageProps<"/circuits/[id]">): Promise<Metadata> {
  const { id } = await params;
  const name = circuitName(id);
  return name ? circuitMetadata(id, name) : {};
}

export default async function CircuitPage({ params }: PageProps<"/circuits/[id]">) {
  const { id } = await params;
  const name = circuitName(id);
  if (!name) notFound();
  const apiBaseUrl = apiBaseUrlOrNull();

  return (
    <main className="flex h-dvh flex-col overflow-hidden">
      <SiteHeader current="circuits" apiBaseUrl={apiBaseUrl} />
      <CircuitView apiBaseUrl={apiBaseUrl} circuitId={id} fallbackName={name} />
    </main>
  );
}
