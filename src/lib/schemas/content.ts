import { z } from "zod";

export const courseLanguageSchema = z.enum(["python", "java", "c", "cpp", "javascript"]);

/** A day that exists (leap years included). There is no year 0, which the database refuses. */
const isoDate = z.iso
  .date("must be a real date, as YYYY-MM-DD")
  .refine((date) => !date.startsWith("0000"), "must be a real date, as YYYY-MM-DD");

export const createCourseSchema = z.object({
  title: z.string().trim().min(1).max(120),
  subject: z.string().trim().min(1).max(120),
  language: courseLanguageSchema.nullish(),
  examDate: isoDate.nullish(),
});

export const updateCourseSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    subject: z.string().trim().min(1).max(120),
    language: courseLanguageSchema.nullable(),
    examDate: isoDate.nullable(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, "at least one field is required");

export const createQuestionSetSchema = z.object({ title: z.string().trim().min(1).max(120) });
export const renameQuestionSetSchema = createQuestionSetSchema;

/** Question ids in their new order; must be exactly the set's current questions. */
export const reorderSchema = z.object({ questionIds: z.array(z.uuid()).min(1) });

/** Where a joined shared set goes: one of the student's courses, or a new course. */
export const joinSharedSetSchema = z.union([
  z.strictObject({ courseId: z.uuid() }),
  z.strictObject({ newCourse: z.literal(true) }),
]);
export type JoinSharedSetInput = z.infer<typeof joinSharedSetSchema>;
