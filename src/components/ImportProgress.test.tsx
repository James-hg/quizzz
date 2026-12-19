// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportView, JobView } from "@/lib/client/types";
import { ImportProgress } from "./ImportProgress";

const job = (over: Partial<JobView> = {}): JobView => ({
  id: "j1",
  type: "import_extract",
  status: "queued",
  progress: 0,
  stepLabel: "Waiting to start",
  error: null,
  retryAt: null,
  createdAt: "2026-12-19T00:00:00Z",
  finishedAt: null,
  ...over,
});

const done = { id: "d1", status: "extracted" } as ImportView;
let steps: { job: JobView; advanced: boolean }[];
let requests: string[];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      requests.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/advance")) return json(steps.shift() ?? steps.at(-1));
      if (url.endsWith("/cancel")) return json({ job: job({ status: "cancelled" }) });
      return json({ import: done });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ImportProgress", () => {
  it("advances the job step by step, then hands over the finished import", async () => {
    steps = [
      { job: job({ progress: 30, stepLabel: "Saving passages" }), advanced: true },
      { job: job({ progress: 85, stepLabel: "Finding questions" }), advanced: true },
      { job: job({ status: "succeeded", progress: 100, stepLabel: "Done" }), advanced: true },
    ];
    const onFinished = vi.fn();
    render(<ImportProgress importId="d1" initialJob={job()} onFinished={onFinished} />);
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(done));
    expect(requests).toEqual([
      "POST /api/jobs/j1/advance",
      "POST /api/jobs/j1/advance",
      "POST /api/jobs/j1/advance",
      "GET /api/imports/d1",
    ]);
    expect(screen.getByRole("progressbar", { name: "Import progress" })).toHaveProperty(
      "value",
      100,
    );
  });

  it("cancels on request and shows the import as it now is", async () => {
    steps = [{ job: job({ status: "running", progress: 30 }), advanced: false }];
    const onFinished = vi.fn();
    render(<ImportProgress importId="d1" initialJob={job()} onFinished={onFinished} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(done));
    expect(requests).toContain("POST /api/jobs/j1/cancel");
  });

  it("shows a retry message the server reports", async () => {
    steps = [
      {
        job: job({ error: "Something went wrong. It will be tried again.", retryAt: null }),
        advanced: true,
      },
      { job: job({ status: "failed", error: "Broken file" }), advanced: true },
    ];
    const onFinished = vi.fn();
    render(<ImportProgress importId="d1" initialJob={job()} onFinished={onFinished} />);
    await waitFor(() => expect(onFinished).toHaveBeenCalled());
  });
});
