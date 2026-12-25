// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { ensureSample } from "../src/apps/music/demo/sample";
import { playlistSongs, smartLists } from "../src/apps/music/lib/collections";
import { coverImage, coverSvg } from "../src/apps/music/lib/cover";
import {
  deleteUnused,
  editAlbum,
  editTrack,
  removeTracks,
  renameArtist,
} from "../src/apps/music/lib/data/catalog";
import { loadHistory } from "../src/apps/music/lib/data/history";
import {
  createDocument,
  type Library,
  loadLibrary,
  type MusicTrack,
  musicRoot,
} from "../src/apps/music/lib/data/library";
import {
  deletePlaylist,
  listPlaylists,
  type MusicPlaylist,
  restorePlaylist,
} from "../src/apps/music/lib/data/playlists";
import {
  Album,
  Artist,
  loadMusic,
  MusicWriteError,
  Store,
  saveMusic,
  Track,
} from "../src/apps/music/lib/model";
import {
  builtInTracks,
  conditionComplete,
  type SavedSmartPlaylist,
  type SmartCondition,
  smartId,
  smartStore,
  smartTracks,
} from "../src/apps/music/lib/smart/saved";
import { facts, playingTime, songs } from "../src/apps/music/lib/words";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://library.test/";
const now = new Date("2026-11-01T12:00:00Z");
async function open() {
  const pod = createDemoPod({ root });
  const webId = `${root}profile#me`;
  await ensureSample({ mode: "demo", fetch: pod.fetch, storageUrl: root, webId }, now);
  const load = () => loadLibrary(pod.fetch, root);
  return { pod, load, library: await load() };
}
const titled = <T extends { title: string }>(items: readonly T[], title: string): T => {
  const found = items.find((item) => item.title === title);
  if (!found) throw new Error(`No ${title}`);
  return found;
};
/** A document of its own beside the sample library. */
async function put(
  pod: ReturnType<typeof createDemoPod>,
  path: string,
  fill: (dataset: Store, url: string) => void,
): Promise<string> {
  const url = `${musicRoot(root)}${path}.ttl`;
  const dataset = new Store();
  fill(dataset, url);
  await createDocument(pod.fetch, root, url, dataset);
  return url;
}
const addSong = (pod: ReturnType<typeof createDemoPod>, name: string, album?: string) =>
  put(pod, `tracks/${name}`, (dataset, url) => {
    const track = new Track(`${url}#it`, dataset).stampType();
    track.title = name;
    track.setAlbum(album);
  });

describe("correcting the library", () => {
  it("moves a renamed song to another artist and album, and off the old album", async () => {
    const { pod, load, library } = await open();
    const song = titled(library.tracks, "Morning Glass");
    const before = library.albums.find((album) => album.id === song.albumId);
    await editTrack(pod.fetch, root, library, song.id, {
      title: "Evening Glass",
      artist: "Somebody New",
      album: "Night Things",
      genre: "Jazz",
    });
    const after = await load();
    const edited = after.tracks.find((track) => track.id === song.id);
    expect(edited).toMatchObject({
      title: "Evening Glass",
      artist: "Somebody New",
      albumTitle: "Night Things",
      genre: "Jazz",
    });
    expect(after.tracks).toHaveLength(40);
    const old = after.albums.find((album) => album.id === before?.id);
    expect(old?.tracks).toHaveLength((before?.tracks.length ?? 0) - 1);
    expect(titled(after.albums, "Night Things").tracks.map((track) => track.id)).toEqual([song.id]);
  });

  it("joins an artist and album that already exist, however they are typed", async () => {
    const { pod, load, library } = await open();
    const song = titled(library.tracks, "Morning Glass");
    const target = library.albums.find((album) => album.id !== song.albumId);
    const artist = target?.tracks[0]?.artist ?? "";
    await editTrack(pod.fetch, root, library, song.id, {
      title: song.title,
      artist: artist.toUpperCase(),
      album: ` ${target?.title.toLowerCase()} `,
      genre: song.genre ?? "",
    });
    const after = await load();
    expect(after.albums).toHaveLength(library.albums.length);
    expect(after.artists).toHaveLength(library.artists.length);
    expect(after.tracks.find((track) => track.id === song.id)?.albumId).toBe(target?.id);
  });

  it("puts a song at its corrected place on the album, and only there", async () => {
    const { pod, load, library } = await open();
    const song = titled(library.tracks, "Morning Glass");
    const same = {
      title: song.title,
      artist: song.artist,
      album: song.albumTitle,
      genre: song.genre ?? "",
    };
    const album = async () => {
      const { albums } = await load();
      const { tracks } = albums.find(({ id }) => id === song.albumId) as (typeof albums)[number];
      return tracks.map(({ title }) => title);
    };
    const [first, second, third, fourth, fifth] = await album();
    expect(first).toBe("Morning Glass");
    await editTrack(pod.fetch, root, library, song.id, { ...same, track: 3, disc: 1 });
    // Two songs with one number go by their titles until the other one is corrected too.
    expect((await album()).slice(0, 1)).toEqual([second]);
    expect((await album()).slice(1, 3).toSorted()).toEqual([first, third].toSorted());
    await editTrack(pod.fetch, root, await load(), song.id, { ...same, track: 1, disc: 2 });
    expect(await album()).toEqual([second, third, fourth, fifth, first]);
    // Other details leave the numbers alone, and an empty field takes them away.
    await editTrack(pod.fetch, root, await load(), song.id, { ...same, genre: "Jazz" });
    expect(titled((await load()).tracks, "Morning Glass")).toMatchObject({
      trackNumber: 1,
      discNumber: 2,
    });
    await editTrack(pod.fetch, root, await load(), song.id, {
      ...same,
      track: undefined,
      disc: undefined,
    });
    const bare = titled((await load()).tracks, "Morning Glass");
    expect([bare.trackNumber, bare.discNumber]).toEqual([undefined, undefined]);
    expect((await album()).at(-1)).toBe(first);
  });

  it("replaces a track number that came in other words", async () => {
    const { pod, load } = await open();
    const url = await put(pod, "tracks/elsewhere", (dataset, url) => {
      const track = new Track(`${url}#it`, dataset).stampType();
      track.title = "Elsewhere";
      track.writeString("https://schema.org/position", "7");
      track.writeString("http://purl.org/ontology/mo/track_number", "7");
    });
    const song = titled((await load()).tracks, "Elsewhere");
    expect(song.trackNumber).toBe(7);
    const details = { title: song.title, artist: song.artist, album: song.albumTitle, genre: "" };
    await editTrack(pod.fetch, root, await load(), song.id, { ...details, track: 2 });
    expect(titled((await load()).tracks, "Elsewhere").trackNumber).toBe(2);
    expect(await (await pod.fetch(url)).text()).not.toMatch(/"7"/u);
  });

  it("keeps the cover when a song's artist is corrected, and can clear its genre", async () => {
    const { pod, load, library } = await open();
    const song = titled(library.tracks, "Morning Glass");
    const cover = `${root}drive/cover.png`;
    const doc = await loadMusic(pod.fetch, song.albumId.split("#")[0] as string);
    new Album(song.albumId, doc.dataset).imageUrl = cover;
    await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
    const details = { title: song.title, artist: song.artist, album: song.albumTitle };
    await editTrack(pod.fetch, root, library, song.id, { ...details, genre: "Jazz" });
    await editTrack(pod.fetch, root, await load(), song.id, {
      ...details,
      artist: "Somebody New",
      genre: " ",
    });
    const after = await load();
    const edited = titled(after.tracks, "Morning Glass");
    expect(edited.genre).toBeUndefined();
    expect(edited.albumId).not.toBe(song.albumId);
    expect(after.albums.find(({ id }) => id === edited.albumId)).toMatchObject({
      title: song.albumTitle,
      artist: "Somebody New",
      imageUrl: cover,
    });
  });

  it("moves a song with no artist or album onto the existing album with no artist", async () => {
    const { pod, load } = await open();
    const albumUrl = await put(pod, "albums/tapes", (dataset, url) => {
      new Album(`${url}#it`, dataset).stampType().title = "Tapes";
    });
    await addSong(pod, "First", `${albumUrl}#it`);
    const loose = `${await addSong(pod, "Loose")}#it`;
    const library = await load();
    const song = library.tracks.find(({ id }) => id === loose) as MusicTrack;
    expect(song).toMatchObject({ artist: "Unknown artist", albumTitle: "Unknown album" });
    await editTrack(pod.fetch, root, library, loose, {
      title: song.title,
      artist: song.artist,
      album: "tapes",
      genre: "",
    });
    const tapes = (await load()).albums.filter(({ title }) => title.toLowerCase() === "tapes");
    expect(tapes).toHaveLength(1);
    expect(tapes[0]?.tracks.map(({ title }) => title).toSorted()).toEqual(["First", "Loose"]);
  });

  it("keeps a song on its compilation when its artist is corrected, and can move one there", async () => {
    const { pod, library: first, load } = await open();
    const [one, two, three] = ["Morning Glass", "Blue Hour", "Lanterns"].map((title) =>
      titled(first.tracks, title),
    ) as [MusicTrack, MusicTrack, MusicTrack];
    const details = (song: MusicTrack) => ({
      title: song.title,
      artist: song.artist,
      album: "Mix",
      genre: "",
    });
    const mix = { albumArtist: "Various Artists" };
    await editTrack(pod.fetch, root, first, one.id, { ...details(one), ...mix });
    // The only album of that name is a compilation, so that is where the song goes.
    await editTrack(pod.fetch, root, await load(), two.id, details(two));
    await editTrack(pod.fetch, root, await load(), three.id, { ...details(three), ...mix });
    await editTrack(pod.fetch, root, await load(), one.id, { ...details(one), artist: "Kito" });
    const { albums, tracks } = await load();
    expect(albums.filter(({ title }) => title === "Mix")).toHaveLength(1);
    expect(titled(albums, "Mix")).toMatchObject({ artist: "Various Artists", compilation: true });
    expect(titled(albums, "Mix").tracks).toHaveLength(3);
    expect(tracks.find(({ id }) => id === one.id)?.artist).toBe("Kito");
  });

  it("joins two albums that are given the same title and artist", async () => {
    const { pod, library, load } = await open();
    const [from, to] = [
      titled(library.albums, "Soft Horizons"),
      titled(library.albums, "Small Hours"),
    ];
    const details = { title: " small hours ", artist: "Mira & the tides", year: undefined };
    expect(await editAlbum(pod.fetch, root, library, from.id, details)).toBe(to.id);
    const after = await load();
    expect(after.albums).toHaveLength(library.albums.length - 1);
    expect(after.tracks).toHaveLength(library.tracks.length);
    expect(titled(after.albums, "Small Hours").tracks).toHaveLength(
      from.tracks.length + to.tracks.length,
    );
    // Nothing that only the joined album knew is lost.
    const fresh = titled(after.albums, "Golden Thread");
    const bare = titled(after.albums, "Night Garden");
    const doc = await loadMusic(pod.fetch, bare.id.split("#")[0] as string);
    const node = new Album(bare.id, doc.dataset);
    node.year = undefined;
    node.imageUrl = undefined;
    const pictured = new Album(fresh.id, (await loadMusic(pod.fetch, doc.url)).dataset);
    pictured.imageUrl = `${root}cover.png`;
    for (const quad of pictured.dataset.match(null, null, null))
      if (quad.object.value.endsWith("cover.png")) (doc.dataset as Store).add(quad);
    await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
    await editAlbum(pod.fetch, root, await load(), fresh.id, {
      title: bare.title,
      artist: bare.artist,
      year: 2026,
    });
    expect(titled((await load()).albums, "Night Garden")).toMatchObject({
      year: 2026,
      imageUrl: `${root}cover.png`,
    });
    // Another artist, new to the library, makes it that artist's album.
    const other = { title: "Small Hours", artist: "Somebody New", year: 1999 };
    expect(await editAlbum(pod.fetch, root, after, to.id, other)).toBe(to.id);
    expect(titled((await load()).albums, "Small Hours")).toMatchObject({
      artist: "Somebody New",
      year: 1999,
    });
  });

  /** Two albums of the same name in documents of their own, with a song each. */
  async function twins() {
    const { pod, load } = await open();
    const album = (name: string, title: string) =>
      put(pod, `albums/${name}`, (dataset, url) => {
        new Album(`${url}#it`, dataset).stampType().title = title;
      }).then((url) => `${url}#it`);
    const from = await album("a", "Tapes A");
    const to = await album("b", "Tapes B");
    const one = await addSong(pod, "one", from);
    await addSong(pod, "two", to);
    const join = (fetch: typeof globalThis.fetch, library: Library) =>
      editAlbum(fetch, root, library, from, {
        title: "Tapes B",
        artist: "Unknown artist",
        year: undefined,
      });
    return { pod, load, join, from, to, one };
  }

  // The old album used to go first, so its songs were left without one when a later save failed.
  it("keeps an album until its songs have moved to the one that it joins", async () => {
    const { pod, load, join, from, to, one } = await twins();
    const writes: string[] = [];
    let busy = true;
    const watched: typeof fetch = async (input, init) => {
      const method = init?.method ?? "GET";
      if (method !== "GET") writes.push(`${method} ${String(input)}`);
      return busy && method === "PUT" && String(input) === one
        ? new Response(null, { status: 503 })
        : pod.fetch(input, init);
    };
    await expect(join(watched, await load())).rejects.toMatchObject({ status: 503 });
    const after = await load();
    expect(after.albums.find(({ id }) => id === from)?.tracks).toHaveLength(1);
    expect(after.albums.find(({ id }) => id === to)?.tracks).toHaveLength(1);
    busy = false;
    writes.length = 0;
    expect(await join(watched, after)).toBe(to);
    expect(writes.at(-1)).toBe(`DELETE ${from.split("#")[0]}`);
    expect((await load()).albums.find(({ id }) => id === to)?.tracks).toHaveLength(2);
  });

  it("takes along a song that another device has added to the album since", async () => {
    const { pod, load, join, from, to } = await twins();
    const shown = await load();
    await addSong(pod, "three", from);
    await join(pod.fetch, shown);
    const joined = (await load()).albums.find(({ id }) => id === to);
    expect(joined?.tracks.map(({ title }) => title).toSorted()).toEqual(["one", "three", "two"]);
  });

  it("joins nothing while a song that may be on the album can't be read", async () => {
    const { pod, load, join, from, one } = await twins();
    const shown = await load();
    const partly: typeof fetch = async (input, init) =>
      String(input) === one ? new Response(null, { status: 500 }) : pod.fetch(input, init);
    await expect(join(partly, shown)).rejects.toThrow(
      "Nothing was changed, because the song “one” couldn’t be read and may be on this album.",
    );
    const none: typeof fetch = async (input, init) =>
      String(input) === musicRoot(root)
        ? new Response(null, { status: 500 })
        : pod.fetch(input, init);
    await expect(join(none, shown)).rejects.toThrow("couldn’t be read, so nothing was changed");
    expect((await load()).albums.find(({ id }) => id === from)?.tracks).toHaveLength(1);
  });

  it("names the playlist, song, album or file that keeps songs from being deleted", async () => {
    const { pod, library } = await open();
    const reason = async (...urls: string[]) => {
      const partly: typeof fetch = async (input, init) =>
        urls.includes(String(input)) ? new Response(null, { status: 500 }) : pod.fetch(input, init);
      const shown = await loadLibrary(pod.fetch, root);
      const ids = new Set([library.tracks[0]?.id as string]);
      return removeTracks(partly, root, ids, shown).then(
        () => "deleted",
        (error: Error) => error.message,
      );
    };
    const playlist = library.models.playlists[0];
    const list = playlist?.value.split("#")[0] as string;
    expect(await reason(list)).toContain(`because the playlist “${playlist?.title}” couldn’t`);
    const song = `${await addSong(pod, "Loose")}`;
    expect(await reason(song)).toContain("because the song “Loose” couldn’t");
    const album = await put(pod, "albums/tapes", (dataset, url) => {
      new Album(`${url}#it`, dataset).stampType().title = "Tapes";
    });
    expect(await reason(list, album)).toMatch(/the album “Tapes”|the playlist/u);
    const folders = ["albums/", "artists/", "playlists/"].map(
      (name) => `${musicRoot(root)}${name}`,
    );
    expect(await reason(...folders)).toContain(
      "the folder music/albums, the folder music/artists and 1 more couldn’t",
    );
    const songs = library.tracks[0]?.id.split("#")[0] as string;
    expect(await reason(songs)).toMatch(/the details of \d+ songs \(music\//u);
  });

  it("renames an album without touching its year", async () => {
    const { pod, load, library } = await open();
    const { id, year } = titled(library.albums, "Soft Horizons");
    expect(year).toBeTypeOf("number");
    await editAlbum(pod.fetch, root, library, id, {
      title: "Softer Horizons",
      artist: "Mira & the Tides",
      year,
    });
    expect((await load()).albums.find((album) => album.id === id)).toMatchObject({
      title: "Softer Horizons",
      year,
    });
  });

  it("gives an album a new cover, and keeps no file that nothing uses", async () => {
    const { pod, load, library } = await open();
    const { id, title, artist, year } = titled(library.albums, "Soft Horizons");
    const picture = (text: string) => new Blob([text], { type: "image/jpeg" });
    const change = (cover: Blob, fetch = pod.fetch) =>
      load().then((now) => editAlbum(fetch, root, now, id, { title, artist, year, cover }));
    const image = async () => titled((await load()).albums, title).imageUrl as string;
    const covers = async () =>
      ((await (await pod.fetch(`${musicRoot(root)}files/`)).text()).match(/-cover\.jpg/gu) ?? [])
        .length;
    const none = await covers();
    await change(picture("one"));
    const first = await image();
    expect(await (await pod.fetch(first)).text()).toBe("one");
    await change(picture("two"));
    expect(await (await pod.fetch(await image())).text()).toBe("two");
    expect((await pod.fetch(first)).status).toBe(404);
    const used = await covers();
    // The album can't be saved: it keeps its cover, and the new picture does not stay behind.
    const refusing: typeof fetch = async (input, init) =>
      init?.method === "PUT" && String(input).endsWith(".ttl")
        ? new Response(null, { status: 412 })
        : pod.fetch(input, init);
    await expect(change(picture("three"), refusing)).rejects.toThrow();
    expect(await (await pod.fetch(await image())).text()).toBe("two");
    expect(await covers()).toBe(used);
    expect(used).toBeGreaterThan(none);
  });

  it("renames an album and an artist, and sets or clears the year", async () => {
    const { pod, load, library } = await open();
    const album = titled(library.albums, "Soft Horizons");
    const artist = library.artists[0];
    await editAlbum(pod.fetch, root, library, album.id, {
      title: "Softer Horizons",
      artist: album.artist,
      year: 1999,
    });
    await renameArtist(pod.fetch, root, artist?.id ?? "", "The Renamed");
    let after = await load();
    expect(titled(after.albums, "Softer Horizons").year).toBe(1999);
    expect(after.artists.find(({ id }) => id === artist?.id)?.name).toBe("The Renamed");
    await editAlbum(pod.fetch, root, after, album.id, {
      title: "Softer Horizons",
      artist: "The Renamed",
      year: undefined,
    });
    after = await load();
    expect(titled(after.albums, "Softer Horizons").year).toBeUndefined();
  });

  it("removes an album with its songs, files and places in playlists, and nothing else", async () => {
    const { pod, load, library } = await open();
    const album = titled(library.albums, "Soft Horizons");
    const ids = new Set(album.tracks.map((track) => track.id));
    const files = library.tracks
      .filter((track) => ids.has(track.id))
      .map((track) => track.contentUrl ?? "");
    const status = async (url: string) => (await pod.fetch(url, { method: "HEAD" })).status;
    expect(await status(files[0] ?? "")).toBe(200);
    const removed = await removeTracks(pod.fetch, root, ids);
    // Until it is final, their files are still there.
    for (const url of files) expect(await status(url)).toBe(200);
    expect(removed.files).toEqual(expect.arrayContaining(files));
    expect(await deleteUnused(pod.fetch, root, removed.files)).toEqual([]);
    const after = await load();
    expect(after.tracks).toHaveLength(40 - ids.size);
    expect(after.albums.some(({ id }) => id === album.id)).toBe(false);
    for (const list of listPlaylists(after))
      for (const id of list.tracks) expect(ids.has(id)).toBe(false);
    for (const url of files) expect(await status(url)).toBe(404);
    expect(await status(after.tracks[0]?.contentUrl ?? "")).toBe(200);
  });

  it("keeps an audio file that lives outside Music's own folder", async () => {
    const { pod, library } = await open();
    const drive = `${root}drive/song.mp3`;
    await pod.fetch(drive, { method: "PUT", body: "x", headers: { "Content-Type": "audio/mpeg" } });
    const song = titled(library.tracks, "Morning Glass");
    const deleted: string[] = [];
    const watched: typeof fetch = (input, init) => {
      if (init?.method === "DELETE") deleted.push(String(input));
      return pod.fetch(input, init);
    };
    const doc = await loadMusic(pod.fetch, song.id.split("#")[0] as string);
    new Track(song.id, doc.dataset).contentUrl = drive;
    await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
    const { files } = await removeTracks(watched, root, new Set([song.id]));
    await deleteUnused(watched, root, [...files, drive]);
    expect(deleted).not.toContain(drive);
    expect((await pod.fetch(drive)).status).toBe(200);
  });

  it("removes a song's own document, and an artist left with nothing", async () => {
    const { pod, load } = await open();
    const url = await put(pod, "tracks/only", (dataset, url) => {
      new Artist(`${url}#artist`, dataset).stampType().title = "One Song Only";
      const album = new Album(`${url}#album`, dataset).stampType();
      album.title = "Only Album";
      album.setArtist(`${url}#artist`);
      const track = new Track(`${url}#it`, dataset).stampType();
      track.title = "Only";
      track.setArtist(`${url}#artist`);
      track.setAlbum(`${url}#album`);
    });
    expect((await load()).artists.some(({ name }) => name === "One Song Only")).toBe(true);
    await removeTracks(pod.fetch, root, new Set([`${url}#it`]));
    expect((await pod.fetch(url)).status).toBe(404);
    const after = await load();
    expect(after.artists.some(({ name }) => name === "One Song Only")).toBe(false);
    expect(after.albums.some(({ title }) => title === "Only Album")).toBe(false);
    expect(after.tracks).toHaveLength(40);
  });

  it("does not delete a document that changed after it was read, and accepts one already gone", async () => {
    const { pod, load } = await open();
    const url = await addSong(pod, "Raced");
    const ids = new Set([`${url}#it`]);
    let race = async () => {
      const doc = await loadMusic(pod.fetch, url);
      const other = new Track(`${url}#other`, doc.dataset).stampType();
      other.title = "Added meanwhile";
      await saveMusic(pod.fetch, root, url, doc.dataset, { ifMatch: doc.etag as string });
    };
    const racing: typeof fetch = async (input, init) => {
      if (init?.method === "DELETE" && String(input) === url) await race();
      return pod.fetch(input, init);
    };
    await expect(removeTracks(racing, root, ids)).rejects.toMatchObject({ status: 412 });
    expect((await load()).tracks.map(({ title }) => title)).toEqual(
      expect.arrayContaining(["Raced", "Added meanwhile"]),
    );
    await pod.fetch(url, { method: "DELETE" });
    await addSong(pod, "Raced");
    race = async () => void (await pod.fetch(url, { method: "DELETE" }));
    const gone: typeof fetch = async (input, init) => {
      const response = await racing(input, init);
      return init?.method === "DELETE" && String(input) === url
        ? new Response(null, { status: 404 })
        : response;
    };
    await removeTracks(gone, root, ids);
    expect((await load()).tracks).toHaveLength(40);
  });

  it("takes a removed song off the track list of an album that keeps others", async () => {
    const { pod, load } = await open();
    const ids = await Promise.all(
      ["Stays", "Goes"].map(async (name) => `${await addSong(pod, name)}#it`),
    );
    const albumUrl = await put(pod, "albums/listed", (dataset, url) => {
      const album = new Album(`${url}#it`, dataset).stampType();
      album.title = "Listed";
      for (const id of ids) album.addTrack(id);
    });
    await removeTracks(pod.fetch, root, new Set([ids[1] as string]));
    const { dataset } = await loadMusic(pod.fetch, albumUrl);
    expect(new Album(`${albumUrl}#it`, dataset).tracks).toEqual([ids[0]]);
    expect(titled((await load()).albums, "Listed").tracks.map(({ title }) => title)).toEqual([
      "Stays",
    ]);
  });

  it("keeps the files of removed songs when it cannot check that nothing else uses them", async () => {
    const { pod, load, library } = await open();
    const song = titled(library.tracks, "Morning Glass");
    let saved = false;
    const deleted: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") deleted.push(url);
      if (init?.method === "PUT") saved = true;
      else if (saved && url === musicRoot(root)) return new Response(null, { status: 503 });
      return pod.fetch(input, init);
    };
    const { files } = await removeTracks(fetch, root, new Set([song.id]));
    expect(await deleteUnused(fetch, root, files)).toEqual(files);
    expect(saved).toBe(true);
    expect((await load()).tracks.some(({ id }) => id === song.id)).toBe(false);
    expect(deleted).toEqual([]);
    expect((await pod.fetch(song.contentUrl ?? "", { method: "HEAD" })).status).toBe(200);
  });

  it.each([
    ["the album list fails", "albums/catalog.ttl", 500],
    ["Music's folder is refused", "", 403],
    ["the connection drops", "playlists/", undefined],
  ])("deletes nothing when %s", async (_, path, status) => {
    const { pod, library } = await open();
    const album = titled(library.albums, "Soft Horizons");
    const writes: string[] = [];
    const partly: typeof fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (init?.method && !["GET", "HEAD"].includes(init.method)) writes.push(url);
      if (url !== `${musicRoot(root)}${path}`) return pod.fetch(input, init);
      if (status === undefined) throw new TypeError("Failed to fetch");
      return new Response(null, { status });
    };
    await expect(
      removeTracks(partly, root, new Set(album.tracks.map((track) => track.id))),
    ).rejects.toThrow(/nothing was deleted/iu);
    expect(writes).toEqual([]);
  });

  it("keeps an album and a file that another device has just begun to use", async () => {
    const { pod, load, library } = await open();
    const album = titled(library.albums, "Soft Horizons");
    const [shared, ...rest] = album.tracks.map(
      (track) => library.tracks.find(({ id }) => id === track.id) as MusicTrack,
    );
    // Not in the library that is on screen.
    const url = `${musicRoot(root)}tracks/new.ttl`;
    const dataset = new Store();
    const added = new Track(`${url}#it`, dataset).stampType();
    added.title = "Just added";
    added.setAlbum(album.id);
    added.contentUrl = shared?.contentUrl;
    await createDocument(pod.fetch, root, url, dataset);
    const { files } = await removeTracks(
      pod.fetch,
      root,
      new Set(album.tracks.map((track) => track.id)),
    );
    await deleteUnused(pod.fetch, root, files);
    const status = async (url = "") => (await pod.fetch(url, { method: "HEAD" })).status;
    expect(await status(shared?.contentUrl)).toBe(200);
    expect(await status(rest[0]?.contentUrl)).toBe(404);
    expect(titled((await load()).albums, "Soft Horizons").tracks).toHaveLength(1);
  });

  it("puts a deleted playlist back as it was", async () => {
    const { pod, load, library } = await open();
    const before = listPlaylists(library);
    const list = before.find(({ name }) => name === "Ghent weekend") as MusicPlaylist;
    const deleted = await deletePlaylist(pod.fetch, root, list);
    expect((await pod.fetch(list.id.split("#")[0] as string)).status).toBe(404);
    const back = await restorePlaylist(pod.fetch, root, deleted);
    const after = listPlaylists(await load()).find(({ id }) => id === list.id);
    expect(after).toEqual({ ...list, etag: back.etag });
    // Never over a newer one at the same address.
    await restorePlaylist(pod.fetch, root, deleted);
    expect(listPlaylists(await load())).toHaveLength(before.length);
  });

  it("restores a playlist only when it knows what is at its address", async () => {
    const { pod, load, library } = await open();
    const list = listPlaylists(library).find(({ name }) => name === "Ghent weekend");
    const deleted = await deletePlaylist(pod.fetch, root, list as MusicPlaylist);
    const writes: string[] = [];
    const answering =
      (status: number): typeof fetch =>
      async (input, init) => {
        if (init?.method === "PUT") writes.push(String(input));
        else return new Response(null, { status });
        return pod.fetch(input, init);
      };
    await expect(restorePlaylist(answering(503), root, deleted)).rejects.toMatchObject({
      status: 503,
    });
    expect(writes).toEqual([]);
    // Some servers say "gone" instead of "not found" for what was deleted.
    await restorePlaylist(answering(410), root, deleted);
    expect(listPlaylists(await load()).find(({ id }) => id === list?.id)?.tracks).toEqual(
      list?.tracks,
    );
  });

  it("does not read any song while opening the library", async () => {
    const { pod } = await open();
    const read: string[] = [];
    await loadLibrary((input, init) => {
      read.push(String(input instanceof Request ? input.url : input));
      return pod.fetch(input, init);
    }, root);
    expect(read.length).toBeGreaterThan(0);
    expect(read.filter((url) => url.startsWith(`${musicRoot(root)}files/`))).toEqual([]);
  });
});

describe("smart playlists", () => {
  const list = (
    conditions: SmartCondition[],
    more: Partial<SavedSmartPlaylist> = {},
  ): SavedSmartPlaylist => ({
    id: "one",
    name: "One",
    match: "all",
    conditions,
    order: "title",
    ...more,
  });

  it("fill themselves from the library and what was played", async () => {
    const { pod, library } = await open();
    const history = await loadHistory(pod.fetch, root, now, 14);
    const pick = (condition: SmartCondition) =>
      smartTracks(library, history, list([condition]), now.getTime());
    const liked = pick({ field: "liked", test: "yes", value: "" });
    expect(liked).toHaveLength(8);
    expect(liked.every((track) => track.loved)).toBe(true);
    expect(pick({ field: "liked", test: "no", value: "" })).toHaveLength(32);
    const horizons = titled(library.albums, "Soft Horizons").tracks.length;
    expect(pick({ field: "album", test: "is", value: " soft HORIZONS " })).toHaveLength(horizons);
    expect(pick({ field: "album", test: "not", value: "soft horizons" })).toHaveLength(
      40 - horizons,
    );
    for (const track of pick({ field: "year", test: "more", value: "2021" }))
      expect(library.albums.find((album) => album.id === track.albumId)?.year).toBeGreaterThan(
        2021,
      );
    const yearOf = (track: MusicTrack) =>
      library.albums.find((album) => album.id === track.albumId)?.year ?? 0;
    const released = (test: string) => pick({ field: "year", test, value: "2022" });
    const [less, is, more] = ["less", "is", "more"].map(released) as MusicTrack[][];
    expect(less?.length).toBeGreaterThan(0);
    expect(less?.every((track) => yearOf(track) < 2022)).toBe(true);
    expect(is?.length).toBeGreaterThan(0);
    expect(is?.every((track) => yearOf(track) === 2022)).toBe(true);
    expect((less?.length ?? 0) + (is?.length ?? 0) + (more?.length ?? 0)).toBe(40);
    const recent = pick({ field: "played", test: "within", value: "7" });
    const older = pick({ field: "played", test: "before", value: "7" });
    expect(recent.length).toBeGreaterThan(0);
    expect(recent.length + older.length).toBe(40);
  });

  it("join conditions with all or any, then order and shorten", async () => {
    const { library } = await open();
    const conditions: SmartCondition[] = [
      { field: "liked", test: "yes", value: "" },
      { field: "album", test: "contains", value: "soft" },
    ];
    const all = smartTracks(library, [], list(conditions));
    const any = smartTracks(library, [], list(conditions, { match: "any" }));
    expect(any.length).toBeGreaterThan(all.length);
    expect(any.map((track) => track.title)).toEqual(any.map((track) => track.title).toSorted());
    expect(smartTracks(library, [], list(conditions, { match: "any", limit: 2 }))).toHaveLength(2);
  });

  it("include ready-made ones", async () => {
    const { pod, library } = await open();
    const history = await loadHistory(pod.fetch, root, now, 14);
    const plays = (id: string) => history.filter((play) => play.trackIri === id).length;
    const counts = builtInTracks("most-played", library, history).map((track) => plays(track.id));
    expect(counts.length).toBeGreaterThan(0);
    expect(counts).toEqual(counts.toSorted((a, b) => b - a));
    expect(counts.at(-1)).toBeGreaterThan(0);
    expect(builtInTracks("most-played", library, [])).toEqual([]);
    expect(builtInTracks("recently-added", library, [])).toHaveLength(40);
  });

  it("need a usable value in every condition", () => {
    const complete = (field: SmartCondition["field"], test: string, value: string) =>
      conditionComplete({ field, test, value });
    expect(complete("artist", "is", " ")).toBe(false);
    expect(complete("artist", "more", "x")).toBe(false);
    expect(complete("plays", "more", "0")).toBe(true);
    expect(complete("year", "is", "0")).toBe(false);
    expect(complete("year", "is", "19x9")).toBe(false);
    expect(complete("liked", "yes", "")).toBe(true);
    expect(complete("constructor" as "artist", "is", "x")).toBe(false);
  });

  it("are saved in the pod, never over someone else's change", async () => {
    const { pod } = await open();
    const store = smartStore(pod.fetch, root);
    const empty = await store.load();
    expect(empty).toEqual({ playlists: [], etag: null });
    const mine = list([{ field: "liked", test: "yes", value: "" }], { limit: 25 });
    const saved = await store.save(empty, [mine]);
    expect(await store.load()).toEqual(saved);
    await store.save(saved, []);
    await expect(store.save(saved, [mine])).rejects.toBeInstanceOf(MusicWriteError);
    await expect(store.save(empty, [mine])).rejects.toBeInstanceOf(MusicWriteError);
  });

  it("keep what they do not understand in the file, and leave a newer file alone", async () => {
    const { pod } = await open();
    const url = `${musicRoot(root)}smart-playlists.json`;
    const good = list([{ field: "liked", test: "yes", value: "" }], { limit: 25 });
    const later = { ...good, id: "later", order: "mood" };
    const put = (body: unknown) =>
      pod.fetch(url, {
        method: "PUT",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      });
    const saved = async () => (await pod.fetch(url)).json();
    const store = smartStore(pod.fetch, root);
    await put({ version: 1, theme: "x", playlists: [later, { ...good, colour: "red" }, null] });
    const { limit: _, ...unlimited } = good;
    const next = await store.save(await store.load(), [unlimited, { ...good, id: "two" }]);
    const entries = [later, { ...unlimited, colour: "red" }, null];
    expect(await saved()).toEqual({
      version: 1,
      theme: "x",
      playlists: [...entries, { ...good, id: "two" }],
    });
    await store.save(next, []);
    expect((await saved()).playlists).toEqual([later, null]);

    await put({ version: 2, playlists: [good] });
    const newer = await store.load();
    expect(newer.playlists).toEqual([good]);
    await expect(store.save(newer, [])).rejects.toThrow("newer version");
    expect((await saved()).playlists).toEqual([good]);
  });

  it("skip entries they do not understand", async () => {
    const good = list([{ field: "liked", test: "yes", value: "" }]);
    const either = { ...good, id: "either", match: "any" };
    const body = {
      version: 1,
      playlists: [
        good,
        null,
        either,
        { ...good, order: "toString" },
        { ...good, match: "none" },
        { ...good, conditions: "liked" },
        { id: 1 },
      ],
    };
    const fetch = vi.fn(
      async () => new Response(JSON.stringify(body), { headers: { ETag: '"a"' } }),
    ) as unknown as typeof globalThis.fetch;
    expect((await smartStore(fetch, root).load()).playlists).toEqual([good, either]);
  });

  it("report a file they cannot read instead of showing it as empty", async () => {
    const { pod } = await open();
    const url = `${musicRoot(root)}smart-playlists.json`;
    for (const body of ["null", "[]", '{"version":1,"playlists":{}}']) {
      await pod.fetch(url, {
        method: "PUT",
        body,
        headers: { "Content-Type": "application/json" },
      });
      await expect(smartStore(pod.fetch, root).load(), body).rejects.toThrow("Unreadable");
    }
  });
});

describe("drawn covers", () => {
  const ids = Array.from({ length: 200 }, (_, index) => `https://library.test/albums/${index}`);
  it("never change for an album and rarely repeat", () => {
    expect(coverSvg(ids[0] ?? "")).toBe(coverSvg(ids[0] ?? ""));
    expect(new Set(ids.map(coverSvg)).size).toBeGreaterThan(190);
  });
  it("are whole pictures that need no request and leak nothing about the album", () => {
    for (const id of ids) {
      const svg = coverSvg(id);
      expect(svg).not.toMatch(/NaN|undefined|library\.test/u);
      expect(coverImage(id)).toMatch(/^data:image\/svg\+xml,%3Csvg/u);
    }
  });
});

describe("words", () => {
  it("say lengths the way people do", () => {
    expect([playingTime(undefined), playingTime(0), playingTime(20)]).toEqual([
      undefined,
      undefined,
      "1 min",
    ]);
    expect([playingTime(3_540), playingTime(3_600), playingTime(7_500)]).toEqual([
      "59 min",
      "1 hr",
      "2 hr 5 min",
    ]);
    expect(facts("2022", songs(1), undefined, songs(1_200))).toBe("2022 · 1 song · 1,200 songs");
  });
});

describe("the lists that fill themselves", () => {
  it("has one for the songs on this device, once there are any, beside those of the person", async () => {
    const { library } = await open();
    const [first, second] = library.tracks as [MusicTrack, MusicTrack];
    const linked = { ...second, contentUrl: undefined };
    const snapshot = {
      library: { ...library, tracks: [first, linked] },
      history: [],
      playlists: [],
      preferences: { value: { artwork: "none" as const }, etag: null },
    };
    const names = (more: object) =>
      smartLists({ ...snapshot, ...more }, root).map(({ name }) => name);
    const plain = names({});
    expect(names({ downloaded: new Map() })).toEqual(plain);
    const saved: SavedSmartPlaylist = {
      id: "mine",
      name: "Mine",
      match: "all",
      conditions: [{ field: "liked", test: "no", value: "" }],
      order: "title",
    };
    const downloaded = new Map([[first.contentUrl as string, 5]]);
    const all = smartLists(
      { ...snapshot, downloaded, smart: { playlists: [saved], etag: null } },
      root,
    );
    expect(all.map(({ name }) => name)).toEqual([...plain, "Downloaded", "Mine"]);
    expect(all.at(-2)?.tracks).toEqual([first]);
    expect(all.at(-1)).toMatchObject({ saved, id: smartId(root, "mine") });
    // Smart playlists that can't be read, or were never made, leave the others.
    expect(names({ smart: undefined })).toEqual(plain);
    expect(playlistSongs(snapshot, [linked.id, "gone", first.id])).toEqual([linked, first]);
  });
});
