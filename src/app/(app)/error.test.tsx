// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ErrorPage from "./error";

vi.mock("next/navigation", () => ({ usePathname: () => "/courses/c1/progress" }));
afterEach(cleanup);

describe("the error page", () => {
  it("offers to tell us what happened, from the page that failed", () => {
    render(<ErrorPage error={Object.assign(new Error("boom"), { digest: "1" })} retry={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Tell us what happened" })).toHaveAttribute(
      "href",
      "/feedback?from=%2Fcourses%2Fc1%2Fprogress",
    );
  });
});
