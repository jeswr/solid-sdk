// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast, useSelection } from "@jeswr/suite-ui";
import { useEffect, useId, useRef, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import {
  applyNotesBulk,
  bulkFailureMessage,
  bulkNeedsConnection,
  bulkQueueable,
  type NotesBulkAction,
  notesBulkActions,
} from "../lib/bulk";
import type { StoredNote } from "../lib/model/store";
import { queueErrorMessage } from "../lib/offline/change-queue";
import { useNotesContext } from "./notes-context";
import { type MovedNote, type NoteMove, useMoveWithUndo } from "./undo-move";

type BulkFailure = {
  scope: string;
  action: NotesBulkAction;
  failed: { note: StoredNote; error: unknown }[];
  total: number;
  webId: string | undefined;
};

const changedSinceAction = new Error(
  "This note changed since your action, so it was not retried. Review it and try again.",
);

export function useNotesSelection(visible: readonly StoredNote[], scope: string) {
  const context = useNotesContext();
  const connection = useConnectionState();
  const { announce: announceMoved } = useMoveWithUndo();
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set());
  const selection = useSelection({ selectedKeys: keys, onSelectionChange: setKeys });
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const keysRef = useRef(keys);
  keysRef.current = keys;
  // Replacing the selection outside a click also resets the range anchor and base, so a later
  // Shift-click starts a new range instead of reviving notes from an earlier one.
  const replaceKeys = (next: ReadonlySet<string>) => {
    selectionRef.current.clear();
    setKeys(next);
  };
  const [busy, setBusy] = useState(false);
  const [inFlight, setInFlight] = useState<{ scope: string; notes: readonly StoredNote[] }>();
  const running = useRef(false);
  const [failure, setFailure] = useState<BulkFailure>();
  const failureToast = useId();
  const latest = useRef(context);
  latest.current = context;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const mounted = useRef(true);
  const webId = context.session?.webId;
  // The persistent toast must not outlive this view or the account it was raised for.
  // biome-ignore lint/correctness/useExhaustiveDependencies: an account change must dismiss the toast raised for the previous account
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      toast.dismiss(failureToast);
    };
  }, [webId, failureToast]);
  const visibleKey = JSON.stringify(visible.map((note) => note.url));
  // biome-ignore lint/correctness/useExhaustiveDependencies: replaceKeys only touches refs and state setters
  useEffect(() => {
    if (busy) return;
    const existing = new Set<string>(JSON.parse(visibleKey));
    const current = keysRef.current;
    if (![...current].every((key) => existing.has(key)))
      replaceKeys(new Set([...current].filter((key) => existing.has(key))));
  }, [visibleKey, busy]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: navigation resets selection even when the same notes remain visible
  useEffect(() => {
    selectionRef.current.clear();
  }, [scope]);

  const selected =
    busy && inFlight?.scope === scope
      ? inFlight.notes
      : visible.filter((note) => keys.has(note.url));
  async function run(
    action: NotesBulkAction,
    targets = selected,
    selectionScope = scope,
    carried: BulkFailure["failed"] = [],
    retrying = false,
  ) {
    if (
      running.current ||
      !notesBulkActions(targets).includes(action.type) ||
      (bulkNeedsConnection(action.type) && connection !== "online")
    )
      return;
    running.current = true;
    // The toolbar shows the notes this run acts on, which for a retry is not the selection.
    setInFlight({ scope, notes: retrying ? targets : selected });
    setBusy(true);
    const startedIn = selectionScope;
    const current = latest.current;
    const startedFor = current.session?.webId;
    const fromSelection = targets.some((note) => keys.has(note.url));
    // Offline, moves and label changes wait on this device until the pod answers again.
    const queueing = connection !== "online" && bulkQueueable(action.type);
    // A batch outliving its account must stop writing: check before every note's write.
    const stillSameAccount = () => {
      if (!mounted.current || latest.current.session?.webId !== startedFor)
        throw new Error("The account changed during this action");
    };
    const moved: MovedNote[] = [];
    const result = await applyNotesBulk(targets, action, {
      move: async (note, type) => {
        stillSameAccount();
        const after = await current.move(note, type);
        moved.push({ before: note, after });
        return after;
      },
      save: (note, changes) => {
        stillSameAccount();
        return current.mutations.save(note, changes);
      },
      deleteForever: (note) => {
        stillSameAccount();
        return current.mutations.deleteForever(note);
      },
      pin: (url) => {
        stillSameAccount();
        current.pin(url);
      },
      colour: (url, value) => {
        stillSameAccount();
        current.colour(url, value);
      },
      prefs: current.prefs,
      queue: queueing
        ? (note, change) => {
            stillSameAccount();
            current.offlineChanges.queue([note], change);
          }
        : undefined,
    });
    if (!mounted.current || latest.current.session?.webId !== startedFor) {
      running.current = false;
      // Still mounted under another account: the selection bar must not stay busy (E5).
      if (mounted.current) {
        setBusy(false);
        setInFlight(undefined);
      }
      return;
    }
    if (queueing && result.succeeded.length)
      toast.success(
        "Saved on this device. The change will be made in your notes when you're back online.",
      );
    announceMoved(moved, action.type as NoteMove);
    const failedAll = [...result.failed, ...carried];
    if (retrying) {
      if (scopeRef.current === startedIn) {
        // A retry only takes its own notes out of the selection and keeps whatever the user
        // selected since; notes that failed again stay selected for review.
        const failedUrls = new Set(failedAll.map(({ note }) => note.url));
        const next = new Set(keysRef.current);
        for (const note of targets) if (!failedUrls.has(note.url)) next.delete(note.url);
        for (const url of failedUrls) next.add(url);
        replaceKeys(next);
      }
    } else if (scopeRef.current === startedIn && fromSelection) {
      const retained =
        !result.failed.length &&
        ["pin", "unpin", "colour", "addLabel", "removeLabel"].includes(action.type)
          ? targets.filter((note) => keys.has(note.url))
          : [];
      replaceKeys(
        new Set([...retained.map((note) => note.url), ...failedAll.map(({ note }) => note.url)]),
      );
    }
    const failed = failedAll.length
      ? {
          scope: startedIn,
          action,
          failed: failedAll,
          total: targets.length + carried.length,
          webId: startedFor,
        }
      : undefined;
    // A later action that fully succeeds does not erase an earlier failure the user has not
    // retried; only a retry (or a new failure) replaces it.
    if (failed || retrying) announce(failed);
    running.current = false;
    setBusy(false);
  }
  function announce(failed: BulkFailure | undefined) {
    setFailure(failed);
    if (failed)
      toast.error(bulkFailureMessage(failed.failed.length, failed.total, failed.action), {
        id: failureToast,
        // Notes with as many changes waiting as this device keeps say so.
        description: failed.failed
          .map(({ error }) => queueErrorMessage(error, ""))
          .find((message) => message !== ""),
        duration: Infinity,
        action: { label: "Retry", onClick: () => retry(failed) },
      });
    else toast.dismiss(failureToast);
  }
  const latestRun = useRef(run);
  latestRun.current = run;
  function retry(failed: BulkFailure) {
    // Never write through a stale context, view or session.
    if (!mounted.current || failed.webId !== latest.current.session?.webId) return;
    // Every move (archive, unarchive, trash, restore, delete forever) acts on the note as the
    // user saw it; only label, pin and colour changes may adopt a refreshed version (B2).
    const destructive = (
      ["archive", "unarchive", "trash", "restore", "deleteForever"] as const
    ).includes(failed.action.type as "archive");
    const ready: StoredNote[] = [];
    const changed: BulkFailure["failed"] = [];
    for (const { note } of failed.failed) {
      const refreshed = latest.current.notes.find((item) => item.url === note.url);
      // A refreshed ETag may only be adopted for non-moving actions; a changed
      // note keeps failing so the user reviews it before it is trashed or deleted.
      if (destructive && refreshed && refreshed.etag !== note.etag)
        changed.push({ note, error: changedSinceAction });
      else ready.push(destructive ? note : (refreshed ?? note));
    }
    if (ready.length) void latestRun.current(failed.action, ready, failed.scope, changed, true);
    else if (!running.current) announce({ ...failed, failed: changed });
  }
  return {
    selection,
    selected,
    /** Every note this view has, also those further down that are not drawn yet. */
    selectAll: () => {
      if (!busy) replaceKeys(new Set(visible.map((note) => note.url)));
    },
    all: visible.length > 0 && selected.length === visible.length,
    busy,
    run,
    failure,
    online: connection === "online",
    retry: () => {
      if (failure) retry(failure);
    },
  };
}
