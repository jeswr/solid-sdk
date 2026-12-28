// AUTHORED-BY Claude Opus 5.6
import {
  createDocument,
  loadLibrary,
  musicRoot,
  provision,
} from "../src/apps/music/lib/data/library";
import { createPlaylist } from "../src/apps/music/lib/data/playlists";
import { Album, Artist, Store, Track } from "../src/apps/music/lib/model";
import { sharedFolder } from "../src/apps/music/lib/shared/address";
import { openFolder } from "../src/apps/music/lib/shared/folder";
import { sharingStore } from "../src/apps/music/lib/shared/links";
import { filesOf } from "../src/apps/music/lib/shared/list";
import { reconcile } from "../src/apps/music/lib/shared/reconcile";
import { prepareSharing, startSharing } from "../src/apps/music/lib/shared/sharing";
import { createDemoPod } from "../src/lib/demo-pod/pod";

export const storage = "https://owner.test/";
export const base = musicRoot(storage);
export const owner = { webId: `${storage}profile#me`, mode: "demo" as const };
export const owned = `${base}tracks/owned.ttl`;
export const songId = (n: number) => `${owned}#song-${n}`;
export const albumId = `${owned}#album-sky`;
export const audioOf = (n: number) => `${base}files/private-name-${n}.mp3`;

/** A library with one album of `count` songs, each with its own file; the first has lyrics. */
export async function library(count = 4) {
  const pod = createDemoPod({ root: storage });
  const http = pod.fetch;
  await provision(http, storage, owner);
  const put = (url: string, body: string, type: string) =>
    http(url, { method: "PUT", headers: { "content-type": type }, body });
  const dataset = new Store();
  const artist = new Artist(`${owned}#artist-mira`, dataset).stampType();
  artist.title = "Mira Example";
  const guest = new Artist(`${owned}#artist-guest`, dataset).stampType();
  guest.title = "The Guests";
  const album = new Album(albumId, dataset).stampType();
  album.title = "Fictional Skies";
  album.setArtist(artist.value);
  album.year = 2024;
  album.imageUrl = `${base}files/cover.jpg`;
  await put(`${base}files/cover.jpg`, "cover", "image/jpeg");
  await put(`${base}files/one.lrc`, "[00:00.00]Paper moon", "text/plain");
  for (let n = 1; n <= count; n++) {
    await put(audioOf(n), `sound ${n}`, "audio/mpeg");
    const track = new Track(songId(n), dataset).stampType();
    track.title = `Song ${n}`;
    track.setArtist(artist.value);
    track.setAlbum(albumId);
    track.contentUrl = audioOf(n);
    track.durationSeconds = 60 + n;
    track.genre = "Secret genre";
    track.loved = true;
    track.sourceUrl = `https://source.example/${n}`;
    track.writeString("https://schema.org/trackNumber", String(count + 1 - n));
    if (n === 1) track.lyricsUrl = `${base}files/one.lrc`;
  }
  await createDocument(http, storage, owned, dataset);
  const playlist = await createPlaylist(http, storage, "mine", "Evening", "For later", [
    songId(2),
    songId(1),
    songId(2),
    songId(3),
  ]);
  const links = sharingStore(http, storage);
  return { pod, http, links, playlist, put };
}
export type Fixture = Awaited<ReturnType<typeof library>>;

export async function share({ http, links }: Pick<Fixture, "http" | "links">, id: string) {
  const folder = await prepareSharing(id, { fetch: http, storage, owner, links });
  await startSharing(id, links);
  return folder;
}
export const run = (
  fetch: typeof globalThis.fetch,
  id: string,
  more: Partial<Parameters<typeof reconcile>[1]> = {},
) => reconcile(id, { fetch, storage, links: sharingStore(fetch, storage), ...more });

/** What someone with access would find, and whether every file named is there to read. */
export async function found(http: typeof globalThis.fetch, folder: string) {
  const { list } = await openFolder(http, folder).description();
  const files = await openFolder(http, folder).files();
  const named = [...filesOf(list)];
  return {
    list,
    titles: list?.order.map((key) => list.songs.find((song) => song.key === key)?.title),
    playable: list?.songs.filter((song) => song.audio).length ?? 0,
    broken: named.filter((name) => !files?.has(name)),
    extra: [...(files?.keys() ?? [])].filter((name) => !named.includes(name)),
  };
}
export const folderOf = async ({ links }: Pick<Fixture, "links">, id: string) =>
  sharedFolder(storage, (await links.load()).lists[id]?.folder as string);
export const libraryOf = (http: typeof globalThis.fetch) => loadLibrary(http, storage);
export const inside = (http: typeof globalThis.fetch, url: string) =>
  openFolder(http, url).members();
