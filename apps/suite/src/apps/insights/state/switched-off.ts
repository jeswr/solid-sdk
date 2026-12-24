// AUTHORED-BY Claude Opus 5.6
/** The sources someone turned off, kept on this device for each account. Nothing goes to the pod. */
const key = (webId: string) => `suite.insights.off.${webId}`;

export function readOff(webId: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key(webId)) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}
export function writeOff(webId: string, off: readonly string[]): void {
  try {
    localStorage.setItem(key(webId), JSON.stringify(off));
  } catch {
    /* Private browsing: the choice lasts until the page closes. */
  }
}
