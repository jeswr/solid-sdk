// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// Deleting songs asks nothing, and can be undone until their files go.
// biome-ignore-all assist/source/organizeImports: Establish the DOM before Radix imports.
import { act, h, key, mount } from "./drive-ui-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { MusicScreen } from "../src/apps/music/components/music-screen";
import { ensureSample } from "../src/apps/music/demo/sample";
import { deleteUnused, removeTracks, restoreTracks } from "../src/apps/music/lib/data/catalog";
import { loadLibrary, type MusicTrack, musicRoot } from "../src/apps/music/lib/data/library";
import { retryLikedSync } from "../src/apps/music/lib/data/liked";
import {
  createPlaylist,
  deletePlaylist,
  editPlaylist,
  listPlaylists,
  type MusicPlaylist,
} from "../src/apps/music/lib/data/playlists";
import { Album, loadMusic, saveMusic, Track } from "../src/apps/music/lib/model";
import { albumHref } from "../src/apps/music/lib/navigation";
import { type DeletedSongs, MusicProvider, useMusic } from "../src/apps/music/state/music-context";
import { PlayerProvider } from "../src/apps/music/state/player-context";
import { SharingProvider } from "../src/apps/music/state/sharing-context";
import { deletedFiles } from "../src/apps/music/state/unfinished";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

vi.stubGlobal("matchMedia", window.matchMedia);
const mocks = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => "/music",
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));

type Http = typeof globalThis.fetch;
const root = "https://deleting.test/";
const webId = `${root}profile#me`;
const method = (init?: RequestInit) => init?.method ?? "GET";
const WEEK = 7 * 24 * 60 * 60_000;
async function pods() {
  const pod = createDemoPod({ root });
  await ensureSample({ mode: "demo", fetch: pod.fetch, storageUrl: root, webId });
  const load = () => loadLibrary(pod.fetch, root);
  return { pod, load };
}
/** Everything the library says, without what a rewritten document changes: its version. */
const said = async (load: () => ReturnType<typeof loadLibrary>) => {
  const library = await load();
  const sorted = <T extends { id: string }>(items: readonly T[]) =>
    items.toSorted((a, b) => a.id.localeCompare(b.id));
  return {
    tracks: sorted(library.tracks),
    albums: sorted(library.albums).map(({ tracks, ...album }) => ({
      ...album,
      tracks: tracks.map(({ id }) => id),
    })),
    artists: sorted(library.artists).map(({ tracks, ...artist }) => ({
      ...artist,
      tracks: tracks.map(({ id }) => id),
    })),
    playlists: sorted(listPlaylists(library)).map(({ etag: _, ...playlist }) => playlist),
    images: library.models.albums.map(({ value, imageUrl }) => [value, imageUrl]).toSorted(),
    liked: library.models.playlists.find(({ value }) => value.includes("/liked.ttl"))?.tracks,
  };
};
const songsOn = async (load: () => ReturnType<typeof loadLibrary>, title: string) => {
  const album = (await load()).albums.find((album) => album.title === title);
  if (!album) throw new Error(`No ${title}`);
  return album.tracks as readonly MusicTrack[];
};
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("undoing a deletion", () => {
  it("protects all the demo song addresses before the first file write", async () => {
    const pod = createDemoPod({ root });
    const pending = new Set<string>();
    let files = 0;
    const fetch: Http = async (input, init) => {
      const url = String(input);
      if (method(init) === "PUT" && url.endsWith(".wav")) {
        expect(pending.delete(url)).toBe(true);
        files++;
      }
      return pod.fetch(input, init);
    };
    await ensureSample(
      { mode: "demo", fetch, storageUrl: root, webId },
      new Date(),
      async (urls) => {
        for (const url of urls) pending.add(url);
      },
    );
    expect(files).toBe(40);
    expect(pending.size).toBe(0);
  });
  it("puts an album back exactly: its songs, artist, cover, likes and places in playlists", async () => {
    const { pod, load } = await pods();
    const tracks = await songsOn(load, "Soft Horizons");
    const ids = tracks.map(({ id }) => id);
    // More than once, between others.
    await createPlaylist(pod.fetch, root, "often", "Often", "Twice is nice", [
      ids[0] as string,
      ...(await load()).tracks.slice(0, 3).map(({ id }) => id),
      ids[1] as string,
      ids[0] as string,
    ]);
    const before = await said(load);
    const removed = await removeTracks(pod.fetch, root, new Set(ids));
    expect((await load()).albums.some(({ title }) => title === "Soft Horizons")).toBe(false);
    await retryLikedSync(pod.fetch, root, await load());
    await restoreTracks(pod.fetch, root, removed);
    await retryLikedSync(pod.fetch, root, await load());
    expect(await said(load)).toEqual(before);
    // Once more changes nothing.
    await restoreTracks(pod.fetch, root, removed);
    expect(await said(load)).toEqual(before);
    for (const url of removed.files)
      expect((await pod.fetch(url, { method: "HEAD" })).status).toBe(200);
  });
  it("keeps what has been changed in between, and brings no deleted playlist back", async () => {
    const { pod, load } = await pods();
    const [first, second] = (await songsOn(load, "Soft Horizons")).map(({ id }) => id) as [
      string,
      string,
    ];
    const other = (await load()).tracks.find(({ id }) => id !== first && id !== second)
      ?.id as string;
    const make = (name: string) =>
      createPlaylist(pod.fetch, root, name, name, "", [first, other, second]);
    await make("kept");
    await make("gone");
    const removed = await removeTracks(pod.fetch, root, new Set([first]));
    const find = async (name: string) =>
      listPlaylists(await load()).find((list) => list.name === name) as MusicPlaylist;
    await editPlaylist(pod.fetch, root, await find("kept"), { kind: "rename", name: "Renamed" });
    await editPlaylist(pod.fetch, root, await find("Renamed"), { kind: "add", tracks: [other] });
    await deletePlaylist(pod.fetch, root, await find("gone"));
    await restoreTracks(pod.fetch, root, removed);
    expect((await find("Renamed")).tracks).toEqual([first, other, second, other]);
    expect(await find("gone")).toBeUndefined();
  });
  it("finishes on another try, whichever request fails", async () => {
    for (let at = 1; ; at++) {
      const { pod, load } = await pods();
      const ids = (await songsOn(load, "Soft Horizons")).map(({ id }) => id);
      const before = await said(load);
      const removed = await removeTracks(pod.fetch, root, new Set(ids));
      let count = 0;
      const failing: Http = async (input, init) => {
        const now = ++count === at;
        const response = await pod.fetch(input, init);
        // The answer gets lost, after the pod has done it.
        if (now) throw new TypeError("Failed to fetch");
        return response;
      };
      await restoreTracks(failing, root, removed).catch(() => {});
      await restoreTracks(pod.fetch, root, removed);
      const { liked: _was, ...expected } = before;
      const { liked: _is, ...now } = await said(load);
      expect(now).toEqual(expected);
      if (count < at) break;
    }
  });
  it("puts back a document of the song's own, with the parts of it that have no name", async () => {
    const { pod } = await pods();
    const url = `${musicRoot(root)}tracks/own.ttl`;
    const text = `@prefix s: <https://schema.org/>.
<#it> a s:MusicRecording; s:name "Own"; s:offers [ s:price "3"; s:seller [ s:name "Shop" ] ].`;
    await pod.fetch(url, { method: "PUT", body: text, headers: { "content-type": "text/turtle" } });
    const removed = await removeTracks(pod.fetch, root, new Set([`${url}#it`]));
    expect((await pod.fetch(url)).status).toBe(404);
    await restoreTracks(pod.fetch, root, removed);
    const { dataset } = await loadMusic(pod.fetch, url);
    expect(dataset.size).toBe(6);
    expect(new Track(`${url}#it`, dataset).title).toBe("Own");
  });
  it("tries again when the pod changes at the same moment, and gives up after a while", async () => {
    const { pod, load } = await pods();
    const [song] = await songsOn(load, "Soft Horizons");
    const id = song?.id as string;
    const removed = await removeTracks(pod.fetch, root, new Set([id]));
    let conflicts = 1;
    const racing: Http = async (input, init) => {
      if (method(init) === "PUT" && conflicts-- > 0) return new Response(null, { status: 412 });
      return pod.fetch(input, init);
    };
    await restoreTracks(racing, root, removed);
    expect((await load()).tracks.some((track) => track.id === id)).toBe(true);
    const again = await removeTracks(pod.fetch, root, new Set([id]));
    conflicts = 99;
    await expect(restoreTracks(racing, root, again)).rejects.toMatchObject({ status: 412 });
    const refusing: Http = async () => new Response(null, { status: 403 });
    await expect(restoreTracks(refusing, root, again)).rejects.toMatchObject({ status: 403 });
  });
});

describe("the files of deleted songs", () => {
  const account = { webId, storageUrl: root };
  it("wait for the end of the offer, also while the pointer holds it open", async () => {
    vi.useFakeTimers();
    const remove = vi.fn(async () => [] as string[]);
    const files = deletedFiles(account, remove);
    const id = files.keep(["https://deleting.test/music/files/a.mp3"]);
    let held = true;
    const ended = vi.fn();
    files.whileOffered(id, 8000, () => held, ended);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(remove).not.toHaveBeenCalled();
    held = false;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(ended).toHaveBeenCalledOnce();
    vi.useRealTimers();
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(localStorage.length).toBe(0));
    expect(await files.take(id)).toBeUndefined();
  });
  it("go when Music opens again after its page was closed, but not while Undo is offered", async () => {
    const left = vi.fn(async (urls: readonly string[]) => urls.slice(1));
    const files = deletedFiles(account, left);
    files.keep(["https://deleting.test/music/files/a.mp3", "https://deleting.test/music/files/b"]);
    const other = deletedFiles(account, left);
    await other.takeUp();
    expect(left).not.toHaveBeenCalled();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + WEEK);
    await other.takeUp();
    expect(left).toHaveBeenCalledOnce();
    // What couldn't be deleted is tried again, and can't be undone any more.
    await other.takeUp();
    expect(left).toHaveBeenLastCalledWith(["https://deleting.test/music/files/b"]);
    expect(localStorage.length).toBe(0);
    // Another account's stay.
    files.keep(["https://deleting.test/music/files/c"]);
    const others = vi.fn(async () => []);
    vi.spyOn(Date, "now").mockReturnValue(now + 2 * WEEK);
    await deletedFiles({ webId: `${root}other#me`, storageUrl: root }, others).takeUp();
    expect(others).not.toHaveBeenCalled();
  });
  it("work without a place to remember them, and ignore what is unreadable there", async () => {
    localStorage.setItem(
      `music:deleted-files:1:${JSON.stringify([webId, root])}`,
      '[1,{"id":"x"},{"id":"y","at":1,"files":[2]}]',
    );
    const remove = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const files = deletedFiles(account, remove);
    await files.takeUp();
    expect(remove).not.toHaveBeenCalled();
    vi.spyOn(Object.getPrototypeOf(localStorage) as Storage, "getItem").mockImplementation(() => {
      throw new Error("Blocked");
    });
    vi.spyOn(Object.getPrototypeOf(localStorage) as Storage, "setItem").mockImplementation(() => {
      throw new Error("Blocked");
    });
    const id = files.keep(["https://deleting.test/music/files/a.mp3"]);
    expect(await files.take(id)).toEqual(["https://deleting.test/music/files/a.mp3"]);
    expect(await files.take(id)).toBeUndefined();
  });
  // The entry was kept in memory only when reading failed as well, so Undo came too late at once.
  it("can be undone when the browser has no room to remember them", async () => {
    const refuse = vi
      .spyOn(Object.getPrototypeOf(localStorage) as Storage, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Full", "QuotaExceededError");
      });
    const files = deletedFiles(account, async () => []);
    const id = files.keep(["https://deleting.test/music/files/a.mp3"]);
    refuse.mockRestore();
    const later = files.keep(["https://deleting.test/music/files/b.mp3"]);
    expect(localStorage.length).toBe(1);
    expect(await files.take(id)).toEqual(["https://deleting.test/music/files/a.mp3"]);
    expect(await files.take(later)).toEqual(["https://deleting.test/music/files/b.mp3"]);
  });
  // The end of the first offer deleted a file that Undo of the second still brought back.
  it("stay while another deletion that needs them can be undone", async () => {
    vi.useFakeTimers();
    const gone: string[] = [];
    const files = deletedFiles(account, async (urls) => {
      gone.push(...urls);
      return [];
    });
    const offer = (urls: string[]) => {
      const id = files.keep(urls);
      files.whileOffered(
        id,
        8000,
        () => false,
        () => {},
      );
      return id;
    };
    offer(["a", "both"]);
    await vi.advanceTimersByTimeAsync(4_000);
    const second = offer(["b", "both"]);
    await vi.advanceTimersByTimeAsync(4_001);
    vi.useRealTimers();
    await vi.waitFor(() => expect(gone).toEqual(["a"]));
    expect(await files.take(second)).toEqual(["b", "both"]);
    expect(localStorage.length).toBe(0);
  });
  it("stay when they are needed again, and Undo is still offered", async () => {
    const remove = vi.fn(async (urls: readonly string[]) => urls);
    const files = deletedFiles(account, remove);
    await files.needed(["a"]);
    const id = files.keep(["a"]);
    const other = files.keep(["b", "c"]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + WEEK);
    await files.needed(["a", "b"]);
    expect(await files.take(id)).toEqual([]);
    await files.takeUp();
    expect(remove).toHaveBeenCalledExactlyOnceWith(["c"]);
    await files.needed(["c"]);
    expect(await files.take(other)).toBeUndefined();
    expect(localStorage.length).toBe(0);
  });
  it("keeps the old picture's version through cleanup failure and reopening", async () => {
    const pinned = { picture: '"original"' };
    const first = deletedFiles(account, async (urls) => urls);
    await first.discard(["picture"], pinned);
    const remove = vi.fn(async () => [] as string[]);
    await deletedFiles(account, remove).takeUp();
    expect(remove).toHaveBeenCalledExactlyOnceWith(["picture"], pinned);
    expect(localStorage.length).toBe(0);
  });
  it("doesn't recreate a signed-out account's queue when a cleanup finishes late", async () => {
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const files = deletedFiles(account, async (urls) => {
      started.resolve();
      await resume.promise;
      return urls;
    });
    const pending = files.discard(["old"]);
    await started.promise;
    localStorage.clear();
    resume.resolve();
    await pending;
    expect(localStorage.length).toBe(0);
  });
  it("preserves another tab's offer when this tab can write its queue again", async () => {
    const first = deletedFiles(account, async () => []);
    const second = deletedFiles(account, async () => []);
    vi.spyOn(Object.getPrototypeOf(localStorage) as Storage, "setItem").mockImplementationOnce(
      () => {
        throw new DOMException("Full", "QuotaExceededError");
      },
    );
    const a = first.keep(["a"]);
    const b = second.keep(["b"]);
    const c = first.keep(["c"]);
    expect(await second.take(b)).toEqual(["b"]);
    expect(await first.take(a)).toEqual(["a"]);
    expect(await first.take(c)).toEqual(["c"]);
    expect(localStorage.length).toBe(0);
  });
  it("serializes a new use with a cleanup in the same page without Web Locks", async () => {
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const order: string[] = [];
    const files = deletedFiles(account, async (urls) => {
      started.resolve();
      await resume.promise;
      order.push("removed");
      return urls;
    });
    const locks = navigator.locks;
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    try {
      const pending = files.discard(["cover"]);
      await started.promise;
      const needed = files.needed(["cover"]).then(() => order.push("needed"));
      await Promise.resolve();
      resume.resolve();
      await Promise.all([needed, pending]);
      expect(order).toEqual(["removed", "needed"]);
      expect(localStorage.length).toBe(0);
    } finally {
      Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
    }
  });
  it("remembers failed picture cleanups and waits for another tab's Undo before removing a shared picture", async () => {
    const remove = vi
      .fn(async (_files: readonly string[]) => [] as string[])
      .mockRejectedValueOnce(new Error("offline"));
    const files = deletedFiles(account, remove);
    const second = deletedFiles(account, remove);
    const id = files.keep(["song", "picture"]);
    await second.discard([]);
    await second.discard(["old", "picture"]);
    expect(remove).toHaveBeenCalledExactlyOnceWith(["old"]);
    await files.takeUp();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenLastCalledWith(["old"]);
    expect(await files.take(id)).toEqual(["song", "picture"]);
    expect(localStorage.length).toBe(0);
  });
  it("are named again when the pod can't delete them now", async () => {
    const { pod, load } = await pods();
    const [song] = await songsOn(load, "Soft Horizons");
    const { files } = await removeTracks(pod.fetch, root, new Set([song?.id as string]));
    const refusing: Http = async (input, init) =>
      method(init) === "DELETE" ? new Response(null, { status: 503 }) : pod.fetch(input, init);
    expect(await deleteUnused(refusing, root, files)).toEqual(files);
    const offline: Http = async (input, init) => {
      if (method(init) === "DELETE") throw new TypeError("Failed to fetch");
      return pod.fetch(input, init);
    };
    expect(await deleteUnused(offline, root, files)).toEqual(files);
    expect(await deleteUnused(pod.fetch, root, files)).toEqual([]);
    expect(await deleteUnused(pod.fetch, root, files)).toEqual([]);
  });
});

describe("in Music", () => {
  let music: ReturnType<typeof useMusic>;
  function Probe() {
    music = useMusic();
    return null;
  }
  async function open(child: ReactNode, http: Http) {
    const session = {
      mode: "demo",
      webId,
      storageUrl: root,
      displayName: "Listener",
      fetch: http,
      subscribe: () => () => {},
    } as unknown as PodSession;
    const view = await mount(
      h(MusicProvider, {
        session,
        children: h(PlayerProvider, {
          session,
          children: h(SharingProvider, { session, children: h("div", null, h(Probe), child) }),
        }),
      }),
    );
    await until(() => expect(music.status).toBe("ready"));
    return view;
  }
  const until = (check: () => void | Promise<void>) =>
    vi.waitFor(
      async () => {
        await act(async () => {});
        await check();
      },
      { timeout: 10_000 },
    );
  const named = (name: string, host: ParentNode = document) =>
    [...host.querySelectorAll<HTMLElement>("button, a, [role=menuitem]")].find(
      (item) => (item.getAttribute("aria-label") ?? item.textContent?.trim()) === name,
    ) as HTMLElement;
  const choose = async (menu: string, item: string) => {
    await key(named(menu), "ArrowDown");
    await key(named(item, document.querySelector('[role="menu"]') as Element), "Enter");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  };
  type Said = [string, { action: { label: string; onClick(): void } }];
  const offered = () => mocks.toast.mock.calls.at(-1) as Said;

  it("reads the library once for all expired offers and leaves the current Undo and failed files alone", async () => {
    const { pod } = await pods();
    const key = `music:deleted-files:1:${JSON.stringify([webId, root])}`;
    const file = (id: string) => `${musicRoot(root)}files/${id}.mp3`;
    const entries = [];
    for (const id of ["first", "failed", "last", "offered"]) {
      const url = file(id);
      const put = await pod.fetch(url, { method: "PUT", body: id, headers: { "content-type": "audio/mpeg" } });
      entries.push({ id, at: id === "offered" ? Date.now() : 0, files: [url], versions: { [url]: put.headers.get("etag") } });
    }
    localStorage.setItem(key, JSON.stringify(entries));
    let reads = 0;
    const send: Http = async (input, init) => {
      if (String(input) === musicRoot(root) && init?.cache === "no-store") reads++;
      if (String(input) === file("failed") && method(init) === "DELETE") return new Response(null, { status: 503 });
      return pod.fetch(input, init);
    };
    await open(null, send);
    await until(() => expect(JSON.parse(localStorage.getItem(key) ?? "[]")).toEqual([entries[1], entries[3]]));
    expect(pod.has(file("first"))).toBe(false);
    expect(pod.has(file("last"))).toBe(false);
    expect(pod.has(file("offered"))).toBe(true);
    expect(pod.has(file("failed"))).toBe(true);
    expect(reads).toBe(1);
  });

  it("keeps a long cleanup warning short enough to hear and check on a phone", async () => {
    const { pod } = await pods();
    const files = Array.from({ length: 23 }, (_, i) => `${musicRoot(root)}files/song-${i}.lrc`);
    const key = `music:deleted-files:1:${JSON.stringify([webId, root])}`;
    localStorage.setItem(key, JSON.stringify([{ id: "old", at: 0, files }]));
    await open(null, pod.fetch);
    await until(() => expect(mocks.toast.error).toHaveBeenCalled());
    const message = String(mocks.toast.error.mock.calls.at(-1)?.[0]);
    expect(message).toContain("song-0.lrc");
    expect(message).toContain("and 20 more");
    expect(message).not.toContain("song-22.lrc");
    expect(JSON.parse(localStorage.getItem(key) ?? "[]")).toEqual([{ id: "old", at: 0, files }]);
  });

  it("finishes a versionless deletion on opening Music and names a changed file that it kept", async () => {
    const { pod } = await pods();
    const base = `${musicRoot(root)}files/`;
    const key = `music:deleted-files:1:${JSON.stringify([webId, root])}`;
    const audio = `${base}ba7816bf8f01cfea414140de5dae2223.mp3`;
    const other = `${base}ba7816bf8f01cfea414140de5dae2223.wav`;
    await pod.fetch(audio, {
      method: "PUT",
      headers: { "Content-Type": "audio/mpeg" },
      body: "abc",
    });
    await pod.fetch(other, {
      method: "PUT",
      headers: { "Content-Type": "audio/wav" },
      body: "changed",
    });
    localStorage.setItem(key, JSON.stringify([{ id: "old", at: 0, files: [audio, other] }]));
    await open(null, pod.fetch);
    await until(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        expect.stringContaining("ba7816bf8f01cfea414140de5dae2223.wav"),
      ),
    );
    expect(pod.has(audio)).toBe(false);
    expect(await (await pod.fetch(other)).text()).toBe("changed");
    expect(JSON.parse(localStorage.getItem(key) ?? "[]")).toEqual([
      { id: "old", at: 0, files: [other] },
    ]);
  });

  it("deletes a song without a question, keeps the keyboard's place, and undoes it", async () => {
    const { pod, load } = await pods();
    const before = await said(load);
    await open(h(MusicScreen, { view: "tracks" }), pod.fetch);
    const [first, second] = [...document.querySelectorAll(".mus-row strong")].map(
      (title) => title.textContent as string,
    ) as [string, string];
    await choose(`More actions for ${first}`, "Delete");
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(named(`More actions for ${second}`));
    await until(() => expect(mocks.toast).toHaveBeenCalledOnce());
    const [label, { action }] = offered();
    expect([label, action.label]).toEqual([`Deleted “${first}”`, "Undo"]);
    expect((await load()).tracks).toHaveLength(before.tracks.length - 1);
    await act(async () => action.onClick());
    await until(async () => {
      expect(named(`More actions for ${first}`)).toBeTruthy();
      expect(music.saving).toBe(false);
    });
    const { liked: _was, ...expected } = before;
    const { liked: _is, ...now } = await said(load);
    expect(now).toEqual(expected);
    expect(localStorage.length).toBe(0);
  });
  it("deletes an album, and its files once Undo is over", async () => {
    const { pod, load } = await pods();
    const tracks = await songsOn(load, "Soft Horizons");
    const file = tracks[0]?.contentUrl as string;
    await open(
      h(MusicScreen, {
        view: "album",
        reference: albumHref(tracks[0]?.albumId as string)
          .split("/")
          .at(-1) as string,
      }),
      pod.fetch,
    );
    const timers = vi.spyOn(globalThis, "setTimeout");
    await choose("More actions for Soft Horizons", "Delete");
    expect(mocks.push).toHaveBeenCalledWith("/music/albums");
    await until(() => expect(offered()[0]).toBe("Deleted “Soft Horizons”"));
    expect((await pod.fetch(file, { method: "HEAD" })).status).toBe(200);
    const end = timers.mock.calls.find(([, ms]) => ms === 8000)?.[0] as () => void;
    await act(async () => end());
    expect(mocks.toast.dismiss).toHaveBeenCalled();
    await until(async () => expect((await pod.fetch(file, { method: "HEAD" })).status).toBe(404));
    expect(localStorage.length).toBe(0);
  });
  // The same bytes get the same address, so the end of the deletion took the file of the new song.
  it("keeps the file of a song that is added again before its deletion is final", async () => {
    const { pod, load } = await pods();
    await open(null, pod.fetch);
    const [song] = await songsOn(load, "Soft Horizons");
    const url = song?.contentUrl as string;
    const bytes = await (await pod.fetch(url)).arrayBuffer();
    const type = (await pod.fetch(url)).headers.get("content-type") as string;
    const file = { path: "Again.mp3", type, read: async () => bytes };
    // Its own address comes from its bytes.
    await act(async () => void (await music.addFiles([file])));
    const own = (await load()).tracks.find(({ title }) => title === "Again") ?? song;
    const timers = vi.spyOn(globalThis, "setTimeout");
    await act(async () => {
      const deleted = await music.removeTracks([own?.id as string]);
      deleted?.offered(() => {});
    });
    await act(async () => void (await music.addFiles([file])));
    const end = timers.mock.calls.find(([, ms]) => ms === 8000)?.[0] as () => void;
    await act(async () => end());
    await until(() => expect(localStorage.length).toBe(0));
    const now = (await load()).tracks.find(({ contentUrl }) => contentUrl === own?.contentUrl);
    expect(now).toBeTruthy();
    expect((await pod.fetch(own?.contentUrl as string, { method: "HEAD" })).status).toBe(200);
  });

  it("keeps the album picture that Undo still needs when another album replaces the same picture", async () => {
    const { pod, load } = await pods();
    const before = await load();
    const albums = before.albums.filter((album) => album.tracks.length).slice(0, 2);
    const first = albums[0] as (typeof albums)[number];
    const second = albums[1] as (typeof albums)[number];
    const url = `${musicRoot(root)}files/shared-cover.jpg`;
    await pod.fetch(url, {
      method: "PUT",
      body: "original",
      headers: { "Content-Type": "image/jpeg" },
    });
    for (const album of albums) {
      const doc = await loadMusic(pod.fetch, album.id.split("#")[0] as string);
      new Album(album.id, doc.dataset).imageUrl = url;
      await saveMusic(pod.fetch, root, doc.url, doc.dataset, { ifMatch: doc.etag as string });
    }
    await open(null, pod.fetch);
    let deleted: DeletedSongs | undefined;
    await act(async () => {
      deleted = await music.removeTracks(first.tracks.map((track) => track.id));
      expect(deleted?.albums).toContain(first.id);
      deleted?.offered(() => {});
    });
    await act(async () => {
      const saved = await music.editAlbum(second.id, {
        title: second.title,
        artist: second.artist,
        year: second.year,
        cover: new Blob(["new"], { type: "image/jpeg" }),
      });
      expect(saved).toBe(second.id);
    });
    expect(await (await pod.fetch(url)).text()).toBe("original");
    await act(async () => {
      await deleted?.undo();
    });
    const after = await load();
    expect(after.albums.find((album) => album.id === first.id)?.imageUrl).toBe(url);
    expect(after.albums.find((album) => album.id === second.id)?.imageUrl).not.toBe(url);
    expect(await (await pod.fetch(url)).text()).toBe("original");
  });
  it("keeps the files when putting the songs back fails, for another try", async () => {
    const { pod, load } = await pods();
    let refuse = false;
    await open(null, async (input, init) =>
      refuse && method(init) === "PUT"
        ? new Response(null, { status: 503 })
        : pod.fetch(input, init),
    );
    const [song] = await songsOn(load, "Soft Horizons");
    const id = song?.id as string;
    let deleted: DeletedSongs | undefined;
    await act(async () => {
      deleted = await music.removeTracks([id]);
      deleted?.offered(() => {});
    });
    const undo = () => (deleted as DeletedSongs).undo();
    refuse = true;
    await act(async () => {
      await expect(undo()).rejects.toThrow("not restored");
    });
    expect(localStorage.length).toBe(1);
    refuse = false;
    await act(async () => undo());
    expect((await load()).tracks.some((track) => track.id === id)).toBe(true);
    expect((await pod.fetch(song?.contentUrl as string, { method: "HEAD" })).status).toBe(200);
    await act(async () => {
      await expect(undo()).rejects.toThrow("have been deleted");
    });
  });
});
