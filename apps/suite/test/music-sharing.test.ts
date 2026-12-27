// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlaylist, deletePlaylist, editPlaylist } from "../src/apps/music/lib/data/playlists";
import { MusicWriteError } from "../src/apps/music/lib/model";
import { sharedFile, sharedListPod, sharedRoot } from "../src/apps/music/lib/shared/address";
import { ListConflictError, openFolder } from "../src/apps/music/lib/shared/folder";
import { sharingStore } from "../src/apps/music/lib/shared/links";
import { matches } from "../src/apps/music/lib/shared/reconcile";
import {
  endSharing,
  moveSharing,
  pauseSharing,
  prepareSharing,
  resumeSharing,
  startSharing,
} from "../src/apps/music/lib/shared/sharing";
import { copySize, wantedList } from "../src/apps/music/lib/shared/wanted";
import {
  albumId,
  audioOf,
  base,
  type Fixture,
  folderOf,
  found,
  inside,
  library,
  libraryOf,
  owner,
  run,
  share,
  songId,
  storage,
} from "./music-sharing-fixtures";

type Http = typeof globalThis.fetch;
const method = (init?: RequestInit) => init?.method ?? "GET";
const place = ({ links }: Pick<Fixture, "links">, fetch: Http) => ({
  fetch,
  storage,
  owner,
  links,
});
/** A server that, like some, answers a write without saying which version it saved. */
const withoutReceipts =
  (http: Http): Http =>
  async (input, init) => {
    const response = await http(input, init);
    if (method(init) !== "PUT" || !response.ok) return response;
    return new Response(null, { status: response.status });
  };
afterEach(() => vi.restoreAllMocks());

describe("sharing a playlist", () => {
  it("marks every copy as needed before it writes that file", async () => {
    const pod = await library();
    const folder = await share(pod, pod.playlist.id);
    const waiting = new Set<string>();
    const stored: string[] = [];
    const checked: Http = async (input, init) => {
      const url = String(input);
      if (method(init) === "PUT" && url.startsWith(folder) && !url.endsWith(".ttl")) {
        expect(waiting.delete(url)).toBe(true);
        stored.push(url);
      }
      return pod.http(input, init);
    };
    await run(checked, pod.playlist.id, {
      needed: async (urls) => {
        for (const url of urls) waiting.add(url);
      },
    });
    expect(stored).toHaveLength(5);
    expect(waiting.size).toBe(0);
  });
  it("copies its songs, their cover and lyrics into a folder of its own", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    expect(folder.startsWith(sharedRoot(storage))).toBe(true);
    const progress: number[] = [];
    const outcome = await run(pod.http, id, { onProgress: ({ done }) => progress.push(done) });
    expect(outcome).toEqual({ state: "complete", missing: 0, progress: { done: 3, total: 3 } });
    expect(progress.at(0)).toBe(0);
    const { list, titles, broken, extra } = await found(pod.http, folder);
    expect(titles).toEqual(["Song 2", "Song 1", "Song 2", "Song 3"]);
    expect(list).toMatchObject({ kind: "playlist", name: "Evening", description: "For later" });
    expect(list?.albums).toEqual([
      expect.objectContaining({
        title: "Fictional Skies",
        artists: ["Mira Example"],
        year: 2024,
        cover: expect.stringMatching(/\.jpg$/u),
      }),
    ]);
    expect([broken, extra]).toEqual([[], []]);
    // Three songs, the cover they share and the lyrics of one.
    expect((await inside(pod.http, folder)).length).toBe(6);
    const first = list?.songs.find(({ title }) => title === "Song 1");
    expect(await (await pod.http(`${folder}${first?.audio}`)).text()).toBe("sound 1");
    expect(await (await pod.http(`${folder}${first?.lyrics}`)).text()).toContain("Paper moon");
    expect(first).toMatchObject({ seconds: 61, track: 4, artists: ["Mira Example"] });
  });
  it("says nothing about the library except what is on the list", async () => {
    const pod = await library();
    const folder = await share(pod, pod.playlist.id);
    await run(pod.http, pod.playlist.id);
    const text = await (await pod.http(`${folder}list.ttl`)).text();
    for (const secret of ["private-name", "owned.ttl", "Secret genre", "source.example", "loved"])
      expect(text).not.toContain(secret);
    expect(text).not.toContain("mine.ttl");
    expect(text).not.toContain("Song 4");
  });
  it("never writes or changes access outside the shared folder and Music's own settings", async () => {
    const pod = await library();
    const written: string[] = [];
    const watched: Http = (input, init) => {
      if (method(init) !== "GET" && method(init) !== "HEAD") written.push(String(input));
      return pod.http(input, init);
    };
    const links = sharingStore(watched, storage);
    await share({ http: watched, links }, pod.playlist.id);
    await run(watched, pod.playlist.id);
    await endSharing(pod.playlist.id, place({ links }, watched));
    const allowed = [`${base}sharing.json`, base, sharedRoot(storage)];
    expect(
      written.filter((url) => !allowed.includes(url) && !url.startsWith(sharedRoot(storage))),
    ).toEqual([]);
  });
  it("follows the playlist: songs that leave are deleted, new ones and a new name arrive", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    await run(pod.http, id);
    const before = (await found(pod.http, folder)).list;
    const kept = before?.songs.find(({ title }) => title === "Song 3")?.audio;
    const left = before?.songs.find(({ title }) => title === "Song 1");
    let list = await editPlaylist(pod.http, storage, pod.playlist, { kind: "remove", position: 1 });
    list = await editPlaylist(pod.http, storage, list, { kind: "add", tracks: [songId(4)] });
    await editPlaylist(pod.http, storage, list, { kind: "rename", name: "Morning" });
    const wanted = await wantedList(
      await libraryOf(pod.http),
      storage,
      id,
      (await pod.links.load()).lists[id]?.key as string,
    );
    const link = (await pod.links.load()).lists[id];
    if (!link || !wanted) throw new Error("Not shared");
    expect(await matches(pod.http, storage, link, wanted.list)).toBe(false);
    await run(pod.http, id);
    expect(await matches(pod.http, storage, link, wanted.list)).toBe(true);
    const after = await found(pod.http, folder);
    expect(after.titles).toEqual(["Song 2", "Song 2", "Song 3", "Song 4"]);
    expect(after.list?.name).toBe("Morning");
    expect([after.broken, after.extra]).toEqual([[], []]);
    expect(after.list?.songs.find(({ title }) => title === "Song 3")?.audio).toBe(kept);
    expect((await pod.http(`${folder}${left?.audio}`)).status).toBe(404);
    // The library's own files are untouched.
    expect((await pod.http(audioOf(1))).status).toBe(200);
  });
  it("writes nothing when the folder already matches", async () => {
    const pod = await library();
    await share(pod, pod.playlist.id);
    await run(pod.http, pod.playlist.id);
    const watched = vi.fn<Http>(pod.http);
    await run(watched, pod.playlist.id);
    expect(watched.mock.calls.filter(([, init]) => method(init) !== "GET")).toEqual([]);
  });
  it("shares an album in the album's order", async () => {
    const pod = await library();
    const folder = await share(pod, albumId);
    await run(pod.http, albumId);
    const { list, titles } = await found(pod.http, folder);
    expect(list).toMatchObject({ kind: "album", name: "Fictional Skies", description: "" });
    expect(titles).toEqual(["Song 4", "Song 3", "Song 2", "Song 1"]);
  });
  it("works where a write is confirmed only by reading it back", async () => {
    const pod = await library();
    const folder = await share(pod, pod.playlist.id);
    await run(withoutReceipts(pod.http), pod.playlist.id);
    expect(await found(pod.http, folder)).toMatchObject({ playable: 3, broken: [], extra: [] });
  });
  it("keeps a song whose file is missing on the list and says so", async () => {
    const pod = await library();
    await pod.http(audioOf(2), { method: "DELETE" });
    await pod.put(`${base}files/cover.jpg`, "?", "application/octet-stream");
    const folder = await share(pod, pod.playlist.id);
    expect(await run(pod.http, pod.playlist.id)).toEqual({
      state: "complete",
      missing: 1,
      progress: { done: 2, total: 3 },
    });
    const { list, titles, extra } = await found(pod.http, folder);
    expect(titles).toHaveLength(4);
    expect(list?.songs.find(({ title }) => title === "Song 2")?.audio).toBeUndefined();
    expect(list?.albums[0]?.cover).toBeUndefined();
    expect(extra).toEqual([]);
  });
  it("puts back a copy that was deleted by hand", async () => {
    const pod = await library();
    const folder = await share(pod, pod.playlist.id);
    await run(pod.http, pod.playlist.id);
    const name = (await found(pod.http, folder)).list?.songs[0]?.audio;
    await pod.http(`${folder}${name}`, { method: "DELETE" });
    await run(pod.http, pod.playlist.id);
    expect(await found(pod.http, folder)).toMatchObject({ playable: 3, broken: [], extra: [] });
  });
});

describe("stopping and going on", () => {
  it("names what has been copied when it is stopped, and copies only the rest later", async () => {
    const pod = await library(24);
    const folder = await share(pod, albumId);
    const stop = new AbortController();
    let copied = 0;
    const slow: Http = async (input, init) => {
      if (method(init) === "PUT" && /-[0-9a-f]{32}\.mp3$/u.test(String(input)) && ++copied === 11)
        stop.abort();
      init?.signal?.throwIfAborted();
      return pod.http(input, init);
    };
    expect((await run(slow, albumId, { signal: stop.signal })).state).toBe("stopped");
    const half = await found(pod.http, folder);
    expect(half.titles).toHaveLength(24);
    expect(half.broken).toEqual([]);
    expect(half.playable).toBeGreaterThanOrEqual(9);
    expect(half.playable).toBeLessThan(24);
    const again = vi.fn<Http>(pod.http);
    expect((await run(again, albumId)).state).toBe("complete");
    const uploads = again.mock.calls.filter(
      ([url, init]) => method(init) === "PUT" && String(url).endsWith(".mp3"),
    );
    expect(uploads).toHaveLength(24 - half.playable);
  });
  it("copies nothing while paused, but still takes out songs that left the list", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    await run(pod.http, id);
    await pauseSharing(id, pod.links);
    await pauseSharing(id, pod.links);
    const list = await editPlaylist(pod.http, storage, pod.playlist, {
      kind: "remove",
      position: 1,
    });
    await editPlaylist(pod.http, storage, list, { kind: "add", tracks: [songId(4)] });
    expect(await run(pod.http, id)).toMatchObject({
      state: "stopped",
      progress: { done: 2, total: 3 },
    });
    expect(await found(pod.http, folder)).toMatchObject({ playable: 2, broken: [], extra: [] });
    // Giving someone else access doesn't start it again; only asking for it does.
    await startSharing(id, pod.links);
    expect((await run(pod.http, id)).state).toBe("stopped");
    await resumeSharing(id, pod.links);
    expect((await run(pod.http, id)).state).toBe("complete");
  });
  it("goes on with the first songs after a copy fails, and says why it failed", async () => {
    const pod = await library(12);
    const folder = await share(pod, albumId);
    let full = false;
    const small: Http = async (input, init) => {
      if (method(init) === "PUT" && String(input).endsWith(".mp3")) {
        if (full) return new Response(null, { status: 507 });
        full = true;
      }
      return pod.http(input, init);
    };
    await expect(run(small, albumId)).rejects.toMatchObject({ status: 507 });
    expect(await found(pod.http, folder)).toMatchObject({ playable: 1, broken: [] });
  });
  it("deletes copies that nothing names once they are old", async () => {
    const pod = await library();
    const folder = await share(pod, pod.playlist.id);
    await run(pod.http, pod.playlist.id);
    const stray = `${folder}${"a".repeat(24)}-${"b".repeat(32)}.mp3`;
    await pod.put(stray, "left behind", "audio/mpeg");
    await run(pod.http, pod.playlist.id);
    expect((await pod.http(stray)).status).toBe(200);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 60 * 60_000);
    await run(pod.http, pod.playlist.id);
    expect((await pod.http(stray)).status).toBe(404);
    expect(await found(pod.http, folder)).toMatchObject({ playable: 3, broken: [] });
  });
  it("does not trust its own copies after the computer slept", async () => {
    const pod = await library();
    const folder = await share(pod, pod.playlist.id);
    const real = Date.now;
    let slept = 0;
    vi.spyOn(Date, "now").mockImplementation(() => real() + slept);
    const http: Http = async (input, init) => {
      const response = await pod.http(input, init);
      if (method(init) === "PUT" && String(input).endsWith(".jpg") && !slept) slept = 30 * 60_000;
      return response;
    };
    expect((await run(http, pod.playlist.id)).state).toBe("complete");
    expect(await found(pod.http, folder)).toMatchObject({ playable: 3, broken: [], extra: [] });
  });
});

describe("requests that fail at any point", () => {
  /** Fails one request: before it reaches the server, or after it did, with the answer lost. */
  const failing = (http: Http, at: number, lost: boolean) => {
    let count = 0;
    const fetch: Http = async (input, init) => {
      const now = ++count === at;
      if (now && !lost) throw new TypeError("Failed to fetch");
      const response = await http(input, init);
      if (now) throw new TypeError("Failed to fetch");
      return response;
    };
    return { fetch, reached: () => count >= at };
  };
  for (const lost of [false, true])
    it(`never shows a file that isn't there, and finishes when tried again (${lost ? "answer lost" : "not sent"})`, async () => {
      for (let at = 1; ; at++) {
        const pod = await library();
        const id = pod.playlist.id;
        const folder = await share(pod, id);
        // From a folder with songs that have to go to one with songs that have to come.
        await run(pod.http, id);
        const list = await editPlaylist(pod.http, storage, pod.playlist, {
          kind: "remove",
          position: 1,
        });
        await editPlaylist(pod.http, storage, list, { kind: "add", tracks: [songId(4)] });
        const { fetch, reached } = failing(pod.http, at, lost);
        await run(fetch, id).catch(() => {});
        const middle = await found(pod.http, folder);
        expect(middle.broken).toEqual([]);
        expect((await run(pod.http, id)).state).toBe("complete");
        const end = await found(pod.http, folder);
        expect(end.titles).toEqual(["Song 2", "Song 2", "Song 3", "Song 4"]);
        expect(end).toMatchObject({ playable: 3, broken: [] });
        const gone = await Promise.all(
          end.extra.map(async (name) => (await pod.http(`${folder}${name}`)).text()),
        );
        // A copy whose name got lost waits to be cleaned up; what was taken off the list doesn't.
        expect(gone).not.toContain("sound 1");
        if (!reached()) break;
      }
    });
  for (const lost of [false, true])
    it(`ends the sharing completely when tried again (${lost ? "answer lost" : "not sent"})`, async () => {
      for (let at = 1; ; at++) {
        const pod = await library();
        const id = pod.playlist.id;
        const folder = await share(pod, id);
        await run(pod.http, id);
        const { fetch, reached } = failing(pod.http, at, lost);
        const links = sharingStore(fetch, storage);
        const known = (await pod.links.load()).lists[id];
        await endSharing(id, place({ links }, fetch), { known }).catch(() => {});
        // Copying never starts again in a folder that is being deleted.
        expect((await run(pod.http, id)).state).toBe("ended");
        await endSharing(id, place(pod, pod.http));
        expect((await pod.http(folder)).status).toBe(404);
        expect((await pod.links.load()).lists).toEqual({});
        if (!reached()) break;
      }
    });
  it("gives a new list the same folder however often preparing it is tried", async () => {
    for (let at = 1; ; at++) {
      const pod = await library(1);
      const { fetch, reached } = failing(pod.http, at, at % 2 === 0);
      const links = sharingStore(fetch, storage);
      await prepareSharing(albumId, place({ links }, fetch)).catch(() => {});
      const folder = await prepareSharing(albumId, place(pod, pod.http));
      expect(await folderOf(pod, albumId)).toBe(folder);
      expect(await inside(pod.http, sharedRoot(storage))).toEqual([folder]);
      expect((await pod.links.load()).lists[albumId]?.ready).toBe(true);
      if (!reached()) break;
    }
  });
});

describe("two devices at once", () => {
  it("both finish with one copy of each song", async () => {
    const pod = await library(20);
    const folder = await share(pod, albumId);
    const [one, two] = await Promise.all([
      run(pod.http, albumId),
      run(withoutReceipts(pod.http), albumId),
    ]);
    expect([one.state, two.state]).toEqual(["complete", "complete"]);
    expect(await found(pod.http, folder)).toMatchObject({ playable: 20, broken: [], extra: [] });
  });
  it("prepares one folder, not two", async () => {
    const pod = await library(1);
    const [one, two] = await Promise.all([
      prepareSharing(albumId, place(pod, pod.http)),
      prepareSharing(albumId, place({ links: sharingStore(pod.http, storage) }, pod.http)),
    ]);
    expect(one).toBe(two);
  });
  it("stops copying when the other one ends the sharing", async () => {
    const pod = await library(20);
    const folder = await share(pod, albumId);
    let ended: Promise<unknown> | undefined;
    const http: Http = async (input, init) => {
      if (method(init) === "PUT" && String(input).endsWith(".mp3"))
        ended ??= endSharing(albumId, place(pod, pod.http));
      return pod.http(input, init);
    };
    expect((await run(http, albumId)).state).toBe("ended");
    await ended;
    // A song that arrived during the deletion may have made the folder again, closed to others.
    expect(await inside(pod.http, folder)).toEqual([]);
  });
  it("gives up after many conflicts instead of trying for ever", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 100 });
    const pod = await library(1);
    await share(pod, albumId);
    const busy: Http = async (input, init) =>
      method(init) === "PUT" && String(input).endsWith("list.ttl")
        ? new Response(null, { status: 412 })
        : pod.http(input, init);
    await expect(run(busy, albumId)).rejects.toBeInstanceOf(ListConflictError);
    vi.useRealTimers();
  });
});

describe("lists that are not there", () => {
  it("tells an ended list, a deleted folder and a deleted playlist apart", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    expect((await run(pod.http, id)).state).toBe("ended");
    const folder = await share(pod, id);
    await run(pod.http, id);
    await deletePlaylist(pod.http, storage, pod.playlist);
    expect((await run(pod.http, id)).state).toBe("removed");
    for (const url of await inside(pod.http, folder)) await pod.http(url, { method: "DELETE" });
    await pod.http(folder, { method: "DELETE" });
    expect((await run(pod.http, id)).state).toBe("unfilled");
  });
  it("changes nothing when the library can't be read completely", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    await run(pod.http, id);
    const broken: Http = async (input, init) =>
      String(input).endsWith("owned.ttl")
        ? new Response(null, { status: 500 })
        : pod.http(input, init);
    await expect(run(broken, id)).rejects.toMatchObject({ status: 500 });
    expect(await found(pod.http, folder)).toMatchObject({ playable: 3 });
  });
  it("starts a new folder when a list is shared again", async () => {
    const pod = await library();
    const first = await share(pod, albumId);
    // The page closed while the sharing was ending.
    await pod.links.change(albumId, (link) => link && { ...link, ending: true });
    const second = await share(pod, albumId);
    expect(second).not.toBe(first);
    expect((await pod.http(first)).status).toBe(404);
    await endSharing("https://owner.test/none", place(pod, pod.http));
  });
  it("keeps the folder of an album that became another one", async () => {
    const pod = await library();
    const folder = await share(pod, albumId);
    const other = `${albumId}-renamed`;
    await moveSharing(albumId, albumId, pod.links);
    await moveSharing(albumId, other, pod.links);
    expect(Object.keys((await pod.links.load()).lists)).toEqual([other]);
    // Interrupted between the two: both names have the folder, and dropping one keeps it.
    const link = (await pod.links.load()).lists[other];
    await pod.links.change(albumId, () => link);
    await endSharing(albumId, place(pod, pod.http), { gone: true });
    expect((await pod.http(folder)).status).toBe(200);
    expect(Object.keys((await pod.links.load()).lists)).toEqual([other]);
    // Asked for by a person, it ends for everyone, under whatever names it is written down.
    await pod.links.change(albumId, () => link);
    await endSharing(albumId, place(pod, pod.http));
    expect((await pod.http(folder)).status).toBe(404);
    expect((await pod.links.load()).lists).toEqual({});
    await share(pod, other);
    // An album that is shared already keeps its own folder.
    await share(pod, albumId);
    await moveSharing(albumId, other, pod.links);
    expect(Object.keys((await pod.links.load()).lists).toSorted()).toEqual([albumId, other]);
  });
  it("reports a folder that can't be deleted", async () => {
    const pod = await library(1);
    await share(pod, albumId);
    const refusing: Http = async (input, init) =>
      method(init) === "DELETE" && String(input).endsWith("/")
        ? new Response(null, { status: 409 })
        : pod.http(input, init);
    await expect(endSharing(albumId, place(pod, refusing))).rejects.toMatchObject({
      closed: true,
      cause: { status: 409 },
    });
    expect((await pod.links.load()).lists[albumId]?.ending).toBe(true);
  });
});

describe("details of copying", () => {
  it("matches nothing before the folder says anything", async () => {
    const pod = await library(1);
    await share(pod, albumId);
    const link = (await pod.links.load()).lists[albumId];
    const wanted =
      link && (await wantedList(await libraryOf(pod.http), storage, albumId, link.key));
    if (!link || !wanted) throw new Error("Not shared");
    expect(await matches(pod.http, storage, link, wanted.list)).toBe(false);
  });
  it("is complete when it is stopped after the last file, and not when one is missing", async () => {
    for (const [ending, state] of [
      ["the last", "complete"],
      ["one of the last", "stopped"],
    ] as const) {
      const pod = await library(1);
      await share(pod, albumId);
      const stop = new AbortController();
      const http: Http = async (input, init) => {
        const file = method(init) === "PUT" && /-[0-9a-f]{32}\./u.test(String(input));
        if (file && ending === "one of the last") {
          stop.abort();
          throw new TypeError("Failed to fetch");
        }
        const response = await pod.http(input, init);
        // The description that names it is written without the signal.
        if (method(init) === "PUT" && String(input).endsWith("list.ttl")) {
          if ((await found(pod.http, await folderOf(pod, albumId))).playable) stop.abort();
        }
        return response;
      };
      expect((await run(http, albumId, { signal: stop.signal })).state, ending).toBe(state);
    }
  });
  it("copies a file that the server gives no type by its name, and reports a refusal", async () => {
    const pod = await library(1);
    const folder = await share(pod, albumId);
    let status = 503;
    const http: Http = async (input, init) =>
      String(input) === audioOf(1)
        ? Object.defineProperty(
            new Response(status === 200 ? new Blob(["x"]) : null, { status }),
            "url",
            {
              value: audioOf(1),
            },
          )
        : pod.http(input, init);
    await expect(run(http, albumId)).rejects.toMatchObject({ status: 503 });
    status = 200;
    expect((await run(http, albumId)).state).toBe("complete");
    expect((await found(pod.http, folder)).list?.songs[0]?.audio).toMatch(/\.mp3$/u);
  });
  it("leaves out a file that is no music, whatever its name says", async () => {
    const pod = await library(1);
    const odd = `${base}files/odd`;
    await pod.put(odd, "?", "application/octet-stream");
    const folder = await share(pod, albumId);
    const http: Http = async (input, init) => {
      const response = await pod.http(input, init);
      if (!String(input).endsWith("owned.ttl") || !response.ok || method(init) !== "GET")
        return response;
      return new Response((await response.text()).replaceAll("private-name-1.mp3", "odd"), {
        headers: response.headers,
      });
    };
    expect(await run(http, albumId)).toMatchObject({ state: "complete", missing: 1 });
    expect(await found(pod.http, folder)).toMatchObject({ playable: 0, broken: [], extra: [] });
  });
  it("finishes although cleaning up fails, and later deletes what it could not", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    await run(pod.http, id);
    const other = await share(pod, albumId);
    await editPlaylist(pod.http, storage, pod.playlist, { kind: "remove", position: 1 });
    const stuck: Http = async (input, init) =>
      method(init) === "DELETE" ? new Response(null, { status: 500 }) : pod.http(input, init);
    await expect(run(stuck, id)).rejects.toMatchObject({ status: 500 });
    // Another list is none of its business.
    expect((await run(pod.http, albumId)).state).toBe("complete");
    expect((await found(pod.http, folder)).extra).toHaveLength(2);
    expect((await run(pod.http, id)).state).toBe("complete");
    expect((await found(pod.http, folder)).extra).toEqual([]);
    expect(await found(pod.http, other)).toMatchObject({ playable: 4, broken: [], extra: [] });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 60 * 60_000);
    let reads = 0;
    const flaky: Http = async (input, init) =>
      String(input).endsWith("list.ttl") && ++reads === 2
        ? new Response(null, { status: 500 })
        : pod.http(input, init);
    expect((await run(flaky, id)).state).toBe("complete");
    expect(reads).toBe(2);
  });
  it("changes nothing when it is started or prepared for something that has just ended", async () => {
    const pod = await library(1);
    await share(pod, albumId);
    const before = await pod.links.load();
    expect(await startSharing(albumId, pod.links)).toEqual(before.lists[albumId]);
    // Another device ends the sharing while this one makes the folder.
    const id = pod.playlist.id;
    let ended = false;
    const http: Http = async (input, init) => {
      const response = await pod.http(input, init);
      if (!ended && method(init) !== "GET" && /shared\/[^/]{16,}\/$/u.test(String(input))) {
        ended = true;
        await pod.links.change(id, (link) => link && { ...link, ending: true });
      }
      return response;
    };
    await prepareSharing(id, place({ links: sharingStore(http, storage) }, http));
    expect(ended).toBe(true);
    expect((await pod.links.load()).lists[id]?.ready).toBeUndefined();
  });
  it("keeps an entry that another device made anew while this one ended the old", async () => {
    const pod = await library(1);
    const folder = await share(pod, albumId);
    const link = (await pod.links.load()).lists[albumId];
    if (!link) throw new Error("Not shared");
    const anew = { ...link, folder: "b".repeat(32) };
    const http: Http = async (input, init) => {
      const response = await pod.http(input, init);
      if (method(init) === "DELETE" && String(input) === folder)
        await pod.links.change(albumId, () => anew);
      return response;
    };
    await endSharing(albumId, place(pod, http));
    expect((await pod.links.load()).lists[albumId]?.folder).toBe(anew.folder);
  });
});

describe("the settings file", () => {
  it("remembers opened lists, the latest first, and forgets them", async () => {
    const { links } = await library(1);
    const url = (n: number) => `https://friend.test/music/shared/${"a".repeat(20)}${n}/`;
    await links.remember({ url: url(1), name: "One" });
    await links.remember({ url: url(2), name: "Two", by: "https://friend.test/#me" });
    await links.remember({ url: url(2), name: "Two", by: "https://friend.test/#me" });
    await links.remember({ url: url(1), name: "Renamed" });
    expect((await links.load()).opened.map(({ name }) => name)).toEqual(["Renamed", "Two"]);
    await links.forget(url(1));
    await links.forget(url(1));
    expect((await links.load()).opened.map(({ name }) => name)).toEqual(["Two"]);
  });
  it("ignores entries that it can't use and keeps what it doesn't know", async () => {
    const { links, put, http } = await library(1);
    const url = `${base}sharing.json`;
    await put(
      url,
      JSON.stringify({
        version: 1,
        later: 5,
        lists: { a: { folder: "../x", key: "k" } },
        opened: [1],
      }),
      "application/json",
    );
    expect(await links.load()).toEqual({ lists: {}, opened: [] });
    await links.remember({ url: `https://f.test/music/shared/${"a".repeat(20)}/`, name: "One" });
    expect(await (await http(url)).json()).toMatchObject({ later: 5 });
    await put(url, JSON.stringify({ version: 1, lists: [] }), "application/json");
    expect(await links.load()).toEqual({ lists: {}, opened: [] });
    await put(url, JSON.stringify({ version: 2 }), "application/json");
    await expect(links.load()).rejects.toThrow("newer version");
    await put(url, "[]", "application/json");
    await expect(links.load()).rejects.toThrow("Unreadable");
  });
  it("reports refusals", async () => {
    const { http } = await library(1);
    const refused = sharingStore(async () => new Response(null, { status: 403 }), storage);
    await expect(refused.load()).rejects.toBeInstanceOf(MusicWriteError);
    const busy = sharingStore(
      async (input, init) =>
        method(init) === "PUT" ? new Response(null, { status: 412 }) : http(input, init),
      storage,
    );
    await expect(busy.change("x", () => ({ folder: "f", key: "k" }))).rejects.toMatchObject({
      status: 412,
    });
  });
});

describe("a shared folder's requests", () => {
  it.each([202, 206, 207])("do not treat %i as a completed copy or removal", async (status) => {
    const folder = openFolder(
      async () => new Response(null, { status }),
      `${sharedRoot(storage)}${"a".repeat(20)}/`,
    );
    await expect(folder.put("x.mp3", new Blob(), "audio/mpeg")).rejects.toMatchObject({ status });
    await expect(folder.remove(`${folder.url}x.mp3`)).rejects.toMatchObject({ status });
  });
  it("pass on errors that are not about something missing", async () => {
    const folder = openFolder(
      async () => new Response(null, { status: 500 }),
      `${sharedRoot(storage)}${"a".repeat(20)}/`,
    );
    for (const asked of [folder.description(), folder.files(), folder.members()])
      await expect(asked).rejects.toMatchObject({ status: 500 });
    await expect(folder.remove(`${folder.url}x.mp3`)).rejects.toMatchObject({ status: 500 });
    await expect(folder.put("x.mp3", new Blob(), "audio/mpeg")).rejects.toMatchObject({
      status: 500,
    });
  });
  it("notice that something else was saved in between", async () => {
    const pod = await library(1);
    const id = await share(pod, albumId);
    await run(pod.http, albumId);
    const folder = openFolder(pod.http, id);
    const stored = await folder.description();
    if (!stored.list) throw new Error("Not described");
    const swapped: Http = async (input, init) => {
      const response = await pod.http(input, init);
      return method(init) === "PUT" ? new Response(null, { status: 204 }) : response;
    };
    let reads = 0;
    const raced = openFolder(async (input, init) => {
      if (method(init) === "GET" && ++reads) return new Response(null, { status: 404 });
      return swapped(input, init);
    }, id);
    await expect(raced.describe({ ...stored.list, name: "New" }, stored)).rejects.toBeInstanceOf(
      ListConflictError,
    );
  });
});

describe("what will be copied", () => {
  it("is measured from the folders, or else file by file", async () => {
    const pod = await library(3);
    const files = [audioOf(1), audioOf(2), audioOf(2), `${base}files/none.mp3`];
    expect(await copySize(pod.http, storage, files)).toEqual({ bytes: 14, unknown: 1 });
    const unlisted: Http = async (input, init) =>
      String(input).endsWith("/") ? new Response(null, { status: 403 }) : pod.http(input, init);
    expect(await copySize(unlisted, storage, files)).toEqual({ bytes: 14, unknown: 1 });
    const silent: Http = async (input, init) => {
      if (String(input).endsWith("/") || String(input) === audioOf(1)) throw new TypeError("off");
      return pod.http(input, init);
    };
    const signal = new AbortController().signal;
    expect(await copySize(silent, storage, files, signal)).toEqual({ bytes: 7, unknown: 2 });
  });
  it("leaves out songs without a file, and lists an album without any", async () => {
    const pod = await library(2);
    const owned = await libraryOf(pod.http);
    for (const track of owned.models.tracks) track.contentUrl = undefined;
    const bare = {
      ...owned,
      tracks: owned.tracks.map((track) => ({ ...track, contentUrl: undefined })),
      albums: owned.albums.map((album) => ({
        ...album,
        tracks: album.tracks.map((track) => ({ ...track, contentUrl: undefined })),
      })),
    };
    const wanted = await wantedList(bare, storage, albumId, "key-of-this-list");
    expect(wanted).toMatchObject({ unplayable: 2, list: { songs: [], name: "Fictional Skies" } });
    expect(await wantedList(bare, storage, `${base}none`, "key")).toBeUndefined();
  });
  it("names songs, albums and artists that the library only knows as text, or not at all", async () => {
    const pod = await library(1);
    const url = `${base}tracks/loose.ttl`;
    const schema = "https://schema.org/";
    await pod.put(
      url,
      `<#a> a <${schema}MusicRecording>; <${schema}name> "Loose";
         <${schema}byArtist> "Somebody"; <${schema}inAlbum> "Tape";
         <${schema}contentUrl> <${audioOf(1)}> .
       <#b> a <${schema}MusicRecording>; <${schema}contentUrl> <${audioOf(1)}> .
       <#c> a <${schema}MusicRecording>; <${schema}inAlbum> <#tape>;
         <${schema}contentUrl> <${audioOf(1)}> .
       <#tape> a <${schema}MusicAlbum>; <${schema}name> "Demo tape";
         <${schema}byArtist> "Somebody" .`,
      "text/turtle",
    );
    const list = await createPlaylist(pod.http, storage, "loose", "Loose ends", "", [
      `${url}#a`,
      `${url}#b`,
      `${url}#c`,
    ]);
    const now = await libraryOf(pod.http);
    const wanted = await wantedList(now, storage, list.id, "key-of-this-list");
    expect(wanted?.list.songs.map(({ title }) => title)).toEqual([
      "Loose",
      expect.any(String),
      expect.any(String),
    ]);
    expect(wanted?.list.albums).toContainEqual(
      expect.objectContaining({ title: "Demo tape", artists: ["Somebody"] }),
    );
    for (const { year } of wanted?.list.albums ?? []) expect(year).toBeUndefined();
    const inferred = now.albums.find(({ id }) => id.includes("inferred"));
    const bare = {
      ...now,
      albums: now.albums.map((album) => ({ ...album, tracks: [] })),
    };
    const album = await wantedList(bare, storage, inferred?.id as string, "key-of-this-list");
    expect(album).toMatchObject({ unplayable: 0, list: { kind: "album", songs: [], order: [] } });
    expect(album?.list.albums).toHaveLength(1);
  });
  it("does not take a playlist's unknown songs or covers from elsewhere", async () => {
    const pod = await library(2);
    const other = await createPlaylist(pod.http, storage, "other", "Other", "", [
      songId(1),
      `${base}gone`,
    ]);
    const owned = await libraryOf(pod.http);
    const wanted = await wantedList(
      {
        ...owned,
        albums: [],
        artists: [],
        tracks: owned.tracks.map((track) => ({
          ...track,
          imageUrl: "https://covers.example/1.jpg",
        })),
      },
      storage,
      other.id,
      "key-of-this-list",
    );
    expect(wanted?.list.songs).toHaveLength(1);
    expect(wanted?.list.songs[0]).toMatchObject({ artists: ["Mira Example"] });
    expect(wanted?.list.songs[0]).not.toHaveProperty("cover");
    expect(wanted?.list.songs[0]).not.toHaveProperty("album");
  });
});

describe("addresses", () => {
  const folder = `https://friend.test/pod/music/shared/${"a1".repeat(16)}/`;
  it("accepts exactly the folder of a shared list", () => {
    expect(sharedListPod(folder)).toBe("https://friend.test/pod/");
    expect(sharedListPod(folder.replace("https://friend.test", "http://localhost:3000"))).toBe(
      "http://localhost:3000/pod/",
    );
    for (const other of [
      "nonsense",
      "/music/shared/x/",
      folder.replace("https:", "http:"),
      folder.slice(0, -1),
      `${folder}list.ttl`,
      `${folder}?a=1`,
      `${folder}#it`,
      folder.replace("friend.test", "me:secret@friend.test"),
      folder.replace("/pod/", "//pod/"),
      folder.replace("/pod/", "/pod.acl/"),
      folder.replace("/pod/", "/.well-known/"),
      folder.replace("a1a1", "a1%2e"),
      "https://friend.test/music/shared/short/",
    ])
      expect(sharedListPod(other), other).toBeUndefined();
  });
  it("follows only files directly inside it", () => {
    expect(sharedFile(folder, `${folder}ab-cd.mp3`)).toBe("ab-cd.mp3");
    for (const other of [
      undefined,
      "https://elsewhere.test/ab-cd.mp3",
      `${folder}list.ttl`,
      `${folder}sub/ab.mp3`,
      `${folder}../ab.mp3`,
      `${folder}ab.mp3?x`,
      `${folder}.acl`,
    ])
      expect(sharedFile(folder, other)).toBeUndefined();
  });
});
