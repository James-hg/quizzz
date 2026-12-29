import "server-only";
import type { Block, ExtractResult, TextRun, Warning } from "@/lib/schemas";
import { Corrupt } from "./errors";
import { extensionOf, textEncodingOf } from "./limits";
import {
  answerEntries,
  answerLine,
  answerListHeader,
  choiceLetter,
  endsAnswerBlock,
  startsAnswerBlock,
} from "./quiz-lines";
import type { Extractor, UploadedFile } from "./types";

/**
 * Plain text and Markdown. Both are read as untrusted text: nothing is executed or rendered as
 * HTML. Markdown markup becomes plain text plus bold/italic/code runs (raw HTML stays literal
 * text, never markup). Every block is anchored to its 1-based line range, and Markdown blocks
 * also to the headings above them.
 */

/** More blocks than this in one file is not study material; the rest is left out with a warning. */
export const MAX_TEXT_BLOCKS = 20_000;

export function decodeText(buffer: Buffer): string[] {
  // The decoder drops the byte order mark.
  const text = new TextDecoder(textEncodingOf(buffer)).decode(buffer);
  return text.replace(/\r\n?/g, "\n").split("\n");
}

function checkAbort(signal: AbortSignal, index: number) {
  if (index % 1000 === 0 && signal.aborted) throw signal.reason ?? new Error("aborted");
}

// ---------------------------------------------------------------- inline Markdown

/**
 * `**bold**`, `__bold__`, `*italic*`, `_italic_`, `` `code` ``, links and images, and backslash
 * escapes, as runs of plain text. Anything else (including HTML tags) is kept as typed.
 */
export function inlineRuns(source: string): TextRun[] {
  const runs: TextRun[] = [];
  const push = (text: string, style: Omit<TextRun, "text"> = {}) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (
      last &&
      Boolean(last.bold) === Boolean(style.bold) &&
      Boolean(last.italic) === Boolean(style.italic) &&
      Boolean(last.code) === Boolean(style.code)
    ) {
      last.text += text;
    } else {
      runs.push({ text, ...style });
    }
  };
  const pattern =
    /\\([\\`*_{}[\]()#+\-.!|>])|(`+)([\s\S]*?[^`])\2(?!`)|!\[([^\]]*)\]\([^)]*\)|\[([^\]]+)\]\(([^)\s]*)[^)]*\)|(\*\*|__)(?=\S)([\s\S]*?\S)\7|(\*|_)(?=\S)([\s\S]*?\S)\9(?![\w*])/g;
  let at = 0;
  for (const m of source.matchAll(pattern)) {
    push(source.slice(at, m.index));
    if (m[1] !== undefined) push(m[1]);
    else if (m[2] !== undefined)
      push(m[3]!.trim() === "" ? m[3]! : m[3]!.replace(/^ | $/g, ""), { code: true });
    else if (m[4] !== undefined) push(m[4] ? `[image: ${m[4]}]` : "[image]");
    else if (m[5] !== undefined) {
      for (const inner of inlineRuns(m[5])) push(inner.text, inner);
      if (m[6] && m[6] !== m[5]) push(` (${m[6]})`);
    } else if (m[7] !== undefined) {
      for (const inner of inlineRuns(m[8]!)) push(inner.text, { ...inner, bold: true });
    } else if (m[9] !== undefined) {
      for (const inner of inlineRuns(m[10]!)) push(inner.text, { ...inner, italic: true });
    }
    at = m.index + m[0].length;
  }
  push(source.slice(at));
  return runs;
}

const plain = (runs: TextRun[]) => runs.map((r) => r.text).join("");
const styled = (runs: TextRun[]) => runs.some((r) => r.bold || r.italic || r.code);

// ---------------------------------------------------------------- shared block building

class Builder {
  blocks: Block[] = [];
  warnings: Warning[] = [];
  private truncated = false;

  add(block: Omit<Block, "id">) {
    if (block.text.trim() === "") return;
    if (this.blocks.length >= MAX_TEXT_BLOCKS) {
      if (!this.truncated) {
        this.truncated = true;
        this.warnings.push({
          code: "too_many_blocks",
          message: `Only the first ${MAX_TEXT_BLOCKS} paragraphs were imported.`,
          anchor: block.anchor,
        });
      }
      return;
    }
    this.blocks.push({ id: `b${this.blocks.length}`, ...block });
  }
}

const lineAnchor = (line: number, endLine: number, headingPath?: string[]) => {
  // A skipped level (## straight after the title) leaves an empty slot; it is not a heading.
  const path = headingPath?.filter(Boolean) ?? [];
  return {
    type: "line" as const,
    line,
    ...(endLine > line ? { endLine } : {}),
    ...(path.length > 0 ? { headingPath: path } : {}),
  };
};

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

/** How far below an "A)" line its "B)" is looked for. */
const CHOICE_LOOKAHEAD = 30;

/** Markdown emphasis around a quiz line ("**Answer: B**") does not change what it is. */
const bare = (line: string) => line.trim().replace(/^[*_]{1,3}|[*_]{1,3}$/g, "");

/**
 * Whether a line that would continue the paragraph or list item above starts a block of its own:
 * quiz lines are often written one under another with no blank line between them.
 */
function startsQuizBlock(lines: string[], i: number, above: string[], bullet: boolean): boolean {
  const line = bare(lines[i]!);
  const underChoice = bullet || Boolean(choiceLetter(bare(above[0]!)));
  // Under a question, "Answer: choose one" is more of the question.
  if (startsAnswerBlock(line) && (underChoice || answerLine(line)?.letters !== null)) return true;
  if (endsAnswerBlock(bare(above[above.length - 1]!))) return true;
  // "Answers:" over "1. B" starts the list at the end.
  if (answerListHeader(line)) {
    const next = lines.slice(i + 1, i + CHOICE_LOOKAHEAD).find((l) => l.trim() !== "");
    return next !== undefined && answerEntries(bare(next)) !== null;
  }
  const letter = choiceLetter(line);
  if (!letter) return false;
  if (choiceLetter(bare(above[0]!))) return true;
  // The first choice: only when a "B" follows, since "A." also starts ordinary sentences.
  if (letter !== "A") return false;
  for (let j = i + 1; j < Math.min(lines.length, i + CHOICE_LOOKAHEAD); j++) {
    if (lines[j]!.trim() === "") return false;
    if (choiceLetter(bare(lines[j]!)) === "B") return true;
  }
  return false;
}

// ---------------------------------------------------------------- plain text

export function extractPlainText(lines: string[], signal: AbortSignal): ExtractResult {
  const out = new Builder();
  let para: { start: number; end: number; text: string[] } | null = null;
  const flush = () => {
    if (para)
      out.add({
        kind: "paragraph",
        text: para.text.join(" "),
        anchor: lineAnchor(para.start, para.end),
      });
    para = null;
  };
  lines.forEach((raw, i) => {
    checkAbort(signal, i);
    const line = raw.trimEnd();
    const n = i + 1;
    if (line.trim() === "") return flush();
    const item = LIST_ITEM.exec(line);
    if (item) {
      flush();
      out.add({
        kind: "list_item",
        text: item[3]!.trim(),
        listLevel: Math.min(Math.floor(item[1]!.replace(/\t/g, "    ").length / 2), 8),
        anchor: lineAnchor(n, n),
      });
      return;
    }
    if (para) {
      para.text.push(line.trim());
      para.end = n;
    } else para = { start: n, end: n, text: [line.trim()] };
  });
  flush();
  return { blocks: out.blocks, assets: [], warnings: out.warnings, meta: { format: "txt" } };
}

// ---------------------------------------------------------------- Markdown

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?/;

export function extractMarkdown(lines: string[], signal: AbortSignal): ExtractResult {
  const out = new Builder();
  const headings: string[] = [];
  let open: {
    kind: "paragraph" | "list_item" | "table";
    start: number;
    end: number;
    text: string[];
    listLevel?: number;
    /** A list item marked "-", "*" or "+": a choice, where a numbered one is a question. */
    bullet?: boolean;
  } | null = null;

  const flush = () => {
    if (!open) return;
    const source = open.kind === "table" ? open.text.join("\n") : open.text.join(" ");
    const runs = open.kind === "table" ? [{ text: source }] : inlineRuns(source);
    out.add({
      kind: open.kind,
      text: plain(runs),
      ...(styled(runs) ? { runs } : {}),
      ...(open.listLevel !== undefined ? { listLevel: open.listLevel } : {}),
      anchor: lineAnchor(open.start, open.end, headings),
    });
    open = null;
  };

  let i = 0;
  while (i < lines.length) {
    checkAbort(signal, i);
    const raw = lines[i]!;
    const n = i + 1;
    const line = raw.trimEnd();

    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const marker = fence[1]!;
      const body: string[] = [];
      let j = i + 1;
      const closing = new RegExp(`^ {0,3}${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`);
      while (j < lines.length && !closing.test(lines[j]!)) body.push(lines[j++]!);
      if (j >= lines.length) {
        out.warnings.push({
          code: "unclosed_code_block",
          message: `A code block that starts on line ${n} is never closed; it runs to the end of the file.`,
          anchor: lineAnchor(n, n),
        });
      }
      const end = Math.min(j + 1, lines.length);
      const language = fence[2]
        ?.toLowerCase()
        .replace(/[^a-z0-9+#.-]/g, "")
        .slice(0, 40);
      out.add({
        kind: "code",
        text: body.join("\n"),
        ...(language ? { language } : {}),
        anchor: lineAnchor(n, end, headings),
      });
      i = j + 1;
      continue;
    }

    if (line.trim() === "") {
      flush();
      i++;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const level = heading[1]!.length;
      const runs = inlineRuns(heading[2] ?? "");
      const text = plain(runs).trim();
      headings.length = Math.min(headings.length, level - 1);
      out.add({ kind: "heading", text, anchor: lineAnchor(n, n, headings) });
      if (text) headings[level - 1] = text;
      // A heading's own path is the headings above it; later blocks sit under it too.
      for (let k = 0; k < headings.length; k++) headings[k] ??= "";
      i++;
      continue;
    }

    if (RULE.test(line)) {
      flush();
      i++;
      continue;
    }

    // Indented code (four spaces or a tab) after a blank line, outside a list.
    if (!open && /^(?: {4}|\t)/.test(raw)) {
      const body: string[] = [];
      let j = i;
      while (j < lines.length && (/^(?: {4}|\t)/.test(lines[j]!) || lines[j]!.trim() === "")) {
        body.push(lines[j]!.replace(/^(?: {4}|\t)/, ""));
        j++;
      }
      while (body.length > 0 && body[body.length - 1]!.trim() === "") {
        body.pop();
        j--;
      }
      out.add({ kind: "code", text: body.join("\n"), anchor: lineAnchor(n, j, headings) });
      i = j;
      continue;
    }

    const text = line.replace(QUOTE, "");
    const item = LIST_ITEM.exec(text);
    if (item) {
      flush();
      const indent = item[1]!.replace(/\t/g, "    ").length;
      open = {
        kind: "list_item",
        start: n,
        end: n,
        text: [item[3]!.trim()],
        listLevel: Math.min(Math.floor(indent / 2), 8),
        bullet: !/\d/.test(item[2]!),
      };
    } else if (/^\s*\|/.test(text)) {
      if (open?.kind !== "table") {
        flush();
        open = { kind: "table", start: n, end: n, text: [] };
      }
      // The separator row (| --- | :-: |) carries no content.
      if (!/^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-*:?\s*$/.test(text)) {
        open.text.push(
          text
            .trim()
            .replace(/^\||\|$/g, "")
            .split("|")
            .map((c) => c.trim())
            .join(" | "),
        );
      }
      open.end = n;
    } else if (
      open &&
      open.kind !== "table" &&
      !startsQuizBlock(lines, i, open.text, Boolean(open.bullet))
    ) {
      open.text.push(text.trim());
      open.end = n;
    } else {
      flush();
      open = { kind: "paragraph", start: n, end: n, text: [text.trim()] };
    }
    i++;
  }
  flush();
  return { blocks: out.blocks, assets: [], warnings: out.warnings, meta: { format: "md" } };
}

// ---------------------------------------------------------------- extractors

function requireText(lines: string[]) {
  if (lines.every((l) => l.trim() === "")) throw new Corrupt("This file has no text.");
}

export const textExtractor: Extractor = {
  name: "text",
  formats: [{ extension: "txt", label: "Plain text (.txt)" }],
  canHandle: (file: UploadedFile) => extensionOf(file.filename) === "txt",
  async extract(buffer, _limits, signal) {
    const lines = decodeText(buffer);
    requireText(lines);
    return extractPlainText(lines, signal);
  },
};

export const markdownExtractor: Extractor = {
  name: "markdown",
  formats: [{ extension: "md", label: "Markdown (.md)" }],
  canHandle: (file: UploadedFile) => extensionOf(file.filename) === "md",
  async extract(buffer, _limits, signal) {
    const lines = decodeText(buffer);
    requireText(lines);
    return extractMarkdown(lines, signal);
  },
};
