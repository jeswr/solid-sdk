// AUTHORED-BY Claude Opus 5.6
/** Songs of a shared list as files to add to the person's own library. */
import { createPodScopedFetch, refuseRedirects } from "@jeswr/guarded-fetch";
import { type MusicFile, NoLongerSharedError } from "../data/import";
import { audioType } from "../data/owned";
import { parseLrc } from "../lyrics";
import { MusicWriteError } from "../model";
import type { SharedList } from "./list";

const PICTURES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
const ending = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

/** The songs of a shared list that can be added, or only some of them by key. */
export function filesToAdd(
  source: { fetch: typeof fetch; storageUrl: string },
  list: SharedList,
  keys: ReadonlySet<string> = new Set(list.order),
): MusicFile[] {
  const http = createPodScopedFetch(source.storageUrl, { fetch: refuseRedirects(source.fetch) });
  const get = async (name: string) => {
    const response = await http(`${source.storageUrl}${name}`);
    if (response.status === 401 || response.status === 403) throw new NoLongerSharedError();
    if (!response.ok) throw new MusicWriteError(response.status, null);
    return response;
  };
  const albums = new Map(list.albums.map((album) => [album.key, album]));
  const songs = new Map(list.songs.map((song) => [song.key, song]));
  return [...new Set(list.order)].flatMap((key, place): MusicFile[] => {
    const song = songs.get(key);
    const type = song?.audio && audioType(song.audio, "");
    if (!song?.audio || !type || !keys.has(key)) return [];
    const { audio, lyrics } = song;
    const album = song.album ? albums.get(song.album) : undefined;
    const cover = song.cover ?? album?.cover;
    const picture = cover && PICTURES[ending(cover)];
    /** A file is read for its tags and then for its content: the second time ends the wait. */
    let kept: Promise<ArrayBuffer> | undefined;
    return [
      {
        // A folder for each, so that they are read one after another and not all at once.
        path: `${place + 1}/${song.title.replaceAll("/", " ")}.${ending(audio)}`,
        type,
        tags: {
          title: song.title,
          artist: song.artists.join(", ") || null,
          album: album?.title ?? null,
          ...(album?.artists.length ? { albumArtist: album.artists.join(", ") } : {}),
          ...(album?.year ? { year: album.year } : {}),
          track: song.track ?? null,
          disc: song.disc ?? null,
        },
        read() {
          const bytes = kept ?? get(audio).then((response) => response.arrayBuffer());
          kept = kept ? undefined : bytes;
          bytes.catch(() => {
            kept = undefined;
          });
          return bytes;
        },
        remote: true,
        release() {
          kept = undefined;
        },
        // Words and pictures are a bonus: whatever is wrong with them, the song is still good.
        ...(lyrics
          ? {
              lyrics: () =>
                get(lyrics)
                  .then((response) => response.text())
                  .then((text) => {
                    parseLrc(text);
                    return text;
                  })
                  .catch(() => undefined),
            }
          : {}),
        ...(cover && picture
          ? {
              cover: () =>
                get(cover)
                  .then((response) => response.arrayBuffer())
                  .then((bytes) => ({ type: picture, bytes: new Uint8Array(bytes) }))
                  .catch(() => undefined),
            }
          : {}),
      },
    ];
  });
}
