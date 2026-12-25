// AUTHORED-BY Claude Opus 5.6
/** The sources someone turned off, kept on this device for each account. Nothing goes to the pod. */
export const offKey = (webId: string) => `suite.insights.off.${webId}`;

export function readOff(webId: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(offKey(webId)) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}
/** Whether it was kept. In private browsing the choice may last only until the page closes. */
export function writeOff(webId: string, off: readonly string[]): boolean {
  try {
    localStorage.setItem(offKey(webId), JSON.stringify(off));
    return true;
  } catch {
    return false;
  }
}
