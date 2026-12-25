// AUTHORED-BY Claude Opus 5.6
/**
 * What this account asked for from this device, so that the page can say so instead of offering
 * the form again, and an owner's answer can lead back to the page the person asked from. Kept per
 * account in local storage; without it the person can simply ask again.
 */
export interface AskedBefore {
  /** The file or folder asked for. */
  url: string;
  at: number;
  /** The suite page the request was made on, such as `/docs/d/…`. */
  page: string;
}
const KEY = "suite.access-asked";
const MAX = 100;
const keyOf = (webId: string) => `${KEY}:${JSON.stringify([webId])}`;

/** A page of this suite: a path, never another site's address. */
const isPage = (page: unknown): page is string =>
  typeof page === "string" && /^\/(?![/\\])/.test(page);

export function askedBefore(webId: string): AskedBefore[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(keyOf(webId)) ?? "[]");
    return (Array.isArray(saved) ? saved : []).filter(
      (entry): entry is AskedBefore =>
        typeof entry?.url === "string" && typeof entry.at === "number" && isPage(entry.page),
    );
  } catch {
    return [];
  }
}
export function rememberAsked(webId: string, asked: AskedBefore): void {
  try {
    const others = askedBefore(webId).filter(({ url }) => url !== asked.url);
    localStorage.setItem(keyOf(webId), JSON.stringify([...others, asked].slice(-MAX)));
  } catch {
    // Storage is full or blocked.
  }
}
