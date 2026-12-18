// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ParsonsInput, type Arrangement } from "./ParsonsInput";

afterEach(cleanup);

const LINES = [
  { id: "b4", text: "print(i)" },
  { id: "zq", text: "for i in range(3):" },
  { id: "x0", text: "print(i + 1)" },
];

function Harness({ onValue }: { onValue?: (v: Arrangement) => void }) {
  const [value, setValue] = useState<Arrangement>({ lineIds: [], indents: [] });
  return (
    <ParsonsInput
      lines={LINES}
      indentMatters
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue?.(next);
      }}
    />
  );
}

describe("ParsonsInput", () => {
  it("can be completed with the keyboard alone, and announces each change", async () => {
    const user = userEvent.setup();
    let latest: Arrangement = { lineIds: [], indents: [] };
    render(<Harness onValue={(v) => (latest = v)} />);

    // Add print(i) first, then the loop, then fix the order and the indent, all via keyboard.
    screen.getByRole("button", { name: 'Add "print(i)" to the end of your solution' }).focus();
    await user.keyboard("{Enter}");
    screen
      .getByRole("button", { name: 'Add "for i in range(3):" to the end of your solution' })
      .focus();
    await user.keyboard("{Enter}");
    screen.getByRole("button", { name: 'Move "for i in range(3):" up' }).focus();
    await user.keyboard("{Enter}");
    screen.getByRole("button", { name: 'Indent "print(i)"' }).focus();
    await user.keyboard("{Enter}");

    expect(latest).toEqual({ lineIds: ["zq", "b4"], indents: [0, 1] });
    expect(screen.getByText('"print(i)" is now at indent level 1.')).toBeInTheDocument();
    // The distractor is still available, unmarked.
    expect(screen.getByRole("button", { name: /Add "print\(i \+ 1\)"/ })).toBeInTheDocument();
  });

  it("removes a placed line back to the available list", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: /Add "print\(i\)"/ }));
    await user.click(screen.getByRole("button", { name: 'Remove "print(i)" from your solution' }));
    expect(screen.getByRole("button", { name: /Add "print\(i\)"/ })).toBeInTheDocument();
    expect(screen.getByText('Removed "print(i)".')).toBeInTheDocument();
  });

  it("hides indent controls when indentation does not count", () => {
    render(
      <ParsonsInput
        lines={LINES}
        indentMatters={false}
        value={{ lineIds: ["b4"], indents: [0] }}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: /Indent/ })).toBeNull();
  });
});
