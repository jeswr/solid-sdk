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
} from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useState } from "react";
import type { Library, MusicTrack } from "../lib/data/library";
import type { LibraryAlbum } from "../lib/library";
import { albumHref } from "../lib/navigation";
import { useMusic } from "../state/music-context";
import { useUnsaved } from "./unsaved";

export interface ControlledDialog {
  open: boolean;
  onOpenChange(open: boolean): void;
  returnFocus?: () => HTMLElement | null | undefined;
}
/** Dialogs opened from a menu give the focus back to the menu's button, which outlives the menu. */
export function returnTo(returnFocus: ControlledDialog["returnFocus"]) {
  return (event: Event) => {
    const target = returnFocus?.();
    if (!target?.isConnected) return;
    event.preventDefault();
    target.focus();
  };
}

function EditForm({
  title,
  description,
  save,
  children,
  open,
  onOpenChange,
  returnFocus,
}: ControlledDialog & {
  title: string;
  description: string;
  /** What is wrong with the form, or undefined once it has been saved. */
  save(form: FormData): Promise<string | undefined>;
  children(error: string, errorId: string): ReactNode;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  useUnsaved(dirty);
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="mus-dialog" onCloseAutoFocus={returnTo(returnFocus)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="mus-form"
          onChange={() => setDirty(true)}
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            setBusy(true);
            const problem = await save(form);
            setBusy(false);
            if (problem === undefined) onOpenChange(false);
            else setError(problem);
          }}
        >
          {children(error, id)}
          {error && (
            <p role="alert" id={id}>
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function Field({
  name,
  label,
  value,
  ...props
}: { name: string; label: string; value: string } & Omit<
  React.ComponentProps<typeof Input>,
  "value" | "name"
>) {
  const id = useId();
  return (
    <>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={name}
        defaultValue={value}
        maxLength={300}
        autoComplete="off"
        {...props}
      />
    </>
  );
}
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const SAVE_FAILED = "Couldn’t save your changes. Try again.";

export function EditTrack({ track, ...dialog }: ControlledDialog & { track: MusicTrack }) {
  const music = useMusic();
  const album = music.snapshot?.library.albums.find((album) => album.id === track.albumId);
  const albumArtist = album?.artist ?? track.artist;
  return (
    <EditForm
      {...dialog}
      title="Edit song"
      description="Change how this song appears in your library. The audio file is not changed."
      save={async (form) => {
        const details = {
          title: text(form, "title"),
          artist: text(form, "artist"),
          album: text(form, "album"),
          genre: text(form, "genre"),
          // Left alone, it follows a corrected artist.
          ...(text(form, "albumArtist") !== albumArtist
            ? { albumArtist: text(form, "albumArtist") }
            : {}),
        };
        if (!details.title || !details.artist || !details.album)
          return "Enter a title, artist and album.";
        return (await music.editTrack(track.id, details)) ? undefined : SAVE_FAILED;
      }}
    >
      {(error, errorId) => (
        <>
          <Field
            name="title"
            label="Title"
            value={track.title}
            aria-describedby={error ? errorId : undefined}
          />
          <Field name="artist" label="Artist" value={track.artist} />
          <Field name="album" label="Album" value={track.albumTitle} />
          <Field name="albumArtist" label="Album artist" value={albumArtist} />
          <Field name="genre" label="Genre" value={track.genre ?? ""} />
        </>
      )}
    </EditForm>
  );
}
export function EditAlbum({ album, ...dialog }: ControlledDialog & { album: LibraryAlbum }) {
  const music = useMusic();
  const router = useRouter();
  return (
    <EditForm
      {...dialog}
      title="Edit album"
      description="Albums with the same title and artist become one album."
      save={async (form) => {
        const title = text(form, "title");
        const year = text(form, "year");
        const artist = text(form, "artist");
        if (!title || !artist) return "Enter a title and an artist.";
        if (year && !/^[1-9]\d{3}$/u.test(year)) return "Enter the year as four digits.";
        const details = { title, artist, year: year ? Number(year) : undefined };
        const now = await music.editAlbum(album.id, details);
        if (!now) return SAVE_FAILED;
        if (now !== album.id) router.replace(albumHref(now));
        return undefined;
      }}
    >
      {(error, errorId) => (
        <>
          <Field
            name="title"
            label="Title"
            value={album.title}
            aria-describedby={error ? errorId : undefined}
          />
          <Field name="artist" label="Artist" value={album.artist} />
          <Field
            name="year"
            label="Year"
            value={album.year ? String(album.year) : ""}
            inputMode="numeric"
          />
        </>
      )}
    </EditForm>
  );
}
export function RenameArtist({
  artist,
  ...dialog
}: ControlledDialog & { artist: Library["artists"][number] }) {
  const music = useMusic();
  return (
    <EditForm
      {...dialog}
      title="Rename artist"
      description="The new name appears on all of this artist’s songs and albums."
      save={async (form) => {
        const name = text(form, "name");
        if (!name) return "Enter a name.";
        return (await music.renameArtist(artist.id, name)) ? undefined : SAVE_FAILED;
      }}
    >
      {(error, errorId) => (
        <Field
          name="name"
          label="Name"
          value={artist.name}
          aria-describedby={error ? errorId : undefined}
        />
      )}
    </EditForm>
  );
}

function ConfirmRemoval({
  title,
  description,
  action,
  remove,
  open,
  onOpenChange,
  returnFocus,
}: ControlledDialog & {
  title: string;
  description: string;
  action: string;
  remove(): Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="mus-dialog" onCloseAutoFocus={returnTo(returnFocus)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const removed = await remove();
              setBusy(false);
              if (removed) onOpenChange(false);
            }}
          >
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
export function RemoveTracks({
  tracks,
  name,
  onRemoved,
  ...dialog
}: ControlledDialog & {
  tracks: readonly MusicTrack[];
  /** What is being deleted, when it is not one song. */
  name?: string;
  onRemoved?: () => void;
}) {
  const music = useMusic();
  return (
    <ConfirmRemoval
      {...dialog}
      title={`Delete ${name ?? tracks[0]?.title}?`}
      description={`${tracks.length === 1 ? "This song" : `All ${tracks.length} songs`} will leave your library and playlists, and any files you added to Music will be deleted. Files in Drive stay where they are. You can’t undo this.`}
      action="Delete"
      remove={async () => {
        const removed = await music.removeTracks(tracks.map((track) => track.id));
        if (removed) onRemoved?.();
        return removed;
      }}
    />
  );
}
