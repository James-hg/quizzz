// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JoinSharedSet } from "./JoinSharedSet";

const push = vi.fn();
const apiFetch = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("@/lib/client/api", () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  errorMessage: (e: Error) => e.message,
}));
afterEach(() => {
  cleanup();
  push.mockReset();
  apiFetch.mockReset();
});

describe("JoinSharedSet", () => {
  it("adds a copy to a new course by default and opens that course", async () => {
    apiFetch.mockResolvedValue({ courseId: "c9", questionSetId: "s9" });
    const user = userEvent.setup();
    render(<JoinSharedSet code="abcdefgh2345" courses={[{ id: "c1", title: "CMPT 120" }]} />);
    await user.click(screen.getByRole("button", { name: "Add my copy" }));
    expect(apiFetch).toHaveBeenCalledWith("/api/shared/abcdefgh2345/join", {
      method: "POST",
      body: { newCourse: true },
    });
    expect(push).toHaveBeenCalledWith("/courses/c9");
  });

  it("can add it to one of the student's courses, and shows a failure plainly", async () => {
    apiFetch.mockRejectedValue(new Error("Share code not found"));
    const user = userEvent.setup();
    render(<JoinSharedSet code="abcdefgh2345" courses={[{ id: "c1", title: "CMPT 120" }]} />);
    await user.click(screen.getByRole("radio", { name: "CMPT 120" }));
    await user.click(screen.getByRole("button", { name: "Add my copy" }));
    expect(apiFetch.mock.calls[0]![1]).toMatchObject({ body: { courseId: "c1" } });
    expect(await screen.findByText("Share code not found")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});
