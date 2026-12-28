// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NavBar } from "./NavBar";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/courses/c1",
}));
afterEach(cleanup);

describe("NavBar", () => {
  it("offers sign out when login is on", () => {
    render(<NavBar name="Ada" />);
    expect(screen.getByRole("button", { name: /sign out/i })).toBeInTheDocument();
    expect(screen.queryByText("Login off")).not.toBeInTheDocument();
  });

  it("links to the Feedback page with the page it was followed from", () => {
    render(<NavBar name="Ada" />);
    expect(screen.getByRole("link", { name: "Feedback" })).toHaveAttribute(
      "href",
      "/feedback?from=%2Fcourses%2Fc1",
    );
  });

  it("shows that login is off instead of a sign-out button", () => {
    render(<NavBar name="Local user" loginDisabled />);
    expect(screen.getByText("Login off")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign out/i })).not.toBeInTheDocument();
  });
});
