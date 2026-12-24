// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { setDocumentTitle } from "@/shell/lib/document-title";

const counted = /^\(\d+\+?\) /;
const uncounted = () => document.title.replace(counted, "");
/** Puts the number of unread messages before the page's title: "(3) Garden club · Chat". */
export function useUnreadTitle(unread: number) {
  useEffect(() => {
    const prefix = unread > 99 ? "(99+) " : unread > 0 ? `(${unread}) ` : "";
    // Written past `setDocumentTitle`, which would hold on to a title that is only a name with a
    // count, and give the page back that one instead of its next.
    const show = (prefix: string) => {
      const name = uncounted();
      if (name && document.title !== prefix + name) document.title = prefix + name;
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
/** The title of Chat's own pages, from its layout. */
const CHAT_TITLE = "Chat · Solid Suite";
/** Names the page after the open conversation, for the browser's tab, history and Home's recents. */
export function useConversationTitle(name: string | undefined) {
  useEffect(() => {
    if (!name) return;
    const title = `${name} · Chat`;
    setDocumentTitle(title);
    return () => {
      // Every page of Chat has the same title from its layout, so nothing would set it again.
      if (uncounted() === title) document.title = CHAT_TITLE;
    };
  }, [name]);
}
