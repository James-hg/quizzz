import { describe, expect, it } from "vitest";
import { cleanDeep, cleanText } from "./text";

const NUL = "\u0000";
const HIGH = "\ud800";
const LOW = "\udc00";

describe("cleanText", () => {
  it("removes NUL and halves of surrogate pairs", () => {
    expect(cleanText(`a${NUL}b${HIGH}c${LOW}d`)).toBe("abcd");
    expect(cleanText(`${LOW}${HIGH}`)).toBe("");
  });

  it("keeps everything PostgreSQL can store", () => {
    const text = "Crème 中文 😀 👩‍👩‍👧 𝔸 \t\r\n \u0001 \u007f \ufffd";
    expect(cleanText(text)).toBe(text);
  });
});

describe("cleanDeep", () => {
  it("cleans nested values and object keys, and leaves other values alone", () => {
    const bytes = Buffer.from([0, 1, 2]);
    expect(
      cleanDeep({
        [`ti${NUL}tle`]: `x${NUL}`,
        list: [`y${HIGH}`, 1, true, null, { [`k${LOW}`]: [`z${NUL}😀`] }],
        bytes,
      }),
    ).toEqual({ title: "x", list: ["y", 1, true, null, { k: ["z😀"] }], bytes });
  });

  it("never changes a password field of a request body", () => {
    const password = `pass${NUL}${HIGH}word`;
    const body = { password, currentPassword: password, newPassword: password, name: password };
    expect(cleanDeep(body)).toEqual({ ...body, name: "password" });
  });

  it("copes with a very deeply nested value", () => {
    let value: unknown = `end${NUL}`;
    for (let i = 0; i < 100_000; i++) value = [value];
    let cleaned: unknown = cleanDeep(value);
    while (Array.isArray(cleaned)) cleaned = cleaned[0];
    expect(cleaned).toBe("end");
  });
});
