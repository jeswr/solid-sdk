// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { setDocumentTitle } from "@/shell/lib/document-title";

const counted = /^\(\d+\+?\) /;
const uncounted = () => document.title.replace(counted, "");
/** The count of each conversation list on the page, the latest to change last. */
const counts = new Map<object, number>();
let observer: MutationObserver | undefined;
/**
 * Written past `setDocumentTitle`, which would hold on to a title that is only a name with a
 * count, and give the page back that one instead of its next.
 */
function show() {
  const unread = [...counts.values()].at(-1) ?? 0;
  const prefix = unread > 99 ? "(99+) " : unread > 0 ? `(${unread}) ` : "";
  // Between two pages there is no title to put it before: the next one is on its way.
  const name = uncounted();
  if (name && document.title !== prefix + name) document.title = prefix + name;
  if (!prefix) {
    observer?.disconnect();
    observer = undefined;
  } else if (!observer) {
    // Opening another conversation sets the title again, without the count.
    observer = new MutationObserver(show);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  }
}
/**
 * Puts the number of unread messages before the page's title: "(3) Garden club · Chat · Solid
 * Suite". Two lists can be on the page at once, each with a count of its own for a moment, so one
 * place writes it.
 */
export function useUnreadTitle(unread: number) {
  useEffect(() => {
    const list = {};
    counts.set(list, unread);
    show();
    return () => {
      counts.delete(list);
      show();
    };
  }, [unread]);
}
/** The title of Chat's own pages, from its layout. */
const CHAT_TITLE = "Chat · Solid Suite";
/** Names the page after the open conversation, for the browser's tab, history and Home's recents. */
export function useConversationTitle(name: string | undefined) {
  useEffect(() => {
    if (!name) return;
    const title = `${name} · Chat · Solid Suite`;
    setDocumentTitle(title);
    return () => {
      // Every page of Chat has the same title from its layout, so nothing would set it again.
      if (uncounted() === title) document.title = CHAT_TITLE;
    };
  }, [name]);
}
