// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { sanitizeText } from "@jeswr/solid-chat-interop";

export class ChatModelError extends Error {
  override name = "ChatModelError";
  constructor(
    readonly code:
      | "invalid-input"
      | "missing-message"
      | "not-author"
      | "deleted"
      | "duplicate"
      | "missing-etag"
      | "unsafe-acl"
      | "too-large"
      | "too-many"
      /** Access could not be confirmed against the member list; `repairRoomAccess` rechecks. */
      | "access-unverified"
      /** Someone taken out of a room still gets in by a rule the owner made on a folder. */
      | "access-elsewhere"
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
