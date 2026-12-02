// AUTHORED-BY Claude Fable 5.2
import type { CommentThread } from "../model/comments";

export type CommentFilter = "open" | "resolved" | "all";
export const COMMENT_FILTERS = [
  ["open", "Open"],
  ["resolved", "Resolved"],
  ["all", "All"],
] as const satisfies readonly (readonly [CommentFilter, string])[];

export function filterThreads(threads: readonly CommentThread[], filter: CommentFilter) {
  return threads.filter(
    ({ root }) => filter === "all" || !!root.resolved === (filter === "resolved"),
  );
}

/** The comment's resource name without its extension: the `<uuid>` of `#comment=<uuid>`. */
export function commentId(url: string): string {
  const name = url.split(/[?#]/u)[0]?.split("/").filter(Boolean).at(-1) ?? "";
  return name.replace(/\.ttl$/u, "");
}

/** Reads `#comment=<uuid>` (DOC-09 §7.3); anything else is not a comment link. */
export function commentFromHash(hash: string): string | undefined {
  const id = new URLSearchParams(hash.replace(/^#/u, "")).get("comment");
  return id || undefined;
}

export function commentLink(href: string, url: string): string {
  const link = new URL(href);
  link.hash = new URLSearchParams({ comment: commentId(url) }).toString();
  return link.href;
}

/** The next or previous entry, wrapping; the first (or last) when none is active. */
export function adjacentComment(
  urls: readonly string[],
  active: string | undefined,
  direction: 1 | -1,
): string | undefined {
  if (!urls.length) return undefined;
  const index = active === undefined ? -1 : urls.indexOf(active);
  if (index === -1) return direction === 1 ? urls[0] : urls.at(-1);
  return urls[(index + direction + urls.length) % urls.length];
}

/**
 * Mod+Alt+N / Mod+Alt+P. Physical keys, because Alt changes the character on
 * macOS; AltGr (reported as Ctrl+Alt on Windows) types a character instead.
 */
export function commentNavigationKey(event: {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  getModifierState: (key: string) => boolean;
}): 1 | -1 | null {
  if (!(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey) return null;
  if (event.getModifierState("AltGraph")) return null;
  return event.code === "KeyN" ? 1 : event.code === "KeyP" ? -1 : null;
}
