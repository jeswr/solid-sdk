// AUTHORED-BY GPT-6.3 Astra
import type { PodSession } from "@/lib/session/types";

// A navigation that never reaches its form must not keep another person's details indefinitely.
const LIFETIME = 60_000;

/** Only the random ID goes in the URL. By default even a new session of the same
 * account cannot read it. Across apps the caller supplies a shared account key. */
export function draftHandoff<T, Owner = PodSession>() {
  const waiting = new Map<
    Owner,
    {
      id: string;
      data: T;
      expires: number;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  function clear(session: Owner, id?: string) {
    const entry = waiting.get(session);
    if (!entry || (id !== undefined && entry.id !== id)) return;
    clearTimeout(entry.timer);
    waiting.delete(session);
  }
  function give(session: Owner, data: T, id: string = crypto.randomUUID()) {
    clear(session);
    const timer = setTimeout(() => clear(session, id), LIFETIME);
    waiting.set(session, { id, data, expires: Date.now() + LIFETIME, timer });
    return id;
  }
  function read(session: Owner, id: string) {
    const entry = waiting.get(session);
    // Check the time as well, in case the browser paused timers in a background tab.
    return entry?.id === id && Date.now() < entry.expires ? entry.data : undefined;
  }
  return { give, read, clear };
}
