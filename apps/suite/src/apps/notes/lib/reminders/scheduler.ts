// AUTHORED-BY Codex GPT-6.1-Sol
import type { Note } from "../model/note";
import { CLAIM_TTL, type FiredReminderStore } from "./fired-store";
import { reminderRound } from "./repeat";

const DAY = 86_400_000;
/** How long ago a reminder nobody saw is still worth telling. */
const MISSED = 14 * DAY;
export const MAX_REMINDER_DELAY = 24 * DAY;

/** Persisted reminder identities survive moves, including filename collisions.
 * An external reminder uses its URL only when its identifier cannot be saved.
 */
export function reminderKey(note: Note): string {
  return JSON.stringify([note.reminderId ?? note.url, note.reminder]);
}

/** Browser-independent delivery; the shared store arbitrates each delivery. */
export function createReminderScheduler(options: {
  fired: FiredReminderStore;
  /** Guarded pod identification; a conflict re-reads the winning note. */
  identify?: (note: Note) => Promise<Note | undefined>;
  now?: () => number;
  /** False means the delivery owner disappeared before delivery. */
  notify: (note: Note) => undefined | boolean;
  /** Reminders that came due while nothing was open to show them, told together. */
  notifyMissed?: (notes: readonly Note[]) => void;
}) {
  const clock = options.now ?? Date.now;
  /** The time a note's reminder came due last, unless that is `age` or longer ago. */
  const due = (note: Note, now: number, age = DAY): number | undefined => {
    if (note.location === "trashed") return undefined;
    const { last } = reminderRound(note, now);
    return last !== undefined && last > now - age ? last : undefined;
  };
  const isDue = (note: Note, now: number) => due(note, now) !== undefined;
  /** Each round of a repeating reminder is delivered by itself. */
  const roundKey = (note: Note, now: number) =>
    reminderKey(
      note.repeat
        ? { ...note, reminder: new Date(due(note, now, MISSED) ?? now).toISOString() }
        : note,
    );
  let gathering = false;
  return {
    async tick(notes: readonly Note[], now: number, canDeliver = true): Promise<void> {
      for (let note of notes) {
        if (!canDeliver || !isDue(note, now)) continue;
        if (!note.reminderId && options.identify) {
          try {
            const identified = await options.identify(note);
            if (!identified) continue;
            if (
              identified.reminderId &&
              identified.reminder === note.reminder &&
              (await options.fired.wasDelivered(roundKey(note, now), clock()).catch(() => false))
            ) {
              // Identification already reached the pod. Preserve a prior URL-keyed
              // delivery before claiming the new identity, without delaying writes.
              await options.fired.markDelivered(roundKey(identified, now), clock()).catch(() => {});
              continue;
            }
            note = identified;
          } catch {
            // Read-only and offline pods still get best-effort URL-keyed delivery.
          }
          if (!isDue(note, now)) continue;
        }
        const key = roundKey(note, now);
        const owner = crypto.randomUUID();
        const claimedAt = clock();
        if (!(await options.fired.claim(key, claimedAt, owner))) continue;
        if (!(await options.fired.owns(key, clock(), owner)) || clock() >= claimedAt + CLAIM_TTL)
          continue;
        if (options.notify(note) === false) await options.fired.release(key, owner);
        else await options.fired.deliver(key, clock(), owner);
      }
      // Two passes at once would share the missed ones out and tell them in two parts.
      if (!canDeliver || !options.notifyMissed || gathering) return;
      gathering = true;
      const missed: Note[] = [];
      for (const note of notes) {
        if (due(note, now, MISSED) === undefined || isDue(note, now)) continue;
        const key = roundKey(note, now);
        const owner = crypto.randomUUID();
        const told = await options.fired
          .claim(key, clock(), owner)
          .then((claimed) => claimed && options.fired.deliver(key, clock(), owner).then(() => true))
          .catch(() => false);
        if (told) missed.push(note);
      }
      gathering = false;
      if (missed.length) options.notifyMissed(missed);
    },
    nextDelay(notes: readonly Note[], now: number): number {
      let delay = MAX_REMINDER_DELAY;
      for (const note of notes) {
        if (note.location === "trashed") continue;
        const { next } = reminderRound(note, now);
        if (next !== undefined) delay = Math.min(delay, next - now);
      }
      return delay;
    },
  };
}
