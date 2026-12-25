// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (opened from menus, several songs at once)
"use client";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  EmptyState,
  IconButton,
  Input,
  Label,
  Textarea,
  toast,
} from "@jeswr/suite-ui";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, type Ref, useId, useState } from "react";
import { type MusicTrack, matcher } from "../lib/data/library";
import type { MusicPlaylist } from "../lib/data/playlists";
import { playlistHref } from "../lib/navigation";
import { songs } from "../lib/words";
import { useMusic } from "../state/music-context";
import { AddMusicFiles } from "./add-files";
import { useDrawn } from "./drawn";
import { type ControlledDialog, returnTo } from "./track-dialogs";
import { useUnsaved } from "./unsaved";

export function CreatePlaylist({ compact = false }: { compact?: boolean }) {
  const music = useMusic();
  const [open, setOpen] = useState(false);
  return (
    <NewPlaylist open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {compact ? (
          <IconButton label="New playlist" variant="ghost" disabled={!music.snapshot}>
            <Plus size={18} aria-hidden="true" />
          </IconButton>
        ) : (
          <Button disabled={!music.snapshot}>
            <Plus size={16} aria-hidden="true" />
            New playlist
          </Button>
        )}
      </DialogTrigger>
    </NewPlaylist>
  );
}
/** The dialog that makes a playlist, and what opens it, if anything but a key does. */
export function NewPlaylist({
  open,
  onOpenChange: setOpen,
  children,
}: ControlledDialog & { children?: ReactNode }) {
  const music = useMusic();
  const router = useRouter();
  const id = useId();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useUnsaved(open && Boolean(name.trim() || description.trim()));
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next);
          setError("");
        }
      }}
    >
      {children}
      <DialogContent className="mus-dialog">
        <DialogHeader>
          <DialogTitle>New playlist</DialogTitle>
          <DialogDescription>Give your playlist a name. You can add songs next.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (!name.trim()) {
              setError("Enter a playlist name.");
              return;
            }
            setBusy(true);
            const iri = await music.create(name, description);
            setBusy(false);
            if (iri) {
              setOpen(false);
              setName("");
              setDescription("");
              router.push(playlistHref(iri));
            } else setError("Couldn’t create your playlist. Try again.");
          }}
          className="mus-form"
        >
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input
            id={`${id}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={200}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${id}-error` : undefined}
            autoComplete="off"
          />
          <Label htmlFor={`${id}-description`}>Description</Label>
          <Textarea
            id={`${id}-description`}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
          />
          {error && (
            <p id={`${id}-error`} role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Creating…" : "Create playlist"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function EditPlaylistDetails({
  playlist,
  open,
  onOpenChange: setOpen,
  returnFocus,
}: ControlledDialog & { playlist: MusicPlaylist }) {
  const music = useMusic();
  const id = useId();
  const [name, setName] = useState(playlist.name);
  const [description, setDescription] = useState(playlist.description);
  // What was on screen when editing began, so another device's change is not overwritten.
  const [opening] = useState(playlist);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useUnsaved(name.trim() !== opening.name || description.trim() !== opening.description);
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogContent className="mus-dialog" onCloseAutoFocus={returnTo(returnFocus)}>
        <DialogHeader>
          <DialogTitle>Edit playlist details</DialogTitle>
          <DialogDescription>Change the name and description of this playlist.</DialogDescription>
        </DialogHeader>
        <form
          className="mus-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!name.trim()) {
              setError("Enter a playlist name.");
              return;
            }
            setBusy(true);
            const saved = await music.edit(opening, {
              kind: "rename",
              ...(name.trim() !== opening.name ? { name } : {}),
              ...(description.trim() !== opening.description ? { description } : {}),
            });
            setBusy(false);
            // What was typed stays here until it has been saved.
            if (saved) setOpen(false);
            else setError("Couldn’t save your changes. Try again.");
          }}
        >
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input
            id={`${id}-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${id}-error` : undefined}
          />
          <Label htmlFor={`${id}-description`}>Description</Label>
          <Textarea
            id={`${id}-description`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={2000}
          />
          {error && (
            <p role="alert" id={`${id}-error`}>
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save details"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SongPicker({
  selected,
  onChange,
}: {
  selected: readonly string[];
  onChange: (change: (ids: string[]) => string[]) => void;
}) {
  const library = useMusic().snapshot?.library.tracks ?? [];
  const [query, setQuery] = useState("");
  const matches = matcher(query);
  const tracks = library.filter((track) =>
    matches(`${track.title} ${track.artist} ${track.albumTitle}`),
  );
  return (
    <>
      <Input
        type="search"
        aria-label="Find songs"
        placeholder="Search your library"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="mus-song-picker">
        {/* Each search starts again at the top, with its first page. */}
        <PickerRows key={query} tracks={tracks} selected={selected} onChange={onChange} />
        {tracks.length === 0 &&
          (library.length ? (
            <EmptyState variant="no-results" query={query} onClearFilters={() => setQuery("")} />
          ) : (
            <EmptyState
              title="No songs to add yet"
              body="Add music files to your library, then choose songs for this playlist."
              primaryAction={<AddMusicFiles />}
            />
          ))}
      </div>
    </>
  );
}
function PickerRows({
  tracks,
  selected,
  onChange,
}: {
  tracks: readonly MusicTrack[];
} & Parameters<typeof SongPicker>[0]) {
  const id = useId();
  const [drawn, end] = useDrawn(tracks.length);
  return (
    <ul>
      {tracks.slice(0, drawn).map((track) => (
        <li key={track.id}>
          <label htmlFor={`${id}-${encodeURIComponent(track.id)}`}>
            <Checkbox
              id={`${id}-${encodeURIComponent(track.id)}`}
              checked={selected.includes(track.id)}
              onCheckedChange={(checked) =>
                onChange((ids) =>
                  checked ? [...ids, track.id] : ids.filter((id) => id !== track.id),
                )
              }
            />
            <span>
              <strong>{track.title}</strong>
              <small>{track.artist}</small>
            </span>
          </label>
        </li>
      ))}
      {drawn < tracks.length && <li ref={end} className="mus-rows-end" aria-hidden="true" />}
    </ul>
  );
}
export function AddSongs({
  playlist,
  triggerRef,
}: {
  playlist: MusicPlaylist;
  triggerRef?: Ref<HTMLButtonElement>;
}) {
  const music = useMusic();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSelected([]);
      }}
    >
      <DialogTrigger asChild>
        <Button ref={triggerRef}>
          <Plus size={16} aria-hidden="true" />
          Add songs
        </Button>
      </DialogTrigger>
      <DialogContent className="mus-dialog">
        <DialogHeader>
          <DialogTitle>Add songs</DialogTitle>
          <DialogDescription>
            Choose songs for {playlist.name}. Songs can appear more than once.
          </DialogDescription>
        </DialogHeader>
        <SongPicker selected={selected} onChange={setSelected} />
        <p role="status">{songs(selected.length)} selected</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={selected.length === 0}
            onClick={() => {
              void music.edit(playlist, { kind: "add", tracks: selected });
              setOpen(false);
              setSelected([]);
            }}
          >
            Add selected songs
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
/** How many of these songs a playlist has already. */
const doubled = (playlist: MusicPlaylist, ids: readonly string[]) =>
  ids.filter((id) => playlist.tracks.includes(id)).length;
export function AddToPlaylist({
  trackIds,
  open,
  onOpenChange: setOpen,
  returnFocus,
  onAdded,
}: ControlledDialog & {
  trackIds: readonly string[];
  /** The songs are on their way into a playlist. */
  onAdded?: () => void;
}) {
  const music = useMusic();
  const id = useId();
  const several = trackIds.length > 1;
  const playlists = music.snapshot?.playlists ?? [];
  const [naming, setNaming] = useState(!playlists.length);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** A playlist that has some of these songs, until it is clear what to do about it. */
  const [asking, setAsking] = useState<MusicPlaylist>();
  const again = asking ? doubled(asking, trackIds) : 0;
  async function add(playlist: MusicPlaylist, tracks: readonly string[]) {
    setOpen(false);
    onAdded?.();
    // A failure has a message of its own.
    if (await music.edit(playlist, { kind: "add", tracks: [...tracks] }))
      toast.success(`Added to ${playlist.name}`);
  }
  async function create() {
    const called = name.trim();
    if (!called) {
      setError("Enter a playlist name.");
      return;
    }
    setBusy(true);
    const created = await music.create(called, "", trackIds);
    setBusy(false);
    if (!created) {
      setError("Couldn’t create your playlist. Try again.");
      return;
    }
    setOpen(false);
    onAdded?.();
    toast.success(`Added to ${called}`);
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogContent className="mus-dialog" onCloseAutoFocus={returnTo(returnFocus)}>
        {asking ? (
          <>
            <DialogHeader>
              <DialogTitle>Already in {asking.name}</DialogTitle>
              <DialogDescription>
                {!several
                  ? "This song is in that playlist."
                  : again === trackIds.length
                    ? `All ${again} songs are in that playlist.`
                    : `${again} of these ${trackIds.length} songs ${again === 1 ? "is" : "are"} in that playlist.`}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAsking(undefined)}>
                Back
              </Button>
              <Button
                variant={again < trackIds.length ? "outline" : "default"}
                onClick={() => add(asking, trackIds)}
              >
                Add again
              </Button>
              {again < trackIds.length && (
                <Button
                  onClick={() =>
                    add(
                      asking,
                      trackIds.filter((track) => !asking.tracks.includes(track)),
                    )
                  }
                >
                  Add only new songs
                </Button>
              )}
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Add to playlist</DialogTitle>
              <DialogDescription>
                {playlists.length ? "Choose a playlist for" : "Name a playlist for"}{" "}
                {several ? `these ${trackIds.length} songs` : "this song"}.
              </DialogDescription>
            </DialogHeader>
            {naming ? (
              <form
                className="mus-new-list"
                onSubmit={(event) => {
                  event.preventDefault();
                  void create();
                }}
              >
                <Label htmlFor={`${id}-name`}>New playlist</Label>
                <div>
                  <Input
                    id={`${id}-name`}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={200}
                    placeholder="Name"
                    autoComplete="off"
                    autoFocus
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? `${id}-error` : undefined}
                  />
                  <Button type="submit" disabled={busy}>
                    {busy ? "Creating…" : "Create"}
                  </Button>
                </div>
                {error && (
                  <p id={`${id}-error`} role="alert">
                    {error}
                  </p>
                )}
              </form>
            ) : (
              <Button variant="outline" className="mus-new-list" onClick={() => setNaming(true)}>
                <Plus size={16} aria-hidden="true" />
                New playlist
              </Button>
            )}
            <div className="mus-playlist-picker">
              {playlists.map((playlist) => (
                <Button
                  variant="ghost"
                  key={playlist.id}
                  disabled={busy}
                  onClick={() => {
                    if (doubled(playlist, trackIds)) setAsking(playlist);
                    else void add(playlist, trackIds);
                  }}
                >
                  <span className="mus-truncate">{playlist.name}</span>
                  <span className="mus-muted">{songs(playlist.tracks.length)}</span>
                </Button>
              ))}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
