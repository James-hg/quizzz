// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportItemView, ImportView } from "@/lib/client/types";
import { ImportReview } from "./ImportReview";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

type Payload = Extract<ImportItemView["payload"], { kind: "question" }>;

function item(
  id: string,
  position: number,
  payload: Partial<Payload> & { prompt: string },
  decision: ImportItemView["decision"] = "pending",
): ImportItemView {
  return {
    id,
    position,
    kind: "question",
    decision,
    warnings: [],
    sources: [],
    payload: {
      kind: "question",
      type: "mcq_single",
      options: [
        { id: "a", text: "x" },
        { id: "b", text: "y" },
      ],
      correctOptionIds: ["a"],
      ...payload,
    },
  };
}

function draft(items: ImportItemView[]): ImportView {
  return {
    id: "d1",
    courseId: "c1",
    status: "extracted",
    errorMessage: null,
    job: null,
    warnings: [],
    publishedQuestionSetId: null,
    source: { id: "doc1", filename: "quiz.docx", sizeBytes: 1000 },
    items,
  };
}

let requests: { url: string; method: string; body: unknown }[];
let respond: (body: unknown) => ImportView;

beforeEach(() => {
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ url, method: init?.method ?? "GET", body });
      return new Response(JSON.stringify({ import: respond(body) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const view = (initial: ImportView) =>
  render(<ImportReview initial={initial} existingSets={[]} defaultTitle="Quiz" />);

describe("Remove question number toggle", () => {
  it("offers a toggle only for prompts that carry a number", () => {
    view(
      draft([
        item("i1", 0, { prompt: "1. What is X?" }),
        item("i2", 1, { prompt: "2 + 2 = ?" }),
        item("i3", 2, { prompt: "What is Z?", originalPrompt: "3. What is Z?" }),
      ]),
    );
    expect(screen.getAllByLabelText("Remove question number")).toHaveLength(2);
    const second = screen.getByRole("article", { name: "Question 2" });
    expect(within(second).queryByLabelText("Remove question number")).not.toBeInTheDocument();
  });

  it("previews the stripped text before applying, and shows the original once applied", () => {
    view(
      draft([
        item("i1", 0, { prompt: "1. What is X?" }),
        item("i3", 1, { prompt: "What is Z?", originalPrompt: "3. What is Z?" }),
      ]),
    );
    const first = screen.getByRole("article", { name: "Question 1" });
    expect(within(first).getByLabelText("Remove question number")).not.toBeChecked();
    expect(within(first).getByText(/Would become:/)).toHaveTextContent("What is X?");

    const second = screen.getByRole("article", { name: "Question 2" });
    expect(within(second).getByLabelText("Remove question number")).toBeChecked();
    expect(within(second).getByText(/Original:/)).toHaveTextContent("3. What is Z?");
  });

  it("applies through the item edit endpoint without accepting a pending item", async () => {
    respond = () =>
      draft([item("i1", 0, { prompt: "What is X?", originalPrompt: "1. What is X?" }, "pending")]);
    const user = userEvent.setup();
    view(draft([item("i1", 0, { prompt: "1. What is X?" })]));

    await user.click(screen.getByLabelText("Remove question number"));

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: "/api/imports/d1/items/i1",
      method: "PATCH",
      body: {
        edit: { prompt: "What is X?", originalPrompt: "1. What is X?" },
        decision: "pending",
      },
    });
    await waitFor(() => expect(screen.getByLabelText("Remove question number")).toBeChecked());
  });

  it("restores the exact original when unchecked", async () => {
    respond = () => draft([item("i1", 0, { prompt: "Question 2: What is X?" })]);
    const user = userEvent.setup();
    view(
      draft([item("i1", 0, { prompt: "What is X?", originalPrompt: "Question 2: What is X?" })]),
    );

    await user.click(screen.getByLabelText("Remove question number"));

    expect(requests[0]!.body).toMatchObject({
      edit: { prompt: "Question 2: What is X?", originalPrompt: null },
    });
    await waitFor(() => expect(screen.getByLabelText("Remove question number")).not.toBeChecked());
  });

  it("keeps an accepted item accepted and an excluded item excluded", async () => {
    const initial = draft([
      item("e1", 0, { prompt: "1. Edited one" }, "edited"),
      item("x1", 1, { prompt: "2. Excluded one" }, "excluded"),
    ]);
    respond = () => initial;
    const user = userEvent.setup();
    view(initial);
    const [first, second] = screen.getAllByLabelText("Remove question number");
    await user.click(first!);
    await user.click(second!);

    expect(requests.map((r) => (r.body as { decision: string }).decision)).toEqual([
      "accepted",
      "excluded",
    ]);
  });

  it("hides the toggle once the import is published", () => {
    view({
      ...draft([item("i1", 0, { prompt: "1. What is X?" }, "accepted")]),
      status: "published",
      publishedQuestionSetId: "s1",
    });
    expect(screen.queryByLabelText("Remove question number")).not.toBeInTheDocument();
  });

  it("clears the remembered original when you type your own wording", async () => {
    respond = () => draft([]);
    const user = userEvent.setup();
    view(draft([item("i1", 0, { prompt: "What is X?", originalPrompt: "1. What is X?" })]));

    await user.click(screen.getByRole("button", { name: "Edit" }));
    const box = screen.getByLabelText("Question");
    await user.clear(box);
    await user.type(box, "What is Y?");
    await user.click(screen.getByRole("button", { name: "Save and accept" }));

    expect(requests[0]!.body).toMatchObject({
      edit: { prompt: "What is Y?", originalPrompt: null },
      decision: "accepted",
    });
  });

  it("leaves the remembered original alone when only options change", async () => {
    respond = () => draft([]);
    const user = userEvent.setup();
    view(draft([item("i1", 0, { prompt: "What is X?", originalPrompt: "1. What is X?" })]));

    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Save and accept" }));

    expect((requests[0]!.body as { edit: Record<string, unknown> }).edit).not.toHaveProperty(
      "originalPrompt",
    );
  });

  describe("images from the document", () => {
    const image = (alt: string) => ({ imageId: "11111111-1111-4111-8111-111111111111", alt });

    it("shows the picture with its description", () => {
      view(draft([item("i1", 0, { prompt: "What is shown?", image: image("A stack of plates") })]));
      expect(screen.getByRole("img", { name: "A stack of plates" })).toHaveAttribute(
        "src",
        "/api/images/11111111-1111-4111-8111-111111111111",
      );
      expect(screen.getByLabelText("Describe the image")).toHaveValue("A stack of plates");
    });

    it("cannot be accepted until the image has a description", () => {
      view(draft([item("i1", 0, { prompt: "What is shown?", image: image("") })]));
      expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
      expect(screen.getByText(/Required: the question can be accepted/)).toBeInTheDocument();
    });

    it("saves a description without accepting or excluding the item", async () => {
      const initial = draft([item("i1", 0, { prompt: "What is shown?", image: image("") })]);
      respond = () => initial;
      const user = userEvent.setup();
      view(initial);

      await user.type(screen.getByLabelText("Describe the image"), "  A stack of plates ");
      await user.click(screen.getByRole("button", { name: "Save description" }));

      expect(requests[0]).toMatchObject({
        url: "/api/imports/d1/items/i1",
        method: "PATCH",
        body: {
          edit: {
            image: { imageId: "11111111-1111-4111-8111-111111111111", alt: "A stack of plates" },
          },
          decision: "pending",
        },
      });
    });

    it("drops the image on request", async () => {
      const initial = draft([item("i1", 0, { prompt: "What is shown?", image: image("Plates") })]);
      respond = () => initial;
      const user = userEvent.setup();
      view(initial);
      await user.click(screen.getByRole("button", { name: "Remove image" }));
      expect(requests[0]!.body).toMatchObject({ edit: { image: null }, decision: "pending" });
    });

    it("shows no image controls for questions without one, or once published", () => {
      view(draft([item("i1", 0, { prompt: "Plain question" })]));
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
      cleanup();
      view({
        ...draft([item("i1", 0, { prompt: "Q", image: image("Plates") }, "accepted")]),
        status: "published",
        publishedQuestionSetId: "s1",
      });
      expect(screen.getByRole("img", { name: "Plates" })).toBeInTheDocument();
      expect(screen.queryByLabelText("Describe the image")).not.toBeInTheDocument();
    });
  });
});

describe("Warnings, sources and retry", () => {
  const warn = (code: string, message: string) => ({ code, message });

  it("filters warnings by kind", async () => {
    const d = draft([item("i1", 0, { prompt: "Q?" })]);
    d.warnings = [
      warn("no_text_page", "Page 2 has no text."),
      warn("no_text_page", "Page 5 has no text."),
      warn("multi_column", "Page 3 looks like two columns."),
    ];
    const user = userEvent.setup();
    view(d);
    const list = () =>
      within(screen.getByRole("heading", { name: "Things to check" }).parentElement!);

    expect(list().getAllByRole("listitem")).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "multi column (1)" }));
    expect(list().getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("Page 3 looks like two columns.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "All (3)" }));
    expect(list().getAllByRole("listitem")).toHaveLength(3);
  });

  it("shows where each source passage came from", () => {
    const i = item("i1", 0, { prompt: "Q?" });
    i.sources = [{ ordinal: 4, kind: "paragraph", text: "len([]) is 0", location: "slide 3" }];
    view(draft([i]));
    expect(screen.getByText("slide 3:")).toBeInTheDocument();
  });

  it("offers to read a failed import again and then shows its progress", async () => {
    const failed = {
      ...draft([]),
      status: "failed" as const,
      errorMessage: "Reading took too long.",
    };
    const processing = {
      ...draft([]),
      status: "processing" as const,
      job: {
        id: "j2",
        type: "import_extract",
        status: "queued",
        progress: 0,
        stepLabel: "Queued",
        error: null,
        retryAt: null,
      },
    } as unknown as ImportView;
    respond = () => processing;
    const user = userEvent.setup();
    view(failed);
    // Once reading restarts, the progress screen asks for the first step.
    const base = fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) =>
        url.includes("/advance")
          ? new Response(JSON.stringify({ job: processing.job, advanced: false }), { status: 200 })
          : base(url, init),
      ),
    );

    expect(screen.getByText("Reading took too long.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try this file again" }));
    expect(requests[0]).toMatchObject({ url: "/api/imports/d1/retry", method: "POST" });
    await waitFor(() => expect(screen.getByText("Reading your file")).toBeInTheDocument());
  });
});

describe("unsaved edits", () => {
  /** Would the browser ask before reloading or closing the tab? */
  const asksOnReload = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const picture = item("i1", 0, {
    prompt: "What is drawn?",
    image: { imageId: "img1", alt: "A list" },
  });

  it("counts an image description until it is put back", async () => {
    view(draft([picture]));
    const description = screen.getByLabelText("Describe the image");
    expect(asksOnReload()).toBe(false);
    await userEvent.type(description, " of numbers");
    expect(asksOnReload()).toBe(true);
    await userEvent.clear(description);
    await userEvent.type(description, "A list");
    expect(asksOnReload()).toBe(false);
  });

  it("counts an edited question, not one that is only open", async () => {
    view(draft([item("i1", 0, { prompt: "What is X?" })]));
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(asksOnReload()).toBe(false);
    // Ticking the other answer and back again changes nothing.
    await userEvent.click(screen.getByLabelText("Option 2 is correct"));
    expect(asksOnReload()).toBe(true);
    await userEvent.click(screen.getByLabelText("Option 1 is correct"));
    expect(asksOnReload()).toBe(false);
    await userEvent.type(screen.getByLabelText("Option 1 text"), "!");
    expect(asksOnReload()).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(asksOnReload()).toBe(false);
  });

  it("asks before publishing without an edit that was not saved", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    view(draft([item("i1", 0, { prompt: "What is X?" }, "accepted")]));
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.type(screen.getByLabelText("Question"), " Now?");
    await userEvent.click(screen.getByRole("button", { name: "Publish accepted questions" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(requests).toEqual([]);
    expect(screen.getByLabelText("Question")).toHaveValue("What is X? Now?");
  });
});
