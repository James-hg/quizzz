// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthForm } from "./AuthForm";

const signUp = vi.hoisted(() => vi.fn(async () => ({ error: null })));
vi.mock("@/lib/client/auth-client", () => ({ authClient: { signUp: { email: signUp } } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
afterEach(cleanup);

describe("the sign-up name", () => {
  it("shows its limit and stops typing there", () => {
    render(<AuthForm mode="sign-up" />);
    const name = screen.getByLabelText("Name");
    expect(name).toHaveAttribute("maxlength", "80");
    expect(name).toHaveAccessibleDescription("Up to 80 characters.");
  });

  it("stays within the limit when a long email stands in for it", async () => {
    render(<AuthForm mode="sign-up" />);
    const email = `${"a".repeat(64)}@${"b".repeat(40)}.test`;
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() =>
      expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ name: email.slice(0, 80) })),
    );
  });
});
