import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "./proxy";

/** What the page will read: Proxy hands changed request headers on under this prefix. */
const passedOn = (request: NextRequest) =>
  proxy(request).headers.get("x-middleware-request-x-quizzz-path");

describe("proxy", () => {
  it("passes the page's path and query on to the page", () => {
    expect(passedOn(new NextRequest("http://localhost/courses/abc?tab=1"))).toBe(
      "/courses/abc?tab=1",
    );
    expect(passedOn(new NextRequest("http://localhost/"))).toBe("/");
  });

  it("replaces a path the client claims", () => {
    const request = new NextRequest("http://localhost/settings", {
      headers: { "x-quizzz-path": "//evil.example" },
    });
    expect(passedOn(request)).toBe("/settings");
  });

  it("leaves API routes, assets and the code runner alone", () => {
    const matches = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);
    for (const path of ["/", "/settings", "/join/abc", "/apiary"]) {
      expect(matches(path), path).toBe(true);
    }
    for (const path of ["/api/courses", "/_next/static/chunk.js", "/runner/js-worker.js"]) {
      expect(matches(path), path).toBe(false);
    }
  });
});
