import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { config, proxy } from "./proxy";

const request = (path: string) => new NextRequest(new URL(path, "http://apexgpt.test"));

describe("the circuits proxy (F9.4)", () => {
  it("lets known circuits through", () => {
    const response = proxy(request("/circuits/yas_marina"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it.each([
    "/circuits/imola",
    "/circuits/Spa",
    "/circuits/%E0",
    "/circuits/yas_marina%20",
  ])("answers 404 for %s", (path) => {
    const response = proxy(request(path));
    expect(response.status).toBe(404);
    expect(response.headers.get("x-middleware-rewrite")).toContain("/_unknown-circuit");
  });

  it("only runs on circuit pages", () => {
    expect(config.matcher).toBe("/circuits/:id");
  });
});
