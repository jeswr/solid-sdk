// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { encodeRef } from "@/lib/refs";

/** What a move puts after a name that is taken in the other folder (`MAX_CAPTURE_NAMES`). */
const TAKEN = /^(?:-(?:[2-9]|[1-9]\d+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}))+\.ttl$/;
export const movedSuffix = (suffix: string) => TAKEN.test(suffix);
const PLACE = /\/notes\/(?:archive\/|\.trash\/)?([^/]+)$/;

/**
 * Every address a note has or had: archiving or deleting one moves it to another folder under the
 * same name, and links written before still have the old address.
 */
export function noteAddresses(url: string): string[] {
  // The search gives a note's address with the name of the note in its file (`#it`).
  const [file] = url.split("#") as [string];
  const name = PLACE.exec(file)?.[1];
  if (!name) return [file];
  const root = file.replace(PLACE, "/notes/");
  return ["", "archive/", ".trash/"].map((folder) => `${root}${folder}${name}`);
}

/** The notes whose text links to this one. */
export function notesLinkingTo<T extends { url: string; body: string; location: string }>(
  notes: readonly T[],
  url: string,
): T[] {
  const forms = noteAddresses(url)
    .filter((address) => movedNote(notes, address)?.url === url)
    .flatMap((address) => [
      `href="${address}"`,
      `href="${address}#`,
      `/notes/n/${encodeRef(address)}"`,
    ]);
  return notes.filter(
    (note) =>
      note.url !== url &&
      note.location !== "trashed" &&
      note.body.includes("href=") &&
      forms.some((form) => note.body.includes(form)),
  );
}

/**
 * A live address always wins. Older versions reused filenames between folders
 * and added a number only on moving. If both names exist, the old link alone
 * cannot say which note it meant. A numbered name alone proves no move.
 */
export function noteChoices<T extends { url: string }>(notes: readonly T[], url: string): T[] {
  const file = url.split("#")[0] as string;
  const exact = notes.find((note) => note.url === file);
  if (exact) return [exact];
  const addresses = noteAddresses(url);
  const same = notes.filter((note) => addresses.includes(note.url));
  if (!same.length || !file.endsWith(".ttl")) return same;
  const stems = addresses.map((address) => address.slice(0, -4));
  return same.concat(
    notes.filter((note) =>
      stems.some((stem) => note.url.startsWith(stem) && movedSuffix(note.url.slice(stem.length))),
    ),
  );
}

export function movedNote<T extends { url: string }>(
  notes: readonly T[],
  url: string,
): T | undefined {
  const choices = noteChoices(notes, url);
  return choices.length === 1 ? choices[0] : undefined;
}
