// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { ensureSample } from "../src/apps/music/demo/sample";
import { coverImage, coverSvg } from "../src/apps/music/lib/cover";
import {
  editAlbum,
  editTrack,
  removeTracks,
  renameArtist,
} from "../src/apps/music/lib/data/catalog";
import { loadHistory } from "../src/apps/music/lib/data/history";
import { loadLibrary, musicRoot } from "../src/apps/music/lib/data/library";
import { listPlaylists } from "../src/apps/music/lib/data/playlists";
import { MusicWriteError } from "../src/apps/music/lib/model";
import {
  builtInTracks,
  conditionComplete,
  type SavedSmartPlaylist,
  type SmartCondition,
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

  it("renames an album and an artist, and sets or clears the year", async () => {
    const { pod, load, library } = await open();
    const album = titled(library.albums, "Soft Horizons");
    const artist = library.artists[0];
    await editAlbum(pod.fetch, root, album.id, { title: "Softer Horizons", year: 1999 });
    await renameArtist(pod.fetch, root, artist?.id ?? "", "The Renamed");
    let after = await load();
    expect(titled(after.albums, "Softer Horizons").year).toBe(1999);
    expect(after.artists.find(({ id }) => id === artist?.id)?.name).toBe("The Renamed");
    await editAlbum(pod.fetch, root, album.id, { title: "Softer Horizons", year: undefined });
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
    await removeTracks(pod.fetch, root, library, ids);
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
    const model = library.models.tracks.find((track) => track.value === song.id);
    if (model) model.contentUrl = drive;
    await removeTracks(watched, root, library, new Set([song.id]));
    expect(deleted).not.toContain(drive);
    expect((await pod.fetch(drive)).status).toBe(200);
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

  it("skip entries they do not understand", async () => {
    const good = list([{ field: "liked", test: "yes", value: "" }]);
    const body = { version: 1, playlists: [good, null, { ...good, order: "toString" }, { id: 1 }] };
    const fetch = vi.fn(
      async () => new Response(JSON.stringify(body), { headers: { ETag: '"a"' } }),
    ) as unknown as typeof globalThis.fetch;
    expect((await smartStore(fetch, root).load()).playlists).toEqual([good]);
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
