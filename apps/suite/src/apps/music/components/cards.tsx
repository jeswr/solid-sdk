// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { Pause, Play } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { Library, MusicTrack } from "../lib/data/library";
import type { LibraryAlbum } from "../lib/library";
import { albumHref, artistHref, playlistHref } from "../lib/navigation";
import { counted, facts, songs } from "../lib/words";
import { usePlayer } from "../state/player-context";
import { Artwork, PlaylistArtwork } from "./artwork";
import { usePlayingHere } from "./player";

/** A picture, a name and a Play button that appears with the pointer or the keyboard. */
export function Card({
  href,
  name,
  detail,
  tracks,
  round = false,
  children,
}: {
  href: string;
  name: string;
  detail: string;
  tracks: readonly MusicTrack[];
  round?: boolean;
  children: ReactNode;
}) {
  const player = usePlayer();
  const playable = tracks.some((track) => track.contentUrl);
  const loaded = usePlayingHere(tracks);
  const here = loaded && player.active;
  return (
    <li className="mus-card-item" data-round={round ? "" : undefined}>
      <Link className="mus-card" href={href}>
        {children}
        <strong>{name}</strong>
        <span className="mus-muted">{detail}</span>
      </Link>
      {playable && (
        <IconButton
          className="mus-card-play"
          label={`${here ? "Pause" : "Play"} ${name}`}
          onClick={() => (loaded ? player.toggle() : player.playTracks(tracks))}
        >
          {here ? (
            <Pause size={20} aria-hidden="true" fill="currentColor" />
          ) : (
            <Play size={20} aria-hidden="true" fill="currentColor" />
          )}
        </IconButton>
      )}
    </li>
  );
}
export function AlbumCards({
  albums,
  label = "Albums",
  by = "artist",
  shelf = false,
}: {
  albums: readonly LibraryAlbum[];
  label?: string;
  /** An artist's own page does not need the artist's name on every album. */
  by?: "artist" | "year";
  /** Only as many as fit on one line. */
  shelf?: boolean;
}) {
  return (
    <ul className="mus-card-grid" aria-label={label} data-shelf={shelf ? "" : undefined}>
      {albums.map((album) => (
        <Card
          key={album.id}
          href={albumHref(album.id)}
          name={album.title}
          detail={by === "artist" ? album.artist : facts(album.year, songs(album.tracks.length))}
          tracks={album.tracks as MusicTrack[]}
        >
          <Artwork identity={album.id} name={album.title} image={album.imageUrl} />
        </Card>
      ))}
    </ul>
  );
}
export function artistImage(library: Library, id: string): string | undefined {
  return library.models.artists.find((node) => node.value === id)?.imageUrl;
}
export function ArtistCards({
  library,
  artists = library.artists,
}: {
  library: Library;
  artists?: Library["artists"];
}) {
  return (
    <ul className="mus-card-grid" aria-label="Artists">
      {artists.map((artist) => (
        <Card
          key={artist.id}
          href={artistHref(artist.id)}
          name={artist.name}
          detail={facts(
            artist.albumIds.length > 0 && counted(artist.albumIds.length, "album"),
            songs(artist.tracks.length),
          )}
          tracks={artist.tracks}
          round
        >
          <Artwork
            className="mus-round"
            identity={artist.id}
            name={artist.name}
            image={artistImage(library, artist.id)}
          />
        </Card>
      ))}
    </ul>
  );
}

export interface Listed {
  id: string;
  name: string;
  detail: string;
  tracks: readonly MusicTrack[];
}
/** The covers of the albums in a list, each once. */
export function coversOf(tracks: readonly MusicTrack[]) {
  return [
    ...new Map(
      tracks.map((track) => [track.albumId, { id: track.albumId, image: track.imageUrl }]),
    ).values(),
  ];
}
export function PlaylistCards({
  playlists,
  label = "Playlists",
  shelf = false,
}: {
  playlists: readonly Listed[];
  label?: string;
  shelf?: boolean;
}) {
  return (
    <ul className="mus-card-grid" aria-label={label} data-shelf={shelf ? "" : undefined}>
      {playlists.map((playlist) => (
        <Card
          key={playlist.id}
          href={playlistHref(playlist.id)}
          name={playlist.name}
          detail={playlist.detail}
          tracks={playlist.tracks}
        >
          <PlaylistArtwork id={playlist.id} covers={coversOf(playlist.tracks)} />
        </Card>
      ))}
    </ul>
  );
}
