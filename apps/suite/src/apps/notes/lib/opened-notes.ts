// AUTHORED-BY Claude Opus 5.6
/**
 * Other people's notes this account has opened on this device, so that "Shared with me" can offer
 * them again. It holds addresses and titles only: opening one asks its own storage as the first
 * time, and nothing is written to either person's.
 */
import { safeHttpIri } from "@jeswr/rdf-serialize";

export interface OpenedNote {
  url: string;
  title: string;
  /** When it was last opened here, in milliseconds. */
  opened: number;
}
const LIMIT = 50;
const TITLE_LIMIT = 200;
const place = (webId: string) => `suite.notes.opened.v1:${webId}`;

/** What is stored may be anything, so each entry is checked on the way out. */
function entry(value: unknown): OpenedNote[] {
  const { url, title, opened } = Object(value);
  if (typeof url !== "string" || typeof title !== "string" || safeHttpIri(url) !== url) return [];
  return Number.isFinite(opened) ? [{ url, title, opened }] : [];
}

export function openedNotes(webId: string): OpenedNote[] {
  try {
    return (JSON.parse(localStorage.getItem(place(webId)) ?? "[]") as unknown[]).flatMap(entry);
  } catch {
    // Blocked or damaged device storage: nothing to offer again.
    return [];
  }
}

function save(webId: string, notes: OpenedNote[]) {
  try {
    if (notes.length) localStorage.setItem(place(webId), JSON.stringify(notes.slice(0, LIMIT)));
    else localStorage.removeItem(place(webId));
  } catch {
    // The note still opens from its link.
  }
}

/** Puts a note first, under the title it has now. */
export function rememberNote(webId: string, url: string, title: string): void {
  const others = openedNotes(webId).filter((note) => note.url !== url);
  save(webId, [{ url, title: title.slice(0, TITLE_LIMIT), opened: Date.now() }, ...others]);
}

export function forgetNote(webId: string, url: string): void {
  save(
    webId,
    openedNotes(webId).filter((note) => note.url !== url),
  );
}
