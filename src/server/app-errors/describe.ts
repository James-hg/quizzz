/**
 * Turns an error into text that is safe to keep: what broke and where, without what the student
 * typed, ids, addresses or secrets.
 */
export type ErrorText = { name: string; message: string; stack: string | null };

const MAX_MESSAGE = 300;
const MAX_FRAMES = 12;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Also drops control characters, since these lines are printed in a terminal. */
function scrub(text: string): string {
  return (
    text
      .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
      .replace(/\?[^\s:)]*/g, "")
      .replace(UUID, "[id]")
      .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}(?![^\s]*:\d)/gi, "[email]")
      .replace(/\/join\/[^/\s:)]+/g, "/join/[code]")
      // Double quotes hold values ("..." is not valid JSON); names are in single quotes.
      .replace(/"[^"]*"?/g, "[text]")
      .replace(/\b(?=[\w-]*\d)[\w-]{24,}\b/g, "[id]")
      .trim()
  );
}

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
const textField = (value: unknown, key: string): string | null => {
  const found = field(value, key);
  return typeof found === "string" && found ? found : null;
};

/** A failed query's message repeats its values, so only its code, constraint and SQL are kept. */
function databaseMessage(error: unknown): string | null {
  const source = textField(error, "query") ? (field(error, "cause") ?? error) : error;
  const code = textField(source, "code");
  const query = textField(error, "query");
  if (!query && !(code && textField(source, "severity"))) return null;
  const constraint = textField(source, "constraint_name");
  return ["Database error", code, constraint, query ? `in: ${query}` : null]
    .filter(Boolean)
    .join(" ");
}

/** Only the lines that name a place in the code: the first lines repeat the message. */
function frames(stack: string): string | null {
  const lines = stack
    .split("\n")
    .filter((line) => /^\s*at \S/.test(line) || /^\S*@\S+:\d+/.test(line))
    .slice(0, MAX_FRAMES)
    .map((line) => scrub(line).slice(0, 300));
  return lines.length ? lines.join("\n") : null;
}

export function describeError(error: unknown): ErrorText {
  const name = textField(error, "name") ?? "Error";
  const raw =
    databaseMessage(error) ??
    textField(error, "message") ??
    (typeof error === "string" ? error : "(no message)");
  const stack = textField(error, "stack");
  return {
    name: scrub(name).slice(0, 80) || "Error",
    message: scrub(raw).slice(0, MAX_MESSAGE) || "(no message)",
    stack: stack ? frames(stack) : null,
  };
}

/** `/question-sets/6f…/edit` → `/question-sets/[id]/edit`, so one bug is one row. */
export function describeRoute(path: string): string {
  const clean = path
    .split(/[?#]/)[0]!
    .split("/")
    .map((part, i, all) => (all[i - 1] === "join" && part ? "[code]" : part))
    .map((part) => (/^\d+$/.test(part) ? "[id]" : part))
    .join("/");
  return scrub(clean).slice(0, 200);
}

/** "Chrome 159 on Android": enough to try it again, too little to pick out a person. */
export function describeBrowser(userAgent: string | null): string | null {
  if (!userAgent) return null;
  const system = /iPhone|iPad/.test(userAgent)
    ? "iOS"
    : /Android/.test(userAgent)
      ? "Android"
      : /Windows/.test(userAgent)
        ? "Windows"
        : /Mac OS X/.test(userAgent)
          ? "macOS"
          : /CrOS/.test(userAgent)
            ? "ChromeOS"
            : /Linux/.test(userAgent)
              ? "Linux"
              : "an unknown system";
  const browsers: [string, RegExp][] = [
    ["Edge", /Edg\w*\/(\d+)/],
    ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
    ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
    ["Safari", /Version\/(\d+).*Safari/],
  ];
  for (const [name, pattern] of browsers) {
    const version = pattern.exec(userAgent)?.[1];
    if (version) return `${name} ${version} on ${system}`;
  }
  return `Another browser on ${system}`;
}
