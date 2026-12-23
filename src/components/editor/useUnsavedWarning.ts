import { useEffect } from "react";

const MESSAGE = "Changes that are not saved will be lost. Continue?";

/** The link in this click that would leave the page in this tab, if there is one. */
function leaving(event: MouseEvent): boolean {
  // Another button or a held key opens a new tab or downloads, and this page stays.
  if (event.defaultPrevented || event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const link = (event.target as Element).closest?.<HTMLAnchorElement>("a[href]");
  if (!link || link.hasAttribute("download")) return false;
  if (link.target && link.target !== "_self") return false;
  const to = new URL(link.href, window.location.href);
  // Another site means loading a new page, which `beforeunload` covers.
  if (to.origin !== window.location.origin) return false;
  // A jump within the page.
  return !(to.hash && to.href.split("#")[0] === window.location.href.split("#")[0]);
}

/**
 * While `unsaved`, asks before the page is reloaded or closed, and before a link inside the app
 * is followed. The browser words its own question for a reload. The browser's Back and Forward
 * buttons within the app, and buttons that move to another page, are not covered.
 */
export function useUnsavedWarning(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = ""; // Older browsers need this as well.
    };
    // Next's <Link> does not navigate for a click that has been prevented.
    const onClick = (event: MouseEvent) => {
      if (leaving(event) && !window.confirm(MESSAGE)) event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    // Capturing on the window runs before React's and Next's handlers.
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("click", onClick, true);
    };
  }, [unsaved]);
}
