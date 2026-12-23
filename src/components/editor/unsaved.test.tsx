// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuestionEditor } from "./QuestionEditor";
import { SolutionsEditor, type SolutionView } from "./SolutionsEditor";
import { TemplateEditor } from "./TemplateEditor";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const confirm = vi.fn(() => false);
beforeEach(() => {
  confirm.mockClear();
  vi.stubGlobal("confirm", confirm);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Would the browser ask before reloading or closing the tab? */
function asksOnReload() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Follows a link elsewhere in the app; says whether the person was asked first. */
function asksOnLink(init: MouseEventInit = {}, href = "/somewhere") {
  const link = document.body.appendChild(document.createElement("a"));
  link.href = href;
  let followed = false;
  // Stands for the app's own link handler, and keeps jsdom from navigating.
  link.addEventListener("click", (event) => {
    followed = !event.defaultPrevented;
    event.preventDefault();
  });
  const before = confirm.mock.calls.length;
  fireEvent.click(link, init);
  link.remove();
  const asked = confirm.mock.calls.length > before;
  // Saying no stays on the page.
  if (asked) expect(followed).toBe(false);
  return asked;
}

const expectNoWarning = () => {
  expect(asksOnReload()).toBe(false);
  expect(asksOnLink()).toBe(false);
};
const expectWarning = () => {
  expect(asksOnReload()).toBe(true);
  expect(asksOnLink()).toBe(true);
};

const saved = () => vi.fn().mockResolvedValue(Response.json({}));

describe("leaving with an unsaved question", () => {
  const editor = () => render(<QuestionEditor questionSetId="set1" questions={[]} />);
  const open = () => userEvent.click(screen.getByRole("button", { name: "Add question" }));

  it("does not ask while nothing has changed", async () => {
    editor();
    expectNoWarning();
    await open();
    expectNoWarning();
  });

  it("asks once something is typed, and not after it is taken out again", async () => {
    editor();
    await open();
    await userEvent.type(screen.getByLabelText("Question"), "x");
    expectWarning();
    await userEvent.clear(screen.getByLabelText("Question"));
    expectNoWarning();
  });

  it("does not ask for a new tab, a download or another site", async () => {
    editor();
    await open();
    await userEvent.type(screen.getByLabelText("Question"), "x");
    expect(asksOnLink({ metaKey: true })).toBe(false);
    expect(asksOnLink({ ctrlKey: true })).toBe(false);
    expect(asksOnLink({ button: 1 })).toBe(false);
    // Leaving the site reloads the page, which the browser asks about itself.
    expect(asksOnLink({}, "https://example.com/")).toBe(false);
    expect(asksOnLink({}, `${window.location.href}#main`)).toBe(false);
  });

  it("lets the link through when the person agrees", async () => {
    editor();
    await open();
    await userEvent.type(screen.getByLabelText("Question"), "x");
    confirm.mockReturnValueOnce(true);
    const link = document.body.appendChild(document.createElement("a"));
    link.href = "/somewhere";
    let followed = false;
    link.addEventListener("click", (event) => {
      followed = !event.defaultPrevented;
      event.preventDefault();
    });
    fireEvent.click(link);
    link.remove();
    expect(followed).toBe(true);
  });

  it("does not ask after cancelling", async () => {
    editor();
    await open();
    await userEvent.type(screen.getByLabelText("Question"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expectNoWarning();
  });

  it("does not ask after saving", async () => {
    vi.stubGlobal("fetch", saved());
    editor();
    await open();
    await userEvent.type(screen.getByLabelText("Question"), "Pick b");
    await userEvent.type(screen.getByLabelText("Option 1 text"), "a");
    await userEvent.type(screen.getByLabelText("Option 2 text"), "b");
    await userEvent.click(screen.getByLabelText("Option 2 is correct"));
    await userEvent.click(screen.getByRole("button", { name: "Add question" }));
    await waitFor(() => expect(screen.queryByLabelText("Question form")).toBeNull());
    expectNoWarning();
  });
});

describe("leaving with an unsaved worked solution", () => {
  const solution: SolutionView = {
    id: "s1",
    methodLabel: "loop",
    current: true,
    steps: [
      {
        instruction: "Start",
        code: "total = 0",
        explanation: "",
        alternatives: [],
        dependsOn: [],
        sourceSegmentIds: [],
      },
      {
        instruction: "Add",
        code: "total += 1",
        explanation: "",
        alternatives: [],
        dependsOn: [0],
        sourceSegmentIds: [],
      },
    ],
  };
  const edit = async () => {
    render(<SolutionsEditor questionId="q1" solutions={[solution]} />);
    expectNoWarning();
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
  };

  it("asks only when the open solution has changed", async () => {
    await edit();
    expectNoWarning();
    await userEvent.type(screen.getByLabelText(/^Method/), " again");
    expectWarning();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expectNoWarning();
  });

  it("does not ask after saving", async () => {
    vi.stubGlobal("fetch", saved());
    await edit();
    await userEvent.type(screen.getByLabelText(/^Method/), " again");
    await userEvent.click(screen.getByRole("button", { name: "Save solution" }));
    await waitFor(() => expect(screen.queryByLabelText("Solution")).toBeNull());
    expectNoWarning();
  });
});

describe("leaving with an unsaved template", () => {
  const change = (value: string) =>
    fireEvent.change(screen.getByLabelText(/Answer rule/), { target: { value } });

  it("asks while it differs from what was saved", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ example: { prompt: "p", answer: "1", distractors: [] } }),
        ),
    );
    render(<TemplateEditor questionId="q1" prompt="print(9 // 2)" template={null} variants={[]} />);
    expectNoWarning();
    change("a // 5");
    expectWarning();
    fireEvent.change(screen.getByLabelText(/Values, one per line/), {
      target: { value: "a = 1..9" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await screen.findByText("Template saved.");
    expectNoWarning();
    change("a // 6");
    expectWarning();
    change("a // 5");
    expectNoWarning();
  });
});
