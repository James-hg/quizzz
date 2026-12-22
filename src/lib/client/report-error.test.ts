// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let report: (error: unknown, source?: string) => void;
const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("fetch", fetchMock);
  report = (await import("./report-error")).reportClientError;
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

describe("reportClientError", () => {
  it("sends the error and the page once", () => {
    report(new TypeError("boom"));
    report(new TypeError("boom"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/errors");
    expect(JSON.parse(init.body as string)).toMatchObject({
      name: "TypeError",
      message: "boom",
      path: "/",
    });
  });

  it("ignores expected errors, extensions and the student's own programs", () => {
    report(Object.assign(new Error("no"), { name: "ApiClientError" }));
    report(new DOMException("stopped", "AbortError"));
    report(new Error("ResizeObserver loop completed with undelivered notifications."));
    report(new Error("theirs"), "http://localhost/runner/js-worker.js");
    report(Object.assign(new Error("ext"), { stack: "at chrome-extension://abc/x.js:1:1" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not mistake a folder called runner for the code runner", () => {
    const stack = "Error: boom\n    at f (/home/runner/work/app/src/page.tsx:1:2)";
    report(Object.assign(new Error("boom"), { stack }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops after ten different errors on one page", () => {
    for (let i = 0; i < 20; i++) report(new Error(`e${i}`));
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it("never throws", () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("blocked");
    });
    expect(() => report(new Error("x"))).not.toThrow();
    expect(() => report(undefined)).not.toThrow();
  });
});
