// AUTHORED-BY Claude Opus 5.6
import { PALETTE } from "./view";

/** The calendar a person without one gets when they save or import their first event. */
export const FIRST_CALENDAR = { title: "My calendar", colour: PALETTE[0] as string };
/** Stands for it in a form until it is made; no calendar has such an address. */
export const FIRST_CHOICE = "first-calendar";
/** Said when one of the person's calendars is there but couldn't be read, so none is made. */
export const NOT_LOADED = "Your calendar couldn't be loaded.";
/** Listed but deleted since: no reason to hold up a new one. */
export function isGone(error: unknown): boolean {
  const { status } = error as { status?: number };
  return status === 404 || status === 410;
}
