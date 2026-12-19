import "server-only";
import { registerDefaultExtractors } from "@/server/extract/defaults";
import { registerDetector } from "./detectors";
import { detectDocxQuestions } from "./docx-detector";

/** Registers the built-in extractors and their question detectors. Safe to call repeatedly. */
export function ensureImportersRegistered(): void {
  registerDefaultExtractors();
  registerDetector("docx", detectDocxQuestions);
  // Markdown quizzes: numbered questions with the right option in **bold**. Plain text cannot
  // mark an answer, and code files are material only, so neither has a detector.
  registerDetector("markdown", detectDocxQuestions);
  // PDFs: numbered questions with lettered options, the right one in bold.
  registerDetector("pdf", detectDocxQuestions);
  // Slides: numbered questions and lettered options in the text, the right one in bold.
  registerDetector("pptx", detectDocxQuestions);
}
