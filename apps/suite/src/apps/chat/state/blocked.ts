// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatClient } from "../lib/client";
import type { BlockedPerson } from "../lib/model";
import type { ChatLocalState } from "./local-state";

/** How often returning to the tab may read the list again. */
const REREAD_MS = 60_000;

export interface Blocked {
  people: readonly BlockedPerson[];
  ids: ReadonlySet<string>;
  /** Resolves once the pod has it; a failed write puts the list back as it was. */
  set(webId: string, blocked: boolean): Promise<void>;
  /** Reads the pod's list again, for a change made elsewhere. */
  reread: { readonly current: () => void };
}
/** The blocked list: this device's copy at once, then the pod's, which other devices share. */
export function useBlockedPeople(client: ChatClient, local: ChatLocalState): Blocked {
  const { storageUrl } = client;
  const cached = useCallback(
    (): BlockedPerson[] => local.blocked(storageUrl).map((webId) => ({ webId, since: undefined })),
    [local, storageUrl],
  );
  const [state, setState] = useState(() => ({ local, storageUrl, people: cached() }));
  const people = state.local === local && state.storageUrl === storageUrl ? state.people : cached();
  // Writes are made one after another, and an older read never replaces what a write settled.
  const writes = useRef(0);
  const keep = useCallback(
    (next: BlockedPerson[]) => {
      local.setBlocked(
        storageUrl,
        next.map(({ webId }) => webId),
      );
      setState({ local, storageUrl, people: next });
    },
    [local, storageUrl],
  );
  const reread = useRef(() => {});
  useEffect(() => {
    let live = true;
    let readAt = 0;
    const read = () => {
      readAt = Date.now();
      const started = writes.current;
      void client.blockedPeople().then(
        (next) => live && writes.current === started && keep(next),
        // Unreadable for now: this device's copy still holds.
        () => {},
      );
    };
    const focus = () => {
      if (Date.now() - readAt >= REREAD_MS) read();
    };
    read();
    addEventListener("focus", focus);
    reread.current = read;
    return () => {
      live = false;
      removeEventListener("focus", focus);
    };
  }, [client, keep]);
  const set = useCallback(
    async (webId: string, blocked: boolean) => {
      const started = ++writes.current;
      const before = local.blocked(storageUrl);
      const at = (id: string) => ({ webId: id, since: undefined });
      keep([
        ...before.filter((id) => id !== webId).map(at),
        ...(blocked ? [{ webId, since: new Date().toISOString() }] : []),
      ]);
      try {
        const next = await client.saveBlocked(webId, blocked);
        if (writes.current === started) keep(next);
      } catch (error) {
        if (writes.current === started) keep(before.map(at));
        throw error;
      }
    },
    [client, keep, local, storageUrl],
  );
  const key = JSON.stringify(people.map(({ webId }) => webId));
  const ids = useMemo(() => new Set(JSON.parse(key) as string[]), [key]);
  return useMemo(() => ({ people, ids, set, reread }), [people, ids, set]);
}
