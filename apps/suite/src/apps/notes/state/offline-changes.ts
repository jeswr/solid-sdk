// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NoteMoveUncertainError } from "../lib/model/errors";
import type { NoteMoveProgress, StoredNote } from "../lib/model/store";
import {
  drainNoteChanges,
  listNoteChanges,
  type NoteChange,
  type QueuedNoteChange,
  queueNoteChange,
  rebaseNoteChanges,
  removeNoteChange,
  restoreNoteChange,
  skippedChangesMessage,
} from "../lib/offline/change-queue";
import { isNetworkFailure } from "../lib/offline/snapshot";

const CHANGE_LOCK = "suite.notes.change-drain";

function changeStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** First wait before changes the pod didn't answer are tried again; each later one doubles. */
const RETRY_AFTER = 2000;

/**
 * Moves and label changes made while offline: kept on this device, shown on the notes at once,
 * and made in the pod when it answers again. A note changed in the pod since is left alone and
 * the person is told.
 */
export function useNotesOfflineChanges(options: {
  webId: string;
  storageUrl: string;
  active: () => boolean;
  held: () => Promise<ReadonlySet<string>>;
  /** Whether a note is in the storage that is open. Changes to others wait for theirs. */
  here: (url: string) => boolean;
  /** True when the device is online and the latest load reached the pod. */
  ready: boolean;
  read: (url: string) => Promise<StoredNote | undefined>;
  apply: (note: StoredNote, change: NoteChange, progress?: NoteMoveProgress) => Promise<StoredNote>;
  /** Frees device storage that can be refilled from the pod, when it is full. */
  makeRoom: () => void;
}) {
  const { webId, storageUrl, ready } = options;
  const storage = useMemo(changeStorage, []);
  const latest = useRef(options);
  latest.current = options;
  const active = useCallback(
    () =>
      latest.current.webId === webId &&
      latest.current.storageUrl === storageUrl &&
      latest.current.active(),
    [webId, storageUrl],
  );
  const [all, setAll] = useState<QueuedNoteChange[]>(() =>
    storage ? listNoteChanges(storage, webId) : [],
  );
  const reload = useCallback(() => {
    if (storage) setAll(listNoteChanges(storage, webId));
  }, [storage, webId]);
  useEffect(() => {
    reload();
    // Another tab may have queued or made changes.
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, [reload]);

  const { here } = options;
  const [changes, elsewhere] = useMemo(
    () => [all.filter((entry) => here(entry.url)), all.filter((entry) => !here(entry.url))],
    [all, here],
  );

  const draining = useRef(false);
  const [sending, setSending] = useState(false);
  const drain = useCallback(
    async (retryFailed = false) => {
      if (!storage || draining.current || !active()) return;
      draining.current = true;
      setSending(true);
      // A drain outliving its account stops before its next write.
      const sameAccount = () => {
        if (!active() || !latest.current.ready) throw new AccountChangedError();
      };
      try {
        const run = async () => {
          if (
            !latest.current.ready ||
            !listNoteChanges(storage, webId).some((entry) => latest.current.here(entry.url))
          )
            return;
          const held = await latest.current.held();
          if (!active()) return;
          const result = await drainNoteChanges({
            storage,
            webId,
            here: (url) => !held.has(url) && latest.current.here(url),
            read: async (url) => {
              sameAccount();
              // Parsing can finish after sign-out, including a missing or
              // changed note that would otherwise drop the pending action.
              const note = await latest.current.read(url).catch((error: unknown) => {
                sameAccount();
                throw error;
              });
              sameAccount();
              return note;
            },
            apply: (note, change) => {
              sameAccount();
              return latest.current.apply(note, change);
            },
            move: (note, change, progress) => {
              sameAccount();
              return latest.current.apply(note, change, progress);
            },
            unreachable: (error) =>
              !active() ||
              error instanceof AccountChangedError ||
              isNetworkFailure(error) ||
              (error instanceof NoteMoveUncertainError &&
                error.cause instanceof AggregateError &&
                error.cause.errors.some(isNetworkFailure)),
            retryFailed,
          });
          if (!active()) return;
          if (result.applied)
            toast.success(
              result.applied === 1
                ? "Changes you made offline were saved to your notes"
                : `Changes you made offline to ${result.applied} notes were saved`,
            );
          if (result.failed) toast.error("Some changes you made offline couldn't be saved");
          // An instruction stays until the person closes it.
          if (result.skipped.length)
            toast.error(skippedChangesMessage(result.skipped), {
              duration: Number.POSITIVE_INFINITY,
              closeButton: true,
            });
        };
        const locks = globalThis.navigator?.locks;
        if (locks)
          await locks.request(`${CHANGE_LOCK}\u0000${webId}`, { ifAvailable: true }, (lock) =>
            lock ? run() : undefined,
          );
        else await run();
      } catch {
        if (active())
          toast.error("Couldn't send your changes. Check what's waiting and try again.");
      } finally {
        draining.current = false;
        setSending(false);
        reload();
      }
    },
    [storage, webId, active, reload],
  );
  useEffect(() => {
    if (ready) void drain();
  }, [ready, drain]);

  // The first request after a lost connection can still fail, and nothing else starts a drain
  // until the connection is lost again. Changes that failed for good wait for the person.
  const waiting =
    ready && active() && !sending && changes.some((entry) => entry.error === undefined);
  const tries = useRef(0);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(
      () => {
        tries.current++;
        void drain();
      },
      Math.min(60_000, RETRY_AFTER * 2 ** tries.current),
    );
    return () => clearTimeout(timer);
  }, [waiting, drain]);
  useEffect(() => {
    if (!ready || !changes.length) tries.current = 0;
  }, [ready, changes]);

  /** Keep a change to each note on this device. Throws when the device can't keep them. */
  const queue = (notes: readonly StoredNote[], change: NoteChange | readonly NoteChange[]) => {
    if (!storage) throw new Error("This device can't keep changes while you're offline");
    try {
      for (const note of notes)
        queueNoteChange(storage, {
          webId,
          note,
          change,
          now: new Date(),
          id: crypto.randomUUID(),
          makeRoom: latest.current.makeRoom,
        });
    } finally {
      reload();
    }
  };

  const discard = async (entry: QueuedNoteChange) => {
    if (!storage || draining.current || !active()) return;
    const remove = () => {
      const current = listNoteChanges(storage, webId).find(({ id }) => id === entry.id);
      return (
        active() &&
        JSON.stringify(current) === JSON.stringify(entry) &&
        removeNoteChange(storage, entry)
      );
    };
    // A second tab can send this change, or add to it while the sheet is open.
    let removed = false;
    try {
      const locks = globalThis.navigator?.locks;
      removed = locks
        ? await locks.request(
            `${CHANGE_LOCK}\u0000${webId}`,
            { ifAvailable: true },
            (lock) => !!lock && remove(),
          )
        : remove();
    } catch {
      // A refused lock leaves the change in place.
    }
    if (!active()) return;
    reload();
    if (!removed) {
      toast.error("Couldn't discard this change. Check what is still waiting and try again.");
      return;
    }
    toast.success("Change discarded", {
      action: {
        label: "Undo",
        onClick: () => {
          if (!active()) return;
          try {
            restoreNoteChange(storage, entry);
          } catch {
            toast.error("Couldn't keep this change on this device");
          }
          reload();
        },
      },
    });
  };

  /** An edit saved from this device turned version `from` of a note into `to`. */
  const rebase = (url: string, from: string, to: string | null) => {
    if (!storage || to === null) return;
    rebaseNoteChanges(storage, webId, url, from, to);
    reload();
  };

  return { changes, elsewhere, sending, queue, discard, rebase, retry: () => drain(true) };
}

class AccountChangedError extends Error {
  constructor() {
    super("The account changed while changes made offline were being saved");
  }
}
