import { NextResponse, type NextRequest } from "next/server";

import { hasCircuitPage } from "@/lib/circuits";

/**
 * Unknown circuit pages get a real 404 status (F9.4).
 *
 * /circuits/[id] prerenders the known circuits; with cacheComponents, the first
 * request for any other id would otherwise be streamed as a "not found" page
 * with a 200 status. Checking the id here answers 404 before rendering.
 */
function circuitId(pathname: string): string {
  const raw = pathname.split("/")[2] ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return ""; // a malformed escape (e.g. "%E0") is no circuit
  }
}

export function proxy(request: NextRequest) {
  if (hasCircuitPage(circuitId(request.nextUrl.pathname))) return NextResponse.next();
  // A path no route matches: Next renders the site's not-found page.
  return NextResponse.rewrite(new URL("/_unknown-circuit", request.url), { status: 404 });
}

export const config = {
  matcher: "/circuits/:id",
};
