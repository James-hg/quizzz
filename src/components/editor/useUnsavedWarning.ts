import { useEffect } from "react";

const MESSAGE = "Changes that are not saved will be lost. Continue?";

/** One entry for each mounted form that holds unsaved text. */
const unsavedForms = new Set<symbol>();
let stopWatching: (() => void) | null = null;

/**
 * Call before doing something that drops a form or leaves the page without following a link, such
 * as opening another form or a button that moves on. True when nothing is unsaved, or the person
 * agrees to lose it.
 */
export function confirmDiscard(): boolean {
  return unsavedForms.size === 0 || window.confirm(MESSAGE);
}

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

const withoutHash = (url: string | null) => url?.split("#")[0];

/**
 * Back and Forward between pages of the app. The browser has already moved when `popstate`
 * arrives, and the router is listening for it: this keeps the event from the router and asks.
 * Staying goes back the same number of steps, so the history is as it was.
 *
 * Call it once, before the router starts listening (`src/instrumentation-client.ts`): on `window`,
 * listeners run in the order they were added, and the router closes the form as soon as it hears.
 *
 * It needs the Navigation API to know where the person came from and how far they moved. In a
 * browser without it, Back and Forward inside the app are not asked about.
 */
export function guardHistory(): void {
  const navigation = window.navigation;
  if (!navigation) return;
  /** The entry that was current before the latest change. */
  let previous: NavigationHistoryEntry | null = null;
  /** True while going back to the page the person chose to stay on. */
  let returning = false;
  /** True while handing the router the event it was not given. */
  let replaying = false;

  navigation.addEventListener("currententrychange", (event) => {
    previous = (event as NavigationCurrentEntryChangeEvent).from;
  });
  window.addEventListener("popstate", (event) => {
    if (replaying) return;
    if (returning) {
      returning = false;
      event.stopImmediatePropagation();
      return;
    }
    const from = previous;
    const to = navigation.currentEntry;
    // A jump within the page loses nothing.
    if (unsavedForms.size === 0 || !from || !to) return;
    if (withoutHash(from.url) === withoutHash(to.url)) return;
    event.stopImmediatePropagation();
    if (window.confirm(MESSAGE)) {
      replaying = true;
      window.dispatchEvent(new PopStateEvent("popstate", { state: event.state }));
      replaying = false;
    } else {
      returning = true;
      window.history.go(from.index - to.index);
    }
  });
}

function watch(): () => void {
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
}

/**
 * While `unsaved`, asks before the page is reloaded or closed, before a link inside the app is
 * followed, before Back or Forward, and wherever `confirmDiscard` is called. The browser words
 * its own question for a reload.
 */
export function useUnsavedWarning(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const form = Symbol();
    unsavedForms.add(form);
    stopWatching ??= watch();
    return () => {
      unsavedForms.delete(form);
      if (unsavedForms.size > 0) return;
      stopWatching?.();
      stopWatching = null;
    };
  }, [unsaved]);
}
