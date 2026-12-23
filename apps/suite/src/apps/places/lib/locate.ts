// AUTHORED-BY Claude Opus 5.6
import type { Position } from "./map";

export interface Located extends Position {
  /** Radius in metres within which the device believes it is. */
  accuracy: number;
}
const PROBLEMS: Record<number, string> = {
  1: "Your browser didn’t share your location. Allow location for this site in the browser’s settings, then try again.",
  2: "Your device couldn’t find its location. Try again outdoors or with Wi-Fi on.",
  3: "Finding your location took too long. Try again.",
};
/** Ask the device once. Call this only from a click. */
export function currentPosition(
  geolocation: Geolocation | undefined = globalThis.navigator?.geolocation,
): Promise<Located> {
  return new Promise((resolve, reject) => {
    if (!geolocation) {
      reject(new Error("This browser can’t share your location."));
      return;
    }
    geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
        }),
      ({ code }) => reject(new Error(PROBLEMS[code] ?? PROBLEMS[2])),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    );
  });
}
