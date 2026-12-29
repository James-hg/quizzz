import { z } from "zod";

/**
 * Notes a person writes about particular wrong answers: one per wrong choice, or a short list of
 * common wrong answers. Answer data, like the key: a student sees a note only for an answer they
 * gave.
 */

export const NOTE_MAX_CHARS = 500;
export const MAX_WRONG_ANSWERS = 20;

const note = z
  .string()
  .trim()
  .max(NOTE_MAX_CHARS, `keep a note under ${NOTE_MAX_CHARS} characters`);
const wrongAnswer = z.string().trim().min(1, "a wrong answer cannot be empty").max(2_000);
const writtenNote = note.min(1, "each wrong answer needs a note");

/** Editor content for multiple choice: option id to note. An empty note is no note. */
export const choiceNotesSchema = z.record(z.string().min(1).max(64), note);

/** Editor content for typed answers. */
export const wrongAnswersSchema = z
  .array(z.object({ answer: wrongAnswer, note: writtenNote }))
  .max(MAX_WRONG_ANSWERS);

/** Editor content for fill-in questions: `blank` counts from 0. */
export const wrongBlankAnswersSchema = z
  .array(z.object({ blank: z.number().int().min(0), answer: wrongAnswer, note: writtenNote }))
  .max(MAX_WRONG_ANSWERS);

/** The `question_revisions.answer_notes` column. Null when there are no notes. */
export const answerNotesSchema = z.object({
  choices: z.record(z.string(), z.string()).optional(),
  answers: z
    .array(
      z.object({
        answer: z.string(),
        note: z.string(),
        blank: z.number().int().min(0).optional(),
      }),
    )
    .optional(),
});

export type AnswerNotes = z.infer<typeof answerNotesSchema>;

/** A note as a student is shown it, about the answer they gave. */
export type ShownNote = {
  note: string;
  /** The wrong choice it is about, where the student picked several. */
  optionId?: string;
  /** The blank it is about, counting from 1. */
  blank?: number;
};
