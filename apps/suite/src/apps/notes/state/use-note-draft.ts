// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
"use client";
import { htmlChipRefs, notifySavedChips, notifySavedHtml } from "@jeswr/suite-sdk/chips";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import { mergeNotes } from "../lib/merge";
import { NoteConflictError } from "../lib/model/errors";
import type { NoteChanges, NotesStore, StoredNote } from "../lib/model/store";
import type { DraftRegistry } from "./draft-registry";
import type { NoteDraft, PendingDrafts } from "./pending-drafts";

/** The shared registry owns the writer; this hook only owns the visible draft and debounce. */
export function useNoteDraft(
  note: StoredNote,
  store: NotesStore,
  /** Told about each acknowledged save, and each note recovered from an older draft. */
  onSaved: (saved: StoredNote) => unknown,
  pending: PendingDrafts & Partial<Pick<DraftRegistry, "recover">>,
  /** Makes a note of a draft another tab left behind; in this note's own store when absent. */
  recoverAs?: (input: NoteChanges) => Promise<StoredNote>,
) {
  const sessionState = usePodSessionState();
  const session = sessionState.status === "ready" ? sessionState.session : undefined;
  const baseline = useRef(pending.get(note.url)?.note ?? note);
  const superseded = useRef(new Set<string | null>());
  const adopt = useCallback((saved: StoredNote) => {
    if (baseline.current.etag !== saved.etag) superseded.current.add(baseline.current.etag);
    baseline.current = saved;
  }, []);
  const [draft, setDraft] = useState<NoteDraft>(
    () =>
      pending.get(note.url)?.draft ?? { title: note.title, body: note.body, labels: note.labels },
  );
  const current = useRef(draft);
  const callback = useRef(onSaved);
  callback.current = onSaved;
  const recovery = useRef(recoverAs);
  recovery.current = recoverAs;
  const [status, setStatus] = useState<"saved" | "saving" | "failed" | "conflict" | "read-only">(
    pending.get(note.url)?.status ?? "saved",
  );
  const [modified, setModified] = useState(note.modified ?? note.created);
  useEffect(() => {
    // A refreshed resource can acknowledge a card/other writer's non-text save.
    // The store stamps request starts and acknowledged writes with local generations.
    // RDF modification dates may move backwards when another client's clock is slow.
    // Never replace a durable dirty draft or an in-flight writer's baseline.
    if (
      pending.get(note.url) ||
      superseded.current.has(note.etag) ||
      (note.localGeneration !== undefined &&
        baseline.current.localGeneration !== undefined &&
        note.localGeneration < baseline.current.localGeneration)
    )
      return;
    adopt(note);
    const value = { title: note.title, body: note.body, labels: note.labels };
    current.current = value;
    setDraft(value);
    setModified(note.modified ?? note.created);
  }, [note, pending, adopt]);
  const save = useCallback<NotesStore["save"]>(
    async (note, changes: Parameters<NotesStore["save"]>[1] & Partial<NoteDraft>, etag) => {
      // The record of restored mentions belongs to the draft, not to the stored note.
      const { restoredMentions, ...input } = changes;
      const saved = await store.save(note, input, etag);
      if (!session) return saved;
      // A restore brings back old chips nobody typed (a collaborator may have written them):
      // never deliver mention notifications for them from this user's session. A mention typed
      // after the restore, in the same unsaved draft, is new and is still delivered; a restore
      // whose old mentions are not on record delivers nothing.
      // What was sent, not what came back: the save may have taken in another person's mentions.
      if (!input.preserveCurrent)
        void notifySavedHtml(
          session,
          saved.url,
          note.body,
          input.body ?? note.body,
          saved.title,
        ).catch(() => {});
      else if (restoredMentions)
        void notifySavedChips(
          session,
          saved.url,
          [
            ...htmlChipRefs(note.body),
            ...restoredMentions.map((iri) => ({ iri, kind: "person" as const, label: "" })),
          ],
          htmlChipRefs(saved.body),
          saved.title,
        ).catch(() => {});
      return saved;
    },
    [store, session],
  );
  const flush = useCallback(() => pending.flush(baseline.current, save), [pending, save]);
  useLayoutEffect(() => {
    pending.bind(note, save);
  }, [note, pending, save]);
  useEffect(() => {
    const unsubscribe = pending.subscribe((url, saved) => {
      if (url !== note.url) return;
      const entry = pending.get(url);
      if (saved) {
        adopt(saved);
        setModified(saved.modified);
        void callback.current(saved);
      }
      const value = entry?.draft ?? {
        title: baseline.current.title,
        body: baseline.current.body,
        labels: baseline.current.labels,
      };
      current.current = value;
      setDraft(value);
      setStatus(entry?.status ?? "saved");
    });
    setStatus(pending.get(note.url)?.status ?? "saved");
    if (!baseline.current.readOnly && pending.get(note.url)?.status !== "read-only")
      void pending.recover?.(baseline.current, async (input = {}) => {
        const recovered = await (recovery.current?.(input) ?? store.create(input));
        if (!recovery.current) void callback.current(recovered);
        return recovered;
      });
    return () => {
      unsubscribe();
      // change() already handed off and durably recorded the latest snapshot synchronously.
      // This writer stays alive after unmount and uses each acknowledged ETag in order.
      void flush().catch(() => {});
    };
  }, [pending, flush, note.url, store, adopt]);
  /**
   * `shown` is the text an editor held before this edit. When a save has just brought in someone
   * else's words and the editor doesn't show them yet, they are kept beside the edit: sent as it
   * is, the edit would say that they were deleted.
   */
  const change = (patch: Partial<NoteDraft>, shown?: string) => {
    if (note.readOnly || status === "read-only") return;
    const latest = current.current;
    const body =
      patch.body !== undefined && shown !== undefined && shown !== latest.body
        ? mergeNotes({ ...latest, body: shown }, { ...latest, body: patch.body }, latest)?.body
        : undefined;
    const next = {
      ...latest,
      ...patch,
      ...(body === undefined ? {} : { body }),
      labels: [...(patch.labels ?? current.current.labels)],
    };
    // A restore records who the restored version already mentions; later edits keep the record.
    if (patch.preserveCurrent)
      next.restoredMentions = htmlChipRefs(next.body).map((ref) => ref.iri);
    pending.change(baseline.current, next, save);
  };
  // A failed write waits for Retry or reconnect; edits restart the debounce.
  // biome-ignore lint/correctness/useExhaustiveDependencies: every draft edit restarts the debounce
  useEffect(() => {
    if (note.readOnly || status !== "saving") return;
    const timer = setTimeout(() => void flush().catch(() => {}), 800);
    return () => clearTimeout(timer);
  }, [draft, status, flush, note.readOnly]);
  const resolve = async (keepMine: boolean) => {
    try {
      const latest = await store.read(baseline.current.url);
      if (!latest) throw new Error("Missing note");
      adopt(latest);
      pending.resolve(latest, keepMine);
      if (keepMine) await flush();
    } catch (error) {
      setStatus(
        error instanceof NoteConflictError || pending.get(note.url)?.status === "conflict"
          ? "conflict"
          : "failed",
      );
    }
  };
  // Non-draft actions run after flush while the editor is locked. Adopt their
  // acknowledged resource before another text edit can start a conditional write.
  const accept = (saved: StoredNote) => {
    adopt(saved);
    setModified(saved.modified);
  };
  return {
    draft,
    change,
    flush,
    resolve,
    accept,
    status,
    modified,
    viewOnly: note.readOnly || status === "read-only",
  };
}
