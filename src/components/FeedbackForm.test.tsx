// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackForm } from "./FeedbackForm";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockClear();
});

const message = () => screen.getByLabelText("Your message");
const submit = () => userEvent.click(screen.getByRole("button", { name: "Send" }));
async function fill(text = "The run button does nothing") {
  await userEvent.click(screen.getByLabelText("Something is broken"));
  await userEvent.type(message(), text);
}
/** The bodies of the requests made so far. */
const bodies = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string));
const asksOnReload = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe("FeedbackForm", () => {
  it("sends what was written, with the page unless it is removed", async () => {
    const fetch = vi.fn().mockImplementation(async () => Response.json({}, { status: 201 }));
    vi.stubGlobal("fetch", fetch);
    render(<FeedbackForm from="/courses/[id]" />);
    const include = screen.getByRole("checkbox", { name: /include the page you came from/i });
    expect(include).toBeChecked();
    expect(screen.getByText("/courses/[id]")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /you may email me/i })).not.toBeChecked();

    await fill();
    await submit();
    expect(await screen.findByText("Sent. Thank you.")).toBeInTheDocument();
    expect(bodies(fetch)[0]).toMatchObject({
      kind: "broken",
      message: "The run button does nothing",
      mayEmail: false,
      page: "/courses/[id]",
    });
    expect(message()).toHaveValue("");
    expect(refresh).toHaveBeenCalled();

    await userEvent.click(include);
    await fill("Second");
    await submit();
    expect(bodies(fetch)[1]).not.toHaveProperty("page");
    expect(bodies(fetch)[1].clientKey).not.toBe(bodies(fetch)[0].clientKey);
  });

  it("offers no page when you did not come from one", () => {
    render(<FeedbackForm from={null} />);
    expect(screen.queryByRole("checkbox", { name: /include the page/i })).not.toBeInTheDocument();
  });

  it("keeps the text when sending fails, and retries with the same key until it changes", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetch);
    render(<FeedbackForm from={null} />);
    await fill();
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the server");
    expect(message()).toHaveValue("The run button does nothing");
    expect(screen.getByLabelText("Something is broken")).toBeChecked();

    await submit();
    await userEvent.type(message(), "!");
    await submit();
    const [first, second, third] = bodies(fetch);
    expect(second.clientKey).toBe(first.clientKey);
    expect(third.clientKey).not.toBe(first.clientKey);
  });

  it("does not send a message of only spaces", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(<FeedbackForm from={null} />);
    await fill("   ");
    fireEvent.submit(screen.getByRole("form", { name: "Send feedback" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Write a message.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("warns before unsent text is lost, and not once it is sent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => Response.json({})),
    );
    render(<FeedbackForm from={null} />);
    expect(asksOnReload()).toBe(false);
    await fill();
    expect(asksOnReload()).toBe(true);
    await submit();
    await screen.findByText("Sent. Thank you.");
    expect(asksOnReload()).toBe(false);
  });
});
