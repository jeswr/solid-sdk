// AUTHORED-BY Claude Opus 5.6
import { useEffect } from "react";
import { setDocumentTitle } from "./lib/document-title";

/** Typing in an editor changes the page many times a second. */
const PAUSE_MS = 250;

/**
 * Puts the page's heading in front of `suffix` in the tab's title, so that a folder, an album and
 * a playlist can be told apart in the tab bar, in history and by a screen reader. A title that the
 * page sets itself wins. A heading that is not the page's name has `data-page-title="off"`. Does nothing without a suffix.
 */
export function useHeadingTitle(suffix: string | undefined, pathname: string): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: each address has its own title.
  useEffect(() => {
    const main = document.getElementById("main-content");
    if (!suffix || !main) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shown: string | undefined;
    const at = document.location.pathname;
    const read = () => {
      timer = undefined;
      const found = main.querySelector<HTMLElement>("h1:not([contenteditable] *)");
      // While something is selected or loading, the title stays as it was.
      if (found?.dataset.pageTitle === "off") return;
      const heading = found?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      if (heading === shown) return;
      shown = heading;
      setDocumentTitle(
        !heading || suffix.startsWith(`${heading} ·`) ? suffix : `${heading} · ${suffix}`,
        document,
        "shell",
      );
    };
    read();
    const observer = new MutationObserver(() => {
      timer ??= setTimeout(read, PAUSE_MS);
    });
    observer.observe(main, { childList: true, subtree: true, characterData: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      // Signing out takes the page away at the same address: its name must not stay in the tab.
      if (shown && document.location.pathname === at) setDocumentTitle(suffix, document, "shell");
    };
  }, [suffix, pathname]);
}
