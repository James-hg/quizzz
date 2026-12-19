// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PassageText } from "./PassageText";

afterEach(cleanup);

const HOSTILE =
  '<script>window.hacked = 1</script><img src=x onerror="window.hacked = 2"><a href="javascript:alert(1)">x</a>';

describe("PassageText", () => {
  it("renders imported text, HTML and all, as plain text in either kind", () => {
    for (const kind of ["paragraph", "code"]) {
      const { container } = render(<PassageText text={HOSTILE} kind={kind} />);
      expect(container.querySelector("script, img, a")).toBeNull();
      expect(container.textContent).toBe(HOSTILE);
      cleanup();
    }
    expect((window as unknown as { hacked?: number }).hacked).toBeUndefined();
  });

  it("keeps code's line breaks and indents in a pre block", () => {
    const { container } = render(<PassageText text={"def f():\n    return 1"} kind="code" />);
    expect(container.querySelector("pre code")?.textContent).toBe("def f():\n    return 1");
  });
});
