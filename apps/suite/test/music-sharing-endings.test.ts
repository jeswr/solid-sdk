// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// Ending a sharing waits for nothing, and nothing that has left a list stays behind in its folder.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deletePlaylist, editPlaylist } from "../src/apps/music/lib/data/playlists";
import { openFolder } from "../src/apps/music/lib/shared/folder";
import { sharingStore } from "../src/apps/music/lib/shared/links";
import type { SharedList } from "../src/apps/music/lib/shared/list";
import { assertFits } from "../src/apps/music/lib/shared/reconcile";
import { endSharing } from "../src/apps/music/lib/shared/sharing";
import { createPlaybackStore } from "../src/apps/music/playback/store";
import { createSharingKeeper, type KeeperOptions } from "../src/apps/music/state/sharing-keeper";
import type { PodSession } from "../src/lib/session/pod-session";
import {
  albumId,
  type Fixture,
  found,
  inside,
  library,
  libraryOf,
  owner,
  run,
  share,
  storage,
} from "./music-sharing-fixtures";

type Http = typeof globalThis.fetch;
const method = (init?: RequestInit) => init?.method ?? "GET";
const isCopy = (input: unknown, init?: RequestInit) =>
  method(init) === "PUT" && /\/music\/shared\/.+\.mp3$/u.test(String(input));
/** Music in one tab. Its audience is one person unless said otherwise. */
function tab(http: Http, audience: KeeperOptions["audience"] = async () => "Shared with 1 person") {
  const store = createPlaybackStore();
  const session = {
    ...owner,
    storageUrl: storage,
    fetch: http,
    subscribe: () => () => {},
  } as unknown as PodSession;
  const keeper = createSharingKeeper(session, store.sharing, { audience });
  const close = keeper.open();
  return { keeper, close, store };
}
/** Holds back the copying into one folder until `go`. */
function holding(http: Http, folder: string) {
  const go = Promise.withResolvers<void>();
  let begun = 0;
  const held: Http = async (input, init) => {
    if (isCopy(input, init) && String(input).startsWith(folder)) {
      begun++;
      const stopped = Promise.withResolvers<never>();
      init?.signal?.addEventListener("abort", () => stopped.reject(init.signal?.reason));
      await Promise.race([go.promise, stopped.promise]);
    }
    return http(input, init);
  };
  return { held, go: go.resolve, begun: () => until(() => expect(begun).toBeGreaterThan(0)) };
}
const status = async (http: Http, url: string) => (await http(url)).status;
const jobs = ({ keeper }: ReturnType<typeof tab>) => keeper.getState().jobs;

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
});

const until = (check: () => unknown) => vi.waitFor(check, { timeout: 15_000 });
describe("ending a sharing", () => {
  it("closes one list while another one is still being copied", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const evening = await share(pod, id);
    await run(pod.http, id);
    const album = await share(pod, albumId);
    const { held, go, begun } = holding(pod.http, album);
    const one = tab(held);
    await one.keeper.follow(await libraryOf(pod.http));
    await begun();
    await one.keeper.end(id);
    expect(await status(pod.http, evening)).toBe(404);
    expect(Object.keys((await pod.links.load()).lists)).toEqual([albumId]);
    expect(jobs(one)[id]).toBeUndefined();
    // The other one goes on as if nothing had happened.
    go();
    await until(() => expect(jobs(one)[albumId]?.state).toBe("done"));
    expect((await found(pod.http, album)).playable).toBe(4);
  });
  it("closes a list that another tab is copying, and that tab stops", async () => {
    const pod = await library();
    const folder = await share(pod, albumId);
    const { held, go, begun } = holding(pod.http, folder);
    const first = tab(held);
    const second = tab(pod.http);
    await first.keeper.follow(await libraryOf(pod.http));
    await begun();
    await second.keeper.follow(await libraryOf(pod.http));
    await second.keeper.end(albumId);
    expect(await status(pod.http, `${folder}list.ttl`)).toBe(404);
    expect((await pod.links.load()).lists).toEqual({});
    go();
    await until(() => expect(jobs(first)[albumId]).toBeUndefined());
    expect(await inside(pod.http, folder)).toEqual([]);
  });
  it("works on a pod that takes no more writes, and tidies up when it does", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    await run(pod.http, id);
    const full: Http = async (input, init) =>
      method(init) === "PUT" ? new Response(null, { status: 507 }) : pod.http(input, init);
    const one = tab(full);
    await one.keeper.follow(await libraryOf(pod.http));
    await one.keeper.end(id);
    expect(await status(pod.http, folder)).toBe(404);
    expect(one.keeper.folder(id)).toBeUndefined();
    // Its entry could not be taken out. The next visit does that, before the library has opened.
    expect(Object.keys((await pod.links.load()).lists)).toEqual([id]);
    one.close();
    tab(pod.http);
    await until(async () => expect((await pod.links.load()).lists).toEqual({}));
  });
  it("keeps what failed for the next visit, and never fills the folder again", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    await run(pod.http, id);
    let online = false;
    const http: Http = async (input, init) => {
      if (!online && method(init) !== "GET") throw new TypeError("Failed to fetch");
      return pod.http(input, init);
    };
    const one = tab(http);
    await one.keeper.follow(await libraryOf(pod.http));
    await expect(one.keeper.end(id, "Evening")).rejects.toMatchObject({
      cause: expect.any(TypeError),
    });
    expect(jobs(one)[id]).toMatchObject({ state: "stuck", name: "Evening" });
    one.close();
    online = true;
    const two = tab(http);
    await until(async () => expect(await status(pod.http, folder)).toBe(404));
    await two.keeper.follow(await libraryOf(pod.http));
    expect((await pod.links.load()).lists).toEqual({});
  });
  it("ends once, however often it is asked", async () => {
    const pod = await library(1);
    await share(pod, albumId);
    const one = tab(pod.http);
    await one.keeper.follow(await libraryOf(pod.http));
    expect(one.keeper.end(albumId)).toBe(one.keeper.end(albumId));
    // Sharing it again waits for that, and has a folder of its own.
    const folder = await one.keeper.prepare(albumId);
    expect(await status(pod.http, folder)).toBe(200);
    expect((await pod.links.load()).lists[albumId]).toMatchObject({ ready: true });
  });
});

describe("a page that closes too early", () => {
  /** Without a song, up to the request that `stops` picks, which never happens. */
  async function interrupted(pod: Fixture, stops: (url: string, init?: RequestInit) => boolean) {
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    await run(pod.http, id);
    await editPlaylist(pod.http, storage, pod.playlist, { kind: "remove", position: 1 });
    let closed = false;
    await run(async (input, init) => {
      closed ||= stops(String(input), init);
      if (closed) throw new TypeError("The page has closed");
      return pod.http(input, init);
    }, id).catch(() => {});
    expect(closed).toBe(true);
    // Another page knows nothing of what this one had in mind.
    vi.resetModules();
    return folder;
  }
  const visit = async (pod: Fixture) => {
    const { createSharingKeeper } = await import("../src/apps/music/state/sharing-keeper");
    const session = {
      ...owner,
      storageUrl: storage,
      fetch: pod.http,
      subscribe: () => () => {},
    } as unknown as PodSession;
    const keeper = createSharingKeeper(session, createPlaybackStore().sharing);
    keeper.open();
    await keeper.follow(await libraryOf(pod.http));
    await until(() => expect(keeper.getState().jobs[pod.playlist.id]?.state).toBe("done"));
  };
  it.each([
    [
      "before the list says so",
      (url: string, init?: RequestInit) => method(init) === "PUT" && url.endsWith("list.ttl"),
    ],
    ["before the file is deleted", (_url: string, init?: RequestInit) => method(init) === "DELETE"],
  ] as const)("leaves no song readable that was taken out: %s", async (_when, stops) => {
    const pod = await library();
    const folder = await interrupted(pod, stops);
    await visit(pod);
    expect(await found(pod.http, folder)).toMatchObject({ playable: 2, broken: [], extra: [] });
    expect((await pod.links.load()).lists[pod.playlist.id]).not.toHaveProperty("leaving");
  });
  it("brings back a copy that has gone missing, and deletes one that nothing knows of", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    await run(pod.http, id);
    const name = (await found(pod.http, folder)).list?.songs[0]?.audio;
    await pod.http(`${folder}${name}`, { method: "DELETE" });
    await pod.put(`${folder}${"a".repeat(24)}-${"b".repeat(32)}.mp3`, "left", "audio/mpeg");
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 48 * 60 * 60_000);
    await visit(pod);
    await until(async () =>
      expect(await found(pod.http, folder)).toMatchObject({ playable: 3, broken: [], extra: [] }),
    );
  });
  it("takes a song out of one list while another one is still being copied", async () => {
    const pod = await library();
    const id = pod.playlist.id;
    const folder = await share(pod, id);
    await run(pod.http, id);
    const album = await share(pod, albumId);
    const { held, begun } = holding(pod.http, album);
    const one = tab(held);
    await one.keeper.follow(await libraryOf(pod.http));
    await begun();
    await editPlaylist(pod.http, storage, pod.playlist, { kind: "remove", position: 1 });
    await one.keeper.follow(await libraryOf(pod.http));
    await until(async () =>
      expect(await found(pod.http, folder)).toMatchObject({ playable: 2, extra: [] }),
    );
    one.close();
    one.store.sharing.end();
  });
});

describe("who can open it", () => {
  it("ends a list that nobody can open, and leaves it alone while that is unknown", async () => {
    const pod = await library(2);
    const folder = await share(pod, albumId);
    await run(pod.http, albumId);
    let unknown = true;
    const one = tab(pod.http, async () => {
      if (unknown) throw new TypeError("Failed to fetch");
      return undefined;
    });
    await one.keeper.follow(await libraryOf(pod.http));
    await until(() => expect(jobs(one)[albumId]?.state).toBe("done"));
    expect(await status(pod.http, folder)).toBe(200);
    unknown = false;
    // Not while the person is choosing.
    const finished = one.keeper.manage(albumId);
    await one.keeper.follow(await libraryOf(pod.http));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await status(pod.http, folder)).toBe(200);
    finished();
    await one.keeper.follow(await libraryOf(pod.http));
    await until(async () => expect(await status(pod.http, folder)).toBe(404));
  });
  it("fills a folder that someone was given access to before the page closed", async () => {
    const pod = await library(2);
    const one = tab(pod.http);
    const folder = await one.keeper.prepare(albumId);
    await one.keeper.follow(await libraryOf(pod.http));
    await until(async () => expect((await found(pod.http, folder)).playable).toBe(2));
    expect((await pod.links.load()).lists[albumId]?.active).toBe(true);
  });
  it("deletes a folder that was only prepared once its list is gone", async () => {
    const pod = await library(1);
    const one = tab(pod.http, async () => undefined);
    const folder = await one.keeper.prepare(pod.playlist.id);
    await one.keeper.follow(await libraryOf(pod.http));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await status(pod.http, folder)).toBe(200);
    await deletePlaylist(pod.http, storage, pod.playlist);
    await one.keeper.follow(await libraryOf(pod.http));
    await until(async () => expect(await status(pod.http, folder)).toBe(404));
    expect((await pod.links.load()).lists).toEqual({});
  });
});

describe("a pod that takes nothing down", () => {
  const settingsRefused =
    (http: Http): Http =>
    async (input, init) =>
      String(input).endsWith("music/sharing.json") && method(init) === "PUT"
        ? new Response(null, { status: 507 })
        : http(input, init);
  it("still closes the folder that the page knows, and says that nothing is sure without it", async () => {
    const pod = await library(1);
    const folder = await share(pod, albumId);
    await run(pod.http, albumId);
    const known = (await pod.links.load()).lists[albumId];
    const fetch = settingsRefused(pod.http);
    const place = { fetch, storage, owner, links: sharingStore(fetch, storage) };
    await expect(endSharing(albumId, place)).rejects.toMatchObject({ closed: false });
    // A list that has only gone from the library may have another entry, so nothing is deleted.
    await expect(endSharing(albumId, place, { known, gone: true })).rejects.toMatchObject({
      closed: false,
    });
    expect(await status(pod.http, `${folder}list.ttl`)).toBe(200);
    expect(await endSharing(albumId, place, { known })).toEqual({ recorded: false });
    expect(await status(pod.http, folder)).toBe(404);
  });
});
describe("sharing settings that grow", () => {
  // They were saved larger than they can be read, and then no sharing could be ended any more.
  it("stay readable, whatever leaves the folders", async () => {
    const pod = await library(1);
    await share(pod, albumId);
    const names = Array.from({ length: 9_000 }, (_, n) => `${String(n).padStart(57, "a")}.mp3`);
    await pod.links.change(albumId, (link) => link && { ...link, leaving: names });
    const link = (await pod.links.load()).lists[albumId];
    expect(link).toMatchObject({ active: true });
    expect(link).not.toHaveProperty("leaving");
    await expect(
      pod.links.change(albumId, (now) => now && { ...now, key: "k".repeat(600_000) }),
    ).rejects.toThrow("too many shared lists");
    expect((await pod.links.load()).lists[albumId]).toEqual(link);
  });
});
describe("a list whose last ending could not be written down", () => {
  // The answer was the folder that had just been deleted.
  it("gets a new folder when it is shared again on the same page", async () => {
    const pod = await library(1);
    const folder = await share(pod, albumId);
    let refuse = false;
    const one = tab(async (input, init) =>
      refuse && String(input).endsWith("music/sharing.json") && method(init) === "PUT"
        ? new Response(null, { status: 503 })
        : pod.http(input, init),
    );
    await one.keeper.follow(await libraryOf(pod.http));
    await until(() => expect(jobs(one)[albumId]?.state).toBe("done"));
    refuse = true;
    await one.keeper.end(albumId);
    expect(await status(pod.http, folder)).toBe(404);
    await expect(one.keeper.prepare(albumId)).rejects.toThrow();
    refuse = false;
    const next = await one.keeper.prepare(albumId);
    expect(next).not.toBe(folder);
    expect(await status(pod.http, next)).toBe(200);
  });
});
describe("copying", () => {
  it("stops when it is stopped in another tab, and only starts again when asked", async () => {
    const pod = await library(40);
    const folder = await share(pod, albumId);
    let copied = 0;
    const http: Http = async (input, init) => {
      if (isCopy(input, init) && ++copied === 2)
        await sharingStore(pod.http, storage).change(
          albumId,
          (link) => link && { ...link, paused: true },
        );
      return pod.http(input, init);
    };
    expect((await run(http, albumId)).state).toBe("stopped");
    const { playable } = await found(pod.http, folder);
    expect(playable).toBeLessThan(20);
    const one = tab(pod.http);
    await one.keeper.start(albumId);
    await until(() => expect(jobs(one)[albumId]?.state).toBe("stopped"));
    expect((await found(pod.http, folder)).playable).toBe(playable);
    await one.keeper.resume(albumId);
    await until(async () => expect((await found(pod.http, folder)).playable).toBe(40));
  });
  it.each([507, 413])("waits for the person when the pod is full (%i)", async (code) => {
    const pod = await library(3);
    await share(pod, albumId);
    let full = true;
    let tries = 0;
    const one = tab(async (input, init) => {
      if (isCopy(input, init)) tries++;
      return full && isCopy(input, init)
        ? new Response(null, { status: code })
        : pod.http(input, init);
    });
    await one.keeper.follow(await libraryOf(pod.http));
    await until(() => expect(jobs(one)[albumId]?.state).toBe("failed"));
    const before = tries;
    await one.keeper.follow(await libraryOf(pod.http));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tries).toBe(before);
    full = false;
    one.keeper.retry(albumId);
    await until(() => expect(jobs(one)[albumId]?.state).toBe("done"));
  });
  it("describes a long list a few times, not after every few songs", async () => {
    const pod = await library(620);
    const folder = await share(pod, albumId);
    let described = 0;
    await run(async (input, init) => {
      if (method(init) === "PUT" && String(input) === `${folder}list.ttl`) described++;
      return pod.http(input, init);
    }, albumId);
    expect((await found(pod.http, folder)).playable).toBe(620);
    expect(described).toBeLessThan(25);
  }, 60_000);
  it("says that a list is too long to be described, before any of it is copied", async () => {
    // Letters that take four bytes each: the longest titles there can be.
    const title = "𝄞".repeat(500);
    const list = (count: number): SharedList => {
      const order = Array.from({ length: count }, (_, n) => `song-${n}`);
      return {
        kind: "album",
        name: "Long",
        description: "",
        order,
        songs: order.map((key) => ({ key, title, artists: ["A"], audio: `${key}.mp3` })),
        albums: [],
      };
    };
    const folder = `${storage}music/shared/0123456789abcdef/`;
    await expect(assertFits(folder, list(500))).resolves.toBeUndefined();
    await expect(assertFits(folder, list(5000))).rejects.toThrow(
      "This album is too long to share.",
    );
  }, 60_000);
  it("goes by the server's clock when it clears away what a closed page left", async () => {
    const pod = await library(1);
    const folder = await share(pod, albumId);
    await run(pod.http, albumId);
    const stray = `${"a".repeat(24)}-${"b".repeat(32)}.mp3`;
    await pod.put(`${folder}${stray}`, "left", "audio/mpeg");
    let ahead = 0;
    const dated: Http = async (input, init) => {
      const response = await pod.http(input, init);
      const headers = new Headers(response.headers);
      headers.set("date", new Date(Date.now() + ahead).toUTCString());
      return new Response(response.body, { status: response.status, headers });
    };
    await run(dated, albumId);
    expect(await status(pod.http, `${folder}${stray}`)).toBe(200);
    ahead = 2 * 60 * 60_000;
    await run(dated, albumId);
    expect(await status(pod.http, `${folder}${stray}`)).toBe(404);
  });
  it("never deletes anything outside the folder, whatever the settings name", async () => {
    const pod = await library(1);
    const folder = await share(pod, albumId);
    await run(pod.http, albumId);
    const stray = `${"a".repeat(24)}-${"b".repeat(32)}.mp3`;
    await pod.put(`${folder}${stray}`, "left", "audio/mpeg");
    await pod.links.change(
      albumId,
      (link) => link && { ...link, leaving: ["../../files/private-name-1.mp3", "list.ttl", stray] },
    );
    await run(pod.http, albumId);
    expect(await openFolder(pod.http, folder).files()).not.toContain(stray);
    expect((await found(pod.http, folder)).playable).toBe(1);
    expect(await status(pod.http, `${storage}music/files/private-name-1.mp3`)).toBe(200);
  });
});
