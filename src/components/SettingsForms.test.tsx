// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MotionForm, ProfileForm } from "./SettingsForms";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
afterEach(cleanup);

const profile = { email: "local@quizzz.local", displayName: "", timezone: "UTC" };

describe("ProfileForm", () => {
  it("lets a signed-in user edit their email", () => {
    render(<ProfileForm profile={profile} timezones={["UTC"]} />);
    expect(screen.getByLabelText("Email")).not.toHaveAttribute("readonly");
  });

  it("keeps the email read-only, with a reason, while login is off", () => {
    render(<ProfileForm profile={profile} timezones={["UTC"]} emailLocked />);
    const email = screen.getByLabelText("Email");
    expect(email).toHaveAttribute("readonly");
    expect(email).toHaveAccessibleDescription(/login is turned off/i);
  });
});

describe("MotionForm", () => {
  it("saves the choice, and puts the box back when saving fails", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ user: {} }))
      .mockResolvedValueOnce(
        Response.json({ error: { code: "x", message: "Could not save." } }, { status: 500 }),
      );
    vi.stubGlobal("fetch", fetch);
    render(<MotionForm reduceMotion={false} />);
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    fireEvent.click(box);
    await waitFor(() => expect(screen.getByText("Saved.")).toBeTruthy());
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ reduceMotion: true });
    fireEvent.click(box);
    await waitFor(() => expect(screen.getByText("Could not save.")).toBeTruthy());
    expect(box.checked).toBe(true);
    vi.unstubAllGlobals();
  });
});
