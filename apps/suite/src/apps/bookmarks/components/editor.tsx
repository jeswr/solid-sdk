// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { BookmarkData } from "@jeswr/solid-bookmark";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@jeswr/suite-ui";
import { type FormEvent, useEffect, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/connection-state";
import {
  type BookmarkDraft,
  type BookmarkItem,
  bookmarkEditorFields,
  bookmarkEditPatch,
  bookmarkTags,
  rebaseDraft,
} from "../lib/library";
import { useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";
import { escapeSuggestionsFirst, TagField } from "./tag-field";

export function Editor({
  item,
  initial,
  onClose,
  onFailed,
}: {
  item: BookmarkItem;
  /** What was typed before a save that failed. */
  initial?: BookmarkDraft | undefined;
  onClose(): void;
  /** `opening` is the version the draft was typed over. */
  onFailed(draft: BookmarkDraft, opening: BookmarkData): void;
}) {
  const store = useBookmarks();
  const snapshot = useBookmarkSnapshot();
  const online = useConnectionState() === "online";
  const [opening, setOpening] = useState(item.data);
  const [draft, setDraft] = useState(() => initial ?? bookmarkEditorFields(opening));
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const changed = JSON.stringify(draft) !== JSON.stringify(bookmarkEditorFields(opening));
  useEffect(() => (changed ? warnBeforeLeaving() : undefined), [changed]);
  const close = () => {
    if (changed) setLeaving(true);
    else onClose();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!store || !online) return;
    try {
      void store
        .edit([item.id], bookmarkEditPatch(draft, opening), opening)
        .then((saved) => !saved && onFailed(draft, opening));
      onClose();
    } catch (error) {
      // Changed elsewhere since it opened: carry on from the newer version, or no retry could work.
      const latest = store.getSnapshot().items.find(({ id }) => id === item.id)?.data;
      if (latest) {
        setDraft(rebaseDraft(draft, opening, latest));
        setOpening(latest);
      }
      setError(
        latest
          ? (error as Error).message
          : "This bookmark was deleted somewhere else. Copy anything you want to keep.",
      );
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="bkm-dialog" onEscapeKeyDown={escapeSuggestionsFirst}>
        <DialogHeader>
          <DialogTitle>Edit bookmark</DialogTitle>
          <DialogDescription>Only you can see your notes and tags.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="bkm-form">
          {initial && (
            <p role="status" className="bkm-muted">
              This wasn't saved. Anything you didn't change shows the latest version.
            </p>
          )}
          <Label htmlFor="bkm-title">Title</Label>
          <Input
            dir="auto"
            id="bkm-title"
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          />
          <TagField
            label="Tags"
            value={draft.tags}
            suggestions={bookmarkTags(snapshot.items).map(([name]) => name)}
            placeholder="Add a tag"
            onChange={(tags) => setDraft((current) => ({ ...current, tags }))}
          />
          <Label htmlFor="bkm-notes">Notes</Label>
          <Textarea
            dir="auto"
            id="bkm-notes"
            rows={3}
            value={draft.notes}
            onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
          />
          <Label htmlFor="bkm-description">Description</Label>
          <Textarea
            dir="auto"
            id="bkm-description"
            rows={2}
            value={draft.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
          <Label htmlFor="bkm-url">URL</Label>
          <Input
            id="bkm-url"
            type="url"
            required
            value={draft.url}
            onChange={(event) => setDraft({ ...draft, url: event.target.value })}
          />
          {error && (
            <p role="alert" className="bkm-error">
              {error}
            </p>
          )}
          {!online && <p role="status">You're offline. Reconnect to save your changes.</p>}
          {leaving && changed ? (
            <DialogFooter data-form-actions="">
              <p role="alert" className="bkm-leaving">
                Close without saving your changes?
              </p>
              <Button type="button" variant="outline" onClick={() => setLeaving(false)}>
                Keep editing
              </Button>
              <Button type="button" variant="destructive" onClick={onClose}>
                Discard changes
              </Button>
            </DialogFooter>
          ) : (
            <DialogFooter data-form-actions="">
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" disabled={!store || !online}>
                Save changes
              </Button>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
