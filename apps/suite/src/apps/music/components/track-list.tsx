// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (one list for every collection)
"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
} from "@jeswr/suite-ui";
import { AudioLines, GripVertical, MoreHorizontal, Pause, Play } from "lucide-react";
import Link from "next/link";
import {
  type MouseEvent,
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type MusicTrack, sortTracks, withLiveState } from "../lib/data/library";
import type { MusicPlaylist } from "../lib/data/playlists";
import { formatDuration } from "../lib/library";
import { albumHref, artistHref } from "../lib/navigation";
import { useMusic } from "../state/music-context";
import { usePlayer } from "../state/player-context";
import { AddMusicFiles } from "./add-files";
import { Artwork } from "./artwork";
import { Like } from "./like";
import { PlayTrack } from "./player";
import { AddToPlaylist } from "./playlist-dialogs";
import { EditTrack, RemoveTracks } from "./track-dialogs";

function safeSource(source: string | undefined): URL | undefined {
  if (!source || !URL.canParse(source)) return;
  const url = new URL(source);
  if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url;
}

/** Everything a row can ask of the list around it. It never changes, so rows stay still. */
interface RowActions {
  play(index: number): void;
  toggle(): void;
  enqueue(track: MusicTrack, next: boolean): void;
  open(
    dialog: "playlist" | "edit" | "remove",
    track: MusicTrack,
    trigger: HTMLElement | null,
  ): void;
  /** Only in a playlist that can be reordered. */
  move?(from: number, to: number): void;
  removeAt?(index: number): void;
}
/** The same object on every render, always doing what the latest render says. */
function useStable<T extends object>(value: T): T {
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  });
  const [stable] = useState(
    () =>
      Object.fromEntries(
        Object.keys(value).map((key) => [
          key,
          (...args: unknown[]) =>
            (latest.current as Record<string, (...args: unknown[]) => unknown>)[key]?.(...args),
        ]),
      ) as T,
  );
  return stable;
}

function TrackMenu({
  track,
  index,
  count,
  actions,
  tabIndex,
}: {
  track: MusicTrack;
  index: number;
  count: number;
  actions: RowActions;
  tabIndex: number;
}) {
  const source = safeSource(track.sourceUrl);
  const trigger = useRef<HTMLButtonElement>(null);
  /** The row, or a dialog, takes the focus itself after these choices. */
  const handled = useRef(false);
  const choose = (action: () => void) => () => {
    handled.current = true;
    action();
  };
  const open = (dialog: "playlist" | "edit" | "remove") =>
    choose(() => setTimeout(() => actions.open(dialog, track, trigger.current), 0));
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) handled.current = false;
      }}
    >
      <DropdownMenuTrigger asChild>
        <IconButton
          ref={trigger}
          className="mus-more"
          label={`More actions for ${track.title}`}
          variant="ghost"
          tabIndex={tabIndex}
        >
          <MoreHorizontal size={18} aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (handled.current) event.preventDefault();
        }}
      >
        {track.contentUrl && (
          <>
            <DropdownMenuItem onSelect={() => actions.enqueue(track, true)}>
              Play next
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.enqueue(track, false)}>
              Add to queue
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem onSelect={open("playlist")}>Add to playlist…</DropdownMenuItem>
        <DropdownMenuSeparator />
        {actions.move && (
          <>
            <DropdownMenuItem
              disabled={index === 0}
              onSelect={choose(() => actions.move?.(index, index - 1))}
            >
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={index === count - 1}
              onSelect={choose(() => actions.move?.(index, index + 1))}
            >
              Move down
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={choose(() => actions.removeAt?.(index))}>
              Remove from playlist
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem asChild>
          <Link className="mus-menu-link" href={albumHref(track.albumId)}>
            Go to album
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link className="mus-menu-link" href={artistHref(track.artistId)}>
            Go to artist
          </Link>
        </DropdownMenuItem>
        {source && (
          <DropdownMenuItem asChild>
            <a
              className="mus-menu-link"
              href={source.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open in {source.hostname === "open.spotify.com" ? "Spotify" : source.hostname}
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={open("edit")}>Edit details…</DropdownMenuItem>
        <DropdownMenuItem onSelect={open("remove")}>Remove from library…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const Row = memo(function Row({
  track,
  index,
  count,
  number,
  state,
  focused,
  over,
  actions,
  reorder,
  credited,
}: {
  track: MusicTrack;
  index: number;
  count: number;
  number: number;
  state: "playing" | "paused" | undefined;
  /** One row at a time is in the tab order; the arrow keys move between rows. */
  focused: boolean;
  over: boolean;
  actions: RowActions;
  reorder: boolean;
  /** Whether to name the artist, which an album by one artist has already done. */
  credited: boolean;
}) {
  const tabIndex = focused ? 0 : -1;
  const playable = Boolean(track.contentUrl);
  const press = (event: MouseEvent, double: boolean) => {
    // Phones play a song with a tap anywhere on its row; a mouse needs a double click.
    if (!playable || (event.target as Element).closest("a, button")) return;
    if (matchMedia("(max-width: 639px), (pointer: coarse)").matches === double) return;
    if (state && !double) actions.toggle();
    else actions.play(index);
  };
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: The Play button in the row does the same for the keyboard.
    <li
      className="mus-row"
      data-row={index}
      data-state={state}
      data-over={over ? "" : undefined}
      data-silent={playable ? undefined : ""}
      aria-current={state ? "true" : undefined}
      aria-posinset={index + 1}
      aria-setsize={count}
      onClick={(event) => press(event, false)}
      onDoubleClick={(event) => press(event, true)}
    >
      {reorder && (
        <IconButton
          className="mus-handle"
          data-mus-handle={index}
          label={`Reorder ${track.title}, position ${index + 1}`}
          variant="ghost"
          tabIndex={tabIndex}
          draggable
        >
          <GripVertical size={16} aria-hidden="true" />
        </IconButton>
      )}
      <span className="mus-row-lead">
        <span className="mus-number" aria-hidden="true">
          {state === "playing" ? <AudioLines size={16} /> : number}
        </span>
        {playable && (
          <IconButton
            label={`${state === "playing" ? "Pause" : "Play"} ${track.title}`}
            variant="ghost"
            data-cell="play"
            tabIndex={tabIndex}
            onClick={() => (state ? actions.toggle() : actions.play(index))}
          >
            {state === "playing" ? (
              <Pause size={16} aria-hidden="true" fill="currentColor" />
            ) : (
              <Play size={16} aria-hidden="true" fill="currentColor" />
            )}
          </IconButton>
        )}
      </span>
      <Artwork name={track.albumTitle} identity={track.albumId} image={track.imageUrl} />
      <span className="mus-track-name">
        <strong>{track.title}</strong>
        {credited && (
          <Link data-cell="artist" tabIndex={tabIndex} href={artistHref(track.artistId)}>
            {track.artist}
          </Link>
        )}
      </span>
      <Link
        className="mus-row-album"
        data-cell="album"
        tabIndex={tabIndex}
        href={albumHref(track.albumId)}
      >
        {track.albumTitle}
      </Link>
      <span className="mus-number mus-duration">{formatDuration(track.durationSeconds)}</span>
      <Like track={track} tabIndex={tabIndex} />
      <TrackMenu track={track} index={index} count={count} actions={actions} tabIndex={tabIndex} />
    </li>
  );
});

const PAGE = 150;
/** Long lists are drawn a page at a time, as the end of what is drawn comes near. */
function useDrawn(count: number): [number, RefObject<HTMLLIElement | null>] {
  const [drawn, setDrawn] = useState(PAGE);
  const end = useRef<HTMLLIElement>(null);
  const all = typeof IntersectionObserver === "undefined";
  useEffect(() => {
    const node = end.current;
    if (!node || drawn >= count || all) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setDrawn((value) => value + PAGE);
      },
      { rootMargin: "1200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [drawn, count, all]);
  return [all ? count : Math.min(drawn, count), end];
}

type Dialogs = { kind: "playlist" | "edit" | "remove"; track: MusicTrack } | undefined;
/** The dialogs a row can open, once for the whole list. */
function useRowDialogs() {
  const [dialog, setDialog] = useState<Dialogs>();
  const trigger = useRef<HTMLElement | null>(null);
  const props = {
    open: true,
    onOpenChange: (open: boolean) => {
      if (!open) setDialog(undefined);
    },
    returnFocus: () => trigger.current,
  };
  return {
    open(kind: "playlist" | "edit" | "remove", track: MusicTrack, from: HTMLElement | null) {
      trigger.current = from;
      setDialog({ kind, track });
    },
    element:
      dialog?.kind === "playlist" ? (
        <AddToPlaylist trackIds={[dialog.track.id]} {...props} />
      ) : dialog?.kind === "edit" ? (
        <EditTrack track={dialog.track} {...props} />
      ) : dialog?.kind === "remove" ? (
        <RemoveTracks tracks={[dialog.track]} {...props} />
      ) : null,
  };
}

/** Compact is for a narrow column on Home. */
type Variant = "library" | "album" | "compact";
function Rows({
  tracks,
  label,
  variant = "library",
  numbered = false,
  move,
  removeAt,
  currentIndex,
  listRef,
}: {
  tracks: readonly MusicTrack[];
  label: string;
  /** An album's own page already shows its cover and title. */
  variant?: Variant;
  /** Show the number a song has on its album instead of its place in this list. */
  numbered?: boolean;
  move?: (from: number, to: number) => void;
  removeAt?: (index: number) => void;
  currentIndex?: number;
  listRef?: RefObject<HTMLOListElement | null>;
}) {
  const player = usePlayer();
  const own = useRef<HTMLOListElement>(null);
  const list = listRef ?? own;
  const dialogs = useRowDialogs();
  const [focused, setFocused] = useState(0);
  const [over, setOver] = useState<number>();
  const dragged = useRef<number | undefined>(undefined);
  const [drawn, end] = useDrawn(tracks.length);
  const actions = useStable<RowActions>({
    play: (index) => player.playTracks(tracks, { from: index }),
    toggle: player.toggle,
    enqueue: player.enqueue,
    open: dialogs.open,
    ...(move ? { move } : {}),
    ...(removeAt ? { removeAt } : {}),
  });
  const discs = numbered && new Set(tracks.map((track) => track.discNumber ?? 1)).size > 1;
  const reorder = Boolean(move);
  const credited = variant !== "album" || new Set(tracks.map((track) => track.artistId)).size > 1;
  const active = Math.min(focused, Math.max(0, tracks.length - 1));
  const rowOf = (target: EventTarget) => {
    const row = (target as Element).closest<HTMLElement>("[data-row]");
    return row ? Number(row.dataset.row) : undefined;
  };
  const rows = [];
  for (const [index, track] of tracks.slice(0, drawn).entries()) {
    const disc = track.discNumber ?? 1;
    if (discs && (index === 0 || disc !== (tracks[index - 1]?.discNumber ?? 1)))
      rows.push(
        <li key={`disc-${disc}`} className="mus-disc">
          Disc {disc}
        </li>,
      );
    const current =
      player.current?.id === track.id && (currentIndex === undefined || currentIndex === index);
    rows.push(
      <Row
        // A song can appear twice in a playlist, where its place is its identity.
        key={reorder ? `${index}-${track.id}` : track.id}
        track={track}
        index={index}
        count={tracks.length}
        number={(numbered && track.trackNumber) || index + 1}
        state={current ? (player.active ? "playing" : "paused") : undefined}
        focused={index === active}
        over={over === index}
        actions={actions}
        reorder={reorder}
        credited={credited}
      />,
    );
  }
  return (
    <>
      <ol
        ref={list}
        className="mus-rows"
        data-variant={variant}
        data-reorder={reorder ? "" : undefined}
        aria-label={label}
        onFocus={(event) => {
          const row = rowOf(event.target);
          if (row !== undefined) setFocused(row);
        }}
        onKeyDown={(event) => {
          const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
          const from = rowOf(event.target);
          // Arrows inside an open menu belong to the menu.
          if (!step || from === undefined || !event.currentTarget.contains(event.target as Node))
            return;
          const to = from + step;
          if (event.altKey) {
            if (!move || to < 0 || to >= tracks.length) return;
            event.preventDefault();
            move(from, to);
            return;
          }
          if (event.shiftKey || event.metaKey || event.ctrlKey) return;
          const cells = (row: number) => [
            ...(list.current?.querySelectorAll<HTMLElement>(`[data-row="${row}"] :is(a, button)`) ??
              []),
          ];
          const column = cells(from).indexOf(event.target as HTMLElement);
          const next = cells(to);
          const target = next[column] ?? next[0];
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
        onDragStart={(event) => {
          if (!(event.target as Element).closest("[data-mus-handle]")) return;
          dragged.current = rowOf(event.target);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", String(dragged.current));
          const row = (event.target as Element).closest("li");
          if (row) event.dataTransfer.setDragImage?.(row, 16, 24);
        }}
        onDragOver={(event) => {
          if (dragged.current === undefined) return;
          event.preventDefault();
          setOver(rowOf(event.target));
        }}
        onDrop={(event) => {
          const to = rowOf(event.target);
          const from = dragged.current;
          dragged.current = undefined;
          setOver(undefined);
          if (from === undefined || to === undefined) return;
          event.preventDefault();
          move?.(from, to);
        }}
        onDragEnd={() => {
          dragged.current = undefined;
          setOver(undefined);
        }}
      >
        {rows}
        {drawn < tracks.length && <li ref={end} className="mus-rows-end" aria-hidden="true" />}
      </ol>
      {dialogs.element}
    </>
  );
}

const SORTS = {
  title: "Title",
  artist: "Artist",
  albumTitle: "Album",
  added: "Date added",
} as const;
export function TrackList({
  tracks,
  label = "Songs",
  sortable = true,
  variant = "library",
  children,
}: {
  tracks: readonly MusicTrack[];
  label?: string;
  sortable?: boolean;
  variant?: Variant;
  /** Shown on the line above the list, before the sort order. */
  children?: ReactNode;
}) {
  const music = useMusic();
  const [sort, setSort] = useState<keyof typeof SORTS>("title");
  const live = music.snapshot?.library.tracks;
  const items = useMemo(() => {
    const current = withLiveState([...tracks], live);
    return sortable ? sortTracks(current, sort) : current;
  }, [tracks, live, sortable, sort]);
  if (!tracks.length)
    return (
      <EmptyState
        title="No songs here yet"
        body="Add your music files to fill this collection."
        primaryAction={<AddMusicFiles />}
      />
    );
  return (
    <div className="mus-track-list">
      {(sortable || children) && (
        <div className="mus-list-head">
          {children}
          {sortable && (
            <label className="mus-sort">
              Sort by
              <select
                aria-label="Sort songs"
                value={sort}
                onChange={(event) => setSort(event.target.value as typeof sort)}
              >
                {Object.entries(SORTS).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      <Rows
        key={sort}
        tracks={items}
        label={label}
        variant={variant}
        numbered={variant === "album"}
      />
    </div>
  );
}

/** Stands in for a song that a playlist names but the library no longer holds. */
const missing = (id: string): MusicTrack => ({
  id,
  title: "Unavailable song",
  artist: "No longer in your library",
  artistId: "",
  artistIds: [],
  albumId: id,
  albumTitle: "",
  loved: false,
  imageUrl: undefined,
  sourceUrl: undefined,
  added: "",
});
export function PlaylistTracks({
  playlist,
  emptyFocus,
}: {
  playlist: MusicPlaylist;
  emptyFocus?: RefObject<HTMLButtonElement | null>;
}) {
  const music = useMusic();
  const player = usePlayer();
  const [announcement, setAnnouncement] = useState("");
  const [focusPosition, setFocusPosition] = useState<number>();
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (focusPosition === undefined) return;
    const frame = requestAnimationFrame(() => {
      const row = list.current?.querySelector(`[data-row="${focusPosition}"]`);
      const handle = row?.querySelector<HTMLButtonElement>("[data-mus-handle]");
      // Phones have no handle; the menu that moved the song is there instead.
      const target =
        handle && getComputedStyle(handle).display === "none"
          ? row?.querySelector<HTMLButtonElement>(".mus-more")
          : (handle ?? emptyFocus?.current);
      target?.focus();
      setFocusPosition(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusPosition, emptyFocus]);
  const tracks = new Map(music.snapshot?.library.tracks.map((track) => [track.id, track]));
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= playlist.tracks.length) return;
    music.edit(playlist, { kind: "move", from, to });
    setAnnouncement(`Moved song from position ${from + 1} to ${to + 1}`);
    setFocusPosition(to);
  }
  function remove(position: number) {
    music.edit(playlist, { kind: "remove", position });
    setAnnouncement(`Removed song at position ${position + 1}`);
    setFocusPosition(Math.max(0, Math.min(position, playlist.tracks.length - 2)));
  }
  // Of two places with the same song, the queue tells which one is playing.
  const place = player.queue.entries.findIndex((entry) => entry.id === player.queue.currentId);
  const here =
    player.queue.unshuffledOrder === null && playlist.tracks[place] === player.current?.id;
  return (
    <>
      <p role="status" className="mus-sr-only">
        {announcement}
      </p>
      {playlist.tracks.length > 0 && (
        <Rows
          listRef={list}
          tracks={playlist.tracks.map((id) => tracks.get(id) ?? missing(id))}
          label="Playlist songs"
          move={move}
          removeAt={remove}
          {...(here ? { currentIndex: place } : {})}
        />
      )}
    </>
  );
}

/** A song outside a list: in the history, or a short preview on Home. */
export function TrackName({ track }: { track: MusicTrack }) {
  return (
    <span className="mus-track-heading">
      <span className="mus-cover-play">
        <Artwork name={track.albumTitle} identity={track.albumId} image={track.imageUrl} />
        <PlayTrack track={track} />
      </span>
      <span className="mus-track-name">
        <strong>{track.title}</strong>
        <Link href={artistHref(track.artistId)}>{track.artist}</Link>
      </span>
    </span>
  );
}
