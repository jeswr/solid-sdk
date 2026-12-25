// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AddressSet, addressKey } from "@/lib/chat-blocked";
import { PrivateContainerError } from "@/lib/private-container";
import type { ChatClient } from "../lib/client";
import type { BlockedPerson } from "../lib/model";
import type { ChatLocalState } from "./local-state";

/** How often returning to the tab may read the list again. */
const REREAD_MS = 60_000;

export interface Blocked {
  people: readonly BlockedPerson[];
  ids: ReadonlySet<string>;
  /** Those blocked on this device only: the pod could not keep the list private. */
  here: ReadonlySet<string>;
  /** The pod's list is still in a folder shared with other settings (see `formerBlockedUrl`). */
  former: boolean;
  /** The list could not be read, and this device has no copy of it. */
  unknown: boolean;
  /**
   * Resolves once it is kept, and says where: in the pod, or on this device only. A failed write
   * takes back that one change.
   */
  set(webId: string, blocked: boolean): Promise<"pod" | "device">;
  /** Reads the pod's list again, for a change made elsewhere. */
  reread: { readonly current: () => void };
}
interface State {
  local: ChatLocalState;
  storageUrl: string;
  /** The list as last read or saved, with whoever is blocked on this device only. */
  saved: readonly BlockedPerson[];
  here: readonly string[];
  /** Changes on their way to the pod, in the order they were made. */
  changes: readonly { webId: string; blocked: boolean; at: string }[];
  former: boolean;
  unknown: boolean;
}
const at = (webId: string): BlockedPerson => ({ webId, since: undefined });
/** What the list says once every change on its way has arrived. */
function shown({ saved, here, changes }: State): BlockedPerson[] {
  const people = new Map([...saved, ...here.map(at)].map((person) => [person.webId, person]));
  for (const { webId, blocked, at: since } of changes)
    if (!blocked) people.delete(webId);
    else if (!people.has(webId)) people.set(webId, { webId, since });
  return [...people.values()];
}
/** The blocked list: this device's copy at once, then the pod's, which other devices share. */
export function useBlockedPeople(client: ChatClient, local: ChatLocalState): Blocked {
  const { storageUrl } = client;
  const fresh = useCallback(
    (): State => ({
      local,
      storageUrl,
      saved: local.blocked(storageUrl).map(at),
      here: local.blockedHere(storageUrl),
      changes: [],
      former: false,
      unknown: false,
    }),
    [local, storageUrl],
  );
  const [state, setState] = useState(fresh);
  // Read by the next change at once, before React has shown the last one.
  const latest = useRef(state);
  if (latest.current.local !== local || latest.current.storageUrl !== storageUrl)
    latest.current = fresh();
  const current = state.local === local && state.storageUrl === storageUrl ? state : latest.current;
  const update = useCallback(
    (change: Partial<State>) => {
      if (change.here) local.setBlockedHere(storageUrl, change.here);
      // The account changed meanwhile: what is on screen is another list.
      if (latest.current.local !== local || latest.current.storageUrl !== storageUrl) return;
      latest.current = { ...latest.current, ...change };
      if (change.saved || change.changes)
        local.setBlocked(
          storageUrl,
          shown(latest.current).map(({ webId }) => webId),
        );
      setState(latest.current);
    },
    [local, storageUrl],
  );
  // An older read never replaces what a write settled.
  const writes = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const reread = useRef(() => {});
  useEffect(() => {
    let live = true;
    let readAt = 0;
    const read = () => {
      readAt = Date.now();
      const started = writes.current;
      void client.blockedPeople().then(
        ({ people, former }) => {
          if (!live || writes.current !== started) return;
          // One the pod has after all, such as when the page closed before its answer came.
          const known = new Set(people.map((person) => person.webId));
          const here = local.blockedHere(storageUrl).filter((id) => !known.has(id));
          update({ saved: people, here, former, unknown: false });
        },
        // Unreadable for now: this device's copy still holds, where it has one.
        () => live && !local.hasBlocked(storageUrl) && update({ unknown: true }),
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
  }, [client, local, storageUrl, update]);
  const set = useCallback(
    (address: string, blocked: boolean) => {
      // The list may spell the address another way than what names the person here.
      const webId = blocked
        ? address
        : (shown(latest.current).find((person) => addressKey(person.webId) === addressKey(address))
            ?.webId ?? address);
      writes.current++;
      const change = { webId, blocked, at: new Date().toISOString() };
      const settled = () => latest.current.changes.filter((other) => other !== change);
      // Kept on this device until the pod has it, so closing the page at once doesn't undo it.
      const kept = local.blockedHere(storageUrl);
      update({
        changes: [...latest.current.changes, change],
        ...(blocked && !kept.includes(webId) && { here: [...kept, webId] }),
      });
      const save = async (): Promise<"pod" | "device"> => {
        // From this account's own record: another account may be on screen by now.
        const except = (...gone: string[]) =>
          local.blockedHere(storageUrl).filter((id) => !gone.includes(id));
        /** Without this person, unless a later change blocks them again. */
        const without = (...gone: string[]) => {
          const again = settled().some((other) => other.webId === webId && other.blocked);
          return again ? [...except(webId, ...gone), webId] : except(webId, ...gone);
        };
        // Changes still waiting are written, or taken back, by themselves.
        const others = except(webId, ...latest.current.changes.map((other) => other.webId));
        try {
          const { people, former } = await client.saveBlocked(
            webId,
            blocked,
            blocked ? others : [],
          );
          writes.current++;
          update({
            saved: people,
            here: without(...(blocked ? others : [])),
            changes: settled(),
            former,
            unknown: false,
          });
          return "pod";
        } catch (error) {
          writes.current++;
          const keptHere = blocked && error instanceof PrivateContainerError;
          update({
            changes: settled(),
            ...(blocked && { here: keptHere ? [...except(webId), webId] : without() }),
          });
          if (keptHere) return "device";
          throw error;
        }
      };
      // One after another, so quick changes never race each other in the pod.
      const saved = queue.current.then(save);
      queue.current = saved.catch(() => undefined);
      return saved;
    },
    [client, local, storageUrl, update],
  );
  const people = useMemo(() => shown(current), [current]);
  const key = JSON.stringify(people.map(({ webId }) => webId));
  const ids = useMemo(() => new AddressSet(JSON.parse(key) as string[]), [key]);
  // One still on its way isn't "on this device only" yet.
  const here = useMemo(() => {
    const moving = new Set(current.changes.map(({ webId }) => webId));
    return new Set(current.here.filter((webId) => !moving.has(webId)));
  }, [current.here, current.changes]);
  const { former, unknown } = current;
  return useMemo(
    () => ({ people, ids, here, former, unknown, set, reread }),
    [people, ids, here, former, unknown, set],
  );
}
