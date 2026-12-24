// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { setDocumentTitle } from "@/shell/lib/document-title";

/** A browser leaves out the space at the end, when there is no title after the count yet. */
const counted = /^\(\d+\+?\)(?: |$)/;
/** Puts the number of unread messages before the page's title: "(3) Garden club · Chat". */
export function useUnreadTitle(unread: number) {
  useEffect(() => {
    const prefix = unread > 99 ? "(99+) " : unread > 0 ? `(${unread}) ` : "";
    const show = (prefix: string) => {
      const title = `${prefix}${document.title.replace(counted, "")}`;
      // As the shell's title, which is not the name the page is remembered by.
      if (title !== document.title) setDocumentTitle(title, document, "shell");
    };
    show(prefix);
    if (!prefix) return;
    // Opening another conversation sets the title again, without the count.
    const observer = new MutationObserver(() => show(prefix));
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      show("");
    };
  }, [unread]);
}
