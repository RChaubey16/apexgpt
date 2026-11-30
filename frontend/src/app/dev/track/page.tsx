import { notFound } from "next/navigation";

import { apiBaseUrlOrNull } from "@/lib/config";

import { TrackPreview } from "./TrackPreview";

// Development only (F9.3): the 3D track viewer on its own, for review before
// a page uses it. Query: ?circuit=spa&x=3&view=three-quarter&labels=1&mode=2d
export default function TrackPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TrackPreview apiBaseUrl={apiBaseUrlOrNull()} />;
}
