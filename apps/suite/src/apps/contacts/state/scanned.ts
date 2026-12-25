// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { PodSession } from "@/lib/session/types";
import type { ContactData } from "../lib/model";

// An account change can happen between reading the code and opening the form.
const waiting = new WeakMap<PodSession, ContactData>();

/** Keeps a contact read from a code for the New contact form, which opens next. */
export function handScanned(session: PodSession, data: ContactData): void {
  waiting.set(session, data);
}
/** What was handed over, or undefined. */
export const scanned = (session: PodSession) => waiting.get(session);
/** The form has it, or was left: the next new contact starts empty. */
export function clearScanned(session: PodSession): void {
  waiting.delete(session);
}
