// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountData } from "./AccountData";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AccountData", () => {
  it("deletes only with the password and an explicit confirmation", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: { code: "wrong_password", message: "That password is not right." } },
          { status: 403 },
        ),
      );
    vi.stubGlobal("fetch", fetch);
    render(<AccountData canDelete />);
    const button = screen.getByRole("button", { name: "Delete my account" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText("Your password"), { target: { value: "nope" } });
    expect(button.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText("That password is not right.")).toBeTruthy());
    expect(fetch.mock.calls[0]![1]).toMatchObject({ method: "DELETE" });
  });

  it("has no delete form when sign-in is off", () => {
    render(<AccountData canDelete={false} />);
    expect(screen.queryByRole("button", { name: "Delete my account" })).toBeNull();
    expect(screen.getByRole("button", { name: "Export my data" })).toBeTruthy();
  });
});
