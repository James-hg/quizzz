import "server-only";
import { z } from "zod";

const optionalString = z
  .string()
  .trim()
  .transform((value) => (value === "" ? undefined : value))
  .optional();

function isLoopbackUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export const envSchema = z.object({
  DATABASE_URL: z.string().min(1).pipe(z.url()),
  BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  BETTER_AUTH_URL: z.url(),
  AI_PROVIDER: z.enum(["gemini", "disabled"]).default("disabled"),
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: optionalString,
  // Where the model is called, for tests. Only an address on this machine is accepted, so the
  // setting can never send the API key or a student's text anywhere else.
  GEMINI_BASE_URL: optionalString.refine(
    (value) => value === undefined || isLoopbackUrl(value),
    "may only be an address on this machine (127.0.0.1 or localhost)",
  ),
  // Where uploads are kept: a folder on this machine, or a private Supabase Storage bucket.
  STORAGE_DRIVER: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["local", "supabase"]).default("local"),
  ),
  STORAGE_DIR: optionalString,
  SUPABASE_URL: optionalString.refine(
    (value) => value === undefined || value.startsWith("https://") || isLoopbackUrl(value),
    "must be an https address",
  ),
  SUPABASE_SERVICE_ROLE_KEY: optionalString,
  SUPABASE_BUCKET: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().min(1).default("quizzz"),
  ),
  // Local-only escape hatch: skip login and act as a built-in local user. Refused in production.
  AUTH_DISABLED: z.preprocess(
    (value) =>
      typeof value === "string" ? ["1", "true", "yes"].includes(value.trim().toLowerCase()) : value,
    z.boolean().default(false),
  ),
  // Where sample course fixtures live (default: fixtures/sample-courses in the project).
  SAMPLES_DIR: optionalString,
  AI_REQUESTS_PER_HOUR: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().default(30),
  ),
  AI_REQUESTS_PER_MINUTE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().max(1000).default(10),
  ),
  AI_REQUESTS_PER_DAY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().max(100000).default(100),
  ),
  AI_GLOBAL_REQUESTS_PER_DAY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().max(1000000).default(500),
  ),
  AI_MAX_CONCURRENT_CALLS: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().max(100).default(2),
  ),
  AI_MAX_INPUT_CHARS: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().max(1000000).default(100000),
  ),
  AI_MAX_OUTPUT_TOKENS: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().max(65536).default(4096),
  ),
  MAX_IMAGE_BYTES: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce
      .number()
      .int()
      .positive()
      .default(2 * 1024 * 1024),
  ),
  /** Uploads larger than this are read by a content job in steps instead of during the upload. */
  IMPORT_SYNC_MAX_BYTES: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce
      .number()
      .int()
      .positive()
      .default(2 * 1024 * 1024),
  ),
  MAX_UPLOAD_BYTES: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce
      .number()
      .int()
      .positive()
      .default(10 * 1024 * 1024),
  ),
});

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  - ${i}`).join("\n")}`);
    this.name = "EnvError";
  }
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new EnvError(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  const required =
    result.data.STORAGE_DRIVER === "supabase"
      ? (["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const)
      : (["STORAGE_DIR"] as const);
  const missing = required.filter((name) => !result.data[name]);
  if (missing.length) {
    throw new EnvError(
      missing.map((name) => `${name}: required when STORAGE_DRIVER=${result.data.STORAGE_DRIVER}`),
    );
  }
  if (result.data.AUTH_DISABLED && source.NODE_ENV === "production") {
    // Skipping login on a server that other people can reach would hand them every account's data.
    throw new EnvError([
      "AUTH_DISABLED: login cannot be turned off when NODE_ENV=production. Unset it, or run `npm run dev`.",
    ]);
  }
  return result.data;
}

let cached: Env | undefined;

/** Parsed process env, validated on first use. Throws EnvError naming each bad variable. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
