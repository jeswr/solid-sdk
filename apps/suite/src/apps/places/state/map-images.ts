// AUTHORED-BY Claude Opus 5.6
/** Whether this account, on this device, lets the map fetch images from OpenStreetMap. */
const listeners = new Set<() => void>();
/** The choice for this visit, where the browser refuses storage. */
const unsaved = new Map<string, boolean>();
export const mapImagesKey = (webId: string) =>
  `suite.places.map-images.v1:${encodeURIComponent(webId)}`;

export function mapImagesAllowed(webId: string): boolean {
  try {
    return localStorage.getItem(mapImagesKey(webId)) === "1";
  } catch {
    return unsaved.get(webId) ?? false;
  }
}
export function allowMapImages(webId: string, allowed: boolean): void {
  try {
    if (allowed) localStorage.setItem(mapImagesKey(webId), "1");
    else localStorage.removeItem(mapImagesKey(webId));
  } catch {
    unsaved.set(webId, allowed);
  }
  for (const listener of listeners) listener();
}
export function subscribeMapImages(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
