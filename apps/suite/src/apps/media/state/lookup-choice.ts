// AUTHORED-BY Claude Opus 5.6
/** Whether this account, on this device, said that Media may look up books on Open Library. */
const PREFIX = "suite.media.book-lookup.v1:";
/** Remembered for the visit, where the browser refuses storage. */
const visit = new Set<string>();

export function mayLookUpBooks(webId: string): boolean {
  if (visit.has(webId)) return true;
  try {
    return localStorage.getItem(PREFIX + encodeURIComponent(webId)) === "yes";
  } catch {
    return false;
  }
}
export function letLookUpBooks(webId: string, may: boolean): void {
  if (may) visit.add(webId);
  else visit.delete(webId);
  try {
    const key = PREFIX + encodeURIComponent(webId);
    if (may) localStorage.setItem(key, "yes");
    else localStorage.removeItem(key);
  } catch {
    // Then it lasts for this visit only.
  }
}
