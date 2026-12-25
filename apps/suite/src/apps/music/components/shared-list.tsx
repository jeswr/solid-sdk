// AUTHORED-BY Claude Opus 5.6
"use client";
/** A playlist or album in someone else's pod: anyone who may open it can play all of it. */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import {
  AudioLines,
  CloudOff,
  Disc3,
  ListMusic,
  Lock,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
} from "lucide-react";
import Link from "next/link";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { OpenWithAccount } from "@/components/open-with-account";
import { decodeRef } from "@/lib/refs";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { AppHeading } from "@/shell/app-frame";
import type { MusicTrack } from "../lib/data/library";
import { formatDuration } from "../lib/library";
import { albumHref, playlistHref } from "../lib/navigation";
import { sharedListPod } from "../lib/shared/address";
import { filesToAdd } from "../lib/shared/adopt";
import { LIST_KEY, type SharedList, sharedTracks } from "../lib/shared/list";
import { sourceOf } from "../lib/shared/open";
import { facts, playingTime, songs } from "../lib/words";
import { useMusic } from "../state/music-context";
import { usePlayer } from "../state/player-context";
import { useSharing } from "../state/sharing-context";
import { useSharedList } from "../state/use-shared-list";
import { type ReceivedList, useSharedLists } from "../state/use-shared-lists";
import { useAddMusic } from "./add-files";
import { Artwork, PlaylistArtwork } from "./artwork";
import { useDrawn } from "./drawn";
import { PlayCollection } from "./player";
import { problemOf } from "./sharing-status";

const listAddress = (reference: string): string | undefined => {
  try {
    const url = decodeRef(reference);
    return sharedListPod(url) ? url : undefined;
  } catch {
    return undefined;
  }
};

export function SharedListScreen({ reference }: { reference: string }) {
  const state = usePodSessionState();
  const folder = useMemo(() => listAddress(reference), [reference]);
  // The frame around every page of Music already waits for the person's session.
  if (state.status !== "ready") return null;
  if (!folder)
    return (
      <Unavailable
        icon={<ListMusic size={24} />}
        title="This link isn’t a shared list"
        body="It may be incomplete. Ask the person who sent it for the whole link."
      />
    );
  return <Opened key={folder} session={state.session} folder={folder} />;
}

const home = (
  <Button asChild>
    <Link href="/music">Go to your music</Link>
  </Button>
);
function Unavailable({
  title,
  body,
  icon = <Lock size={24} />,
  action = home,
  children,
}: {
  title: string;
  body: string;
  icon?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mus-shared-state">
      <AppHeading tabIndex={-1} className="mus-sr-only">
        Shared music
      </AppHeading>
      <EmptyState icon={icon} title={title} body={body} primaryAction={action} />
      {children}
    </div>
  );
}

function Opened({ session, folder }: { session: PodSession; folder: string }) {
  const shared = useSharedList(session, folder);
  const { lastingFetch } = useMusic();
  const received = useSharedLists(session);
  const known = received.lists.find(({ url }) => url === folder);
  const { host } = new URL(folder);
  const own = folder.startsWith(session.storageUrl);
  const forget = <Forget known={known} hide={received.hide} />;
  if (!shared.asked)
    return (
      <Unavailable
        icon={<ListMusic size={24} />}
        title={known ? `Open “${known.name}”?` : "Open this shared music?"}
        body={`It is kept at ${host}, which will see that someone opened it.`}
        action={<Button onClick={shared.open}>Open</Button>}
      />
    );
  if (shared.list)
    return (
      <List
        folder={folder}
        list={shared.list}
        own={own}
        quiet={shared.quiet}
        from={
          own
            ? undefined
            : known?.by && received.names.get(known.by)
              ? `Shared by ${received.names.get(known.by)}`
              : `Shared from ${host}`
        }
        known={known}
        hide={received.hide}
        unhide={received.unhide}
        files={(keys) =>
          filesToAdd(
            sourceOf({ ...session, fetch: lastingFetch }, folder),
            shared.list as SharedList,
            keys,
          )
        }
      />
    );
  if (!shared.reason) return <LoadingSkeleton preset="table" label="Opening the shared list" />;
  if (shared.reason === "unreachable")
    return navigator.onLine === false ? (
      <Unavailable
        icon={<CloudOff size={24} />}
        title="You’re offline"
        body="Shared music needs a connection. It opens here when you’re back online."
        action={<Button onClick={shared.retry}>Try again</Button>}
      />
    ) : (
      <Unavailable
        icon={<CloudOff size={24} />}
        title={`Couldn’t reach ${host}`}
        body="The server may be offline, or may not allow other sites to read from it."
        action={<Button onClick={shared.retry}>Try again</Button>}
      />
    );
  if (shared.reason === "private" && shared.withAccount)
    return (
      <Unavailable
        title="This music is shared with certain people"
        body="If you’re one of them, open it with your account."
        action={null}
      >
        <OpenWithAccount url={folder} kind="list" open={shared.withAccount} />
      </Unavailable>
    );
  if (shared.reason === "private" || shared.reason === "denied")
    return (
      <Unavailable
        title="You can’t open this music"
        body="It may no longer be shared with you. Ask the person who shared it to give your account access."
      >
        {forget}
      </Unavailable>
    );
  if (shared.reason === "missing")
    return (
      <Unavailable
        icon={<ListMusic size={24} />}
        title="This music is no longer shared"
        body={
          own
            ? "You stopped sharing it, or its songs haven’t been copied yet."
            : "The person who shared it has stopped sharing it."
        }
      >
        {forget}
      </Unavailable>
    );
  return (
    <Unavailable
      icon={<ListMusic size={24} />}
      title="This list can’t be read"
      body="It isn’t in a form that Music understands."
      action={<Button onClick={shared.retry}>Try again</Button>}
    >
      {forget}
    </Unavailable>
  );
}

const report = (work: Promise<unknown>) =>
  work.catch((error: unknown) => void toast.error(problemOf(error)));

/** A list that can't be opened any more shouldn't stay in the sidebar. */
function Forget({
  known,
  hide,
}: {
  known: ReceivedList | undefined;
  hide: (url: string) => boolean;
}) {
  const { keeper } = useSharing();
  if (!known) return null;
  return (
    <Button
      variant="ghost"
      onClick={() => {
        hide(known.url);
        if (known.kept) void report(keeper.forget(known.url));
      }}
    >
      Remove from the sidebar
    </Button>
  );
}

function List({
  folder,
  list,
  own,
  quiet,
  from,
  known,
  hide,
  unhide,
  files,
}: {
  folder: string;
  list: SharedList;
  own: boolean;
  /** The songs without a file are not on their way. */
  quiet: boolean;
  from: string | undefined;
  known: ReceivedList | undefined;
  hide: (url: string) => boolean;
  unhide: (url: string) => void;
  files: (keys?: ReadonlySet<string>) => ReturnType<typeof filesToAdd>;
}) {
  const tracks = useMemo(() => sharedTracks(folder, list), [folder, list]);
  const playable = tracks.filter(({ contentUrl }) => contentUrl);
  const waiting = list.songs.filter(({ audio }) => !audio).length;
  const album = list.albums.find(({ key }) => key === LIST_KEY);
  const covers = useMemo(
    () =>
      [...new Map(tracks.map((track) => [track.albumId, track])).values()]
        .filter(({ imageUrl }) => imageUrl)
        .map(({ albumId, imageUrl }) => ({ id: albumId, image: imageUrl })),
    [tracks],
  );
  const seconds = tracks.every(({ durationSeconds }) => durationSeconds)
    ? tracks.reduce((sum, { durationSeconds }) => sum + (durationSeconds ?? 0), 0)
    : undefined;
  const { bring } = useAddMusic();
  const { adding } = useMusic();
  const add = (keys?: ReadonlySet<string>) => bring(files(keys));
  return (
    <>
      <header className="mus-hero">
        <div className="mus-hero-picture">
          {list.kind === "album" ? (
            <Artwork name={list.name} identity={`${folder}#${LIST_KEY}`} image={covers[0]?.image} />
          ) : (
            <PlaylistArtwork id={folder} covers={covers} />
          )}
        </div>
        <div className="mus-hero-text">
          <AppHeading tabIndex={-1}>{list.name}</AppHeading>
          {album?.artists.length ? (
            <p className="mus-hero-about">{album.artists.join(", ")}</p>
          ) : null}
          {list.description && <p className="mus-hero-about">{list.description}</p>}
          <p className="mus-muted">
            {facts(from, album?.year, songs(tracks.length), playingTime(seconds))}
          </p>
          <PlayCollection tracks={playable}>
            {!own && (
              <Button
                variant="outline"
                disabled={!playable.length || Boolean(adding)}
                onClick={() => add()}
              >
                <Plus size={16} aria-hidden="true" />
                Add to my music
              </Button>
            )}
            <ListMenu
              folder={folder}
              list={list}
              tracks={playable}
              own={own}
              known={known}
              hide={hide}
              unhide={unhide}
            />
          </PlayCollection>
        </div>
      </header>
      {own && <OwnNote folder={folder} kind={list.kind} />}
      {waiting > 0 && (
        <p className="mus-shared-waiting" role="status">
          {quiet
            ? `${songs(waiting)} can’t be played here yet.`
            : waiting === tracks.length
              ? "The songs are still being copied. They can be played here as soon as they are ready."
              : `${songs(waiting)} ${waiting === 1 ? "is" : "are"} still being copied, and can be played here when ready.`}
        </p>
      )}
      {tracks.length ? (
        <Songs
          tracks={tracks}
          list={list}
          quiet={quiet}
          {...(own ? {} : { add: (key: string) => add(new Set([key])) })}
        />
      ) : (
        <EmptyState
          icon={list.kind === "album" ? <Disc3 size={24} /> : <ListMusic size={24} />}
          title="There are no songs here yet"
          body="Songs appear here when they are added to it."
        />
      )}
    </>
  );
}

/** The owner can look at what the others get, and find the way back to their own list. */
function OwnNote({ folder, kind }: { folder: string; kind: SharedList["kind"] }) {
  const { sharing, keeper } = useSharing();
  const id = Object.keys(sharing?.lists ?? {}).find((key) => keeper.folder(key) === folder);
  return (
    <p className="mus-shared-waiting">
      This is what the people you shared it with can open.{" "}
      {id && (
        <Link href={kind === "album" ? albumHref(id) : playlistHref(id)}>
          Go to your own {kind}
        </Link>
      )}
    </p>
  );
}

function ListMenu({
  folder,
  list,
  tracks,
  own,
  known,
  hide,
  unhide,
}: {
  folder: string;
  list: SharedList;
  tracks: readonly MusicTrack[];
  own: boolean;
  known: ReceivedList | undefined;
  hide: (url: string) => boolean;
  unhide: (url: string) => void;
}) {
  const player = usePlayer();
  const { keeper, sharing } = useSharing();
  const keep = () => {
    unhide(folder);
    return keeper.keep({ url: folder, name: list.name, ...(known?.by ? { by: known.by } : {}) });
  };
  const remove = async () => {
    hide(folder);
    if (known?.kept) await keeper.forget(folder);
    toast.success(`Removed “${list.name}” from the sidebar`, {
      action: { label: "Undo", onClick: () => void report(keep()) },
    });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`More actions for ${list.name}`} variant="ghost">
          <MoreHorizontal size={18} aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={!tracks.length} onSelect={() => player.enqueue(tracks, true)}>
          Play next
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!tracks.length} onSelect={() => player.enqueue(tracks, false)}>
          Add to queue
        </DropdownMenuItem>
        {!own && (
          <>
            <DropdownMenuSeparator />
            {known ? (
              <DropdownMenuItem onSelect={() => void report(remove())}>
                Remove from the sidebar
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                disabled={!sharing}
                onSelect={() =>
                  void report(
                    keep().then(() => toast.success(`“${list.name}” is now in the sidebar`)),
                  )
                }
              >
                Keep in the sidebar
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Songs({
  tracks,
  list,
  quiet,
  add,
}: {
  tracks: readonly MusicTrack[];
  list: SharedList;
  quiet: boolean;
  add?: (key: string) => void;
}) {
  const player = usePlayer();
  const [drawn, end] = useDrawn(tracks.length);
  const [focused, setFocused] = useState(0);
  const rows = useRef<HTMLOListElement>(null);
  const moving = useRef(false);
  useEffect(() => {
    if (!moving.current) return;
    moving.current = false;
    rows.current
      ?.querySelector<HTMLElement>(`[data-row="${focused}"] :is([data-cell="play"], .mus-more)`)
      ?.focus();
  }, [focused]);
  const move = (event: KeyboardEvent) => {
    if ((event.target as Element).closest('[role="menu"]')) return;
    const next = {
      ArrowDown: focused + 1,
      ArrowUp: focused - 1,
      Home: 0,
      End: drawn - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    moving.current = true;
    setFocused(Math.min(drawn - 1, Math.max(0, next)));
  };
  const play = (index: number) => {
    const playable = tracks.flatMap((track, place) => (track.contentUrl ? [{ track, place }] : []));
    player.playTracks(
      playable.map(({ track }) => track),
      { from: playable.findIndex(({ place }) => place === index) },
    );
  };
  const album = list.albums.find(({ key }) => key === LIST_KEY);
  const discs = album && new Set(tracks.map(({ discNumber }) => discNumber ?? 1)).size > 1;
  // An album by one artist has named them already.
  const credited = !album || new Set(tracks.map(({ artist }) => artist)).size > 1;
  return (
    <ol
      className="mus-rows mus-shared-rows"
      data-variant={list.kind === "album" ? "album" : "full"}
      ref={rows}
      aria-label={`Songs in ${list.name}`}
      onKeyDown={move}
    >
      {tracks.slice(0, drawn).map((track, index) => {
        const playing = player.current?.id === track.id;
        const active = playing && player.active;
        const playable = Boolean(track.contentUrl);
        const tabIndex = index === focused ? 0 : -1;
        const toggle = () => (playing ? player.toggle() : play(index));
        const press = (event: MouseEvent, double: boolean) => {
          const target = event.target as Element;
          if (!event.currentTarget.contains(target) || target.closest("a, button") || !playable)
            return;
          // Phones play a song with a tap anywhere on its row; a mouse needs a double click.
          if (matchMedia("(max-width: 639px), (pointer: coarse)").matches !== double) toggle();
        };
        const disc = track.discNumber ?? 1;
        const heading =
          discs && disc !== (tracks[index - 1]?.discNumber ?? (index ? 1 : undefined));
        const row = (
          // biome-ignore lint/a11y/useKeyWithClickEvents: The Play button in the row does the same for the keyboard.
          <li
            // A playlist can hold a song twice, and never changes places by itself.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={`${track.id} ${index}`}
            className="mus-row"
            data-row={index}
            data-state={playing ? (active ? "playing" : "paused") : undefined}
            data-silent={playable ? undefined : ""}
            aria-current={playing ? "true" : undefined}
            aria-posinset={index + 1}
            aria-setsize={tracks.length}
            onFocus={() => setFocused(index)}
            onClick={(event) => press(event, false)}
            onDoubleClick={(event) => press(event, true)}
          >
            <span className="mus-row-lead">
              <span className="mus-number" aria-hidden="true">
                {active ? <AudioLines size={16} /> : (album && track.trackNumber) || index + 1}
              </span>
              {playable && (
                <IconButton
                  label={`${active ? "Pause" : "Play"} ${track.title}`}
                  variant="ghost"
                  data-cell="play"
                  tabIndex={tabIndex}
                  onClick={toggle}
                >
                  {active ? (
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
              <span className="mus-by">
                {playable
                  ? credited && track.artist
                  : quiet
                    ? "Can’t be played yet"
                    : "Still being copied"}
              </span>
            </span>
            <span className="mus-row-album">{track.albumTitle}</span>
            <span className="mus-number mus-duration">{formatDuration(track.durationSeconds)}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  className="mus-more"
                  label={`More actions for ${track.title}`}
                  variant="ghost"
                  tabIndex={tabIndex}
                  disabled={!playable}
                >
                  <MoreHorizontal size={18} aria-hidden="true" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => player.enqueue(track, true)}>
                  Play next
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => player.enqueue(track, false)}>
                  Add to queue
                </DropdownMenuItem>
                {add && (
                  <DropdownMenuItem onSelect={() => add(track.id.split("#")[1] as string)}>
                    Add to my music
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        );
        return heading
          ? [
              <li key={`disc ${disc}`} className="mus-disc">
                Disc {disc}
              </li>,
              row,
            ]
          : row;
      })}
      {drawn < tracks.length && <li ref={end} className="mus-rows-end" aria-hidden="true" />}
    </ol>
  );
}
