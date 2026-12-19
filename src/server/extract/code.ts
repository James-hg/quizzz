import "server-only";
import type { Block, ExtractResult, Warning } from "@/lib/schemas";
import { Corrupt } from "./errors";
import { extensionOf } from "./limits";
import { decodeText, MAX_TEXT_BLOCKS } from "./text";
import type { Extractor, UploadedFile } from "./types";

/**
 * Source files as study material. The code is untrusted text: it is never run, compiled or
 * imported, only split into readable pieces. Each top-level function or class becomes one
 * code block (with the comments just above it), runs of top-level statements (imports,
 * constants) are grouped, and a piece longer than LONG_UNIT lines is split again at the next
 * level in (the methods of a class) or, failing that, into chunks. Every block keeps its
 * 1-based line range, so a citation can say "lines 12–30".
 *
 * Splitting is by indentation (Python) or by braces outside strings and comments (Java, C,
 * C++, JavaScript). It is a reading aid, not a parser: odd code still imports, in plainer pieces.
 */

export const SOURCE_LANGUAGES: Record<string, { language: string; label: string }> = {
  py: { language: "python", label: "Python (.py)" },
  java: { language: "java", label: "Java (.java)" },
  c: { language: "c", label: "C (.c)" },
  h: { language: "c", label: "C header (.h)" },
  cpp: { language: "cpp", label: "C++ (.cpp)" },
  js: { language: "javascript", label: "JavaScript (.js)" },
};

/** A piece longer than this is split further. */
export const LONG_UNIT = 80;
/** Pieces that cannot be split by structure are cut into chunks of this many lines. */
const CHUNK = 60;

/** A run of lines, [start, end) as 0-based indexes. */
type Unit = { start: number; end: number };

const blank = (line: string) => line.trim() === "";

// ---------------------------------------------------------------- Python

const PY_HEADER = /^(?:async\s+def|def|class)\s/;
const PY_LEAD = /^(?:@|#)/;

/** Indentation of each line, carrying the previous one through blank lines and string bodies. */
function pythonDepths(lines: string[]): { indent: number[]; inString: boolean[] } {
  const indent: number[] = [];
  const inString: boolean[] = [];
  let open: string | null = null;
  for (const line of lines) {
    inString.push(open !== null);
    indent.push(line.replace(/\t/g, "    ").search(/\S/));
    // Track triple-quoted strings so a docstring's unindented lines do not end a function.
    for (const m of line.matchAll(/"""|'''/g)) {
      if (open === null) open = m[0];
      else if (open === m[0]) open = null;
    }
  }
  return { indent, inString };
}

function splitPython(lines: string[], range: Unit, level: number): Unit[] {
  const { indent, inString } = pythonDepths(lines);
  const units: Unit[] = [];
  // Assigned inside `start` too, so TypeScript must not narrow it to null.
  let current = null as Unit | null;
  let isDef = false;
  let lead: number | null = null; // first comment or decorator waiting for what follows
  const start = (i: number, def: boolean) => {
    if (current) units.push(current);
    current = { start: lead ?? i, end: i + 1 };
    isDef = def;
    lead = null;
  };
  for (let i = range.start; i < range.end; i++) {
    const line = lines[i]!;
    if (blank(line) || inString[i]) {
      if (current && lead === null) current.end = i + 1;
      continue;
    }
    const at = indent[i]!;
    const body = line.trim();
    if (at !== level) {
      // Deeper lines belong to what is open; shallower ones (a class header above its
      // methods) start the first piece.
      if (current) {
        current.end = i + 1;
        lead = null;
      } else start(i, false);
      continue;
    }
    if (PY_HEADER.test(body)) start(i, true);
    else if (PY_LEAD.test(body)) lead ??= i;
    else if (current && !isDef && lead === null) current.end = i + 1;
    else start(i, false);
  }
  if (current) units.push(current);
  if (lead !== null) units.push({ start: lead, end: range.end });
  return units;
}

// ---------------------------------------------------------------- brace languages

/** Brace depth at the start and end of every line, ignoring strings, characters and comments. */
function braceDepths(
  lines: string[],
  language: string,
): { before: number[]; after: number[]; ends: string[] } {
  const before: number[] = [];
  const after: number[] = [];
  const ends: string[] = [];
  let depth = 0;
  let block = false; // inside /* */
  let template = false; // inside a JavaScript `template`
  for (const line of lines) {
    before.push(depth);
    let lastCode = "";
    for (let i = 0; i < line.length; i++) {
      const c = line[i]!;
      const next = line[i + 1];
      if (block) {
        if (c === "*" && next === "/") {
          block = false;
          i++;
        }
        continue;
      }
      if (template) {
        if (c === "\\") i++;
        else if (c === "`") template = false;
        continue;
      }
      if (c === "/" && next === "/") break;
      if (c === "/" && next === "*") {
        block = true;
        i++;
        continue;
      }
      if (c === '"' || c === "'") {
        for (i++; i < line.length && line[i] !== c; i++) if (line[i] === "\\") i++;
        lastCode = c;
        continue;
      }
      if (c === "`" && language === "javascript") {
        template = true;
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}") depth = Math.max(0, depth - 1);
      if (!/\s/.test(c)) lastCode = c;
    }
    after.push(depth);
    ends.push(lastCode);
  }
  return { before, after, ends };
}

const C_LEAD = /^(?:\/\/|\/\*|\*|@)/;

function splitBraces(lines: string[], range: Unit, level: number, language: string): Unit[] {
  const { before, after, ends } = braceDepths(lines, language);
  const units: Unit[] = [];
  let current: Unit | null = null;
  let lead: number | null = null; // first comment line waiting for the next statement
  let complete = true; // the previous statement at this level has finished
  let multiLine = false;
  for (let i = range.start; i < range.end; i++) {
    const line = lines[i]!;
    const body = line.trim();
    if (blank(line)) {
      if (current && !complete) current.end = i + 1;
      continue;
    }
    if (before[i]! === level && complete && (C_LEAD.test(body) || body.startsWith("#"))) {
      if (body.startsWith("#")) {
        // Preprocessor lines group with other top-level one-liners.
        if (current && !multiLine) current.end = i + 1;
        else {
          if (current) units.push(current);
          current = { start: lead ?? i, end: i + 1 };
          multiLine = false;
        }
        lead = null;
        continue;
      }
      lead ??= i;
      continue;
    }
    if (before[i]! === level && complete && body !== "}" && !body.startsWith("}")) {
      // A new statement at this level.
      const oneLine = after[i] === level && (ends[i] === ";" || ends[i] === "}");
      if (current && !multiLine && oneLine && lead === null) {
        current.end = i + 1;
      } else {
        if (current) units.push(current);
        current = { start: lead ?? i, end: i + 1 };
        multiLine = !oneLine;
      }
      lead = null;
      complete = oneLine;
      continue;
    }
    // Inside a statement (or closing one).
    if (!current) current = { start: lead ?? i, end: i + 1 };
    current.end = i + 1;
    lead = null;
    multiLine = true;
    if (after[i] === level && (ends[i] === "}" || ends[i] === ";")) complete = true;
    else if (after[i]! < level) complete = true;
  }
  if (current) units.push(current);
  if (lead !== null) units.push({ start: lead, end: range.end });
  return units;
}

// ---------------------------------------------------------------- splitting and blocks

function chunks(unit: Unit): Unit[] {
  const out: Unit[] = [];
  for (let start = unit.start; start < unit.end; start += CHUNK) {
    out.push({ start, end: Math.min(unit.end, start + CHUNK) });
  }
  return out;
}

function trimUnit(lines: string[], unit: Unit): Unit | null {
  let { start, end } = unit;
  while (start < end && blank(lines[start]!)) start++;
  while (end > start && blank(lines[end - 1]!)) end--;
  return end > start ? { start, end } : null;
}

export function splitSource(lines: string[], language: string): Unit[] {
  const whole = { start: 0, end: lines.length };
  const split = (range: Unit, level: number) =>
    language === "python"
      ? splitPython(lines, range, level * 4)
      : splitBraces(lines, range, level, language);

  const refine = (unit: Unit, level: number): Unit[] => {
    if (unit.end - unit.start <= LONG_UNIT) return [unit];
    if (level < 2) {
      // Split the body one level in: the class header stays with the first piece.
      const inner = split(unit, level + 1)
        .map((u) => trimUnit(lines, u))
        .filter((u): u is Unit => u !== null);
      // A class header on its own (a line or two above the first method) joins that method.
      if (inner.length > 2 && inner[0]!.end - unit.start <= 3) {
        inner.splice(0, 2, { start: unit.start, end: inner[1]!.end });
      }
      if (inner.length > 1) {
        inner[0] = { start: unit.start, end: inner[0]!.end };
        inner[inner.length - 1] = { start: inner[inner.length - 1]!.start, end: unit.end };
        for (let k = 1; k < inner.length; k++)
          inner[k] = { start: inner[k - 1]!.end, end: inner[k]!.end };
        return inner.flatMap((u) => refine(u, level + 1));
      }
    }
    return chunks(unit);
  };

  const top = split(whole, 0)
    .map((u) => trimUnit(lines, u))
    .filter((u): u is Unit => u !== null);
  // Units must cover the file in order without overlapping; anything else falls back to chunks.
  const ordered = top.every((u, k) => k === 0 || u.start >= top[k - 1]!.end);
  const units = ordered && top.length > 0 ? top : chunks(whole);
  return units
    .flatMap((u) => refine(u, 0))
    .map((u) => trimUnit(lines, u))
    .filter((u): u is Unit => u !== null);
}

export function extractSource(
  lines: string[],
  language: string,
  signal: AbortSignal,
): ExtractResult {
  if (signal.aborted) throw signal.reason ?? new Error("aborted");
  const warnings: Warning[] = [];
  const units = splitSource(lines, language);
  if (signal.aborted) throw signal.reason ?? new Error("aborted");
  const kept = units.slice(0, MAX_TEXT_BLOCKS);
  if (kept.length < units.length) {
    warnings.push({
      code: "too_many_blocks",
      message: `Only the first ${MAX_TEXT_BLOCKS} pieces were imported.`,
    });
  }
  const blocks: Block[] = kept.map((u, k) => ({
    id: `b${k}`,
    kind: "code",
    text: lines.slice(u.start, u.end).join("\n"),
    language,
    anchor: { type: "line", line: u.start + 1, ...(u.end > u.start + 1 ? { endLine: u.end } : {}) },
  }));
  return { blocks, assets: [], warnings, meta: { format: language } };
}

/** One extractor per extension, since an extractor is told only the bytes. */
export const sourceCodeExtractors: Extractor[] = Object.entries(SOURCE_LANGUAGES).map(
  ([extension, { language, label }]) => ({
    name: `source-${extension}`,
    formats: [{ extension, label }],
    canHandle: (file: UploadedFile) => extensionOf(file.filename) === extension,
    async extract(buffer, _limits, signal) {
      const lines = decodeText(buffer);
      if (lines.every(blank)) throw new Corrupt("This file has no code.");
      return extractSource(lines, language, signal);
    },
  }),
);
