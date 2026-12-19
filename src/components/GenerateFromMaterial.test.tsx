// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GenerateFromMaterial } from "./GenerateFromMaterial";
import { resetAiConsentCache } from "./AiConsent";
import { AI_NOTICE } from "@/lib/ai-consent";

const job = (over: Record<string, unknown>) => ({
  id: "j1",
  type: "generate_questions",
  status: "queued",
  progress: 0,
  stepLabel: "Queued",
  error: null,
  retryAt: null,
  createdAt: "",
  finishedAt: null,
  ...over,
});

let calls: { url: string; body: unknown }[];
let routes: Record<string, () => { status?: number; body: unknown }>;

beforeEach(() => {
  calls = [];
  resetAiConsentCache();
  routes = {
    "/api/ai/consent": () => ({ body: { accepted: true, noticeVersion: "v1", notice: "" } }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const route = routes[url];
      if (!route) return new Response("{}", { status: 404 });
      const r = route();
      return new Response(JSON.stringify(r.body), {
        status: r.status ?? 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const view = () => render(<GenerateFromMaterial sourceDocumentId="d1" courseId="c1" />);

describe("GenerateFromMaterial", () => {
  it("drafts questions, follows the job, and links to the review queue", async () => {
    routes["/api/ai/generate-from-material"] = () => ({
      status: 202,
      body: { job: job({}), questionSetId: "s1" },
    });
    routes["/api/jobs/j1/advance"] = () => ({
      body: {
        job: job({
          status: "succeeded",
          progress: 100,
          stepLabel: "Done: 3 questions ready to review",
        }),
        advanced: true,
      },
    });
    const user = userEvent.setup();
    view();
    await user.selectOptions(screen.getByLabelText("How many"), "10");
    await user.click(screen.getByRole("button", { name: "Draft questions" }));

    await waitFor(() =>
      expect(screen.getByText(/3 questions ready to review/)).toBeInTheDocument(),
    );
    expect(calls.find((c) => c.url === "/api/ai/generate-from-material")?.body).toEqual({
      sourceDocumentId: "d1",
      count: 10,
    });
    expect(screen.getByRole("link", { name: "Open the review queue" })).toHaveAttribute(
      "href",
      "/courses/c1/review",
    );
  });

  it("shows why a job failed and lets you try again", async () => {
    routes["/api/ai/generate-from-material"] = () => ({
      status: 202,
      body: { job: job({}), questionSetId: "s1" },
    });
    routes["/api/jobs/j1/advance"] = () => ({
      body: {
        job: job({
          status: "failed",
          error: "There is not enough material here to write reliable questions.",
        }),
        advanced: true,
      },
    });
    const user = userEvent.setup();
    view();
    await user.click(screen.getByRole("button", { name: "Draft questions" }));
    expect(await screen.findByText(/not enough material/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Draft questions" })).toBeEnabled();
  });

  it("does not start a job when the notice is declined", async () => {
    routes["/api/ai/consent"] = () => ({
      body: { accepted: false, noticeVersion: "v1", notice: AI_NOTICE },
    });
    const user = userEvent.setup();
    view();
    await user.click(screen.getByRole("button", { name: "Draft questions" }));
    const decline = await screen.findByRole("button", { name: /No thanks/ });
    await user.click(decline);
    expect(await screen.findByText(/stays off until you accept/)).toBeInTheDocument();
    expect(calls.some((c) => c.url === "/api/ai/generate-from-material")).toBe(false);
  });
});
