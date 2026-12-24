// AUTHORED-BY Claude Opus 5.6
import { deviceWritesEnded } from "@/lib/session/device-storage";
import type { FormAccess } from "./data/access";
import type { FormModel } from "./questions";

/**
 * Which answers the author has not looked at yet. A note on this device keeps, for each of their
 * forms, the arrival time of the newest answer they have seen, by the storage's own clock. The
 * suite's notifications read it to know which open forms to look at, so somebody with no open form
 * costs no request. It holds nothing that people answered.
 */
export interface Noted {
  title: string;
  /** Whether answers can still arrive. */
  open: boolean;
  /** When the newest answer seen here arrived. */
  seen: number;
}
/** Also known to `src/lib/session/device-storage.ts`: it goes at sign-out. */
const PREFIX = "forms:seen:";
/** Enough for the forms a person has open, and few enough to look at every minute. */
const MAX_NOTED = 20;
type Notes = Record<string, Noted>;

export function readNotes(person: string): Notes {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(PREFIX + person) ?? "{}");
    return Object.fromEntries(
      Object.entries(kept as Notes).filter(
        ([, note]) => typeof note?.seen === "number" && typeof note.title === "string",
      ),
    );
  } catch {
    // Unreadable, or a browser that keeps nothing: then nothing is called new.
    return {};
  }
}
function write(person: string, notes: Notes) {
  if (deviceWritesEnded({ webId: person })) return;
  // The latest noted come last, and open forms matter more than closed ones.
  const kept = Object.entries(notes)
    .sort(([, a], [, b]) => Number(a.open) - Number(b.open))
    .slice(-MAX_NOTED);
  try {
    localStorage.setItem(PREFIX + person, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // A full or refused storage: as above.
  }
}

/**
 * Take note of a form and when its answers `arrived`, and say how many are new. The first time a
 * form is noted here nothing is new, however many answers it has.
 */
export function noteForm(
  person: string,
  shape: string,
  about: Pick<Noted, "title" | "open">,
  arrived: readonly number[],
): number {
  const { [shape]: known, ...others } = readNotes(person);
  const seen = known?.seen ?? newest(arrived);
  write(person, { ...others, [shape]: { ...about, seen } });
  return newSince(seen, arrived);
}
/** Opening, closing and renaming a form decide whether, and by what name, its answers are told of. */
export function followForm(
  person: string,
  {
    model,
    access,
    answers,
  }: {
    model: FormModel;
    access?: FormAccess | "unknown" | undefined;
    answers?: number | undefined;
  },
): void {
  const known = readNotes(person)[model.shape];
  const open = typeof access === "object" ? access.status === "open" : (known?.open ?? false);
  const title = model.label ?? "Untitled form";
  if ((!known && !open) || (known?.open === open && known.title === title)) return;
  // Answers that an opened form already had are not new.
  noteForm(person, model.shape, { title, open }, answers ? [Date.now()] : []);
}
/** The author has looked at the answers that `arrived`. */
export function markSeen(person: string, shape: string, arrived: readonly number[]): void {
  const notes = readNotes(person);
  const known = notes[shape];
  if (known && newest(arrived) > known.seen)
    write(person, { ...notes, [shape]: { ...known, seen: newest(arrived) } });
}
export function forgetForm(person: string, shape: string): void {
  const { [shape]: known, ...others } = readNotes(person);
  if (known) write(person, others);
}
export const newest = (arrived: readonly number[]) => arrived.reduce((a, b) => Math.max(a, b), 0);
export const newSince = (seen: number, arrived: readonly number[]) =>
  arrived.filter((time) => time > seen).length;
