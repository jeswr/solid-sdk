// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { setDocumentTitle } from "@/shell/lib/document-title";

const counted = /^(?:\(\d+\+?\) ?)+/;
/** Puts the number of unread messages before the page's title: "(3) Garden club · Chat". */
export function useUnreadTitle(unread: number) {
  useEffect(() => {
    const prefix = unread > 99 ? "(99+) " : unread > 0 ? `(${unread}) ` : "";
    const show = (prefix: string) => {
      const name = document.title.replace(counted, "");
      // Between two pages there is no title to put it before: the next one is on its way.
      if (!name) return;
      const title = `${prefix}${name}`;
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
