// AUTHORED-BY Codex GPT-6
import { afterEach, expect, it, vi } from "vitest";
import { deleteUnused, editAlbum, removeTracks, restoreTracks } from "../src/apps/music/lib/data/catalog";
import {
  createDocument,
  loadLibrary,
  musicRoot,
  provision,
  requireEtag,
} from "../src/apps/music/lib/data/library";
import {
  createPlaylist,
  deletePlaylist,
  editPlaylist,
  listPlaylists,
  restorePlaylist,
} from "../src/apps/music/lib/data/playlists";
import { preferencesStore } from "../src/apps/music/lib/data/preferences";
import { Album, Artist, Playlist, Store, Track } from "../src/apps/music/lib/model";
import { S } from "../src/apps/music/lib/model/vocab";
import { type SavedSmartPlaylist, smartStore } from "../src/apps/music/lib/smart/saved";
import { readItem, type TrashItem, unpack } from "../src/apps/music/state/trash/item";
import { KEEP_MS, musicTrash, trashProblem } from "../src/apps/music/state/trash/storage";
import { createDemoPod, type DemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const root = "https://music.test/person/";
const webId = `${root}profile/card#me`;
const music = musicRoot(root);
const folder = `${music}trash/`;
const albumUrl = `${music}albums/record.ttl`;
const trackUrl = `${music}tracks/one.ttl`;
const id = `${trackUrl}#it`;
const audio = `${music}files/song.mp3`;
const lyrics = `${music}files/words.lrc`;
const art = `${music}files/blue-cover.jpg`;
const listUrl = `${music}playlists/mix.ttl`;
const smartUrl = `${music}smart-playlists.json`;
const drive = `${root}drive/a.mp3`;
const smart: SavedSmartPlaylist = {
  id: "number-one",
  name: "Favourites",
  match: "all",
  conditions: [{ field: "liked", test: "yes", value: "" }],
  order: "artist",
};
type Http = typeof globalThis.fetch;
type Need = (urls: readonly string[]) => Promise<void>;
const session = (fetch: Http): PodSession => ({
  mode: "demo",
  webId,
  storageUrl: root,
  displayName: "Listener",
  fetch,
  subscribe: () => () => {},
  reset: async () => {},
});
const trash = (fetch: Http, need: Need = async () => {}) => musicTrash(session(fetch), need);
const urlOf = (input: Parameters<Http>[0]) =>
  input instanceof Request ? input.url : String(input);
const status = (status: number) => new Response(null, { status });
const write = async (pod: DemoPod, url: string, body: string, type = "application/json") => {
  expect(
    (await pod.fetch(url, { method: "PUT", body, headers: { "content-type": type } })).ok,
  ).toBe(true);
};
const contents = async (pod: DemoPod, url: string) => (await pod.fetch(url)).text();
const inTrash = (pod: DemoPod) =>
  pod
    .snapshot()
    .resources.map(([url]) => url)
    .filter((url) => url.startsWith(folder));
const copyName = (item: TrashItem) => `${folder + item.id}.json`;
async function library() {
  const pod = createDemoPod({ root });
  await provision(pod.fetch, root, session(pod.fetch));
  const record = new Store();
  const album = new Album(`${albumUrl}#record`, record).stampType();
  album.title = "Blue";
  album.imageUrl = art;
  album.addTrack(id);
  await createDocument(pod.fetch, root, albumUrl, record);
  const dataset = new Store();
  const track = new Track(id, dataset).stampType();
  track.title = "A song";
  track.contentUrl = audio;
  track.lyricsUrl = lyrics;
  track.setAlbum(album.value);
  await createDocument(pod.fetch, root, trackUrl, dataset);
  await write(pod, audio, "the music", "audio/mpeg");
  await write(pod, lyrics, "[00:01]the words", "text/plain;charset=utf-8");
  await write(pod, art, "the artwork", "image/jpeg");
  await write(pod, drive, "an unrelated file", "audio/mpeg");
  await createPlaylist(pod.fetch, root, "mix", "My mix", "Two copies", [id, id]);
  return pod;
}
async function take(fetch: Http, needed?: Need) {
  const store = trash(fetch, needed);
  let saved: Awaited<ReturnType<typeof store.save>> | undefined;
  const removed = await removeTracks(fetch, root, new Set([id]), undefined, async (data) => {
    saved = await store.save({ kind: "songs", name: "A song", count: 1, data });
  });
  if (!saved) throw new Error("No copy made");
  return { ...saved, removed };
}
async function afterUndo() {
  const pod = await library();
  const { item, removed, versions } = await take(pod.fetch);
  expect(await deleteUnused(pod.fetch, root, removed.files, versions)).toEqual([]);
  return { pod, item };
}
async function whole(pod: DemoPod) {
  const library = await loadLibrary(pod.fetch, root);
  expect(library.tracks.map((song) => song.title)).toEqual(["A song"]);
  expect(library.albums.map((record) => record.title)).toEqual(["Blue"]);
  expect(listPlaylists(library).map((p) => p.tracks)).toEqual([[id, id]]);
  expect(await contents(pod, audio)).toBe("the music");
  expect(await contents(pod, art)).toBe("the artwork");
  expect(await contents(pod, lyrics)).toBe("[00:01]the words");
  expect(await contents(pod, drive)).toBe("an unrelated file");
}
afterEach(() => vi.restoreAllMocks());

it.each([
  "playlist",
  "artist",
  "album",
  "second value",
  "list entry",
])("protects files used by a %s even if the library card doesn't show the reference", async (source) => {
  const pod = await library();
  const { versions } = await take(pod.fetch);
  const doc = `${music}tracks/more.ttl`;
  const data = new Store();
  const key = `${doc}#other`;
  if (source === "playlist") new Playlist(key, data).stampType().imageUrl = art;
  if (source === "artist") new Artist(key, data).stampType().imageUrl = art;
  if (source === "album")
    new Album(key, data).stampType().imageUrl = `${art.replace("blue", "%62lue")}#picture`;
  if (source === "list entry") new Playlist(key, data).stampType().setTracks([art]);
  if (source === "second value") {
    const track = new Track(key, data).stampType();
    track.imageUrl = drive;
    track.writeString(`${S}thumbnailUrl`, `${art}?size=small`);
  }
  await createDocument(pod.fetch, root, doc, data);
  const kept = vi.fn();
  expect(await deleteUnused(pod.fetch, root, [art], versions, kept)).toEqual([]);
  expect(pod.has(art)).toBe(true);
  expect(kept).toHaveBeenCalledWith(art);
});

it("still checks other references when a URL contains an invalid escape", async () => {
  const pod = await library();
  const { versions } = await take(pod.fetch);
  const doc = `${music}tracks/odd.ttl`;
  const data = new Store();
  const track = new Track(`${doc}#song`, data).stampType();
  track.writeString(`${S}url`, `${music}files/50%off.jpg`);
  track.imageUrl = art;
  await createDocument(pod.fetch, root, doc, data);
  const kept = vi.fn();
  expect(await deleteUnused(pod.fetch, root, [art, audio], versions, kept)).toEqual([]);
  expect(pod.has(art)).toBe(true);
  expect(kept).toHaveBeenCalledWith(art);
  expect(pod.has(audio)).toBe(false);
});

it.each([
  "partial",
  "next page",
  "not RDF",
  "range",
  "member",
  "missing root",
])("does not infer that a file is unreferenced from an incomplete library (%s)", async (condition) => {
  const pod = await library();
  const { versions } = await take(pod.fetch);
  const send: Http = async (input, init) => {
    if (urlOf(input) !== (condition === "member" ? listUrl : music)) return pod.fetch(input, init);
    if (condition === "missing root") return status(404);
    const headers = new Headers({ "content-type": "text/turtle" });
    if (condition === "next page") headers.set("link", '<next>; rel="next"');
    if (condition === "range") headers.set("content-range", "bytes 0-1/10");
    if (condition === "not RDF" || condition === "member") headers.set("content-type", "text/html");
    return new Response("", { headers, status: condition === "partial" ? 206 : 200 });
  };
  expect(await deleteUnused(send, root, [audio], versions)).toEqual([audio]);
  expect(pod.has(audio)).toBe(true);
});

it("defers deletion if another tab has reserved the files for publication", async () => {
  const pod = await library();
  const { item, versions } = await take(pod.fetch);
  const warning = vi.fn();
  await navigator.locks.request(`music-media:${music}`, async () => {
    expect(await trash(pod.fetch).finishPending(item.id, [audio], versions, warning)).toEqual([
      audio,
    ]);
  });
  expect(warning).toHaveBeenCalledWith([audio]);
  expect(pod.has(audio)).toBe(true);
  expect(await trash(pod.fetch).finishPending(item.id, [audio], versions, warning)).toEqual([]);
  expect(pod.has(audio)).toBe(false);
});

it.each([
  "notes.csv",
  "art.jpg.meta",
  "elsewhere/recording.mp3",
])("never removes an unrelated file from a saved cleanup list (%s)", async (name) => {
  const pod = await library();
  const url = `${music}files/${name}`;
  await write(pod, url, "Keep this");
  const etag = requireEtag((await pod.fetch(url)).headers.get("etag"));
  const sent: string[] = [];
  const fetch: Http = async (input, init) => {
    if (init?.method === "DELETE") sent.push(urlOf(input));
    return pod.fetch(input, init);
  };
  await trash(fetch).finishPending("earlier", [url], { [url]: etag }, vi.fn());
  expect(sent).toEqual([]);
  expect(await contents(pod, url)).toBe("Keep this");
});

it("sees a playlist published while the Trash copies were being checked", async () => {
  const pod = await library();
  const { versions } = await take(pod.fetch);
  let published = false;
  const send: Http = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (!published && urlOf(input).endsWith(".bin") && init?.method === "HEAD") {
      published = true;
      const url = `${music}playlists/new.ttl`;
      const data = new Store();
      new Playlist(`${url}#mix`, data).stampType().imageUrl = art;
      await createDocument(pod.fetch, root, url, data);
    }
    return response;
  };
  expect(await deleteUnused(send, root, [art], versions)).toEqual([]);
  expect(published).toBe(true);
  expect(pod.has(art)).toBe(true);
});

it.each([
  "gone",
  "retired",
  "replaced",
])("keeps the original when the required Trash record is %s during cleanup", async (change) => {
  const pod = await library();
  const { item, versions } = await take(pod.fetch);
  const record = copyName(item);
  let changed = false;
  const send: Http = async (input, init) => {
    if (!changed && urlOf(input) === folder && (init?.method ?? "GET") === "GET") {
      changed = true;
      if (change === "gone") await pod.fetch(record, { method: "DELETE" });
      else {
        const previous = JSON.parse(await contents(pod, record));
        const next = change === "retired" ? { restored: true } : { copies: [], name: "Different" };
        await write(pod, record, JSON.stringify({ ...previous, ...next }));
      }
    }
    return pod.fetch(input, init);
  };
  const warn = vi.fn();
  const left = await trash(send).finishPending(item.id, [audio], versions, warn);
  expect(changed).toBe(true);
  expect(pod.has(audio)).toBe(true);
  expect(left).toEqual([audio]);
  expect(warn).toHaveBeenCalledWith([audio]);
});

it.each([
  "missing",
  "changed",
  "denied",
  "record gone",
  "retired",
])("keeps the last good original when its Trash backup is %s, with or without saved versions", async (reason) => {
  const pod = await library();
  const { item, versions } = await take(pod.fetch);
  const body = JSON.parse(await contents(pod, copyName(item)));
  const index = body.copies.findIndex((copy: { name: string }) => copy.name === "song.mp3");
  const backup = `${folder}${item.id}-${index}.bin`;
  expect(pod.has(backup)).toBe(true);
  if (reason === "missing") await pod.fetch(backup, { method: "DELETE" });
  if (reason === "changed") await write(pod, backup, "replacement");
  if (reason === "record gone") await pod.fetch(copyName(item), { method: "DELETE" });
  if (reason === "retired")
    await write(pod, copyName(item), JSON.stringify({ ...body, restored: true }));
  const send: Http = async (input, init) =>
    urlOf(input) === backup && reason === "denied" ? status(403) : pod.fetch(input, init);
  for (const pinned of [versions, {}]) {
    const warn = vi.fn();
    const left = await trash(send).finishPending(item.id, [audio], pinned, warn);
    expect(await contents(pod, audio)).toBe("the music");
    expect(left).toEqual([audio]);
    expect(warn).toHaveBeenCalledWith([audio]);
  }
});

it("can remove a reimport when both generations have their own verified copies in Trash", async () => {
  const pod = await library();
  const first = await take(pod.fetch);
  const warn = vi.fn();
  const archive = trash(pod.fetch);
  expect(await archive.finishPending(first.item.id, [audio], first.versions, warn)).toEqual([]);
  expect(pod.has(audio)).toBe(false);
  await write(pod, audio, "the music", "audio/mpeg");
  await restoreTracks(pod.fetch, root, first.removed);
  const second = await take(pod.fetch);
  expect(second.versions[audio]).not.toBe(first.versions[audio]);
  const left = await archive.finishPending(second.item.id, [audio], second.versions, warn);
  expect(pod.has(audio)).toBe(false);
  expect(left).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
  expect((await archive.list()).items).toHaveLength(2);
  expect(await archive.restore(first.item)).toBe(true);
  await whole(pod);
});

it("keeps the last audio backup when another cleanup finishes during restore", async () => {
  const pod = await library();
  const { item } = await take(pod.fetch);
  let raced = false;
  const send: Http = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (urlOf(input) === trackUrl && init?.method === "PUT") {
      raced = true;
      await pod.fetch(audio, { method: "DELETE" });
    }
    return response;
  };
  const restored = await trash(send).restore(item).catch(() => false);
  expect(raced).toBe(true);
  expect((await trash(pod.fetch).list()).items).toEqual([item]);
  expect(restored).toBe(false);
  expect(await trash(pod.fetch).restore(item)).toBe(true);
  await whole(pod);
});

it.each(["record", "audio backup"])("keeps the last original if the %s disappears during the live library scan", async (what) => {
  const pod = await library();
  const { item, versions } = await take(pod.fetch);
  const record = copyName(item);
  const body = JSON.parse(await contents(pod, record));
  const index = body.copies.findIndex((copy: { name: string }) => copy.name === "song.mp3");
  const target = what === "record" ? record : `${folder}${item.id}-${index}.bin`;
  let raced = false;
  const send: Http = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (!raced && urlOf(input) === music && (init?.method ?? "GET") === "GET") {
      raced = true;
      expect((await pod.fetch(target, { method: "DELETE" })).ok).toBe(true);
    }
    return response;
  };
  const warn = vi.fn();
  const left = await trash(send).finishPending(item.id, [audio], versions, warn);
  expect(raced).toBe(true);
  expect(await contents(pod, audio)).toBe("the music");
  expect(left).toEqual([audio]);
  expect(warn).toHaveBeenCalledWith([audio]);
});

it("keeps the artwork of another playlist in Trash that has no independent artwork copy", async () => {
  const pod = await library();
  const { loadMusic, saveMusic } = await import("../src/apps/music/lib/model");
  const doc = await loadMusic(pod.fetch, listUrl);
  new Playlist(`${listUrl}#it`, doc.dataset).imageUrl = art;
  await saveMusic(pod.fetch, root, listUrl, doc.dataset, { ifMatch: requireEtag(doc.etag) });
  const [mix] = listPlaylists(await loadLibrary(pod.fetch, root));
  if (!mix) throw new Error("Missing playlist");
  let copy!: TrashItem;
  await deletePlaylist(pod.fetch, root, mix, async (data) => {
    copy = (await trash(pod.fetch).save({ kind: "playlist", data })).item;
  });
  const { item, versions } = await take(pod.fetch);
  const warn = vi.fn();
  await trash(pod.fetch).finishPending(item.id, [art], versions, warn);
  expect(pod.has(art)).toBe(true);
  expect(warn).toHaveBeenCalledWith([art]);
  await trash(pod.fetch).restore(copy);
  expect(new Playlist(mix.id, (await loadMusic(pod.fetch, listUrl)).dataset).imageUrl).toBe(art);
  expect(await contents(pod, art)).toBe("the artwork");
});

it("recovers a song on a fresh visit, with its file, cover, lyrics and repeated playlist positions", async () => {
  const pod = await library();
  expect(await trash(pod.fetch).list()).toEqual({ items: [], incomplete: false });
  const needed = new Set<string>();
  const need: Need = async (urls) => {
    for (const url of urls) needed.add(url);
  };
  const calls: string[] = [];
  const tracked: Http = async (input, init) => {
    const url = urlOf(input);
    if (init?.method === "PUT" && (url.endsWith(".bin") || [audio, art, lyrics].includes(url))) {
      expect(needed.delete(url)).toBe(true);
      expect(new Headers(init.headers).get("if-none-match")).toBe("*");
      calls.push(url);
    }
    return pod.fetch(input, init);
  };
  const { item, removed, versions } = await take(tracked, need);
  expect(calls).toHaveLength(3);
  expect(inTrash(pod)).toHaveLength(4);
  expect(await deleteUnused(pod.fetch, root, removed.files, versions)).toEqual([]);
  for (const url of [audio, lyrics, art, trackUrl, albumUrl]) expect(pod.has(url)).toBe(false);
  const view = await trash(tracked, need).list();
  expect(view).toEqual({ items: [item], incomplete: false });
  expect(await trash(tracked, need).restore(item)).toBe(true);
  expect(calls.slice(3)).toEqual(removed.files);
  expect(inTrash(pod)).toEqual([]);
  await whole(pod);
  await expect(trash(pod.fetch).restore(item)).rejects.toThrow();
  await whole(pod);
});

it.each([
  "weak copy PUT",
  "weak restore PUT",
  "missing HEAD",
  "weak HEAD",
])("checks the actual bytes with a strong GET after a %s", async (condition) => {
  const pod = await library();
  const send: Http = async (input, init) => {
    const reply = await pod.fetch(input, init);
    const url = urlOf(input);
    if (url.endsWith(".bin") || [audio, art, lyrics].includes(url)) {
      if (
        init?.method === "PUT" &&
        condition === (url.endsWith(".bin") ? "weak copy PUT" : "weak restore PUT")
      )
        reply.headers.set("etag", 'W/"weak"');
      if (init?.method === "HEAD") {
        if (condition === "missing HEAD") reply.headers.delete("etag");
        if (condition === "weak HEAD") reply.headers.set("etag", 'W/"weak"');
      }
    }
    return reply;
  };
  const { item, removed, versions } = await take(send);
  expect(await deleteUnused(pod.fetch, root, removed.files, versions)).toEqual([]);
  expect(await trash(send).restore(item)).toBe(true);
  expect(inTrash(pod)).toEqual([]);
  await whole(pod);
});

it.each([
  null,
  'W/"weak"',
])("refuses both deletions before touching any document if the playlist version is %s", async (etag) => {
  const pod = await library();
  const send: Http = async (input, init) => {
    const reply = await pod.fetch(input, init);
    if (urlOf(input) === listUrl) {
      if (etag) reply.headers.set("etag", etag);
      else reply.headers.delete("etag");
    }
    return reply;
  };
  const shown = await loadLibrary(send, root);
  const [mix] = listPlaylists(shown);
  if (!mix) throw new Error("Missing playlist");
  const protect = vi.fn(async () => {});
  await expect(removeTracks(send, root, new Set([id]), shown, protect)).rejects.toThrow("ETag");
  expect(pod.has(trackUrl)).toBe(true);
  expect(pod.has(albumUrl)).toBe(true);
  await expect(deletePlaylist(send, root, mix, protect)).rejects.toThrow("ETag");
  expect(protect).not.toHaveBeenCalled();
  await whole(pod);
});

it.each([
  null,
  'W/"weak"',
])("can edit a just created, saved or restored playlist after PUT returned %s", async (etag) => {
  const pod = await library();
  const send: Http = async (input, init) => {
    const reply = await pod.fetch(input, init);
    if (init?.method === "PUT") {
      if (etag) reply.headers.set("etag", etag);
      else reply.headers.delete("etag");
    }
    return reply;
  };
  const list = await createPlaylist(send, root, "dance", "Dance", "", [id, id]);
  const edited = await editPlaylist(send, root, list, { kind: "rename", name: "Night" });
  const gone = await deletePlaylist(send, root, edited);
  const back = await restorePlaylist(send, root, gone);
  expect(await editPlaylist(send, root, back, { kind: "remove", position: 1 })).toMatchObject({
    name: "Night",
    tracks: [id],
  });
});

it.each([
  "changed",
  "failed",
  "weak",
])("doesn't borrow an ETag from a %s read after saving a playlist", async (condition) => {
  const pod = await library();
  const url = `${music}playlists/dance.ttl`;
  const send: Http = async (input, init) => {
    const reply = await pod.fetch(input, init);
    if (init?.method === "PUT") {
      reply.headers.delete("etag");
      if (condition === "changed") await write(pod, url, "", "text/turtle");
    } else if (condition === "failed") return status(503);
    else if (condition === "weak") reply.headers.set("etag", 'W/"weak"');
    return reply;
  };
  const list = await createPlaylist(send, root, "dance", "Dance", "", [id]);
  expect(list.etag).toBeNull();
  await expect(editPlaylist(pod.fetch, root, list, { kind: "add", tracks: [id] })).rejects.toThrow(
    "ETag",
  );
  if (condition === "changed") expect(await contents(pod, url)).toBe("");
});

it("does not add songs to a different kind of resource with the former playlist's ID", async () => {
  const { pod, item } = await afterUndo();
  const { saveMusic, loadMusic } = await import("../src/apps/music/lib/model");
  const doc = await loadMusic(pod.fetch, listUrl);
  const data = new Store();
  new Album(`${listUrl}#it`, data).stampType().title = "New album";
  await saveMusic(pod.fetch, root, listUrl, data, { ifMatch: requireEtag(doc.etag) });
  const before = await contents(pod, listUrl);
  expect(await trash(pod.fetch).restore(item)).toBe(true);
  expect(await contents(pod, listUrl)).toBe(before);
});

it.each([
  "old",
  "new",
  "weak",
  "refused",
])("leaves a replacement picture alone during cover cleanup (%s)", async (condition) => {
  const pod = await library();
  const current = await loadLibrary(pod.fetch, root);
  const record = current.albums[0];
  if (!record) throw new Error("Missing album");
  let created = "";
  const which = () => (condition === "new" ? created : art);
  const send: Http = async (input, init) => {
    const url = urlOf(input);
    if (url === art && init?.method === "HEAD") {
      if (condition === "refused") throw new TypeError("No connection");
      if (condition === "weak") return new Response(null, { headers: { ETag: 'W/"weak"' } });
    }
    if (init?.method === "PUT") {
      if (url.endsWith(".jpg")) created = url;
      if (url === albumUrl) {
        await write(pod, which(), "newer picture", "image/jpeg");
        if (condition === "new") return status(503);
      }
    }
    return pod.fetch(input, init);
  };
  const { title, artist, year } = record;
  const change = editAlbum(send, root, current, record.id, {
    title,
    artist,
    year,
    cover: new Blob(["replacement"], { type: "image/jpeg" }),
  });
  if (condition === "new") await expect(change).rejects.toMatchObject({ status: 503 });
  else expect(await change).toBe(record.id);
  expect(await contents(pod, which())).toBe("newer picture");
});

it("only deletes an original whose version is in Trash, and never replaces someone else's bytes on restore", async () => {
  const pod = await library();
  const { removed, item, versions } = await take(pod.fetch);
  await write(pod, audio, "new version", "audio/mpeg");
  const { [art]: _, ...some } = versions;
  const remove: Http = async (input, init) => {
    if (init?.method === "DELETE") {
      expect(urlOf(input)).not.toBe(art);
      expect(new Headers(init.headers).get("if-match")).toBe(versions[urlOf(input)]);
    }
    return pod.fetch(input, init);
  };
  expect(await deleteUnused(remove, root, removed.files, some)).toEqual([]);
  expect(await contents(pod, audio)).toBe("new version");
  expect(pod.has(art)).toBe(true);
  await expect(trash(pod.fetch).restore(item)).rejects.toMatchObject({ status: 412 });
  expect(await contents(pod, audio)).toBe("new version");
  expect(pod.has(trackUrl)).toBe(false);
  expect(pod.has(copyName(item))).toBe(true);
  await pod.fetch(audio, { method: "DELETE" });
  await trash(pod.fetch).restore(item);
  await whole(pod);
});

it("doesn't report a scheduled or unconfirmed delete as done, or send ambiguous version conditions", async () => {
  const pod = await library();
  const [mix] = listPlaylists(await loadLibrary(pod.fetch, root));
  if (!mix) throw new Error("Missing playlist");
  const delayed: Http = async (input, init) =>
    init?.method === "DELETE"
      ? status(urlOf(input) === listUrl ? 207 : 202)
      : pod.fetch(input, init);
  await expect(deletePlaylist(delayed, root, mix)).rejects.toMatchObject({ status: 207 });
  await expect(take(delayed)).rejects.toMatchObject({ status: 202 });
  await whole(pod);
  const { removed, versions } = await take(pod.fetch);
  for (const invalid of ["*", 'W/"one"', '"one", "two"', '"first", *']) {
    expect(() => requireEtag(invalid)).toThrow("ETag");
    expect(await deleteUnused(pod.fetch, root, [audio], { [audio]: invalid })).toEqual([]);
    expect(pod.has(audio)).toBe(true);
  }
  expect((await deleteUnused(delayed, root, removed.files, versions)).sort()).toEqual(
    [...removed.files].sort(),
  );
  expect(await deleteUnused(pod.fetch, root, removed.files, versions)).toEqual([]);
});

it("doesn't write positions into a playlist that was removed from a document which still holds another list", async () => {
  const pod = await library();
  const { Playlist, loadMusic, saveMusic } = await import("../src/apps/music/lib/model");
  const doc = await loadMusic(pod.fetch, listUrl);
  new Playlist(`${listUrl}#other`, doc.dataset).stampType().title = "Other playlist";
  await saveMusic(pod.fetch, root, listUrl, doc.dataset, { ifMatch: requireEtag(doc.etag) });
  const { item } = await take(pod.fetch);
  const mix = listPlaylists(await loadLibrary(pod.fetch, root)).find((p) => p.name === "My mix");
  if (!mix) throw new Error("Missing playlist");
  await deletePlaylist(pod.fetch, root, mix);
  const before = await contents(pod, listUrl);
  expect(await trash(pod.fetch).restore(item)).toBe(true);
  expect(await contents(pod, listUrl)).toBe(before);
  expect(await contents(pod, audio)).toBe("the music");
});

const failures = {
  failed: 503,
  "lost reply": 503,
  "accepted for later": 202,
  "multi-status": 207,
};
const failedWrites = Object.keys(failures) as (keyof typeof failures)[];

it.each(
  failedWrites,
)("leaves the library untouched if preparing a copy stops at any write (%s)", async (failure) => {
  const snapshot = (await library()).snapshot();
  for (let stop = 1; stop <= 5; stop++) {
    const pod = createDemoPod({ root, snapshot });
    let writes = 0;
    const failing: Http = async (input, init) => {
      if (init?.method === "PUT" && urlOf(input).startsWith(folder) && ++writes === stop) {
        if (failure === "lost reply") await pod.fetch(input, init);
        return status(failures[failure]);
      }
      return pod.fetch(input, init);
    };
    await expect(take(failing)).rejects.toThrow();
    await whole(pod);
    expect(writes).toBe(stop);
  }
});
it.each(
  failedWrites,
)("can undo a partial deletion after every library write (%s)", async (failure) => {
  const snapshot = (await library()).snapshot();
  for (const target of [trackUrl, albumUrl, listUrl]) {
    const pod = createDemoPod({ root, snapshot });
    const failing: Http = async (input, init) => {
      if (urlOf(input) === target && ["DELETE", "PUT"].includes(init?.method ?? "")) {
        if (failure === "lost reply") await pod.fetch(input, init);
        return status(failures[failure]);
      }
      return pod.fetch(input, init);
    };
    await expect(take(failing)).rejects.toThrow();
    const { items } = await trash(pod.fetch).list();
    expect(items).toHaveLength(1);
    await trash(pod.fetch).restore(items[0] as TrashItem);
    await whole(pod);
  }
});

it.each(
  failedWrites,
)("can retry from every file and description in a restore (%s)", async (failure) => {
  const before = await afterUndo();
  const snapshot = before.pod.snapshot();
  for (const target of [audio, lyrics, art, trackUrl, albumUrl, listUrl]) {
    const pod = createDemoPod({ root, snapshot });
    const failing: Http = async (input, init) => {
      if (urlOf(input) === target && init?.method === "PUT") {
        if (failure === "lost reply") await pod.fetch(input, init);
        return status(failures[failure]);
      }
      return pod.fetch(input, init);
    };
    await expect(trash(failing).restore(before.item)).rejects.toThrow();
    expect(pod.has(copyName(before.item))).toBe(true);
    await trash(pod.fetch).restore(before.item);
    await whole(pod);
  }
});

it("never takes a failed permission check for an empty folder, or an unreadable song for a missing file", async () => {
  const snapshot = (await library()).snapshot();
  for (const deny of ["root", "folder", "copy", "description", "original", "read"]) {
    const pod = createDemoPod({ root, snapshot });
    const failing: Http = async (input, init) => {
      const url = urlOf(input);
      if (
        (deny === "root" && url === music && init?.method === "HEAD") ||
        (deny === "folder" && url === folder && init?.method === "HEAD") ||
        (deny === "copy" && url.endsWith(".bin.acl")) ||
        (deny === "description" && url.endsWith(".json.acl")) ||
        (deny === "original" && url === audio) ||
        (deny === "read" && url === lyrics)
      )
        return status(403);
      return pod.fetch(input, init);
    };
    await expect(take(failing), deny).rejects.toThrow();
    await whole(pod);
  }
  expect(trashProblem({ status: 403 })).toContain("don’t have access");
});

it("skips only a genuinely missing file, and refuses a preset policy at the restore destination", async () => {
  const pod = await library();
  await pod.fetch(lyrics, { method: "DELETE" });
  const { item, removed, versions } = await take(pod.fetch);
  expect(Object.hasOwn(versions, lyrics)).toBe(false);
  await deleteUnused(pod.fetch, root, removed.files, versions);
  for (const url of [audio, trackUrl, listUrl]) {
    const failing: Http = async (input, init) =>
      urlOf(input) === `${url}.acl` ? status(503) : pod.fetch(input, init);
    await expect(trash(failing).restore(item)).rejects.toThrow();
    expect(pod.has(trackUrl)).toBe(false);
    expect(pod.has(copyName(item))).toBe(true);
  }
  await trash(pod.fetch).restore(item);
  expect(await contents(pod, audio)).toBe("the music");
  expect(pod.has(lyrics)).toBe(false);
});

it("stops before copying a file if Trash has gone, is no longer private or the version is unknown", async () => {
  const { pod, item } = await afterUndo();
  const writes: string[] = [];
  for (const reason of ["absent", "denied", "unversioned", "partial"]) {
    const guarded: Http = async (input, init) => {
      const url = urlOf(input);
      if (["PUT", "POST", "DELETE", "PATCH"].includes(init?.method ?? "")) writes.push(url);
      if (reason === "absent" && url === folder && init?.method === "HEAD") return status(404);
      if (reason === "denied" && url.endsWith(".bin.acl")) return status(403);
      const reply = await pod.fetch(input, init);
      if (reason === "partial" && url.endsWith(".bin"))
        return new Response("part", { status: 206, headers: reply.headers });
      return reply;
    };
    const selected = reason === "unversioned" ? { ...item, etag: "" } : item;
    await expect(trash(guarded).restore(selected), reason).rejects.toThrow();
    expect(pod.has(copyName(item))).toBe(true);
  }
  expect(writes).toEqual([]);
  await trash(pod.fetch).restore(item);
  await whole(pod);
});

it("rejects a damaged record, a different owner, or a destination outside library data before any writes", async () => {
  const { pod, item } = await afterUndo();
  const url = copyName(item);
  const data = JSON.parse(await contents(pod, url));
  for (const bad of [
    { ...data, owner: `${root}friend` },
    { ...data, id: "elsewhere" },
    { ...data, kind: "other" },
    { ...data, copies: [{ ...data.copies[0], name: "../sharing.json" }] },
    { ...data, copies: [{ ...data.copies[0], type: "text/html" }] },
    { ...data, copies: [{ ...data.copies[0], etag: "*" }] },
    { ...data, places: [{ ...data.places[0], id: `${root}drive/file.ttl#it` }] },
    { ...data, places: [{ ...data.places[0], songs: [{ position: -1, track: id }] }] },
    ...[
      `${music}shared/secrets/share.ttl`,
      `${root}contacts/one.ttl`,
      `${music}playlists/.acl`,
      `${music}history/one.ttl`,
      `${music}tracks/a.ttl?x=1`,
      `${music}tracks/%2E%2e/x.ttl`,
    ].map((target) => ({ ...data, documents: [{ url: target, data: data.documents[0].data }] })),
  ]) {
    expect(() => readItem(root, webId, item.id, JSON.stringify(bad))).toThrow();
  }
  await expect(
    unpack({
      ...data,
      places: [{ ...data.places[0], songs: [{ position: 1, track: `${albumUrl}#fake` }] }],
    }),
  ).rejects.toThrow();
  await write(pod, url, "{");
  const writes: string[] = [];
  const checked: Http = async (input, init) => {
    if (init?.method === "OPTIONS") expect(urlOf(input)).toBe(root);
    else if (init?.method && !["GET", "HEAD"].includes(init.method)) writes.push(urlOf(input));
    return pod.fetch(input, init);
  };
  expect(await trash(checked).list()).toMatchObject({ items: [], incomplete: true });
  await expect(trash(checked).restore(item)).rejects.toMatchObject({ status: 412 });
  await expect(trash(checked).restore({ ...item, id: "../elsewhere" })).rejects.toThrow();
  expect(writes).toEqual([]);
  expect(await contents(pod, drive)).toBe("an unrelated file");
});

it.each([
  503, 202, 207,
])("keeps the recovery option until 30 days and cleans up only its own names, including after a failed delete (%i)", async (code) => {
  const { item, pod } = await afterUndo();
  const dead = copyName(item);
  const others = [`${folder}readme.json`, `${folder + item.id}-other.bin`, `${folder}untitled.bin`];
  for (const url of others) await write(pod, url, "other");
  const snapshot = pod.snapshot();
  const now = vi.spyOn(Date, "now").mockReturnValue(item.at + KEEP_MS - 1);
  expect((await trash(pod.fetch).list()).items).toEqual([item]);
  now.mockReturnValue(item.at + KEEP_MS);
  await expect(trash(pod.fetch).restore(item)).rejects.toThrow("30 days");
  const expired = inTrash(pod).filter((url) => !others.includes(url));
  expect(expired).toHaveLength(4);
  for (const blocked of expired) {
    const attempt = createDemoPod({ root, snapshot });
    const failing: Http = async (input, init) => {
      if (init?.method === "DELETE") {
        expect(new Headers(init.headers).get("if-match")).toMatch(/^".+"$/u);
        if (urlOf(input) === blocked) return status(code);
      }
      return attempt.fetch(input, init);
    };
    expect(await trash(failing).list()).toEqual({ items: [], incomplete: true });
    expect(attempt.has(blocked)).toBe(true);
    expect(await trash(attempt.fetch).list(true)).toEqual({ items: [], incomplete: false });
    expect(inTrash(attempt)).toEqual(others);
    expect(attempt.has(dead)).toBe(false);
    expect(await contents(attempt, drive)).toBe("an unrelated file");
  }
});

it("restores a playlist exactly once when the first save or last cleanup reply is lost", async () => {
  const pod = await library();
  const mix = listPlaylists(await loadLibrary(pod.fetch, root))[0];
  if (!mix) throw new Error("Missing playlist");
  let item!: TrashItem;
  const deleted = await deletePlaylist(pod.fetch, root, mix, async (data) => {
    item = (await trash(pod.fetch).save({ kind: "playlist", data })).item;
  });
  const snapshot = pod.snapshot();
  expect(inTrash(pod)).toEqual([copyName(item)]);
  for (const fail of ["PUT", "DELETE"]) {
    const attempt = createDemoPod({ root, snapshot });
    const failing: Http = async (input, init) => {
      const reply = await attempt.fetch(input, init);
      if (init?.method === fail) throw new TypeError("reply lost");
      return reply;
    };
    if (fail === "PUT") {
      await expect(trash(failing).restore(item)).rejects.toThrow();
      expect(attempt.has(copyName(item))).toBe(true);
      await trash(attempt.fetch).restore(item);
    } else {
      expect(await trash(failing).restore(item)).toBe(false);
    }
    await whole(attempt);
    expect(inTrash(attempt)).toEqual([]);
  }
  const back = await restorePlaylist(pod.fetch, root, deleted);
  await editPlaylist(pod.fetch, root, back, { kind: "rename", name: "Someone else's mix" });
  await expect(trash(pod.fetch).restore(item)).rejects.toMatchObject({ status: 412 });
  expect(listPlaylists(await loadLibrary(pod.fetch, root))[0]?.name).toBe("Someone else's mix");
  expect(pod.has(copyName(item))).toBe(true);
});
it("restores one playlist without touching a second in the same file, and cannot merge two different lists", async () => {
  const pod = await library();
  const { Playlist, loadMusic, saveMusic } = await import("../src/apps/music/lib/model");
  const doc = await loadMusic(pod.fetch, listUrl);
  new Playlist(`${listUrl}#second`, doc.dataset).stampType().title = "A second mix";
  await saveMusic(pod.fetch, root, listUrl, doc.dataset, { ifMatch: doc.etag as string });
  const mix = listPlaylists(await loadLibrary(pod.fetch, root)).find((p) => p.name === "My mix");
  if (!mix) throw new Error("Missing mix");
  const removed = await deletePlaylist(pod.fetch, root, mix);
  const back = await restorePlaylist(pod.fetch, root, removed);
  expect(
    listPlaylists(await loadLibrary(pod.fetch, root))
      .map((p) => p.name)
      .sort(),
  ).toEqual(["A second mix", "My mix"]);
  const changed = await editPlaylist(pod.fetch, root, back, {
    kind: "rename",
    description: "Changed",
  });
  await expect(restorePlaylist(pod.fetch, root, removed)).rejects.toMatchObject({ status: 412 });
  const same = await editPlaylist(pod.fetch, root, changed, {
    kind: "rename",
    description: mix.description,
  });
  await editPlaylist(pod.fetch, root, same, { kind: "remove", position: 1 });
  await expect(restorePlaylist(pod.fetch, root, removed)).rejects.toMatchObject({ status: 412 });
  const empty = listPlaylists(await loadLibrary(pod.fetch, root)).find(
    (p) => p.name === "A second mix",
  );
  if (!empty) throw new Error("Missing second mix");
  const gone = await deletePlaylist(pod.fetch, root, empty);
  await restorePlaylist(pod.fetch, root, gone);
  expect((await restorePlaylist(pod.fetch, root, gone)).description).toBe("");
});

it("leaves a playlist and its songs untouched if preparing its copy fails", async () => {
  const pod = await library();
  const [mix] = listPlaylists(await loadLibrary(pod.fetch, root));
  if (!mix) throw new Error("Missing playlist");
  await expect(
    deletePlaylist(pod.fetch, root, mix, async () => {
      throw new Error("could not save");
    }),
  ).rejects.toThrow("could not save");
  await whole(pod);
});

it.each([
  null,
  'W/"weak"',
])("saves artwork preferences and saves, deletes and restores a smart playlist with PUT version %s", async (etag) => {
  const pod = await library();
  const send: Http = async (input, init) => {
    const reply = await pod.fetch(input, init);
    if (init?.method === "PUT") {
      if (etag) reply.headers.set("etag", etag);
      else reply.headers.delete("etag");
    }
    return reply;
  };
  const lists = smartStore(send, root);
  const saved = await lists.save(await lists.load(), [smart]);
  const { item } = await trash(send).save({ kind: "smart", data: smart });
  await lists.save(saved, []);
  expect(await trash(send).restore(item)).toBe(true);
  expect(await lists.load()).toMatchObject({ playlists: [smart] });
  const prefs = preferencesStore(send, root);
  const now = await prefs.save(await prefs.load(), { artwork: "none" });
  const next = await prefs.save(now, { artwork: "hot-link" });
  expect(await prefs.load()).toEqual(next);
});

it.each([
  "replaced",
  "refused",
  "unversioned",
])("does not use the version of a %s smart playlist after an unversioned write", async (condition) => {
  const pod = await library();
  const send: Http = async (input, init) => {
    if (init?.method === "PUT") {
      const reply = await pod.fetch(input, init);
      reply.headers.delete("etag");
      if (condition === "replaced") await write(pod, smartUrl, JSON.stringify({ playlists: [] }));
      return reply;
    }
    if (condition === "refused") return status(403);
    const reply = await pod.fetch(input, init);
    if (condition === "unversioned") reply.headers.set("etag", 'W/"weak"');
    return reply;
  };
  const lists = smartStore(send, root);
  const save = lists.save({ playlists: [], etag: null }, [smart]);
  if (condition === "unversioned") await expect(save).rejects.toThrow("ETag");
  else await expect(save).rejects.toMatchObject({ status: condition === "refused" ? 403 : 412 });
  expect((await smartStore(pod.fetch, root).load()).playlists).toEqual(
    condition === "replaced" ? [] : [smart],
  );
});

it("rejects an oversized smart playlist before overwriting a readable file", async () => {
  const pod = await library();
  const store = smartStore(pod.fetch, root);
  const current = await store.save(await store.load(), [smart]);
  await expect(store.save(current, [{ ...smart, name: "é".repeat(132_000) }])).rejects.toThrow(
    "too large",
  );
  expect(await store.load()).toEqual(current);
});

it("can restore a saved rule and never replace one saved meanwhile", async () => {
  const pod = await library();
  const { item } = await trash(pod.fetch).save({ kind: "smart", data: smart });
  const store = smartStore(pod.fetch, root);
  const deferred: Http = async (input, init) =>
    urlOf(input) === smartUrl && init?.method === "PUT"
      ? new Response(null, { status: 207, headers: { etag: '"new"' } })
      : pod.fetch(input, init);
  await expect(trash(deferred).restore(item)).rejects.toMatchObject({ status: 207 });
  expect(pod.has(copyName(item))).toBe(true);
  for (const method of ["GET", "PUT"]) {
    const failing: Http = async (input, init) => {
      if (urlOf(input) === smartUrl && (init?.method ?? "GET") === method) {
        if (method === "PUT") await pod.fetch(input, init);
        return status(503);
      }
      return pod.fetch(input, init);
    };
    await expect(trash(failing).restore(item)).rejects.toThrow();
    expect(pod.has(copyName(item))).toBe(true);
  }
  await trash(pod.fetch).restore(item);
  expect((await store.load()).playlists).toEqual([smart]);
  const again = await trash(pod.fetch).save({ kind: "smart", data: smart });
  const newer = { ...smart, name: "A different rule" };
  await store.save(await store.load(), [newer]);
  await expect(trash(pod.fetch).restore(again.item)).rejects.toMatchObject({ status: 412 });
  expect((await store.load()).playlists).toEqual([newer]);
});

it("stops a deletion if the account closes or needed refuses the copy", async () => {
  const pod = await library();
  for (const stop of ["closed", "refused"]) {
    let live = true;
    const shelf = musicTrash({ ...session(pod.fetch), active: () => live }, async () => {
      if (stop === "refused") throw new TypeError("try later");
      live = false;
    });
    await expect(
      removeTracks(pod.fetch, root, new Set([id]), undefined, async (data) => {
        await shelf.save({ kind: "songs", data, name: "A song", count: 1 });
      }),
    ).rejects.toThrow(stop === "closed" ? "account has closed" : "try later");
    await whole(pod);
    expect(inTrash(pod)).toEqual([]);
  }
});

it("retains Trash and leaves playlists alone if another song now uses the same identifier", async () => {
  const { pod, item } = await afterUndo();
  const dataset = new Store();
  const other = new Track(id, dataset).stampType();
  other.title = "Replacement";
  other.contentUrl = drive;
  await createDocument(pod.fetch, root, trackUrl, dataset);
  const before = await contents(pod, listUrl);
  await expect(trash(pod.fetch).restore(item)).rejects.toMatchObject({ status: 412 });
  expect(pod.has(copyName(item))).toBe(true);
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.title).toBe("Replacement");
  expect(await contents(pod, listUrl)).toBe(before);
  await pod.fetch(trackUrl, { method: "DELETE" });
  await trash(pod.fetch).restore(item);
  await whole(pod);
});

it("restores the missing occurrences if one copy has been added back to a playlist", async () => {
  const { pod, item } = await afterUndo();
  const [mix] = listPlaylists(await loadLibrary(pod.fetch, root));
  if (!mix) throw new Error("Missing playlist");
  await editPlaylist(pod.fetch, root, mix, { kind: "add", tracks: [id] });
  await trash(pod.fetch).restore(item);
  await whole(pod);
});

it.each([
  "before",
  "during",
])("does not delete a song replaced %s the removal scan", async (when) => {
  const pod = await library();
  const shown = await loadLibrary(pod.fetch, root);
  const replace = async () => {
    const { loadMusic, saveMusic } = await import("../src/apps/music/lib/model");
    const doc = await loadMusic(pod.fetch, trackUrl);
    new Track(id, doc.dataset).title = "New song";
    await saveMusic(pod.fetch, root, trackUrl, doc.dataset, { ifMatch: requireEtag(doc.etag) });
  };
  if (when === "before") await replace();
  let waiting = when === "during";
  const send: Http = async (input, init) => {
    const reply = await pod.fetch(input, init);
    if (urlOf(input) === trackUrl && (init?.method ?? "GET") === "GET" && waiting) {
      waiting = false;
      await replace();
    }
    return reply;
  };
  const protect = vi.fn(async () => {});
  await expect(removeTracks(send, root, new Set([id]), shown, protect)).rejects.toMatchObject({
    status: 412,
  });
  expect(protect).not.toHaveBeenCalled();
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.title).toBe("New song");
  expect(pod.has(albumUrl)).toBe(true);
});

it.each([
  ".bin",
  ".json",
])("requires an actual %s copy before taking anything out of the library", async (suffix) => {
  const pod = await library();
  const noCopy: Http = async (input, init) => {
    if (init?.method === "PUT" && urlOf(input).startsWith(folder) && urlOf(input).endsWith(suffix))
      return new Response(null, { status: 201, headers: { etag: '"unconfirmed"' } });
    return pod.fetch(input, init);
  };
  await expect(take(noCopy)).rejects.toThrow();
  await whole(pod);
});

it("never adopts another writer's file version from a late HEAD as its own Trash copy", async () => {
  const pod = await library();
  const different: Http = async (input, init) => {
    const url = urlOf(input);
    const response = await pod.fetch(input, init);
    if (init?.method === "PUT" && url.startsWith(folder) && url.endsWith(".bin")) {
      await write(pod, url, "different", "application/octet-stream");
      return status(201);
    }
    return response;
  };
  await expect(take(different)).rejects.toThrow();
  await whole(pod);
  const saved = inTrash(pod).find((url) => url.endsWith(".bin"));
  expect(saved && (await contents(pod, saved))).toBe("different");
});

it("doesn't let an interrupted purge delete a changed copy as an orphan on the next visit", async () => {
  const { pod, item } = await afterUndo();
  const saved = `${folder + item.id}-0.bin`;
  await write(pod, saved, "different", "application/octet-stream");
  vi.spyOn(Date, "now").mockReturnValue(item.at + KEEP_MS);
  expect((await trash(pod.fetch).list(true)).incomplete).toBe(true);
  await trash(pod.fetch).list(true);
  expect(pod.has(saved)).toBe(true);
  expect(await contents(pod, saved)).toBe("different");
});

it("retains the recovery record on an unapplied success at every restore step", async () => {
  const { pod, item } = await afterUndo();
  for (const target of [audio, lyrics, art, trackUrl, albumUrl, listUrl]) {
    const attempt = createDemoPod({ root, snapshot: pod.snapshot() });
    const skipped: Http = async (input, init) =>
      urlOf(input) === target && init?.method === "PUT" ? status(204) : attempt.fetch(input, init);
    await expect(trash(skipped).restore(item), target).rejects.toThrow();
    expect(attempt.has(copyName(item))).toBe(true);
    await trash(attempt.fetch).restore(item);
    await whole(attempt);
  }
});

it("keeps a playlist and a saved rule in Trash until the pod actually restores them", async () => {
  const pod = await library();
  const [mix] = listPlaylists(await loadLibrary(pod.fetch, root));
  if (!mix) throw new Error("Missing playlist");
  let kept!: TrashItem;
  await deletePlaylist(pod.fetch, root, mix, async (data) => {
    kept = (await trash(pod.fetch).save({ kind: "playlist", data })).item;
  });
  const rule = await trash(pod.fetch).save({ kind: "smart", data: smart });
  const skipped: Http = async (input, init) =>
    init?.method === "PUT"
      ? new Response(null, { status: 204, headers: { etag: '"unapplied"' } })
      : pod.fetch(input, init);
  for (const item of [kept, rule.item]) {
    await expect(trash(skipped).restore(item)).rejects.toThrow();
    expect(pod.has(copyName(item))).toBe(true);
    await trash(pod.fetch).restore(item);
  }
  await whole(pod);
  expect((await smartStore(pod.fetch, root).load()).playlists[0]?.name).toBe(smart.name);
});

it("does not retire a playlist when the new one has the same songs but lacks its artwork", async () => {
  const pod = await library();
  const { Playlist, loadMusic, saveMusic } = await import("../src/apps/music/lib/model");
  const doc = await loadMusic(pod.fetch, listUrl);
  new Playlist(`${listUrl}#it`, doc.dataset).imageUrl = art;
  await saveMusic(pod.fetch, root, listUrl, doc.dataset, { ifMatch: requireEtag(doc.etag) });
  const [mix] = listPlaylists(await loadLibrary(pod.fetch, root));
  if (!mix) throw new Error("Missing playlist");
  let kept!: TrashItem;
  await deletePlaylist(pod.fetch, root, mix, async (data) => {
    kept = (await trash(pod.fetch).save({ kind: "playlist", data })).item;
  });
  await createPlaylist(pod.fetch, root, "mix", mix.name, mix.description, mix.tracks);
  await expect(trash(pod.fetch).restore(kept)).rejects.toMatchObject({ status: 412 });
  expect(pod.has(copyName(kept))).toBe(true);
  const here = await loadMusic(pod.fetch, listUrl);
  expect(new Playlist(mix.id, here.dataset).imageUrl).toBeUndefined();
  expect(await contents(pod, copyName(kept))).toContain(art);
});

it("remembers which copy to delete if it changes during the last step of a restore", async () => {
  const { pod, item } = await afterUndo();
  const saved = `${folder + item.id}-1.bin`;
  const racing: Http = async (input, init) => {
    if (urlOf(input) === saved && init?.method === "DELETE")
      await write(pod, saved, "different", "application/octet-stream");
    return pod.fetch(input, init);
  };
  expect(await trash(racing).restore(item)).toBe(false);
  await whole(pod);
  vi.spyOn(Date, "now").mockReturnValue(item.at + KEEP_MS);
  expect((await trash(pod.fetch).list(true)).incomplete).toBe(true);
  expect(await contents(pod, saved)).toBe("different");
});

it.each([
  404, 410,
])("retains a pending deletion after DELETE returns %i but the file is still readable", async (code) => {
  const pod = await library();
  const { item, versions } = await take(pod.fetch);
  const warn = vi.fn();
  const unchanged: Http = async (input, init) =>
    urlOf(input) === audio && init?.method === "DELETE" ? status(code) : pod.fetch(input, init);
  expect(await trash(unchanged).finishPending(item.id, [audio], versions, warn)).toEqual([audio]);
  expect(warn).toHaveBeenCalledWith([audio]);
  expect(pod.has(audio)).toBe(true);
});

it.each([
  204, 404, 410,
])("checks for unapplied deletes at each step of a purge and can retry it (%i)", async (code) => {
  const { pod, item } = await afterUndo();
  vi.spyOn(Date, "now").mockReturnValue(item.at + KEEP_MS);
  for (const target of inTrash(pod)) {
    const attempt = createDemoPod({ root, snapshot: pod.snapshot() });
    const blocked: Http = async (input, init) =>
      urlOf(input) === target && init?.method === "DELETE"
        ? status(code)
        : attempt.fetch(input, init);
    expect((await trash(blocked).list()).incomplete).toBe(true);
    expect(attempt.has(copyName(item))).toBe(true);
    expect(await trash(attempt.fetch).list(true)).toEqual({ items: [], incomplete: false });
    expect(inTrash(attempt)).toEqual([]);
  }
});

it.each([
  "blank",
  "named",
  "changed",
])("keeps a shared list entry through Trash and a lost restore response (%s)", async (kind) => {
  const { DataFactory, Playlist, MusicNode, loadMusic, saveMusic } = await import(
    "../src/apps/music/lib/model"
  );
  const { SetFrom, TermAs, TermFrom } = await import("@rdfjs/wrapper");
  const { S, TYPE } = await import("../src/apps/music/lib/model/vocab");
  const pod = await library();
  const url = `${music}playlists/shared.ttl`;
  const dataset = new Store();
  const entry = new MusicNode(kind === "blank" ? DataFactory.blankNode() : `${url}#entry`, dataset);
  entry.writeIri(TYPE, `${S}ListItem`);
  entry.writeIri(`${S}item`, id);
  entry.writeString(`${S}position`, "1");
  for (const name of ["A", "B"]) {
    const list = new Playlist(`${url}#${name}`, dataset).stampType();
    list.title = name;
    SetFrom.subjectPredicate(list, `${S}itemListElement`, TermAs.is, TermFrom.instance).add(entry);
  }
  await createDocument(pod.fetch, root, url, dataset);
  const named = listPlaylists(await loadLibrary(pod.fetch, root)).find((p) => p.name === "A");
  if (!named) throw new Error("Missing playlist");
  const deleted = await deletePlaylist(pod.fetch, root, named);
  const { item } = await trash(pod.fetch).save({ kind: "playlist", data: deleted });
  const before = await loadMusic(pod.fetch, url);
  expect(new Playlist(`${url}#B`, before.dataset).tracks).toEqual([id]);
  if (kind === "changed") {
    new MusicNode(entry.value, before.dataset).writeIri(`${S}item`, drive);
    await saveMusic(pod.fetch, root, url, before.dataset, { ifMatch: requireEtag(before.etag) });
    await expect(trash(pod.fetch).restore(item)).rejects.toMatchObject({ status: 412 });
    expect(pod.has(copyName(item))).toBe(true);
    return;
  }
  const lost: Http = async (input, init) => {
    const reply = await pod.fetch(input, init);
    if (urlOf(input) === url && init?.method === "PUT") throw new TypeError("Reply lost");
    return reply;
  };
  await expect(trash(lost).restore(item)).rejects.toThrow();
  expect(await trash(pod.fetch).restore(item)).toBe(true);
  const after = await loadMusic(pod.fetch, url);
  for (const name of ["A", "B"])
    expect(new Playlist(`${url}#${name}`, after.dataset).tracks).toEqual([id]);
});

it("does not merge a playlist entry with another resource at the same address", async () => {
  const { Playlist, MusicNode, loadMusic } = await import("../src/apps/music/lib/model");
  const { S } = await import("../src/apps/music/lib/model/vocab");
  const pod = await library();
  const url = `${music}playlists/named.ttl`;
  const dataset = new Store();
  const playlist = new Playlist(`${url}#list`, dataset).stampType();
  playlist.title = "Shared";
  const entry = new MusicNode(`${url}#entry`, dataset).stamp(`${S}ListItem`);
  entry.writeIri(`${S}item`, id);
  entry.writeString(`${S}position`, "1");
  playlist.writeIri(`${S}itemListElement`, entry.value);
  await createDocument(pod.fetch, root, url, dataset);
  const named = listPlaylists(await loadLibrary(pod.fetch, root)).find(
    (p) => p.id === playlist.value,
  );
  if (!named) throw new Error("Missing playlist");
  const deleted = await deletePlaylist(pod.fetch, root, named);
  const changed = new Store();
  new MusicNode(entry.value, changed).writeString(`${S}text`, "Other notes");
  await createDocument(pod.fetch, root, url, changed);
  await expect(restorePlaylist(pod.fetch, root, deleted)).rejects.toMatchObject({ status: 412 });
  expect((await loadMusic(pod.fetch, url)).dataset.size).toBe(1);
});

it("can finish cleanup on a new visit without offering to restore a partial copy", async () => {
  const { pod, item } = await afterUndo();
  const snapshot = pod.snapshot();
  for (const target of inTrash(pod)) {
    const attempt = createDemoPod({ root, snapshot });
    const blocked: Http = async (input, init) =>
      urlOf(input) === target && init?.method === "DELETE"
        ? status(503)
        : attempt.fetch(input, init);
    expect(await trash(blocked).restore(item)).toBe(false);
    await whole(attempt);
    expect(await trash(blocked).list()).toEqual({ items: [], incomplete: true });
    expect(await trash(attempt.fetch).list()).toEqual({ items: [], incomplete: false });
    expect(inTrash(attempt)).toEqual([]);
  }
});

it.each([
  "refused",
  "missing",
  "lost reply",
])("recovers when marking a restored backup fails (%s)", async (failure) => {
  const { pod, item } = await afterUndo();
  const failing: Http = async (input, init) => {
    if (urlOf(input) === copyName(item) && init?.method === "PUT") {
      if (failure === "lost reply") await pod.fetch(input, init);
      return status(failure === "missing" ? 204 : 503);
    }
    return pod.fetch(input, init);
  };
  expect(await trash(failing).restore(item)).toBe(false);
  await whole(pod);
  expect(inTrash(pod)).toHaveLength(4);
  const { items } = await trash(pod.fetch).list();
  if (failure === "lost reply") expect(items).toEqual([]);
  else {
    expect(items).toEqual([item]);
    expect(await trash(pod.fetch).restore(item)).toBe(true);
  }
  expect(inTrash(pod)).toEqual([]);
  await whole(pod);
});

it.each([
  "removed",
  "replacement",
  "absent",
  "weak",
  "denied",
  "receipt",
  "library",
  "race",
  "delete",
  "unapplied",
  "used",
])("recovers a pending deletion only with its original version and a complete library (%s)", async (condition) => {
  const pod = await library();
  const { item, versions } = await take(pod.fetch);
  if (condition === "replacement") await write(pod, audio, "replacement", "audio/mpeg");
  if (condition === "absent") await pod.fetch(audio, { method: "DELETE" });
  if (condition === "used") {
    const data = new Store();
    const song = new Track(id, data).stampType();
    song.title = "Another";
    song.contentUrl = audio;
    await createDocument(pod.fetch, root, trackUrl, data);
  }
  const deleted: string[] = [];
  const libraryReads: (RequestCache | undefined)[] = [];
  const send: Http = async (input, init) => {
    const url = urlOf(input);
    if (url === music) libraryReads.push(init?.cache);
    if (condition === "receipt" && url === copyName(item)) return status(503);
    if (condition === "library" && url === music) return status(403);
    if (url === audio && init?.method === "DELETE") {
      expect(new Headers(init.headers).get("if-match")).toBe(versions[audio]);
      deleted.push(url);
      if (condition === "race") await write(pod, url, "new", "audio/mpeg");
      if (condition === "delete") return status(503);
      if (condition === "unapplied") return status(204);
    }
    if (url === audio && condition === "denied") return status(403);
    const reply = await pod.fetch(input, init);
    if (url === audio && condition === "weak") reply.headers.set("etag", 'W/"weak"');
    return reply;
  };
  const warn = vi.fn();
  const left = await trash(send).finishPending(item.id, [audio], {}, warn);
  if (condition !== "absent") expect(libraryReads).toContain("no-store");
  const done = ["removed", "absent"].includes(condition);
  expect(pod.has(audio)).toBe(!done);
  expect(deleted.length).toBe(
    ["removed", "race", "delete", "unapplied"].includes(condition) ? 1 : 0,
  );
  if (done) expect(warn).not.toHaveBeenCalled();
  else expect(warn).toHaveBeenCalledWith([audio]);
  expect(left).toEqual(done || ["used", "race"].includes(condition) ? [] : [audio]);
});

it("verifies a legacy imported recording by its own digest and leaves changed audio and sidecars pending", async () => {
  const pod = await library();
  const stem = `${music}files/ba7816bf8f01cfea414140de5dae2223`;
  const urls = [`${stem}.mp3`, `${stem}.wav`, `${stem}.lrc`];
  for (const url of urls)
    await write(pod, url, url.endsWith(".wav") ? "changed" : "abc", "audio/mpeg");
  const warn = vi.fn();
  expect(await trash(pod.fetch).finishPending("old", urls, {}, warn)).toEqual(urls.slice(1));
  expect(warn).toHaveBeenCalledWith(urls.slice(1));
  expect(urls.map((url) => pod.has(url))).toEqual([false, true, true]);
});

it.each([
  404, 410,
])("finishes when another device already removed the pending file (HTTP %i)", async (code) => {
  const pod = await library();
  const { item, versions } = await take(pod.fetch);
  const send: Http = async (input, init) => {
    if (urlOf(input) === audio && init?.method === "DELETE") {
      expect(new Headers(init.headers).get("if-match")).toBe(versions[audio]);
      await pod.fetch(input, init);
      return status(code);
    }
    return pod.fetch(input, init);
  };
  const warn = vi.fn();
  expect(await trash(send).finishPending(item.id, [audio], {}, warn)).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
  expect(pod.has(audio)).toBe(false);
});
