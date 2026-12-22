import { reportClientError } from "@/lib/client/report-error";

// Runs before the page becomes interactive, so crashes while it starts are reported too.
window.addEventListener("error", (event) => {
  // Without an error object this is a file that failed to load, or another site's script.
  if (event.error) reportClientError(event.error, event.filename);
});
window.addEventListener("unhandledrejection", (event) => reportClientError(event.reason));
