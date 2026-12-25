// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import { listenToNote, type NoteVersion, noteVersion, sameVersion } from "../lib/live-note";
import type { NotesStore, StoredNote } from "../lib/model/store";
import type { PendingDrafts } from "./pending-drafts";

/** How often an open note is looked at: while people work in it, otherwise, and with notices. */
const BUSY = 2000;
const QUIET = 5000;
const LISTENING = 60_000;
/** How long after the last change a note still counts as being worked in. */
const BUSY_FOR = 60_000;
/** A note only glanced at isn't listened to. */
const LISTEN_AFTER = 1000;
/** A look with no answer by then is given up, so that a stalled request can't end them all. */
export const LOOK_WITHIN = 20_000;
/** Notices come in bursts; one look answers them all. */
const TOGETHER = 150;

/**
 * Calls `look` whenever the open note may have changed: at once on a notice from its pod, by
 * itself every few seconds where the pod sends none, and when the window is looked at again.
 * `look` answers whether somebody is at work in the note, and changes nothing once its signal
 * says that it was given up. Only this one note is listened to.
 */
export function useLiveNote({
  url,
  enabled,
  notices,
  look,
}: {
  url: string;
  enabled: boolean;
  /** The transport for the pod's change notices; without it the note is only looked at. */
  notices?: typeof fetch | undefined;
  look: (signal: AbortSignal) => Promise<boolean>;
}) {
  const latest = useRef(look);
  latest.current = look;
  const transport = useRef(notices);
  transport.current = notices;
  const listens = !!notices;
  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    let listening = false;
    let running = false;
    let again = false;
    let busyUntil = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = (wait = listening ? LISTENING : Date.now() < busyUntil ? BUSY : QUIET) => {
      clearTimeout(timer);
      if (!stop.signal.aborted) timer = setTimeout(() => void run(), wait);
    };
    const run = async () => {
      if (running) {
        again = true;
        return;
      }
      clearTimeout(timer);
      if (document.visibilityState !== "hidden") {
        running = true;
        const within = new AbortController();
        const late = new Promise<false>((resolve) =>
          within.signal.addEventListener("abort", () => resolve(false)),
        );
        const limit = setTimeout(() => within.abort(), LOOK_WITHIN);
        // The next look, or the next save, says what is wrong.
        const busy = latest.current(within.signal).catch(() => false);
        if (await Promise.race([busy, late])) busyUntil = Date.now() + BUSY_FOR;
        clearTimeout(limit);
        running = false;
      }
      next(again ? TOGETHER : undefined);
      again = false;
    };
    const onReturn = () => {
      if (document.visibilityState !== "hidden") void run();
    };
    next();
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    const listen = () =>
      void listenToNote({
        url,
        http: (input, init) => (transport.current as typeof fetch)(input, init),
        signal: stop.signal,
        changed: () => {
          if (running) again = true;
          else next(TOGETHER);
        },
        live: (on) => {
          listening = on;
          if (!on && !running) next();
        },
      }).catch(() => {});
    const listener = listens ? setTimeout(listen, LISTEN_AFTER) : undefined;
    return () => {
      stop.abort();
      clearTimeout(listener);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [url, enabled, listens]);
}

/** Why a note can't be read any more: its owner took the access back, or it isn't there. */
export type NoteGone = "denied" | "missing";
export const goneFrom = ({ status }: Pick<NoteVersion, "status">): NoteGone | undefined =>
  status === 403 ? "denied" : status === 404 || status === 410 ? "missing" : undefined;

/**
 * One look at an open note in an editor. Words still waiting here are saved at once when the pod
 * has moved on, because the save brings the other person's words in beside them.
 */
export async function lookAtNote({
  note,
  http,
  store,
  pending,
  flush,
  found,
  gone = () => {},
  signal,
}: {
  note: StoredNote;
  http: typeof fetch;
  store: Pick<NotesStore, "read">;
  pending: Pick<PendingDrafts, "get">;
  flush: () => Promise<unknown>;
  /** The pod has this version now. */
  found: (latest: StoredNote) => void;
  gone?: (why: NoteGone | undefined) => void;
  /** Ends when this look is given up: a later one has the word then. */
  signal?: AbortSignal | undefined;
}): Promise<boolean> {
  const at = await noteVersion(note.url, http, signal);
  if (signal?.aborted) return false;
  const why = goneFrom(at);
  gone(why);
  if (why) return false;
  const moved = (etag: string | null) => at.etag === null || at.etag !== etag;
  const readOnly = at.write === undefined ? note.readOnly : !at.write;
  const entry = pending.get(note.url);
  if (entry) {
    if (!!readOnly !== !!note.readOnly) found({ ...note, readOnly });
    else if (entry.status === "saving" && moved(entry.note.etag)) await flush();
    return true;
  }
  if (!moved(note.etag) && !!readOnly === !!note.readOnly) return false;
  const latest = await store.read(note.url);
  if (signal?.aborted) return false;
  if (!latest || pending.get(note.url)) return true;
  if (sameVersion(latest, note) && !!latest.readOnly === !!note.readOnly) return false;
  found(latest);
  return true;
}
