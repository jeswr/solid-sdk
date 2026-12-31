// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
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
import { type FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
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
import { type EditDraft, keepEdit } from "../lib/quick-draft";
import { useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";
import { escapeSuggestionsFirst, TagField, withTypedTags } from "./tag-field";

const copy = (draft: BookmarkDraft) => ({ ...draft, tags: [...draft.tags] });
const labels = {
  title: "Title",
  url: "URL",
  notes: "Notes",
  description: "Description",
  tags: "Tags",
};
const fields = Object.keys(labels) as (keyof BookmarkDraft)[];
const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

export function Editor({
  item,
  draftId,
  storageKey,
  initial,
  onKeep,
  onClose,
  onFailed,
}: {
  item: BookmarkItem;
  draftId: string;
  storageKey: string;
  /** Words from this tab, including edits awaiting a save that failed. */
  initial?: EditDraft | undefined;
  onClose(): void;
  onKeep(draft: EditDraft): void;
  onFailed(draft: EditDraft): void;
}) {
  const store = useBookmarks();
  const snapshot = useBookmarkSnapshot();
  const session = usePodSessionState();
  const online = useConnectionState() === "online";
  const [opening, setOpening] = useState(item.data);
  const [before, setBefore] = useState(initial);
  const [draft, setDraft] = useState(() =>
    initial ? rebaseDraft(initial.draft, initial.opening, opening) : bookmarkEditorFields(opening),
  );
  const [query, setQuery] = useState(initial?.query ?? "");
  const suggestions = useMemo(
    () => bookmarkTags(snapshot.items).map(([name]) => name),
    [snapshot.items],
  );
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [kept, setKept] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const missing = !!initial && !snapshot.items.some(({ id }) => id === item.id);
  const target = store?.resourceFor(item.id) ?? item.id;
  const current = useMemo(() => copy(bookmarkEditorFields(opening)), [opening]);
  const changed = !!query || differs(draft, current);
  const record = useMemo(() => {
    // Reopening updates untouched fields. A second reload still needs to say which
    // of the fields the person changed also changed on the other device.
    const conflicts = fields.filter(
      (field) =>
        before &&
        differs(draft[field], current[field]) &&
        (before.conflicts?.includes(field) ||
          (differs(before.opening[field], before.draft[field]) &&
            differs(before.opening[field], current[field]))),
    );
    return {
      id: draftId,
      target,
      draft: copy(draft),
      opening: current,
      query,
      ...(conflicts.length > 0 && { conflicts }),
    };
  }, [draftId, target, draft, current, query, before]);
  const saved = useRef(initial);
  const latest = useRef(record);
  const active = session.status === "ready" && session.session.active?.() !== false;
  useLayoutEffect(() => {
    latest.current = record;
    if (!active) return;
    const next = changed ? record : undefined;
    if (!differs(saved.current, next)) {
      setKept(true);
      return;
    }
    const ok = keepEdit(storageKey, saved.current, next);
    if (ok) saved.current = next;
    setKept(ok);
  }, [active, storageKey, changed, record]);
  useEffect(
    () =>
      changed
        ? warnBeforeLeaving(undefined, { within: "/bookmarks", save: async () => kept })
        : undefined,
    [changed, kept],
  );
  const close = () => {
    if (changed || !kept) setLeaving(true);
    else onClose();
  };
  const discard = () => {
    if (saved.current && !keepEdit(storageKey, saved.current, undefined)) {
      setError("Couldn't remove the draft from this tab. Try again.");
      return;
    }
    onClose();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!store || !online || !active || missing || waiting) return;
    try {
      const fields = { ...draft, tags: withTypedTags(draft.tags, [query], suggestions) };
      const sent = saved.current;
      const writing = store.edit([item.id], bookmarkEditPatch(fields, opening), opening);
      // If the tab refused a copy, keep the only copy in the form until the save succeeds.
      if (kept) onClose();
      else setWaiting(true);
      void writing.then((ok) => {
        if (ok && latest.current === record) {
          if (sent) keepEdit(storageKey, sent, undefined);
          if (!kept) onClose();
        } else if (!ok && kept) onFailed(record);
        if (!kept) setWaiting(false);
      });
    } catch (error) {
      // Changed elsewhere since it opened: carry on from the newer version, or no retry could work.
      const latest = store.getSnapshot().items.find(({ id }) => id === item.id)?.data;
      if (latest) {
        setBefore(record);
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
          {missing ? (
            <p role="alert">This bookmark isn't available. Copy anything you want to keep.</p>
          ) : (
            initial && (
              <p role="status" className="bkm-muted">
                Your draft is back. Anything you didn't change shows the latest version.
              </p>
            )
          )}
          {record.conflicts && (
            <div className="bkm-notice">
              <p>These details also changed elsewhere. Saving replaces them and can't be undone.</p>
              <dl>
                {record.conflicts.map((field) => (
                  <div key={field}>
                    <dt>Saved {field === "url" ? "URL" : labels[field].toLowerCase()}</dt>
                    <dd dir="auto" className="whitespace-pre-wrap">
                      {(field === "tags" ? current.tags.join(", ") : current[field]) || "Empty"}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {!kept && (
            <p role="alert" className="bkm-error">
              Couldn't keep your latest draft in this tab. Save or copy it before leaving.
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
            suggestions={suggestions}
            typing={{ query, change: setQuery }}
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
          {leaving && (changed || !kept) ? (
            <DialogFooter data-form-actions="">
              <p role="alert" className="bkm-leaving">
                Close without saving your changes? Discarding them can't be undone.
              </p>
              <Button type="button" variant="outline" onClick={() => setLeaving(false)}>
                Keep editing
              </Button>
              {kept && !waiting && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    onKeep(record);
                    onClose();
                  }}
                >
                  Keep draft
                </Button>
              )}
              <Button type="button" variant="destructive" onClick={discard} disabled={waiting}>
                Discard changes
              </Button>
            </DialogFooter>
          ) : (
            <DialogFooter data-form-actions="">
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" disabled={!store || !online || missing || waiting}>
                {waiting ? "Saving…" : "Save changes"}
              </Button>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
