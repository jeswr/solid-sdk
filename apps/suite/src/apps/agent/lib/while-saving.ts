// AUTHORED-BY Claude Opus 5.6
import { askWhileSaving } from "../../../lib/ask-while-saving";

/** Asks before the page closes until this has ended, whether or not it could be saved. */
export function whileSaving<T>(work: Promise<T>): Promise<T> {
  const ask = askWhileSaving();
  ask(true);
  return work.finally(() => ask(false));
}
