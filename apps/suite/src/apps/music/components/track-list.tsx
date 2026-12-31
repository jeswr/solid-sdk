// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (one list for every collection)
"use client";
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
} from "@jeswr/suite-ui";
import {
  ArrowDownUp,
  AudioLines,
  Check,
  GripVertical,
  ListChecks,
  ListEnd,
  ListPlus,
  ListStart,
  ListX,
  MoreHorizontal,
  Pause,
  Play,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  type MouseEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type Landing, useReorder } from "@/lib/reorder";
import { type MusicTrack, sortTracks, withLiveState } from "../lib/data/library";
import type { MusicPlaylist } from "../lib/data/playlists";
import { formatDuration } from "../lib/library";
import { albumHref, artistHref } from "../lib/navigation";
import { songs } from "../lib/words";
import { useMusic } from "../state/music-context";
import { usePlayer } from "../state/player-context";
import { AddMusicFiles } from "./add-files";
import { Artwork } from "./artwork";
import { useDeleteSongs, useOfferUndo } from "./deleting";
import { DownloadMark, useSongDownload } from "./downloads";
import { useSongWindow } from "./drawn";
import { Like } from "./like";
import { PlayTrack } from "./player";
import { AddToPlaylist } from "./playlist-dialogs";
import { PlaylistTools, usePlaylistView } from "./playlist-tools";
import { EditTrack } from "./track-dialogs";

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
  open(dialog: "playlist" | "edit", track: MusicTrack, trigger: HTMLElement | null): void;
  /** Takes the song out of the library. */
  delete(track: MusicTrack, index: number): void;
  /** Choose this song, or everything from the one chosen last up to this one. */
  select(index: number, upTo: boolean): void;
  /** Only in a playlist that can be reordered. */
  move?(from: number, to: number): void;
  grab(event: PointerEvent, index: number): void;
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
  const download = useSongDownload(track);
  const trigger = useRef<HTMLButtonElement>(null);
  /** The row, or a dialog, takes the focus itself after these choices. */
  const handled = useRef(false);
  const choose = (action: () => void) => () => {
    handled.current = true;
    action();
  };
  const open = (dialog: "playlist" | "edit") =>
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
            {download && (
              <DropdownMenuItem onSelect={download.act}>{download.label}</DropdownMenuItem>
            )}
          </>
        )}
        <DropdownMenuItem onSelect={open("playlist")}>Add to playlist…</DropdownMenuItem>
        <DropdownMenuItem onSelect={choose(() => actions.select(index, false))}>
          Select
        </DropdownMenuItem>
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
          </>
        )}
        {actions.removeAt && (
          <>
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
        <DropdownMenuItem onSelect={choose(() => actions.delete(track, index))}>
          Delete
        </DropdownMenuItem>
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
  arranging,
  selected,
  credited,
}: {
  track: MusicTrack;
  index: number;
  count: number;
  number: number;
  state: "playing" | "paused" | undefined;
  /** One row at a time is in the tab order; the arrow keys move between rows. */
  focused: boolean;
  /** Which edge of this row a dragged one would land on. */
  over: Landing["side"] | undefined;
  actions: RowActions;
  reorder: boolean;
  /** A phone's list is being put in order: its rows only move. */
  arranging: boolean;
  /** Whether this row is one of those chosen; undefined while none are. */
  selected: boolean | undefined;
  /** Whether to name the artist, which an album by one artist has already done. */
  credited: boolean;
}) {
  const tabIndex = focused ? 0 : -1;
  const playable = Boolean(track.contentUrl);
  const press = (event: MouseEvent, double: boolean) => {
    // Phones play a song with a tap anywhere on its row; a mouse needs a double click.
    const target = event.target as Element;
    // A press in the row's menu arrives here too, though the menu is drawn elsewhere.
    if (!event.currentTarget.contains(target) || target.closest("a, button")) return;
    if (!double && (selected !== undefined || event.ctrlKey || event.metaKey || event.shiftKey)) {
      actions.select(index, event.shiftKey);
      return;
    }
    if (!playable || arranging || selected !== undefined) return;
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
      data-over={over}
      data-selected={selected ? "" : undefined}
      data-silent={playable ? undefined : ""}
      aria-current={state ? "true" : undefined}
      aria-posinset={index + 1}
      aria-setsize={count}
      // Choosing up to here with Shift is not marking the text in between.
      onMouseDown={(event) => event.shiftKey && event.preventDefault()}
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
          onPointerDown={(event) => actions.grab(event, index)}
        >
          <GripVertical size={16} aria-hidden="true" />
        </IconButton>
      )}
      <span className="mus-row-lead">
        {selected !== undefined ? (
          <Checkbox
            aria-label={`Select ${track.title}`}
            checked={selected}
            tabIndex={tabIndex}
            onClick={(event) => actions.select(index, event.shiftKey)}
          />
        ) : (
          <>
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
          </>
        )}
      </span>
      <Artwork name={track.albumTitle} identity={track.albumId} image={track.imageUrl} />
      <span className="mus-track-name">
        <strong>{track.title}</strong>
        <span className="mus-by">
          <DownloadMark track={track} />
          {credited && (
            <Link data-cell="artist" tabIndex={tabIndex} href={artistHref(track.artistId)}>
              {track.artist}
            </Link>
          )}
        </span>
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

type Dialogs = { kind: "playlist" | "edit"; track: MusicTrack } | undefined;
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
    open(kind: "playlist" | "edit", track: MusicTrack, from: HTMLElement | null) {
      trigger.current = from;
      setDialog({ kind, track });
    },
    element:
      dialog?.kind === "playlist" ? (
        <AddToPlaylist trackIds={[dialog.track.id]} {...props} />
      ) : dialog?.kind === "edit" ? (
        <EditTrack track={dialog.track} {...props} />
      ) : null,
  };
}

/** The songs chosen in a list, by the key of their row. */
function useSelection(keys: readonly string[], refocus: () => void) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>();
  const last = useRef<string | undefined>(undefined);
  // Keep the picks outside the keyboard range when it changes direction.
  const range = useRef<{ anchor: number; before: ReadonlySet<string> | undefined } | undefined>(
    undefined,
  );
  const selected = chosen && keys.flatMap((key, index) => (chosen.has(key) ? [index] : []));
  const choosing = chosen !== undefined;
  /** Whether the keyboard was somewhere when the selection ended. */
  const placed = useRef(false);
  const clear = useCallback(() => {
    placed.current = document.activeElement !== document.body;
    range.current = undefined;
    last.current = undefined;
    setChosen(undefined);
  }, []);
  // The checkboxes and the toolbar go with the selection, and would take the focus with them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the selection has ended
  useLayoutEffect(() => {
    if (choosing || !placed.current) return;
    placed.current = false;
    if (document.activeElement === document.body) refocus();
  }, [choosing]);
  useEffect(() => {
    if (!choosing) return;
    const leave = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !(event.target as Element | null)?.closest?.('[role="dialog"], [role="menu"]')
      )
        clear();
    };
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, [choosing, clear]);
  return {
    /** Undefined while nothing is being chosen. */
    selected,
    has: (index: number) => chosen?.has(keys[index] as string),
    select(index: number, upTo: boolean) {
      range.current = undefined;
      const key = keys[index];
      if (key === undefined) return;
      const next = new Set(chosen);
      const from = upTo && last.current !== undefined ? keys.indexOf(last.current) : -1;
      if (from >= 0)
        for (const between of keys.slice(Math.min(from, index), Math.max(from, index) + 1))
          next.add(between);
      else if (!next.delete(key)) next.add(key);
      last.current = key;
      setChosen(next);
    },
    move(from: number, to: number, extend: boolean) {
      if (!extend) {
        range.current = undefined;
        return;
      }
      range.current ??= { anchor: from, before: chosen };
      const { anchor, before } = range.current;
      const next = new Set(before);
      for (const key of keys.slice(Math.min(anchor, to), Math.max(anchor, to) + 1)) next.add(key);
      last.current = keys[anchor];
      setChosen(next);
    },
    all: () => {
      range.current = undefined;
      last.current = undefined;
      setChosen(new Set(keys));
    },
    clear,
  };
}
/** What can be done with the chosen songs. It floats, so the list under it stays where it is. */
function SelectionBar({
  chosen,
  total,
  onAll,
  onClear,
  onDelete,
  onRemove,
}: {
  chosen: readonly MusicTrack[];
  total: number;
  onAll: () => void;
  onClear: () => void;
  onDelete: () => void;
  /** Only in a playlist, where songs are taken out rather than deleted. */
  onRemove?: (() => void) | undefined;
}) {
  const player = usePlayer();
  const [dialog, setDialog] = useState<"playlist">();
  const none = !chosen.length;
  const unplayable = !chosen.some((track) => track.contentUrl);
  const dialogProps = {
    open: true,
    onOpenChange: (open: boolean) => {
      if (!open) setDialog(undefined);
    },
  };
  const queue = (next: boolean) => {
    player.enqueue(chosen, next);
    onClear();
  };
  return (
    <div className="mus-selection" role="toolbar" aria-label="Selected songs">
      <IconButton label="Clear selection" variant="ghost" onClick={onClear}>
        <X size={18} aria-hidden="true" />
      </IconButton>
      <p role="status">{none ? "Select songs" : `${chosen.length.toLocaleString()} selected`}</p>
      {chosen.length < total && (
        <IconButton label="Select all" variant="ghost" onClick={onAll}>
          <ListChecks size={18} aria-hidden="true" />
        </IconButton>
      )}
      <IconButton
        label="Play next"
        variant="ghost"
        disabled={unplayable}
        onClick={() => queue(true)}
      >
        <ListStart size={18} aria-hidden="true" />
      </IconButton>
      <IconButton
        label="Add to queue"
        variant="ghost"
        disabled={unplayable}
        onClick={() => queue(false)}
      >
        <ListEnd size={18} aria-hidden="true" />
      </IconButton>
      <IconButton
        label="Add to playlist"
        variant="ghost"
        disabled={none}
        onClick={() => setDialog("playlist")}
      >
        <ListPlus size={18} aria-hidden="true" />
      </IconButton>
      {onRemove ? (
        <IconButton label="Remove from playlist" variant="ghost" disabled={none} onClick={onRemove}>
          <ListX size={18} aria-hidden="true" />
        </IconButton>
      ) : (
        <IconButton label="Delete" variant="ghost" disabled={none} onClick={onDelete}>
          <Trash2 size={18} aria-hidden="true" />
        </IconButton>
      )}
      {dialog === "playlist" && (
        <AddToPlaylist
          trackIds={chosen.map((track) => track.id)}
          onAdded={onClear}
          {...dialogProps}
        />
      )}
    </div>
  );
}

/** Compact is for a narrow column on Home. */
type Variant = "library" | "album" | "compact";
// The same control in the next row, falling back to an available button for
// songs without a file or an artist. Hidden controls cannot receive focus.
const columns = [
  '[role="checkbox"]',
  '[data-cell="play"]',
  '[data-cell="artist"]',
  '[data-cell="album"]',
  ".mus-like",
  ".mus-more",
  ".mus-handle",
];
function focusSong(
  row: Element | null | undefined,
  column: string | undefined,
  block: ScrollLogicalPosition,
) {
  if (!row) return;
  for (const selector of [column, '[role="checkbox"]', '[data-cell="play"]', ".mus-more"]) {
    if (!selector) continue;
    const cell = row.querySelector<HTMLElement>(selector);
    if (!cell) continue;
    cell.focus({ preventScroll: true });
    if (document.activeElement === cell) {
      row.scrollIntoView?.({ block });
      return;
    }
  }
}

function Rows({
  tracks,
  label,
  variant = "library",
  numbered = false,
  move,
  remove,
  arranging = false,
  currentIndex,
  songId,
  positions,
  listRef,
}: {
  tracks: readonly MusicTrack[];
  label: string;
  /** An album's own page already shows its cover and title. */
  variant?: Variant;
  /** Show the number a song has on its album instead of its place in this list. */
  numbered?: boolean;
  move?: (from: number, to: number) => void;
  remove?: (positions: readonly number[]) => void;
  arranging?: boolean;
  currentIndex?: number;
  songId?: string | undefined;
  /** The songs' places in their playlist, where a song can be more than once. */
  positions?: readonly number[];
  listRef?: RefObject<HTMLOListElement | null>;
}) {
  const player = usePlayer();
  const own = useRef<HTMLOListElement>(null);
  const list = listRef ?? own;
  const dialogs = useRowDialogs();
  const deleteAll = useDeleteSongs();
  /** The rows go at once, and the keyboard stays where they were. */
  const deleteSongs = (songs: readonly MusicTrack[], from: number) => {
    void deleteAll(songs);
    setTimeout(() => {
      const count = Number(
        list.current?.querySelector("[data-row]")?.getAttribute("aria-setsize") ?? 0,
      );
      const row = list.current?.querySelector(`[data-row="${Math.min(from, count - 1)}"]`);
      const next = row?.querySelector<HTMLElement>(".mus-more") ?? document.querySelector("h1");
      next?.focus({ preventScroll: true });
    }, 0);
  };
  // A song link opens the matching row once. A later metadata refresh shouldn't
  // move the keyboard or start playback.
  const [startAt] = useState(() =>
    songId ? tracks.findIndex((track) => track.id === songId) : -1,
  );
  const [focused, setFocused] = useState(Math.max(0, startAt));
  const focusAfterMove = useRef<{ column: string | undefined } | undefined>(undefined);
  const reorder = Boolean(move);
  const { landing, start } = useReorder(list, (from, to) => move?.(from, to));
  // A song can appear twice in a playlist, where its place is its identity.
  const keyOf = (track: MusicTrack, index: number) =>
    positions ? `${positions[index]}-${track.id}` : track.id;
  const active = Math.min(focused, Math.max(0, tracks.length - 1));
  const selection = useSelection(tracks.map(keyOf), () => {
    // A song without a file has no Play button.
    const row = list.current?.querySelector(`[data-row="${active}"]`);
    for (const button of row?.querySelectorAll<HTMLElement>('[data-cell="play"], .mus-more') ??
      []) {
      button.focus({ preventScroll: true });
      if (document.activeElement === button) break;
    }
  });
  const { selected } = selection;
  const discs = numbered && new Set(tracks.map((track) => track.discNumber ?? 1)).size > 1;
  const { indices, gap, end } = useSongWindow(list, tracks.length, active, !discs && !positions);
  useEffect(() => {
    if (startAt < 0) return;
    const frame = requestAnimationFrame(() => {
      focusSong(list.current?.querySelector(`[data-row="${startAt}"]`), undefined, "center");
    });
    return () => cancelAnimationFrame(frame);
  }, [startAt, list]);
  useLayoutEffect(() => {
    const target = focusAfterMove.current;
    if (!target) return;
    focusAfterMove.current = undefined;
    focusSong(list.current?.querySelector(`[data-row="${active}"]`), target.column, "nearest");
  });
  const goTo = (index: number, column?: string) => {
    focusAfterMove.current = { column };
    setFocused(index);
  };
  const actions = useStable<RowActions>({
    play: (index) => player.playTracks(tracks, { from: index }),
    toggle: player.toggle,
    enqueue: player.enqueue,
    open: dialogs.open,
    delete: (track, index) => deleteSongs([track], index),
    select: (index, upTo) => {
      selection.select(index, upTo);
      // The menu that chose the first song gives way to its checkbox.
      if (!selected)
        requestAnimationFrame(() =>
          list.current
            ?.querySelector<HTMLElement>(`[data-row="${index}"] [role=checkbox]`)
            ?.focus(),
        );
    },
    grab: start,
    ...(move ? { move } : {}),
    ...(remove ? { removeAt: (index: number) => remove([index]) } : {}),
  });
  const credited = variant !== "album" || new Set(tracks.map((track) => track.artistId)).size > 1;
  const rowOf = (target: EventTarget) => {
    const row = (target as Element).closest<HTMLElement>("[data-row]");
    return row ? Number(row.dataset.row) : undefined;
  };
  const rows: ReactNode[] = [];
  let next = 0;
  function spaceBefore(index: number) {
    if (gap && index > next)
      rows.push(
        <li key={`space-${next}`} aria-hidden="true" style={{ height: (index - next) * gap }} />,
      );
  }
  for (const index of indices) {
    spaceBefore(index);
    next = index + 1;
    const track = tracks[index] as MusicTrack;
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
        key={keyOf(track, index)}
        track={track}
        index={index}
        count={tracks.length}
        number={(numbered && track.trackNumber) || index + 1}
        state={current ? (player.active ? "playing" : "paused") : undefined}
        focused={index === active}
        over={landing?.index === index ? landing.side : undefined}
        actions={actions}
        reorder={reorder}
        arranging={arranging}
        selected={selection.has(index)}
        credited={credited}
      />,
    );
  }
  spaceBefore(tracks.length);
  return (
    <>
      <ol
        ref={list}
        className="mus-rows"
        data-variant={variant}
        data-reorder={reorder ? "" : undefined}
        data-arranging={arranging ? "" : undefined}
        data-selecting={selected ? "" : undefined}
        aria-label={label}
        onFocus={(event) => {
          const row = rowOf(event.target);
          if (row !== undefined) setFocused(row);
        }}
        onKeyDownCapture={(event) => {
          const from = rowOf(event.target);
          // A menu rendered outside the row handles its own keys.
          if (from === undefined || !event.currentTarget.contains(event.target as Node)) return;
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
            event.preventDefault();
            selection.all();
            goTo(from);
            return;
          }
          if (event.metaKey || event.ctrlKey) return;
          const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
          const to =
            event.key === "End" ? tracks.length - 1 : event.key === "Home" ? 0 : from + step;
          if (to === from || to < 0 || to >= tracks.length) return;
          if (event.altKey) {
            if (!move || !step) return;
            event.preventDefault();
            move(from, to);
            return;
          }
          const column = columns.find((selector) =>
            (event.target as HTMLElement).matches(selector),
          );
          // Down on a menu button opens its menu.
          if (column === ".mus-more" && step === 1 && !event.shiftKey) return;
          event.preventDefault();
          selection.move(from, to, event.shiftKey);
          goTo(to, event.shiftKey ? undefined : column);
        }}
      >
        {rows}
        {end && <li ref={end} className="mus-rows-end" aria-hidden="true" />}
      </ol>
      {selected && (
        <SelectionBar
          chosen={selected.map((index) => tracks[index] as MusicTrack)}
          total={tracks.length}
          onAll={selection.all}
          onClear={selection.clear}
          onDelete={() => {
            selection.clear();
            deleteSongs(
              selected.map((index) => tracks[index] as MusicTrack),
              selected[0] ?? 0,
            );
          }}
          onRemove={
            remove &&
            (() => {
              selection.clear();
              remove(selected);
            })
          }
        />
      )}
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
  songId,
  children,
}: {
  tracks: readonly MusicTrack[];
  label?: string;
  sortable?: boolean;
  variant?: Variant;
  songId?: string | undefined;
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
              <span>Sort by</span>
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
        key={songId ?? sort}
        songId={songId}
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
  const offerUndo = useOfferUndo();
  const [arranging, setArranging] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [focusPosition, setFocusPosition] = useState<number>();
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (focusPosition === undefined) return;
    const frame = requestAnimationFrame(() => {
      const row = list.current?.querySelector(`[data-row="${focusPosition}"]`);
      const handle = row?.querySelector<HTMLButtonElement>("[data-mus-handle]");
      // Phones and a sorted list have no handle; the menu that moved the song is there instead.
      const target =
        handle && getComputedStyle(handle).display !== "none"
          ? handle
          : row?.querySelector<HTMLButtonElement>(".mus-more");
      (target ?? emptyFocus?.current)?.focus();
      setFocusPosition(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusPosition, emptyFocus]);
  const tracks = new Map(music.snapshot?.library.tracks.map((track) => [track.id, track]));
  const view = usePlaylistView(
    playlist.id,
    playlist.tracks.map((id) => tracks.get(id) ?? missing(id)),
  );
  const { shown, own } = view;
  const positions = shown.map(({ position }) => position);
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= playlist.tracks.length) return;
    music.edit(playlist, { kind: "move", from, to });
    setAnnouncement(`Moved song from position ${from + 1} to ${to + 1}`);
    setFocusPosition(to);
  }
  /** `chosen` are rows of the list as it is shown. */
  function remove(chosen: readonly number[]) {
    const [row = 0] = chosen;
    const positions = chosen.map((index) => shown[index]?.position as number).sort((a, b) => a - b);
    const [first = 0] = positions;
    const one = positions.length === 1;
    const what = one
      ? `“${tracks.get(playlist.tracks[first] as string)?.title ?? "Unavailable song"}”`
      : songs(positions.length);
    void music.takeOut(playlist, positions).then((undo) => {
      if (undo) offerUndo(`Removed ${what} from ${playlist.name}`, undo);
    });
    setAnnouncement(
      one ? `Removed song at position ${first + 1}` : `Removed ${songs(positions.length)}`,
    );
    const left = shown.length - positions.length;
    setFocusPosition(Math.max(0, Math.min(row, left - 1)));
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
      {playlist.tracks.length > 1 && (
        <div className="mus-list-head mus-list-tools">
          {own && (
            <Button
              className="mus-arrange"
              variant="ghost"
              onClick={() => setArranging(!arranging)}
            >
              {arranging ? (
                <Check size={18} aria-hidden="true" />
              ) : (
                <ArrowDownUp size={18} aria-hidden="true" />
              )}
              {arranging ? "Done" : "Change order"}
            </Button>
          )}
          {!(own && arranging) && <PlaylistTools view={view} />}
        </div>
      )}
      {shown.length > 0 ? (
        <Rows
          // Only the playlist's own order can be changed, so these are two kinds of list.
          key={own ? "own" : "view"}
          listRef={list}
          tracks={shown.map(({ track }) => track)}
          positions={positions}
          label="Playlist songs"
          {...(own ? { move } : {})}
          remove={remove}
          arranging={own && arranging}
          {...(here ? { currentIndex: positions.indexOf(place) } : {})}
        />
      ) : (
        playlist.tracks.length > 0 && (
          <EmptyState
            variant="no-results"
            query={view.query ?? ""}
            primaryAction={<Button onClick={view.clear}>Show all songs</Button>}
          />
        )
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
