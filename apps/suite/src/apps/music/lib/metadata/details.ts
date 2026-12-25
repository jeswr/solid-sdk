// AUTHORED-BY Claude Opus 5.6
/**
 * What a file's tags mean for the library. Tags come from many programs and years: a compilation
 * may name no album artist, a second disc may only be in the album's title or the folder's name,
 * and some files have no tags at all. Nothing here reads files or the pod.
 */
import { VARIOUS_ARTISTS } from "../library";
import { nameKey } from "../model";
import type { AudioMetadata } from "./metadata";

export interface TaggedFile {
  /** Folders and name as the person chose them, such as `Rips/Summer Breeze/01 Coastline.mp3`. */
  readonly path: string;
  readonly metadata: AudioMetadata;
}
/** Everything the library needs to know about one song. */
export interface SongDetails {
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  /** Who the album belongs to, which is not always who plays this song. */
  readonly albumArtist: string;
  readonly track: number | null;
  readonly disc: number | null;
  readonly year: number | null;
  readonly genre: string | undefined;
  readonly duration: number | null;
  /** Whether title and artist come from tags: only then can they tell that a song is known. */
  readonly tagged: boolean;
}
export const UNKNOWN_ARTIST = "Unknown artist";
export const UNKNOWN_ALBUM = "Unknown album";

const DISC = String.raw`(?:disc|disk|cd)\s*0*([1-9]\d?)`;
/** `Live [Disc 2]`, `Live (CD 2)`, `Live, Disc 2`, `Live - CD2` and `Live CD2`. */
const DISC_IN_TITLE = new RegExp(
  String.raw`^(.*\S)\s*(?:[([{]\s*${DISC}(?:\s*of\s*\d+)?\s*[)\]}]|(?:\s*[-,:]\s*|\s+)${DISC})$`,
  "iu",
);
const DISC_FOLDER = new RegExp(String.raw`^${DISC}(?:\D.*)?$`, "iu");
const GUEST = /^(.*?\S)\s*[([]?\s*\b(?:feat\.?|ft\.?|featuring)\s+(.+?)[)\]]?$/iu;
const VARIOUS = /^(?:va|v\.a\.|various|various artists?)$/iu;

/** The same song under one key, however it is typed and wherever its guest is named. */
export function songKey(title: string, artist: string): string {
  const plain = (text: string) => nameKey(GUEST.exec(text)?.[1] ?? text);
  return `${plain(title)}\u0000${plain(artist)}`;
}

const tidy = (value: string | null | undefined) => value?.trim() || undefined;
function folders(path: string): string[] {
  return path.split("/").slice(0, -1);
}

/** `03 - Olive Tree - First Snow.mp3`: a track number, an artist and a title. */
function fromName(path: string) {
  const name = (path.split("/").at(-1) as string).replace(/\.[^.]+$/u, "").replace(/_/gu, " ");
  const numbered = /^(\d{1,3})(?:\s*[-.)]\s*|\s+)(?=\D)(.+)$/u.exec(name.trim());
  const rest = (numbered?.[2] ?? name).trim();
  const parts = rest.split(/\s+[-–—]\s+/u);
  return {
    title: (parts.length === 2 ? parts[1] : rest) || "Untitled",
    artist: parts.length === 2 ? parts[0] : undefined,
    track: numbered ? Number(numbered[1]) || null : null,
  };
}

function describe({ path, metadata }: TaggedFile) {
  const name = fromName(path);
  const parents = folders(path);
  const folderDisc = DISC_FOLDER.exec(parents.at(-1) ?? "")?.[1];
  let title = tidy(metadata.title) ?? name.title;
  let artist = tidy(metadata.artist) ?? (tidy(metadata.title) ? undefined : name.artist);
  // The artist's page holds their songs with guests too, so the guest is named with the song.
  const guest = artist && GUEST.exec(artist);
  if (guest) {
    artist = guest[1] as string;
    if (!GUEST.test(title)) title = `${title} (feat. ${guest[2]})`;
  }
  const split = DISC_IN_TITLE.exec(tidy(metadata.album) ?? "");
  const inTitle = split?.[2] ?? split?.[3];
  return {
    // The discs of an album are often kept in folders of their own.
    folder: (folderDisc ? parents.slice(0, -1) : parents).join("/"),
    title,
    artist: artist ?? UNKNOWN_ARTIST,
    album: split ? (split[1] as string).replace(/\s*[-,:]$/u, "") : tidy(metadata.album),
    albumArtist: tidy(metadata.albumArtist),
    compilation: metadata.compilation === true,
    track: metadata.track ?? (metadata.title ? null : name.track),
    disc: inTitle ? Number(inTitle) : (metadata.disc ?? (folderDisc ? Number(folderDisc) : null)),
    year: metadata.year,
    genre: metadata.genre,
    duration: metadata.duration,
    tagged: Boolean(tidy(metadata.title) && tidy(metadata.artist)),
  };
}
type Described = ReturnType<typeof describe>;

/** The name that all of these begin with, as in "Halden" for "Halden" and "Halden & Kito". */
function lead(artists: readonly string[]): string | undefined {
  const shortest = [...artists].sort((a, b) => a.length - b.length)[0] as string;
  const key = nameKey(shortest);
  return artists.every((artist) => {
    const other = nameKey(artist);
    return (
      other === key ||
      (other.startsWith(key) && /^\s*[&,;+/]|^ (?:and|with|x) /u.test(other.slice(key.length)))
    );
  })
    ? shortest
    : undefined;
}

/** Who an album belongs to when its songs, all from one folder, do not say. */
function owner(songs: readonly Described[]): string | undefined {
  if (songs.some((song) => song.compilation)) return VARIOUS_ARTISTS;
  const artists = [...new Map(songs.map((song) => [nameKey(song.artist), song.artist])).values()];
  const shared = lead(artists);
  if (shared) return shared;
  // Different albums can share a title. Songs of one album each have their own place on it.
  const places = new Set(songs.map((song) => song.track && `${song.disc ?? 1}.${song.track}`));
  return places.size === songs.length && !places.has(null) ? VARIOUS_ARTISTS : undefined;
}

/** Read together, the files of a folder say more than each of them does alone. */
export function songDetails(files: readonly TaggedFile[]): SongDetails[] {
  const songs = files.map(describe);
  const albums = new Map<string, Described[]>();
  for (const song of songs) {
    if (!song.album || song.albumArtist) continue;
    const key = `${song.folder}\u0000${nameKey(song.album)}`;
    const album = albums.get(key);
    if (album) album.push(song);
    else albums.set(key, [song]);
  }
  const owners = new Map<Described, string | undefined>();
  for (const album of albums.values()) {
    const artist = owner(album);
    for (const song of album) owners.set(song, artist);
  }
  return songs.map((song) => {
    const { folder: _folder, compilation: _compilation, ...details } = song;
    const albumArtist = song.albumArtist ?? owners.get(song) ?? song.artist;
    return {
      ...details,
      album: song.album ?? UNKNOWN_ALBUM,
      albumArtist: VARIOUS.test(albumArtist) ? VARIOUS_ARTISTS : albumArtist,
    };
  });
}
