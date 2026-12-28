// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
} from "@jeswr/suite-ui";
import { Pencil, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { bookmarkTags } from "../lib/library";
import { useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";

const bookmarks = (count: number) => `${count} ${count === 1 ? "bookmark" : "bookmarks"}`;

export function TagManager({
  onClose,
  onRetag,
}: {
  onClose(): void;
  /** Moves the tag filter along; the returned function puts it back. */
  onRetag: (from: string, to: string | null) => () => void;
}) {
  const store = useBookmarks();
  const tags = bookmarkTags(useBookmarkSnapshot().items);
  const online = useConnectionState() === "online";
  const [work, setWork] = useState<{ tag: string; kind: "rename" | "delete" }>();
  const [name, setName] = useState("");
  const counts = new Map(tags);
  const to = name.trim();
  const merging = work && to !== work.tag ? counts.get(to) : undefined;
  const finish = (from: string, next: string | null) => {
    const restore = onRetag(from, next);
    // When some bookmarks kept the old tag, the filter must still find them.
    void store?.retag(from, next).then((done) => done || restore());
    setWork(undefined);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bkm-dialog">
        <DialogHeader>
          <DialogTitle>Manage tags</DialogTitle>
          <DialogDescription>
            Rename a tag to one you already have to merge them. Deleting a tag keeps its bookmarks.
          </DialogDescription>
        </DialogHeader>
        {!online && <p role="status">You're offline. Reconnect to change your tags.</p>}
        {!tags.length && <p>No tags yet. Add one when you edit a bookmark.</p>}
        <ul className="bkm-tag-list">
          {tags.map(([tag, count]) => (
            <li key={tag}>
              {work?.tag === tag && work.kind === "rename" ? (
                <form
                  onSubmit={(event: FormEvent) => {
                    event.preventDefault();
                    if (to && online) finish(tag, to);
                  }}
                >
                  <Input
                    dir="auto"
                    // The person just asked to rename this tag.
                    autoFocus
                    aria-label={`New name for ${tag}`}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                  <Button type="submit" size="sm" disabled={!to || !online}>
                    {merging ? "Merge" : "Rename"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setWork(undefined)}>
                    Cancel
                  </Button>
                  {merging !== undefined && (
                    <p role="status" className="bkm-muted">
                      “{to}” is already on {bookmarks(merging)}. The two tags become one.
                    </p>
                  )}
                </form>
              ) : work?.tag === tag ? (
                <div className="bkm-tag-confirm">
                  <p role="alert">
                    Take “{tag}” off {bookmarks(count)}?
                  </p>
                  <Button size="sm" variant="outline" onClick={() => setWork(undefined)}>
                    Keep tag
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={!online}
                    onClick={() => finish(tag, null)}
                  >
                    Delete tag
                  </Button>
                </div>
              ) : (
                <>
                  <span dir="auto" className="bkm-tag-name">
                    {tag}
                  </span>
                  <span className="bkm-count">{count}</span>
                  <IconButton
                    label={`Rename ${tag}`}
                    variant="ghost"
                    onClick={() => {
                      setName(tag);
                      setWork({ tag, kind: "rename" });
                    }}
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Delete ${tag}`}
                    variant="ghost"
                    onClick={() => setWork({ tag, kind: "delete" })}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </IconButton>
                </>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
