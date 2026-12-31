// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { PLACES, type Place } from "../model";

export const SYSTEM_KEYS = [
  "inbox",
  "starred",
  "sent",
  "drafts",
  "archive",
  "spam",
  "trash",
] as const;
/** The places a message with these folders is kept in; Sent, Starred and labels are not places. */
export function placesOf(folders: readonly string[]): Place[] {
  const keys = new Set(folders.map(folderKey));
  return PLACES.filter((place) => keys.has(place));
}
/** Whether mail moved to this place is no longer shown in a folder (or, with no key, in search). */
export function leavesFolder(place: Place, key?: string): boolean {
  if (key === "snoozed") return true;
  if (place === key) return false;
  return place === "trash" || place === "spam" || PLACES.some((name) => name === key);
}
export function folderKey(iri: string): string {
  const url = new URL(iri);
  const segment = url.pathname.split("/").pop() as string;
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash !== "#it" ||
    !url.pathname.includes("/folders/") ||
    !segment.endsWith(".ttl")
  )
    throw new TypeError("Invalid folder");
  // Mail written before the colon was encoded keeps its literal one.
  const slug = segment.slice(0, -4).replace(/^system%3A/i, "system:");
  if (slug.startsWith("system:") && SYSTEM_KEYS.some((key) => slug === `system:${key}`))
    return slug.slice(7);
  if (!/^[\w~.!'()*-]+$/.test(slug) || slug === "." || slug === "..")
    throw new TypeError("Invalid folder");
  return `label:${encodeURIComponent(slug)}`;
}
export function folderIriFromKey(root: string, key: string): string {
  // A view over the Inbox document. Never used as a stored folder.
  if (key === "snoozed") return folderIriFromKey(root, "inbox").replace("#it", "#snoozed");
  // Encoded: Community Solid Server answers 401 to a proof for a path with a literal colon.
  if (SYSTEM_KEYS.some((id) => id === key))
    return new URL(`folders/system%3A${key}.ttl#it`, root).href;
  if (!key.startsWith("label:")) throw new TypeError("Invalid folder key");
  const slug = decodeURIComponent(key.slice(6));
  const iri = new URL(`folders/${slug}.ttl#it`, root).href;
  if (folderKey(iri) !== key) throw new TypeError("Invalid folder key");
  return iri;
}
