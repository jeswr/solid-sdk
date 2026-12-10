// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
"use client";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Archive, ArchiveRestore, Pin, PinOff, RotateCcw, Trash2, Users } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { cardTextExcerpt } from "../lib/excerpt";
import { firstNoteImage } from "../lib/images";
import { NoteCover } from "./note-cover";
import { NoteDocsActions } from "./note-docs-actions";
import { ShareNote } from "./share-note";

/** Spec: a card shows the first six lines; the grapheme cap bounds one very long line. */
const EXCERPT_LINES = 6;
const EXCERPT_GRAPHEMES = 400;
const OFFLINE_SAVED =
  "Saved on this device. The change will be made in your notes when you're back online.";

import type { StoredNote } from "../lib/model/store";
import { noteText } from "../lib/model/text";
import { isQueuedNote } from "../lib/offline/capture-queue";
import { hasQueuedChange, type NoteChange } from "../lib/offline/change-queue";
import { checklistItems, toggleChecklistItem } from "../lib/ui/checklist";
import { getPendingDrafts } from "../state/draft-registry";
import { useNotesContext } from "../state/notes-context";
import { offerReminderPermission } from "../state/reminders";
import { ColourPicker, ConfirmDialog, LabelChips, LabelPicker } from "./controls";
import { ReminderChip, ReminderPicker } from "./reminder-picker";

export function NoteCard({
  note,
  now = new Date(),
  selection,
}: {
  note: StoredNote;
  now?: Date;
  selection?: {
    checked: boolean;
    active: boolean;
    busy: boolean;
    toggle: (range: boolean) => void;
  };
}) {
  const {
    prefs,
    openNote,
    pin,
    colour,
    attempt,
    mutations,
    move,
    create,
    session,
    sharedNotes,
    refreshSharing,
    store,
    offlineChanges,
  } = useNotesContext();
  const connection = useConnectionState();
  const id = useId();
  const [cover, setCover] = useState<ReturnType<typeof firstNoteImage>>();
  useEffect(() => {
    setCover(firstNoteImage(note.body, session.storageUrl));
  }, [note.body, session.storageUrl]);
  const [sharing, setSharing] = useState<StoredNote>();
  const [deleting, setDeleting] = useState<StoredNote>();
  const pending = note.etag === null && note.url.includes("/pending-");
  const [busy, setBusy] = useState(false);
  const items = checklistItems(note.body);
  const pinned = prefs.pinned.includes(note.url);
  const run = (work: () => Promise<unknown>) => {
    if (busy || pending) return;
    setBusy(true);
    attempt(async () => {
      try {
        return await work();
      } finally {
        setBusy(false);
      }
    });
  };
  /** Offline, a move waits on this device like the selection toolbar's moves. */
  const relocate = (action: "archive" | "unarchive" | "trash" | "restore") =>
    run(async () => {
      if (connection === "online") return move(note, action);
      offlineChanges.queue([note], { type: action });
      toast.success(OFFLINE_SAVED);
    });
  return (
    <article
      className="notes-card"
      data-note-url={note.url}
      data-selected={selection?.checked || undefined}
      aria-labelledby={id}
      data-note-colour={prefs.colours[note.url] ?? "default"}
      aria-busy={pending || busy}
    >
      {selection && (
        <label className="notes-card-select">
          <input
            type="checkbox"
            aria-label={`Select ${note.title || "Untitled note"}`}
            checked={selection.checked}
            disabled={selection.busy || busy || pending}
            onChange={(event) => selection.toggle((event.nativeEvent as MouseEvent).shiftKey)}
          />
          <span aria-hidden="true">✓</span>
        </label>
      )}
      <button
        type="button"
        className="notes-card-body"
        disabled={busy || pending}
        onClick={(event) => {
          if (selection && (selection.active || event.shiftKey)) selection.toggle(event.shiftKey);
          else openNote(note, event.currentTarget);
        }}
      >
        {cover && <NoteCover {...cover} fetchImpl={session.fetch} />}
        <h3 id={id}>{note.title || "Untitled note"}</h3>
        {items.length === 0 && note.body && (
          <p className="notes-excerpt">
            {cardTextExcerpt(
              noteText(note.body).split("\n").slice(0, EXCERPT_LINES).join("\n"),
              EXCERPT_GRAPHEMES,
            )}
          </p>
        )}
      </button>
      {items.length > 0 && (
        <ul className="notes-checklist-preview">
          {items.slice(0, 5).map((item, index) => (
            <li key={`task-${index.toString()}`}>
              <label>
                <input
                  type="checkbox"
                  aria-label={item.text || `Item ${index + 1}`}
                  checked={item.checked}
                  disabled={busy || pending || note.readOnly || note.location === "trashed"}
                  onChange={() =>
                    run(() => mutations.save(note, { body: toggleChecklistItem(note.body, index) }))
                  }
                />
                <span data-checked={item.checked}>{item.text || "Empty item"}</span>
              </label>
            </li>
          ))}
          {items.length > 5 && <li className="notes-more-items">+{items.length - 5} more</li>}
        </ul>
      )}
      {isQueuedNote(note) && <span className="notes-device-chip">Saved on this device</span>}
      {hasQueuedChange(note) && <span className="notes-device-chip">Change waiting</span>}
      {sharedNotes?.[note.url] === true && (
        <span className="notes-shared-indicator">
          <Users size={14} aria-hidden="true" />
          Shared
        </span>
      )}
      <LabelChips labels={note.labels} />
      <ReminderChip value={note.reminder} now={now} />
      {!note.readOnly && (
        <div className="notes-card-actions">
          {note.location === "trashed" ? (
            <>
              <IconButton
                label="Restore note"
                variant="ghost"
                disabled={busy || pending}
                onClick={() => relocate("restore")}
              >
                <RotateCcw size={17} aria-hidden="true" />
              </IconButton>
              <IconButton
                label="Delete forever"
                variant="ghost"
                disabled={busy || pending}
                onClick={() => setDeleting(note)}
              >
                <Trash2 size={17} aria-hidden="true" />
              </IconButton>
            </>
          ) : (
            <>
              <IconButton
                label={pinned ? "Unpin note" : "Pin note"}
                aria-pressed={pinned}
                variant="ghost"
                disabled={pending}
                onClick={() => pin(note.url)}
              >
                {pinned ? (
                  <PinOff size={17} aria-hidden="true" />
                ) : (
                  <Pin size={17} aria-hidden="true" />
                )}
              </IconButton>
              <ColourPicker
                disabled={busy || pending}
                value={prefs.colours[note.url] ?? "default"}
                onChange={(value) => colour(note.url, value)}
              />
              <IconButton
                label={note.location === "archived" ? "Unarchive note" : "Archive note"}
                variant="ghost"
                disabled={busy || pending}
                onClick={() => relocate(note.location === "archived" ? "unarchive" : "archive")}
              >
                {note.location === "archived" ? (
                  <ArchiveRestore size={17} aria-hidden="true" />
                ) : (
                  <Archive size={17} aria-hidden="true" />
                )}
              </IconButton>
              <ReminderPicker
                disabled={busy || pending}
                value={note.reminder}
                onChange={(reminder) =>
                  run(async () => {
                    await mutations.save(note, { reminder });
                    if (reminder) offerReminderPermission(session.webId);
                  })
                }
              />
              <LabelPicker
                disabled={busy || pending}
                value={note.labels}
                onChange={(labels) =>
                  connection === "online"
                    ? run(() => mutations.save(note, { labels }))
                    : run(async () => {
                        // Offline, the added and removed labels wait on this device as one change,
                        // so storage keeps all of them or none.
                        const changes: NoteChange[] = [
                          ...labels
                            .filter((name) => !note.labels.includes(name))
                            .map((label) => ({ type: "addLabel" as const, label })),
                          ...note.labels
                            .filter((name) => !labels.includes(name))
                            .map((label) => ({ type: "removeLabel" as const, label })),
                        ];
                        if (changes.length) offlineChanges.queue([note], changes);
                        toast.success(OFFLINE_SAVED);
                      })
                }
              />
              <NoteDocsActions
                disabled={busy || pending}
                run={(work) =>
                  run(async () => {
                    const saved = await getPendingDrafts(session.webId).flush(note, (...args) =>
                      store.save(...args),
                    );
                    await work(saved);
                  })
                }
              >
                <Button
                  variant="ghost"
                  disabled={busy || pending}
                  onClick={() =>
                    run(() =>
                      create(
                        { title: note.title, body: note.body, labels: note.labels },
                        false,
                        prefs.colours[note.url] ?? "default",
                      ),
                    )
                  }
                >
                  Make a copy
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy || pending}
                  onClick={() =>
                    run(async () => {
                      const saved = await getPendingDrafts(session.webId).flush(note, (...args) =>
                        store.save(...args),
                      );
                      setSharing(saved);
                    })
                  }
                >
                  Collaborator
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy || pending}
                  onClick={() => relocate("trash")}
                >
                  Move to trash
                </Button>
              </NoteDocsActions>
            </>
          )}
        </div>
      )}
      {sharing && (
        <ShareNote
          note={sharing}
          session={session}
          onClose={() => {
            setSharing(undefined);
            refreshSharing?.();
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete forever"
          description="This note will be permanently deleted from your pod."
          close={() => setDeleting(undefined)}
          confirm={() => mutations.deleteForever(deleting)}
        />
      )}
    </article>
  );
}
