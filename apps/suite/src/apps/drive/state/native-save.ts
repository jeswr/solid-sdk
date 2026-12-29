// AUTHORED-BY Claude Opus 5.5
/**
 * The native share-out cache serves one save at a time: a second staging could evict the file
 * the open share sheet points at. Single-file saves and ZIP saves share this one guard.
 */

let inFlight = false;

/** Take the guard; `false` when another native save still holds it. */
export function claimNativeSave(): boolean {
  if (inFlight) return false;
  inFlight = true;
  return true;
}

export function releaseNativeSave(): void {
  inFlight = false;
}
