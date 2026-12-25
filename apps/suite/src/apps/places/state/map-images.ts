// AUTHORED-BY Claude Opus 5.6
/** What this account chose about map images from OpenStreetMap, on this device. */
const listeners = new Set<() => void>();
/** The choices for this visit, where the browser refuses storage. */
const unsaved = new Map<string, boolean>();
export const mapImagesKey = (webId: string) =>
  `suite.places.map-images.v1:${encodeURIComponent(webId)}`;
const declinedKey = (webId: string) =>
  `suite.places.map-images-declined.v1:${encodeURIComponent(webId)}`;

function read(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return unsaved.get(key) ?? false;
  }
}
function write(key: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    unsaved.set(key, on);
  }
}
function tell() {
  for (const listener of listeners) listener();
}
/** Whether the map may fetch images. */
export const mapImagesAllowed = (webId: string) => read(mapImagesKey(webId));
/** Whether the invitation was put away. The map then keeps only a small button for it. */
export const mapImagesDeclined = (webId: string) => read(declinedKey(webId));
export function allowMapImages(webId: string, allowed: boolean): void {
  write(mapImagesKey(webId), allowed);
  tell();
}
export function declineMapImages(webId: string): void {
  write(declinedKey(webId), true);
  tell();
}
export function subscribeMapImages(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
