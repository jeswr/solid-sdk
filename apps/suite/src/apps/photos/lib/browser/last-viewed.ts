// AUTHORED-BY Claude Opus 5.6
/**
 * Where a collection was scrolled to when a photo was opened, and the photo last shown in the
 * viewer, so that closing the viewer returns to the same place. Kept for this visit only.
 */
interface Visit {
  /** The collection's address. */
  readonly from: string;
  readonly scrollTop: number;
  ref: string;
  /** The photo whose "On this day" link was used, if one was. */
  readonly memory?: string;
}
let visit: Visit | undefined;
export function photoOpened(from: string, ref: string, scrollTop: number, memory = false) {
  visit = { from, ref, scrollTop, ...(memory ? { memory: ref } : {}) };
}
/** The viewer moved to another photo. */
export function photoShown(ref: string) {
  if (visit) visit.ref = ref;
}
/** Whether the viewer was opened from this collection, so going back returns to it. */
export function openedFrom(from: string): boolean {
  return visit?.from === from;
}
export function returnTo(from: string): Visit | undefined {
  const found = visit?.from === from ? visit : undefined;
  if (found) visit = undefined;
  return found;
}
