// AUTHORED-BY GPT-6.3 Astra
import type { RsvpData } from "@jeswr/solid-events";

/** A confirmed reply that the browser couldn't save, and what it left on disk instead. */
interface Pending {
  previous: string | null | undefined;
  value: string | null;
}
interface ReplySession {
  ended: boolean;
  pending: Map<string, Pending>;
  /** A form closed during a save that then failed. Never send it automatically. */
  unsent: Map<
    string,
    {
      response: RsvpData["response"];
      name: string;
      comment: string;
      extra: string;
      guestKey: string;
    }
  >;
}
const sessions = new Map<string | undefined, ReplySession>();

/** Capture before starting a save. A later sign-in gets a different session. */
export function replySession(webId: string | undefined): ReplySession {
  let session = sessions.get(webId);
  if (!session) {
    session = { ended: false, pending: new Map(), unsent: new Map() };
    sessions.set(webId, session);
  }
  return session;
}

/** Guest replies made without an account are independent of signing out. */
export function forgetReplies(webId?: string): void {
  for (const [id, session] of sessions) {
    if (id === undefined || (webId !== undefined && id !== webId)) continue;
    session.ended = true;
    session.pending.clear();
    session.unsent.clear();
    sessions.delete(id);
  }
}

function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

export function savedReply(webId: string | undefined, key: string): string | null {
  const { pending } = replySession(webId);
  const held = pending.get(key);
  const raw = stored(key);
  if (held) {
    // An answer or removal from another tab supersedes this fallback.
    if (held.previous === undefined) held.previous = raw;
    if (raw === undefined || raw === held.previous) return held.value;
    pending.delete(key);
  }
  return raw ?? null;
}

export function saveReply(webId: string | undefined, key: string, value: string | null): boolean {
  const { pending } = replySession(webId);
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    pending.delete(key);
    return value !== null;
  } catch {
    pending.set(key, { previous: stored(key), value });
    return false;
  }
}
