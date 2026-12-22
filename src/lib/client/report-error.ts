/**
 * Tells our own server about a crash in this browser (see docs/error-reports.md). Never throws,
 * and says nothing to the student: the page shows its own message where there is one.
 */
const MAX_PER_PAGE = 10;
const sent = new Set<string>();

/** Not faults in the app: noise from the browser, extensions, and the student's own programs. */
const IGNORED_MESSAGE = /ResizeObserver loop|^Script error\.?$/;
const IGNORED_SOURCE =
  /\/runner\/(?:[\w-]+-worker\.js|pyodide\/|clang\/)|\b(chrome|moz|safari-web)-extension:/;
/** Expected, and already shown to the student where they happen. */
const IGNORED_NAME = new Set(["AbortError", "ApiClientError"]);

export function reportClientError(error: unknown, source = ""): void {
  try {
    // By shape, not `instanceof`: a DOMException is not an Error everywhere.
    const {
      name = "Error",
      message = String(error),
      stack = "",
    } = (typeof error === "object" && error !== null ? error : {}) as Partial<Error>;
    if (
      IGNORED_NAME.has(name) ||
      IGNORED_MESSAGE.test(message) ||
      IGNORED_SOURCE.test(`${source}\n${stack}`)
    ) {
      return;
    }
    const key = `${name}: ${message}`;
    if (sent.has(key) || sent.size >= MAX_PER_PAGE) return;
    sent.add(key);
    void fetch("/api/errors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      // Still sent if the student leaves the broken page at once.
      keepalive: true,
      body: JSON.stringify({
        name: name.slice(0, 200),
        message: message.slice(0, 2000),
        stack: stack.slice(0, 10_000),
        path: window.location.pathname.slice(0, 500),
      }),
    }).catch(() => {});
  } catch {}
}
