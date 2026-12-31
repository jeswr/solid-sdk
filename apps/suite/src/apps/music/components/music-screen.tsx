// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (redesign: collection headers, one Add menu, smart playlists)
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
} from "@jeswr/suite-ui";
import { ArrowRight, MoreHorizontal, Music2, Share2, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { lazy, type ReactNode, Suspense, useMemo, useRef, useState } from "react";
import { decodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import { LIKED, playlistSongs, type SmartList, smartLists } from "../lib/collections";
import { computeTopArtists, mostPlayedTracks, recentlyPlayed } from "../lib/data/history";
import { type Library, type MusicTrack, matcher, search } from "../lib/data/library";
import type { MusicPlaylist } from "../lib/data/playlists";
import type { LibraryAlbum } from "../lib/library";
import type { ArtistPeriod } from "../lib/model";
import { artistHref, playlistHref } from "../lib/navigation";
import { smartId } from "../lib/smart/saved";
import { counted, facts, playingTime, songs } from "../lib/words";
import { type MusicSnapshot, useMusic } from "../state/music-context";
import { usePlayer } from "../state/player-context";
import { usePlaylistSort } from "../state/playlist-view";
import { type ShareTarget, useShared, useSharing } from "../state/sharing-context";
import { AddMusicFiles } from "./add-files";
import { Artwork, PlaylistArtwork } from "./artwork";
import {
  AlbumCards,
  ArtistCards,
  artistImage,
  coversOf,
  type Listed,
  PlaylistCards,
} from "./cards";
import { useDeleteAlbum, useDeletePlaylist } from "./deleting";
import { DownloadButton } from "./downloads";
import { HistoryView } from "./history-view";
import { MusicSurface } from "./music-states";
import { PlayCollection } from "./player";
import { AddSongs, AddToPlaylist, CreatePlaylist, EditPlaylistDetails } from "./playlist-dialogs";
import { inOrder } from "./playlist-tools";
import { Segmented } from "./segmented";
import { DeleteShared, SharingStatus } from "./sharing-status";
import { SmartPlaylistDialog } from "./smart-playlist-dialog";
import { EditAlbum, RenameArtist } from "./track-dialogs";
import { PlaylistTracks, TrackList } from "./track-list";

export type MusicView =
  | "home"
  | "tracks"
  | "albums"
  | "artists"
  | "playlists"
  | "liked"
  | "history"
  | "album"
  | "artist"
  | "playlist"
  | "search";
const titles: Record<MusicView, string> = {
  home: "Music",
  tracks: "Songs",
  albums: "Albums",
  artists: "Artists",
  playlists: "Playlists",
  liked: "Liked songs",
  history: "History",
  album: "Album",
  artist: "Artist",
  playlist: "Playlist",
  search: "Search",
};
const total = (tracks: readonly MusicTrack[]) =>
  playingTime(tracks.reduce((sum, track) => sum + (track.durationSeconds ?? 0), 0));

function Empty({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <EmptyState
      title={title}
      body={body}
      icon={<Music2 size={24} aria-hidden="true" />}
      primaryAction={
        action ?? (
          <Button asChild>
            <Link href="/music/tracks">Browse songs</Link>
          </Button>
        )
      }
    />
  );
}
function SectionHead({ id, title, more }: { id: string; title: string; more?: ReactNode }) {
  return (
    <div className="mus-section-head">
      <h2 id={id}>{title}</h2>
      {more}
    </div>
  );
}

const PERIODS = [
  { id: "1W", label: "Week", name: "Past week" },
  { id: "1M", label: "Month", name: "Past month" },
  { id: "1Y", label: "Year", name: "Past year" },
] as const satisfies readonly { id: ArtistPeriod; label: string; name: string }[];

function Home({ snapshot }: { snapshot: MusicSnapshot }) {
  const { library, history } = snapshot;
  const { storage } = useMusic();
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("1M");
  const albums = new Map(library.albums.map((album) => [album.id, album]));
  const byId = new Map(library.tracks.map((track) => [track.id, track]));
  const recent = new Map<string, LibraryAlbum>();
  for (const play of recentlyPlayed(history, history.length)) {
    const album = albums.get(byId.get(play.trackIri)?.albumId ?? "");
    if (album) recent.set(album.id, album);
    if (recent.size === 6) break;
  }
  const top = computeTopArtists(history, library.models.tracks, period, new Date()).slice(0, 5);
  const liked = library.tracks.filter((track) => track.loved).slice(0, 5);
  const lists = [
    ...listPlaylistCards(snapshot),
    ...smartLists(snapshot, storage).filter((list) => list.tracks.length),
  ].slice(0, 6);
  return (
    <>
      <section className="mus-section" aria-labelledby="mus-recent-title">
        <SectionHead
          id="mus-recent-title"
          title="Recently played"
          more={
            <Link href="/music/history">
              History <ArrowRight className="suite-rtl-mirror" size={15} aria-hidden="true" />
            </Link>
          }
        />
        {recent.size ? (
          <AlbumCards albums={[...recent.values()]} label="Recently played" shelf />
        ) : (
          <Empty title="Nothing played yet" body="Albums you listen to will appear here." />
        )}
      </section>
      <section className="mus-section" aria-labelledby="mus-lists-title">
        <SectionHead
          id="mus-lists-title"
          title="Playlists"
          more={
            <Link href="/music/playlists">
              All playlists <ArrowRight className="suite-rtl-mirror" size={15} aria-hidden="true" />
            </Link>
          }
        />
        <PlaylistCards
          shelf
          playlists={lists.map((list) => ({ ...list, detail: songs(list.tracks.length) }))}
        />
      </section>
      <div className="mus-home-columns">
        <section aria-labelledby="mus-top-title">
          <SectionHead
            id="mus-top-title"
            title="Your top artists"
            more={
              <Segmented
                label="Listening period"
                options={PERIODS}
                value={period}
                onChange={setPeriod}
              />
            }
          />
          {top.length ? (
            <ol className="mus-ranking" aria-label="Your top artists">
              {top.map((artist, i) => {
                const group = library.artists.find((group) => group.key === artist.key);
                const name = group?.name ?? artist.name;
                return (
                  <li key={artist.key}>
                    <span className="mus-rank mus-number">{i + 1}</span>
                    <Artwork
                      className="mus-round"
                      name={name}
                      identity={group?.id ?? artist.key}
                      image={artistImage(library, artist.key)}
                    />
                    {group ? <Link href={artistHref(group.id)}>{name}</Link> : <span>{name}</span>}
                    <span className="mus-play-count mus-number">
                      {counted(artist.plays, "play")}
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <EmptyState
              variant="filtered-empty"
              title="No plays in this period"
              body={
                period === "1Y"
                  ? "Import your listening history to see your top artists here."
                  : "Try a longer listening period to see your top artists."
              }
              primaryAction={
                period === "1Y" ? (
                  <Button asChild>
                    <Link href="/music/import">Import history</Link>
                  </Button>
                ) : (
                  <Button onClick={() => setPeriod("1Y")}>Show past year</Button>
                )
              }
            />
          )}
        </section>
        <section aria-labelledby="mus-liked-title">
          <SectionHead
            id="mus-liked-title"
            title="Liked songs"
            more={
              <Link href="/music/liked">
                See all <ArrowRight className="suite-rtl-mirror" size={15} aria-hidden="true" />
              </Link>
            }
          />
          {liked.length ? (
            <TrackList tracks={liked} label="Liked songs" sortable={false} variant="compact" />
          ) : (
            <Empty title="No liked songs yet" body="Use the heart beside a song to keep it here." />
          )}
        </section>
      </div>
    </>
  );
}

function listPlaylistCards(snapshot: MusicSnapshot): (Listed & { playlist: MusicPlaylist })[] {
  return snapshot.playlists.map((playlist) => ({
    id: playlist.id,
    name: playlist.name,
    detail: songs(playlist.tracks.length),
    tracks: playlistSongs(snapshot, playlist.tracks),
    playlist,
  }));
}
function NewSmartPlaylist() {
  const { storage, snapshot } = useMusic();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={trigger}
        variant="outline"
        disabled={!snapshot?.smart}
        onClick={() => setOpen(true)}
      >
        <Sparkles size={16} aria-hidden="true" />
        New smart playlist
      </Button>
      {open && (
        <SmartPlaylistDialog
          open
          onOpenChange={setOpen}
          returnFocus={() => trigger.current}
          onSaved={(key) => router.push(playlistHref(smartId(storage, key)))}
        />
      )}
    </>
  );
}
function Playlists({ snapshot }: { snapshot: MusicSnapshot }) {
  const { storage } = useMusic();
  const { sharing, keeper } = useSharing();
  const own = listPlaylistCards(snapshot).map((list) => ({
    ...list,
    detail: facts(list.detail, sharing && keeper.folder(list.id) && "Shared"),
  }));
  return (
    <>
      {own.length ? (
        <PlaylistCards playlists={own} label="Your playlists" />
      ) : (
        <EmptyState
          title="No playlists yet"
          body="Bring songs together in your own order."
          primaryAction={<CreatePlaylist />}
        />
      )}
      <Suspense fallback={null}>
        <SharedPlaylists />
      </Suspense>
      {/* They would all be empty until there are songs to choose from. */}
      {snapshot.library.tracks.length > 0 && (
        <section className="mus-section mus-section-next" aria-labelledby="mus-smart-title">
          <SectionHead id="mus-smart-title" title="Smart playlists" more={<NewSmartPlaylist />} />
          <p className="mus-muted mus-section-note">
            These fill themselves from your library and what you play.
          </p>
          <PlaylistCards
            label="Smart playlists"
            playlists={smartLists(snapshot, storage).map((list) => ({
              ...list,
              detail: songs(list.tracks.length),
            }))}
          />
        </section>
      )}
    </>
  );
}

function Songs({ library, offline }: { library: Library; offline: boolean }) {
  const [files, setFiles] = useState<"all" | "files">("all");
  const playable = useMemo(
    () => library.tracks.filter((track) => track.contentUrl),
    [library.tracks],
  );
  const shown = files === "files" ? playable : library.tracks;
  // Only a library that has both kinds needs to choose between them.
  const tools = (
    <>
      <PlayCollection tracks={shown} total={playable.length ? 0 : shown.length} />
      {(playable.length < library.tracks.length || files === "files") && (
        <Segmented
          label="Songs to show"
          options={[
            { id: "all", label: "All songs" },
            { id: "files", label: offline ? "Downloaded" : "Your files" },
          ]}
          value={files}
          onChange={setFiles}
        />
      )}
    </>
  );
  return shown.length ? (
    <TrackList tracks={shown}>{tools}</TrackList>
  ) : (
    <>
      <div className="mus-list-head">{tools}</div>
      <EmptyState
        variant="filtered-empty"
        title="No music files in your library"
        body="These songs have no audio files yet. Add your own files to play them here."
        primaryAction={<Button onClick={() => setFiles("all")}>Show all songs</Button>}
        secondaryAction={<AddMusicFiles />}
      />
    </>
  );
}

function SearchResults({ snapshot, query }: { snapshot: MusicSnapshot; query: string }) {
  const { storage } = useMusic();
  const { library } = snapshot;
  if (!query.trim())
    return (
      <EmptyState
        title="Search your music"
        body="Find songs, albums, artists and playlists by name."
        primaryAction={
          <Button asChild>
            <Link href="/music/tracks">Browse songs</Link>
          </Button>
        }
      />
    );
  const matches = matcher(query);
  const artists = library.artists.filter((artist) => matches(artist.name));
  const albums = library.albums.filter((album) => matches(`${album.title} ${album.artist}`));
  const lists = [
    ...listPlaylistCards(snapshot),
    ...smartLists(snapshot, storage).map((list) => ({
      ...list,
      detail: songs(list.tracks.length),
    })),
  ].filter((list) => matches(list.name));
  const tracks = search(library, query);
  const found = artists.length + albums.length + lists.length + tracks.length;
  return (
    <>
      <p className={found ? "mus-muted mus-section-note" : "mus-sr-only"} role="status">
        {counted(found, "result")} for “{query}”
      </p>
      {artists.length > 0 && (
        <section className="mus-section" aria-labelledby="mus-found-artists">
          <SectionHead id="mus-found-artists" title="Artists" />
          <ArtistCards library={library} artists={artists} />
        </section>
      )}
      {albums.length > 0 && (
        <section className="mus-section" aria-labelledby="mus-found-albums">
          <SectionHead id="mus-found-albums" title="Albums" />
          <AlbumCards albums={albums} />
        </section>
      )}
      {lists.length > 0 && (
        <section className="mus-section" aria-labelledby="mus-found-lists">
          <SectionHead id="mus-found-lists" title="Playlists" />
          <PlaylistCards playlists={lists} />
        </section>
      )}
      {tracks.length > 0 && (
        <section className="mus-section" aria-labelledby="mus-found-songs">
          <SectionHead id="mus-found-songs" title="Songs" />
          <TrackList tracks={tracks} label="Search results" sortable={false} />
        </section>
      )}
      {!found && (
        <EmptyState
          variant="no-results"
          query={query}
          primaryAction={
            <Button asChild>
              <Link href="/music/tracks">Browse all songs</Link>
            </Button>
          }
        />
      )}
    </>
  );
}

type MenuDialog = "add" | "edit" | "remove";
/** The one menu of an album, artist or playlist page, and the dialogs behind it. */
function CollectionMenu({
  name,
  tracks,
  edit,
  remove,
  dialogs,
  share,
}: {
  name: string;
  tracks: readonly MusicTrack[];
  /** What others can be given: an album or a playlist that a person made. */
  share?: ShareTarget | undefined;
  edit?: string | undefined;
  /** The end of a list's sharing can't be undone, so deleting a shared one asks first. */
  remove?: "ask" | (() => void) | undefined;
  dialogs: (
    open: MenuDialog,
    props: {
      open: true;
      onOpenChange: (open: boolean) => void;
      returnFocus: () => HTMLElement | null;
    },
  ) => ReactNode;
}) {
  const player = usePlayer();
  const { snapshot } = useMusic();
  const sharing = useSharing();
  const [open, setOpen] = useState<MenuDialog>();
  const trigger = useRef<HTMLButtonElement>(null);
  const choose = (dialog: MenuDialog) => () => setTimeout(() => setOpen(dialog), 0);
  const playable = tracks.some((track) => track.contentUrl);
  const props = {
    open: true as const,
    onOpenChange: (next: boolean) => {
      if (!next) setOpen(undefined);
    },
    returnFocus: () => trigger.current,
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton ref={trigger} label={`More actions for ${name}`} variant="ghost">
            <MoreHorizontal size={20} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem disabled={!playable} onSelect={() => player.enqueue(tracks, true)}>
            Play next
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!playable} onSelect={() => player.enqueue(tracks, false)}>
            Add to queue
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!tracks.length} onSelect={choose("add")}>
            Add to playlist…
          </DropdownMenuItem>
          {share && (
            <DropdownMenuItem
              disabled={!sharing.sharing || Boolean(snapshot?.offline)}
              onSelect={() => setTimeout(() => sharing.share(share), 0)}
            >
              Share…
            </DropdownMenuItem>
          )}
          {(edit || remove) && <DropdownMenuSeparator />}
          {edit && <DropdownMenuItem onSelect={choose("edit")}>{edit}</DropdownMenuItem>}
          {remove && (
            <DropdownMenuItem onSelect={remove === "ask" ? choose("remove") : remove}>
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "add" ? (
        <AddToPlaylist trackIds={tracks.map((track) => track.id)} {...props} />
      ) : open ? (
        dialogs(open, props)
      ) : null}
    </>
  );
}

/** Sharing is one press away, not a menu away. */
function ShareButton({ target }: { target: ShareTarget }) {
  const { sharing, share } = useSharing();
  const { folder } = useShared(target.id);
  const { snapshot } = useMusic();
  return (
    <IconButton
      label={folder ? `Manage sharing of ${target.name}` : `Share ${target.name}`}
      variant="ghost"
      disabled={!sharing || Boolean(snapshot?.offline)}
      onClick={() => share(target)}
    >
      <Share2 size={20} aria-hidden="true" />
    </IconButton>
  );
}

/** An album, artist or playlist: its picture, its facts and what can be done with it. */
interface Detail {
  title: string;
  picture: ReactNode;
  about?: ReactNode;
  line: string;
  actions: ReactNode;
  share?: ShareTarget;
  content: ReactNode;
}
function albumDetail(
  snapshot: MusicSnapshot,
  album: LibraryAlbum,
  songId: string | undefined,
): Detail {
  const tracks = album.tracks as MusicTrack[];
  const described = snapshot.library.models.albums.some((node) => node.value === album.id);
  const artist = snapshot.library.artists.find((artist) => artist.name === album.artist);
  const share: ShareTarget = { id: album.id, name: album.title, kind: "album" };
  return {
    share,
    title: album.title,
    picture: <Artwork identity={album.id} name={album.title} image={album.imageUrl} />,
    about: artist ? <Link href={artistHref(artist.id)}>{album.artist}</Link> : album.artist,
    line: facts("Album", album.year, songs(tracks.length), total(tracks)),
    actions: (
      <PlayCollection tracks={tracks}>
        <DownloadButton id={album.id} name={album.title} tracks={tracks} />
        <ShareButton target={share} />
        <AlbumMenu album={album} share={share} edit={described} />
      </PlayCollection>
    ),
    content: (
      <TrackList
        tracks={tracks}
        sortable={false}
        variant="album"
        songId={songId}
        label={`Songs on ${album.title}`}
      />
    ),
  };
}
function AlbumMenu({
  album,
  share,
  edit,
}: {
  album: LibraryAlbum;
  share: ShareTarget;
  edit: boolean;
}) {
  const remove = useDeleteAlbum();
  const { folder } = useShared(album.id);
  const tracks = album.tracks as MusicTrack[];
  const deleteIt = () => void remove(album);
  return (
    <CollectionMenu
      name={album.title}
      tracks={tracks}
      share={share}
      edit={edit ? "Edit album…" : undefined}
      remove={!tracks.length ? undefined : folder ? "ask" : deleteIt}
      dialogs={(open, props) =>
        open === "edit" ? (
          <EditAlbum album={album} {...props} />
        ) : (
          <DeleteShared target={share} remove={deleteIt} {...props} />
        )
      }
    />
  );
}
function artistDetail(snapshot: MusicSnapshot, artist: Library["artists"][number]): Detail {
  const { library, history } = snapshot;
  const albums = library.albums
    .filter((album) => artist.albumIds.includes(album.id))
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  const top = mostPlayedTracks(library, history, "1Y", new Date())
    .filter((entry) => entry.track.artistIds.includes(artist.id))
    .slice(0, 5)
    .map((entry) => entry.track);
  const described = library.models.artists.some((node) => node.value === artist.id);
  return {
    title: artist.name,
    picture: (
      <Artwork
        className="mus-round"
        identity={artist.id}
        name={artist.name}
        image={artistImage(library, artist.id)}
      />
    ),
    line: facts(
      "Artist",
      counted(albums.length, "album"),
      songs(artist.tracks.length),
      total(artist.tracks),
    ),
    actions: (
      <PlayCollection tracks={artist.tracks}>
        <CollectionMenu
          name={artist.name}
          tracks={artist.tracks}
          edit={described ? "Rename artist…" : undefined}
          dialogs={(_open, props) => <RenameArtist artist={artist} {...props} />}
        />
      </PlayCollection>
    ),
    content: (
      <>
        {top.length > 0 && (
          <section className="mus-section" aria-labelledby="mus-artist-top">
            <SectionHead id="mus-artist-top" title="Most played" />
            <TrackList tracks={top} sortable={false} label="Most played songs" />
          </section>
        )}
        <section className="mus-section" aria-labelledby="mus-artist-albums">
          <SectionHead id="mus-artist-albums" title="Albums" />
          <AlbumCards albums={albums} by="year" />
        </section>
        <section className="mus-section" aria-labelledby="mus-artist-songs">
          <TrackList tracks={artist.tracks} label="All songs">
            <h2 id="mus-artist-songs">All songs</h2>
          </TrackList>
        </section>
      </>
    ),
  };
}
function PlaylistMenu({
  playlist,
  tracks,
}: {
  playlist: MusicPlaylist;
  tracks: readonly MusicTrack[];
}) {
  const remove = useDeletePlaylist();
  const share: ShareTarget = { id: playlist.id, name: playlist.name, kind: "playlist" };
  const { folder } = useShared(playlist.id);
  return (
    <CollectionMenu
      name={playlist.name}
      tracks={tracks}
      share={share}
      edit="Edit details…"
      remove={folder ? "ask" : () => void remove.playlist(playlist)}
      dialogs={(open, props) =>
        open === "remove" ? (
          <DeleteShared target={share} remove={() => void remove.playlist(playlist)} {...props} />
        ) : (
          <EditPlaylistDetails playlist={playlist} {...props} />
        )
      }
    />
  );
}
/** Play follows the order in which the songs are shown. */
function PlaylistActions(props: { playlist: MusicPlaylist; tracks: readonly MusicTrack[] }) {
  const { playlist, tracks } = props;
  const [sort] = usePlaylistSort(playlist.id);
  const played = useMemo(() => inOrder(tracks, sort, (track) => track), [tracks, sort]);
  return (
    <PlayCollection tracks={played} total={playlist.tracks.length}>
      <DownloadButton id={playlist.id} name={playlist.name} tracks={tracks} />
      <ShareButton target={{ id: playlist.id, name: playlist.name, kind: "playlist" }} />
      <PlaylistMenu playlist={playlist} tracks={played} />
    </PlayCollection>
  );
}
function PlaylistContent({ playlist }: { playlist: MusicPlaylist }) {
  const { snapshot } = useMusic();
  const add = useRef<HTMLButtonElement>(null);
  return (
    <>
      <PlaylistTracks playlist={playlist} emptyFocus={add} />
      {!playlist.tracks.length && (
        <EmptyState
          title="This playlist is empty"
          body="Choose its first songs from your library."
          primaryAction={!snapshot?.library.tracks.length ? <AddMusicFiles /> : undefined}
        />
      )}
      {/* The first optimistic addition must not unmount the picker before the write finishes. */}
      {(playlist.tracks.length > 0 || !!snapshot?.library.tracks.length) && (
        <div className="mus-list-end">
          <AddSongs playlist={playlist} triggerRef={add} />
        </div>
      )}
    </>
  );
}
function playlistDetail(snapshot: MusicSnapshot, playlist: MusicPlaylist): Detail {
  const tracks = playlistSongs(snapshot, playlist.tracks);
  return {
    title: playlist.name,
    share: { id: playlist.id, name: playlist.name, kind: "playlist" },
    picture: <PlaylistArtwork id={playlist.id} covers={coversOf(tracks)} />,
    about: playlist.description || undefined,
    line: facts("Playlist", songs(playlist.tracks.length), total(tracks)),
    actions: <PlaylistActions playlist={playlist} tracks={tracks} />,
    content: <PlaylistContent key={playlist.id} playlist={playlist} />,
  };
}
function SmartMenu({ list: { name, tracks, saved } }: { list: SmartList }) {
  const remove = useDeletePlaylist();
  return (
    <CollectionMenu
      name={name}
      tracks={tracks}
      edit={saved && "Edit conditions…"}
      remove={saved && (() => void remove.smart(saved))}
      dialogs={(_open, props) => saved && <SmartPlaylistDialog playlist={saved} {...props} />}
    />
  );
}
function smartDetail(list: SmartList): Detail {
  const { tracks } = list;
  return {
    title: list.name,
    picture: <PlaylistArtwork id={list.id} covers={coversOf(tracks)} />,
    about: list.description || undefined,
    line: facts("Smart playlist", songs(tracks.length), total(tracks)),
    actions: (
      <PlayCollection tracks={tracks}>
        <DownloadButton id={list.id} name={list.name} tracks={tracks} />
        <SmartMenu list={list} />
      </PlayCollection>
    ),
    content: tracks.length ? (
      <TrackList tracks={tracks} sortable={false} label="Playlist songs" />
    ) : (
      <Empty
        title="No songs fit yet"
        body="Songs appear here as your library and listening grow."
      />
    ),
  };
}
function detailOf(
  view: MusicView,
  id: string | undefined,
  snapshot: MusicSnapshot,
  storage: string,
  songId: string | undefined,
): Detail | undefined {
  if (view === "album") {
    const album = snapshot.library.albums.find((album) => album.id === id);
    return album && albumDetail(snapshot, album, songId);
  }
  if (view === "artist") {
    const artist = snapshot.library.artists.find((artist) => artist.id === id);
    return artist && artistDetail(snapshot, artist);
  }
  if (view === "playlist") {
    const playlist = snapshot.playlists.find((playlist) => playlist.id === id);
    if (playlist) return playlistDetail(snapshot, playlist);
    const smart = smartLists(snapshot, storage).find((list) => list.id === id);
    return smart && smartDetail(smart);
  }
  return undefined;
}

// The suite's list of shared things reads the inbox, for which the library doesn't wait.
const SharedPlaylists = lazy(() =>
  import("./shared-with-you").then(
    ({ SharedPlaylists }) => ({ default: SharedPlaylists }),
    // Someone who opens this page without a connection still finds their own playlists.
    () => ({ default: () => null }),
  ),
);
const FIRST_RUN: Partial<Record<MusicView, readonly [string, string]>> = {
  home: ["No music yet", "Add your songs to play them here and see what you listen to."],
  tracks: ["No songs yet", "Add your music files to start your library."],
  albums: ["No albums yet", "Albums appear here as you add music."],
  artists: ["No artists yet", "Artists appear here as you add music."],
  liked: ["No liked songs yet", "Add songs, then use the heart beside one to keep it here."],
  search: ["No music to search yet", "Add music to find songs by title, artist or album."],
};
function Content({ view, query }: { view: MusicView; query: string }) {
  const { snapshot } = useMusic();
  if (!snapshot) return null;
  const { library } = snapshot;
  const first = FIRST_RUN[view];
  const hasCollection =
    view === "albums"
      ? library.albums.length
      : view === "artists"
        ? library.artists.length
        : view === "home"
          ? snapshot.history.length
          : false;
  if (!library.tracks.length && !hasCollection && first)
    return <Empty title={first[0]} body={first[1]} action={<AddMusicFiles />} />;
  switch (view) {
    case "home":
      return <Home snapshot={snapshot} />;
    case "tracks":
      return <Songs library={library} offline={Boolean(snapshot.offline)} />;
    case "albums":
      return <AlbumCards albums={library.albums} />;
    case "artists":
      return <ArtistCards library={library} />;
    case "playlists":
      return <Playlists snapshot={snapshot} />;
    case "history":
      return <HistoryView />;
    case "search":
      return <SearchResults snapshot={snapshot} query={query} />;
    case "liked": {
      const liked = library.tracks.filter((track) => track.loved);
      return liked.length ? (
        <TrackList tracks={liked} label="Liked songs">
          <PlayCollection tracks={liked}>
            <DownloadButton id={LIKED} name="Liked songs" tracks={liked} />
          </PlayCollection>
        </TrackList>
      ) : (
        <Empty title="No liked songs yet" body="Use the heart beside a song to keep it here." />
      );
    }
    default:
      return <Unavailable hasSongs={library.tracks.length > 0} />;
  }
}
function Unavailable({ hasSongs }: { hasSongs: boolean }) {
  const music = useMusic();
  return (
    <EmptyState
      title="This item is unavailable"
      body="It may have moved or been removed from your library."
      primaryAction={
        hasSongs ? (
          <Button asChild>
            <Link href="/music/tracks">Browse songs</Link>
          </Button>
        ) : (
          <AddMusicFiles />
        )
      }
      secondaryAction={
        <Button
          variant="outline"
          onClick={async (event) => {
            const heading = event.currentTarget
              .closest(".mus-content")
              ?.querySelector<HTMLElement>("h1");
            await music.refresh();
            heading?.focus();
          }}
        >
          Retry
        </Button>
      }
    />
  );
}

function pageLine(view: MusicView, snapshot: MusicSnapshot | undefined): string | undefined {
  if (!snapshot) return undefined;
  const { library } = snapshot;
  if (view === "tracks" && library.tracks.length)
    return facts(songs(library.tracks.length), total(library.tracks));
  if (view === "albums" && library.albums.length) return counted(library.albums.length, "album");
  if (view === "artists" && library.artists.length)
    return counted(library.artists.length, "artist");
  if (view === "liked") {
    const liked = library.tracks.filter((track) => track.loved);
    return liked.length ? facts(songs(liked.length), total(liked)) : undefined;
  }
  return undefined;
}
export function MusicScreen({
  view,
  reference,
  songId,
  query = "",
}: {
  view: MusicView;
  reference?: string;
  songId?: string | undefined;
  query?: string;
}) {
  const music = useMusic();
  const { snapshot, storage } = music;
  const detail = useMemo(() => {
    if (!snapshot || !reference) return undefined;
    try {
      return detailOf(view, decodeRef(reference), snapshot, storage, songId);
    } catch {
      // Render an unavailable item without following the reference.
      return undefined;
    }
  }, [view, reference, snapshot, storage, songId]);
  const hasData = Boolean(
    snapshot &&
      (view === "history"
        ? snapshot.history.length
        : view === "playlists"
          ? snapshot.playlists.length
          : view === "albums"
            ? snapshot.library.albums.length
            : view === "artists"
              ? snapshot.library.artists.length
              : ["album", "artist", "playlist"].includes(view)
                ? detail
                : view === "home"
                  ? snapshot.library.tracks.length || snapshot.history.length
                  : snapshot.library.tracks.length),
  );
  const line = pageLine(view, snapshot);
  return (
    <>
      {detail ? (
        <header className="mus-hero">
          <div className="mus-hero-picture">{detail.picture}</div>
          <div className="mus-hero-text">
            <AppHeading tabIndex={-1}>{detail.title}</AppHeading>
            {detail.about && <p className="mus-hero-about">{detail.about}</p>}
            <p className="mus-muted">{detail.line}</p>
            {detail.actions}
          </div>
        </header>
      ) : (
        <header className="mus-page-header">
          <div>
            <AppHeading tabIndex={-1}>{titles[view]}</AppHeading>
            {line && <p className="mus-muted">{line}</p>}
          </div>
          {view === "playlists" && <CreatePlaylist />}
          {view === "history" && (
            <Button asChild variant="outline">
              <Link href="/music/import">Import history</Link>
            </Button>
          )}
        </header>
      )}
      <MusicSurface
        area={view === "history" ? "history" : view === "home" ? "all" : "library"}
        hasData={hasData}
      >
        {detail?.share && <SharingStatus target={detail.share} />}
        {detail ? detail.content : <Content view={view} query={query} />}
      </MusicSurface>
    </>
  );
}
