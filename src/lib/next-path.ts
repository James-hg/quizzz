/** The request header `src/proxy.ts` sets to the page being asked for. */
export const PAGE_PATH_HEADER = "x-quizzz-path";

/**
 * Where to go after signing in. Only a path inside this app is accepted, so a crafted link
 * cannot send someone to another site ("//evil.example", "/\\evil.example", "https://…").
 */
export function safeNextPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 300) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}
