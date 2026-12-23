import { fileTypeFromBuffer } from "file-type";
import { Corrupt, NotUtf8, TooLarge, UnsupportedFormat } from "./errors";
import type { ExtractLimits, UploadedFile } from "./types";

export const DEFAULT_LIMITS: ExtractLimits = {
  maxUploadBytes: 10 * 1024 * 1024,
  maxZipEntries: 1000,
  maxZipTotalBytes: 100 * 1024 * 1024,
  maxZipEntryBytes: 20 * 1024 * 1024,
  timeoutMs: 30_000,
};

export function limitsFromEnv(env: { MAX_UPLOAD_BYTES: number }): ExtractLimits {
  return { ...DEFAULT_LIMITS, maxUploadBytes: env.MAX_UPLOAD_BYTES };
}

type Family = "zip" | "pdf" | "text";

const EXTENSION_FAMILY: Record<string, Family> = {
  docx: "zip",
  pptx: "zip",
  xlsx: "zip",
  pdf: "pdf",
  txt: "text",
  md: "text",
  csv: "text",
  py: "text",
  java: "text",
  c: "text",
  h: "text",
  cpp: "text",
  js: "text",
};

const OOXML_MIME_BY_EXTENSION: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot + 1).toLowerCase();
}

/** UTF-16 announces itself with a byte order mark. Anything else is read as UTF-8. */
export function textEncodingOf(buffer: Buffer): "utf-8" | "utf-16le" | "utf-16be" {
  const [first, second, third, fourth] = buffer;
  // FF FE 00 00 is the UTF-32 mark, which is not read.
  if (first === 0xff && second === 0xfe && !(third === 0 && fourth === 0)) return "utf-16le";
  if (first === 0xfe && second === 0xff) return "utf-16be";
  return "utf-8";
}

/**
 * Text has no magic bytes, so this refuses what is recognisably something else, then requires the
 * whole file to decode. A marked UTF-16 file is judged after decoding: its bytes hold zeros, and
 * its mark can pass for the start of an audio file.
 */
async function assertText(buffer: Buffer): Promise<void> {
  const encoding = textEncodingOf(buffer);
  if (encoding === "utf-8") {
    const binary = buffer.subarray(0, 8192).includes(0) || (await fileTypeFromBuffer(buffer));
    if (binary) throw new UnsupportedFormat();
  }
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(buffer);
  } catch {
    throw new NotUtf8();
  }
  if (encoding !== "utf-8" && text.includes("\0")) throw new UnsupportedFormat();
}

/**
 * Checks size and that the bytes match the claimed extension (magic bytes, not just the name).
 * Returns the file with the detected MIME type attached.
 */
export async function validateUpload(
  buffer: Buffer,
  file: UploadedFile,
  limits: ExtractLimits,
): Promise<UploadedFile & { detectedMime: string }> {
  if (buffer.length > limits.maxUploadBytes) throw new TooLarge(limits.maxUploadBytes);
  if (buffer.length === 0) throw new Corrupt("This file is empty.");

  const extension = extensionOf(file.filename);
  const family = EXTENSION_FAMILY[extension];
  if (!family) throw new UnsupportedFormat();

  if (family === "text") {
    await assertText(buffer);
    return { ...file, detectedMime: "text/plain" };
  }

  const detected = await fileTypeFromBuffer(buffer);

  if (family === "pdf") {
    if (detected?.mime !== "application/pdf") {
      throw detected ? new UnsupportedFormat() : new Corrupt();
    }
    return { ...file, detectedMime: detected.mime };
  }

  // OOXML (a ZIP container): the bytes must be a ZIP, and must not be a different OOXML type.
  if (!detected) throw new Corrupt();
  const isZip = detected.mime === "application/zip" || detected.mime.includes("openxmlformats");
  if (!isZip) throw new UnsupportedFormat();
  const expected = OOXML_MIME_BY_EXTENSION[extension];
  if (detected.mime.includes("openxmlformats") && detected.mime !== expected) {
    throw new UnsupportedFormat("The file contents do not match its extension.");
  }
  return { ...file, detectedMime: detected.mime };
}
