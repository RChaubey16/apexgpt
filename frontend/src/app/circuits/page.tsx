import { CircuitsView } from "@/components/CircuitsView";
import { SiteHeader } from "@/components/SiteHeader";
import { apiBaseUrlOrNull } from "@/lib/config";
import { circuitsMetadata } from "@/lib/metadata";

export const metadata = circuitsMetadata;

// /circuits (F9.4): this season's calendar, loaded in the browser from the
// backend's GET /api/circuits; each circuit links to its page.
export default function CircuitsPage() {
  const apiBaseUrl = apiBaseUrlOrNull();

  return (
    <main className="flex h-dvh flex-col overflow-hidden">
      <SiteHeader current="circuits" apiBaseUrl={apiBaseUrl} />
      <CircuitsView apiBaseUrl={apiBaseUrl} />
    </main>
  );
}
