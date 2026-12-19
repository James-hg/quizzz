// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShareSetPanel, formatCode } from "./ShareSetPanel";

const apiFetch = vi.fn();
vi.mock("@/lib/client/api", () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  errorMessage: (e: Error) => e.message,
}));
afterEach(() => {
  cleanup();
  apiFetch.mockReset();
});

const SHARE = { code: "abcdefgh2345", path: "/join/abcdefgh2345", title: "Week 3", createdAt: "x" };

describe("ShareSetPanel", () => {
  it("groups a code for reading", () => {
    expect(formatCode("abcdefgh2345")).toBe("abcd-efgh-2345");
  });

  it("publishes with one button, says what is left out, and that students stay private", async () => {
    apiFetch.mockResolvedValue({ share: SHARE, sharedCount: 4, leftOutCount: 1 });
    const user = userEvent.setup();
    render(<ShareSetPanel setId="s1" initial={{ share: null, sharedCount: 4, leftOutCount: 1 }} />);
    expect(screen.getByText(/You won.t see who joined or how they do/)).toBeInTheDocument();
    expect(
      screen.getByText(/1 is left out because it isn.t ready to practise/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Get a share link" }));
    expect(apiFetch).toHaveBeenCalledWith("/api/question-sets/s1/share", { method: "POST" });
    expect(await screen.findByText("abcd-efgh-2345")).toBeInTheDocument();
    expect(screen.getByText(/\/join\/abcdefgh2345$/)).toBeInTheDocument();
  });

  it("cannot share a set with nothing to practise", () => {
    render(<ShareSetPanel setId="s1" initial={{ share: null, sharedCount: 0, leftOutCount: 3 }} />);
    expect(screen.getByRole("button", { name: "Get a share link" })).toBeDisabled();
  });

  it("stops sharing after a confirmation, from the keyboard", async () => {
    apiFetch.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(
      <ShareSetPanel setId="s1" initial={{ share: SHARE, sharedCount: 2, leftOutCount: 0 }} />,
    );
    screen.getByRole("button", { name: "Stop sharing" }).focus();
    await user.keyboard("{Enter}");
    screen.getByRole("button", { name: "Yes, stop sharing" }).focus();
    await user.keyboard("{Enter}");
    expect(apiFetch).toHaveBeenCalledWith("/api/question-sets/s1/share", { method: "DELETE" });
    expect(await screen.findByRole("button", { name: "Get a share link" })).toBeInTheDocument();
  });
});
