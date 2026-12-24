// AUTHORED-BY Claude Opus 5.6
import { encodeRef } from "@/lib/refs";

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
  const forms = noteAddresses(url).flatMap((address) => [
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

/** The note a link means, also when it was archived, deleted or brought back since. */
export function movedNote<T extends { url: string }>(
  notes: readonly T[],
  url: string,
): T | undefined {
  const addresses = noteAddresses(url);
  return notes.find((note) => addresses.includes(note.url));
}
