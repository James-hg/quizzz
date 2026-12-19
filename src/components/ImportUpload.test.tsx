// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImportUpload } from "./ImportUpload";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const formats = [
  { extension: "pdf", label: "PDF (.pdf)" },
  { extension: "pptx", label: "PowerPoint (.pptx)" },
  { extension: "md", label: "Markdown (.md)" },
];
let sent: FormData | undefined;

beforeEach(() => {
  sent = undefined;
  push.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      sent = init?.body as FormData;
      return new Response(JSON.stringify({ import: { id: "d9" } }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const setup = () =>
  render(<ImportUpload courseId="c1" formats={formats} maxUploadBytes={10 * 1024 * 1024} />);
// jsdom's form validation does not see files set by user-event, so submit the form directly.
const submit = () =>
  fireEvent.submit(screen.getByRole("button", { name: "Upload and review" }).closest("form")!);
const file = (name: string) => new File(["x"], name);

describe("ImportUpload", () => {
  it("lists exactly the formats the server gave", () => {
    setup();
    expect(
      screen.getByText(/PDF \(\.pdf\), PowerPoint \(\.pptx\), Markdown \(\.md\)/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Document")).toHaveAttribute("accept", ".pdf,.pptx,.md");
  });

  it("sends questions-and-material by default", async () => {
    const user = userEvent.setup();
    setup();
    await user.upload(screen.getByLabelText("Document"), file("quiz.pdf"));
    submit();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/imports/d9"));
    expect(sent?.get("kind")).toBe("both");
  });

  it("sends study-material-only when chosen", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByLabelText(/Study material only/));
    await user.upload(screen.getByLabelText("Document"), file("slides.pptx"));
    submit();
    await waitFor(() => expect(sent?.get("kind")).toBe("material"));
  });

  it("refuses a file type the server does not read, without uploading", async () => {
    const user = userEvent.setup({ applyAccept: false });
    setup();
    await user.upload(screen.getByLabelText("Document"), file("data.csv"));
    submit();
    expect(await screen.findByText(/not a supported file type/)).toBeInTheDocument();
    expect(sent).toBeUndefined();
  });
});
