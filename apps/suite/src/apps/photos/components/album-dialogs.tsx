// AUTHORED-BY Codex GPT-6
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
  Textarea,
  toast,
} from "@jeswr/suite-ui";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { useSharedAddition } from "@/components/shared-addition";
import { encodeRef } from "@/lib/refs";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { sharedWith } from "../lib/data/access";
import type { StoredAlbum } from "../lib/data/albums";
import { albumPhotos, countItems, recentAlbums } from "../lib/data/collections";
import { usePhotos } from "../state/photos-context";
import { AlbumCover } from "./albums-screen";
import { useDialogFocus } from "./dialog-focus";
import { PhotoGrid } from "./photo-grid";
import { SharedMark, sharedText } from "./share-photos";

const items = (count: number) => (count === 1 ? "1 item" : `${count} items`);

type AlbumWrite<T> = (failed: (reason: string) => void) => Promise<T>;

/** Keep the dialog open with its draft. Report the refusal once, when Retry is possible. */
function useAlbumSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function submit<T>(work: AlbumWrite<T>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    let reason = "Please try again.";
    try {
      const result = await work((why) => {
        reason = why;
      });
      if (!result) setError(reason);
      return result;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, submit };
}

function useAlbumAddition(open: boolean) {
  const photos = usePhotos();
  const saving = useAlbumSave();
  const review = useSharedAddition(open);
  const add = (album: StoredAlbum, refs: string[], message: string, done: () => void) => {
    saving.setError(undefined);
    void review.choose({
      name: album.name,
      kind: "album",
      prepare: async () => {
        const who = await sharedWith(photos.session, album.url, "addition");
        const only = who.length === 1 ? who[0] : undefined;
        const audience = only?.type === "webid" ? `Shared with ${only.id}` : sharedText(who);
        return {
          warning: audience
            ? `${audience}. Everyone who can open the album can view and download the new photos and videos at full size, including any location saved in the files.`
            : undefined,
          add: () => {
            void saving
              .submit((failed) => photos.addToAlbum(album.url, refs, who, message, failed))
              .then((ok) => {
                if (ok) done();
              });
          },
        };
      },
    });
  };
  return { ...saving, add, busy: saving.busy || review.checking, notice: review.notice };
}

/** Put photos in an album, or make an album for them. `onDone` gets the album's address. */
export function AlbumDialog({
  refs,
  open,
  onClose,
  onDone,
  createOnly = false,
  sharing,
}: {
  refs: string[];
  open: boolean;
  onClose: () => void;
  onDone?: (url: string) => void;
  createOnly?: boolean;
  /** The new album is made to share these photos together; this is the name it starts with. */
  sharing?: string | undefined;
}) {
  const photos = usePhotos();
  const router = useRouter();
  const focus = useDialogFocus();
  const field = useRef<HTMLInputElement>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const { busy, error, setError, submit, add, notice } = useAlbumAddition(open);
  // The creator in Albums stays mounted. Keep its draft when dismissing with Escape
  // or Back so the opener can take the person straight back to it.
  const standalone = createOnly && !sharing;
  const dirty = name !== (sharing ?? "");
  useEffect(
    () => (dirty && (open || standalone) ? warnBeforeLeaving() : undefined),
    [dirty, open, standalone],
  );
  const { close, question } = useDiscardQuestion(open && dirty, "Discard this album name?", () => {
    setName("");
    onClose();
  });
  const albums = useMemo(
    () =>
      (open && !createOnly ? recentAlbums(photos.albums, photos.photos) : []).filter(
        ({ etag }) => etag,
      ),
    [open, createOnly, photos.albums, photos.photos],
  );
  useEffect(() => {
    if (open) {
      if (sharing) setName(sharing);
      return;
    }
    setCreating(false);
    if (!standalone) setName("");
    setError(undefined);
  }, [open, sharing, setError, standalone]);
  const naming = createOnly || creating || !albums.length;
  // The button that was pressed is gone, so the only field takes its place.
  useLayoutEffect(() => {
    if (creating || error) field.current?.focus();
  }, [creating, error]);
  function saved(url: string, message: string) {
    setName("");
    if (!createOnly)
      toast(message, {
        action: { label: "Open", onClick: () => router.push(`/photos/a/${encodeRef(url)}`) },
      });
    onClose();
    onDone?.(url);
  }
  return (
    <Dialog
      open={open}
      backLayer
      onOpenChange={(value) => {
        if (value || busy) return;
        if (standalone) {
          if (dirty) toast("Choose New album to finish naming this album.");
          onClose();
        } else close();
      }}
    >
      <DialogContent
        className="pho-dialog"
        {...focus}
        onOpenAutoFocus={(event) => {
          focus.onOpenAutoFocus();
          if (!field.current) return;
          event.preventDefault();
          field.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {sharing ? `Share ${items(refs.length)}` : naming ? "New album" : "Add to album"}
          </DialogTitle>
          <DialogDescription className={naming && !refs.length ? "sr-only" : undefined}>
            {sharing
              ? "They go in a new album, which people open with one link. Next, choose who."
              : refs.length
                ? items(refs.length)
                : "Name the album"}
          </DialogDescription>
        </DialogHeader>
        {notice}
        {question}
        {naming ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (busy) return;
              void submit((failed) => photos.newAlbum(name.trim(), refs, failed)).then((url) => {
                if (url) saved(url, `Added to ${name.trim()}`);
              });
            }}
          >
            <label className="pho-field" htmlFor="pho-album-name">
              Album name
              <Input
                ref={field}
                // Read-only rather than disabled, so that the keyboard stays here while it is saved.
                readOnly={busy}
                id="pho-album-name"
                value={name}
                required
                maxLength={100}
                autoComplete="off"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            {error && <p role="alert">Couldn't save the album. {error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !name.trim()}>
                {busy ? "Saving…" : sharing ? "Create album and share" : "Create album"}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            {error && <p role="alert">Couldn't save the album. {error}</p>}
            <ul className="pho-album-list">
              <li>
                <button type="button" disabled={busy} onClick={() => setCreating(true)}>
                  <span className="pho-album-new" aria-hidden="true">
                    <Plus size={22} />
                  </span>
                  <span>New album</span>
                </button>
              </li>
              {albums.map((album) => {
                const held = albumPhotos(album, photos.photos);
                const has = refs.every((ref) => album.members.includes(ref));
                return (
                  <li key={album.url}>
                    <button
                      type="button"
                      disabled={busy || has}
                      onClick={() =>
                        add(album, refs, "", () => saved(album.url, `Added to ${album.name}`))
                      }
                    >
                      <AlbumCover album={album} photos={held} />
                      <span>
                        {album.name}
                        <small>{has ? "Already in this album" : countItems(held)}</small>
                        <SharedMark url={album.url} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
export function ConfirmDialog({
  title,
  description,
  action,
  open,
  onClose,
  onConfirm,
  returnTo,
  backLayer,
}: {
  title: string;
  description: string;
  action: string;
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<boolean>;
  /** Where focus goes back to. */
  returnTo?: RefObject<HTMLElement | null>;
  /** Over something that Back closes on every screen, so Back closes this first there too. */
  backLayer?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const focus = useDialogFocus(returnTo);
  return (
    <Dialog
      open={open}
      backLayer={backLayer}
      onOpenChange={(value) => {
        if (!value && !busy) onClose();
      }}
    >
      <DialogContent className="pho-dialog" {...focus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onConfirm().then((ok) => {
                setBusy(false);
                if (ok) onClose();
              });
            }}
          >
            {busy ? "Saving…" : action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AlbumDetailsDialog({
  album,
  onClose,
}: {
  album: StoredAlbum;
  onClose: () => void;
}) {
  const photos = usePhotos();
  const focus = useDialogFocus();
  const [opened] = useState(album);
  const [name, setName] = useState(album.name);
  const [description, setDescription] = useState(album.description ?? "");
  const [conflict, setConflict] = useState<StoredAlbum>();
  const { busy, error, submit } = useAlbumSave();
  // The album can refresh while the dialog is open. Apply only the fields
  // edited here, and compare those with the values the person actually saw.
  const rename = name !== opened.name;
  const describe = description !== (opened.description ?? "");
  const dirty = rename || describe;
  useEffect(() => (dirty ? warnBeforeLeaving() : undefined), [dirty]);
  const { close, question } = useDiscardQuestion(dirty, "Discard your changes?", onClose);
  const save = async (seen: StoredAlbum) => {
    const saved = await submit((failed) =>
      photos.editAlbum(
        opened.url,
        ({ description: current, ...value }) => {
          const text = describe ? description.trim() : current;
          return {
            ...value,
            name: rename ? name.trim() : value.name,
            ...(text ? { description: text } : {}),
          };
        },
        "Album saved",
        failed,
        (current) => {
          if (
            current.dateCreated !== seen.dateCreated ||
            (rename && current.name !== seen.name && current.name !== name.trim()) ||
            (describe &&
              current.description !== seen.description &&
              (current.description ?? "") !== description.trim())
          ) {
            setConflict(current);
            return false;
          }
          return true;
        },
      ),
    );
    if (saved) onClose();
  };
  return (
    <Dialog open backLayer onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent className="pho-dialog" {...focus}>
        <DialogHeader>
          <DialogTitle>Edit album</DialogTitle>
          <DialogDescription className="sr-only">Its name and description</DialogDescription>
        </DialogHeader>
        {question}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!conflict) void save(opened);
          }}
        >
          <label className="pho-field" htmlFor="pho-edit-album">
            Album name
            <Input
              id="pho-edit-album"
              value={name}
              required
              maxLength={100}
              readOnly={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="pho-field" htmlFor="pho-edit-description">
            Description
            <Textarea
              id="pho-edit-description"
              value={description}
              maxLength={1000}
              rows={3}
              readOnly={busy}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          {error && (
            <div role="alert">
              <p>Couldn't save the album. {error}</p>
              {conflict && (
                <>
                  <p>The saved name is “{conflict.name}”.</p>
                  <p>
                    {conflict.description
                      ? `The saved description is “${conflict.description}”.`
                      : "There is no saved description."}
                  </p>
                </>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
            {conflict ? (
              <Button
                type="button"
                disabled={busy || !name.trim()}
                onClick={() => void save(conflict)}
              >
                {busy ? "Saving…" : "Save my changes instead"}
              </Button>
            ) : (
              <Button type="submit" disabled={busy || !name.trim()}>
                {busy ? "Saving…" : "Save"}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function PickPhotosDialog({
  album,
  open,
  onClose,
}: {
  album: StoredAlbum;
  open: boolean;
  onClose: () => void;
}) {
  const state = usePhotos();
  const focus = useDialogFocus();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { busy, error, setError, add, notice } = useAlbumAddition(open);
  useEffect(() => {
    if (open) {
      setPicked(new Set());
      setError(undefined);
    }
  }, [open, setError]);
  const others = useMemo(() => {
    const members = new Set(album.members);
    return open ? state.photos.filter(({ ref }) => !members.has(ref)) : [];
  }, [open, album.members, state.photos]);
  return (
    <Dialog open={open} onOpenChange={(value) => !value && !busy && onClose()}>
      <DialogContent className="pho-picker" {...focus}>
        <DialogHeader>
          <DialogTitle>Add photos to {album.name}</DialogTitle>
          <DialogDescription className="sr-only">
            Choose photos and videos from your library
          </DialogDescription>
        </DialogHeader>
        <div className="pho-picker-body" inert={busy}>
          {others.length ? (
            <PhotoGrid
              photos={others}
              from="picker"
              selecting
              selected={picked}
              onSelection={setPicked}
              density="compact"
            />
          ) : (
            <p>Every photo in your library is already in this album.</p>
          )}
        </div>
        {notice}
        {error && <p role="alert">Couldn't save the album. {error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!picked.size || busy}
            onClick={() =>
              add(album, [...picked], `${items(picked.size)} added to ${album.name}`, onClose)
            }
          >
            {busy ? "Adding…" : picked.size ? `Add ${items(picked.size)}` : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
