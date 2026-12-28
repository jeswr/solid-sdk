// AUTHORED-BY Codex GPT-6
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Note } from "./note";

const utf8 = new TextEncoder();
export const digest = (text: string) => bytesToHex(sha256(utf8.encode(text)));

/** Include identity, address and all the words in the history without keeping a second
 * copy of a potentially multi-megabyte note in local storage. */
export function noteDigest(note: Note) {
  const content = JSON.stringify([
    note.url,
    note.instanceId,
    note.created,
    note.modified,
    note.creator,
    note.title,
    note.body,
    note.format,
    [...note.labels].sort(),
    note.location,
    note.previous,
    note.trashedAt,
    note.reminder,
    note.reminderId,
    note.repeat,
    note.revisions,
  ]);
  return digest(content);
}
