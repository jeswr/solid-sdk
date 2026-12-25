// AUTHORED-BY Claude Opus 5.6
import type { ContactData } from "../lib/model";

let waiting: ContactData | undefined;

/** Keeps a contact read from a code for the New contact form, which opens next. */
export function handScanned(data: ContactData): void {
  waiting = data;
}
/** What was handed over, or undefined. */
export const scanned = () => waiting;
/** The form has it, or was left: the next new contact starts empty. */
export function clearScanned(): void {
  waiting = undefined;
}
