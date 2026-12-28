// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { sanitizeText } from "@jeswr/solid-chat-interop";
import type { Opening } from "./room-access";

export class ChatModelError extends Error {
  override name = "ChatModelError";
  /** For `access-elsewhere` and `folder-shared`: who gets in, and by which folder's rules. */
  openings?: readonly Opening[];
  /** For `list-changed`: who is on the member list without the owner having let them in. */
  people?: readonly string[];
  constructor(
    readonly code:
      | "invalid-input"
      | "missing-message"
      | "not-author"
      | "deleted"
      | "duplicate"
      /** The poll takes no more votes. */
      | "closed"
      | "missing-etag"
      | "unsafe-acl"
      | "too-large"
      | "too-many"
      /** Access could not be confirmed against the member list; `repairRoomAccess` rechecks. */
      | "access-unverified"
      /** Someone who is not in a room gets in by a rule the owner made on a folder. */
      | "access-elsewhere"
      /** The member list has people the owner never let in, who were not let in now either. */
      | "list-changed"
      /** Nothing was changed: a folder's rules let in someone who would not be in the room. */
      | "folder-shared"
      /** The server's access rules are of a kind Chat cannot write, so it would admit nobody. */
      | "access-unsupported"
      /** The room is a SolidOS chat, which Chat reads but does not write. */
      | "read-only",
    /** For `duplicate`: the stored message's ID (its member container's day, in a v2 room). */
    readonly subject?: string,
  ) {
    super(`Chat model: ${code}`);
  }
}

/** Reject rather than rewrite identifiers; RDF identity is lexical. Errors contain no input. */
export function httpIri(value: string): string {
  if (safeHttpIri(value) !== value || new URL(value).username || new URL(value).password)
    throw new ChatModelError("invalid-input");
  return value;
}
export function isoDate(value: Date): string {
  if (
    !Number.isFinite(value.getTime()) ||
    value.getUTCFullYear() < 1 ||
    value.getUTCFullYear() > 9999
  )
    throw new ChatModelError("invalid-input");
  return value.toISOString();
}
export function text(value: string): string {
  const clean = sanitizeText(value).trim();
  if (!clean) throw new ChatModelError("invalid-input");
  return clean;
}
export function segment(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)) throw new ChatModelError("invalid-input");
  return value;
}
export function isStrongEtag(value: string | null): value is string {
  return value !== null && /^"[^"\r\n]*"$/.test(value);
}
export function strongEtag(value: string | null): string {
  if (!isStrongEtag(value)) throw new ChatModelError("missing-etag");
  return value;
}
