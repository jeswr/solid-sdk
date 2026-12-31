// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before Radix imports.
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { type ReactNode, useContext, useEffect } from "react";
import type { AudioStatus } from "../src/apps/music/lib/browser/audio";
import type { MusicTrack } from "../src/apps/music/lib/data/library";
import {
  createDocument,
  loadLibrary,
  musicRoot,
  provision,
} from "../src/apps/music/lib/data/library";
import {
  createPlaylist,
  listPlaylists,
  type MusicPlaylist,
} from "../src/apps/music/lib/data/playlists";
import { historyShard, Store, Track } from "../src/apps/music/lib/model";
import { DownloadButton, useDownloadsKeepUp } from "../src/apps/music/components/downloads";
import { LIKED, listSongs } from "../src/apps/music/lib/collections";
import { smartId } from "../src/apps/music/lib/smart/saved";
import { MusicPlayer, usePlayingHere } from "../src/apps/music/components/player";
import { AddSongs, AddToPlaylist } from "../src/apps/music/components/playlist-dialogs";
import { MusicScreen } from "../src/apps/music/components/music-screen";
import { recordPlay } from "../src/apps/music/lib/data/history";
import { MusicPlayback } from "../src/apps/music/playback/music-playback";
import {
  createPlaybackStore,
  PlaybackContext,
  type PlaybackStore,
} from "../src/apps/music/playback/store";
import { DownloadsProvider, useDownloads } from "../src/apps/music/state/downloads-context";
import { MusicProvider, type MusicSnapshot, useMusic } from "../src/apps/music/state/music-context";
import { PlayerProvider, usePlayer } from "../src/apps/music/state/player-context";
import { SharingProvider } from "../src/apps/music/state/sharing-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { settleCopies } from "../src/lib/session/device-databases";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";

vi.stubGlobal("matchMedia", window.matchMedia);
vi.stubGlobal("FormData", window.FormData);
// The sliders look for the form around them.
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
const mocks = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
  push: vi.fn(),
  remember: vi.fn(),
  audio: (_status: Partial<AudioStatus>) => {},
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => "/music",
}));
vi.mock("../src/shell/sync/service-worker", () => ({ rememberPage: mocks.remember }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("../src/apps/music/lib/browser/audio", () => ({
  mediaPlaybackState: vi.fn(),
  mediaPosition: () => {},
  mediaSession: () => () => {},
  createAudioEngine: (_fetch: unknown, _root: string, update: (status: AudioStatus) => void) => {
    const now = { elapsed: 0, duration: 0, listened: 0, error: "" };
    mocks.audio = (status) =>
      update({ ...now, playing: true, wantsPlay: true, loading: false, ...status });
    return {
      prime: vi.fn(),
      load: async () => mocks.audio({}),
      restart: vi.fn(),
      play: vi.fn(),
      pause: vi.fn(),
      seek: vi.fn(),
      stop: () => mocks.audio({ playing: false, wantsPlay: false }),
      volume: vi.fn(),
      prepare: vi.fn(),
      dispose: vi.fn(),
    };
  },
}));

vi.mock("../src/apps/music/playback/playback-host", () => {
  throw new Error("Offline");
});

const root = "https://fixes.test/";
let music: ReturnType<typeof useMusic>;
let player: ReturnType<typeof usePlayer>;
function Probe() {
  music = useMusic();
  player = usePlayer();
  return null;
}
type Fetch = typeof globalThis.fetch;
async function open(
  child: ReactNode = null,
  { songs = 3, wrap = (fetch: Fetch): Fetch => fetch, downloads = false } = {},
) {
  const pod = createDemoPod({ root });
  await provision(pod.fetch, root, { webId: `${root}profile#me`, mode: "demo" });
  const url = `${musicRoot(root)}tracks/a.ttl`;
  const dataset = new Store();
  for (let i = 0; i < songs; i++) {
    const track = new Track(`${url}#${i}`, dataset).stampType();
    track.title = `Song ${String(i).padStart(4, "0")}`;
    track.contentUrl = `${musicRoot(root)}files/${i}.wav`;
  }
  await createDocument(pod.fetch, root, url, dataset);
  await createPlaylist(pod.fetch, root, "one", "Mix", "For Sunday");
  const session = {
    mode: "demo",
    webId: `${root}profile#me`,
    storageUrl: root,
    displayName: "Listener",
    fetch: wrap(pod.fetch),
    subscribe: () => () => {},
  } as unknown as PodSession;
  const app = h(MusicProvider, {
    session,
    children: h(PlayerProvider, {
      session,
      children: h(SharingProvider, { session, children: h("div", null, h(Probe), child) }),
    }),
  });
  const view = await mount(downloads ? h(DownloadsProvider, { session, children: app }) : app);
  await vi.waitFor(
    async () => {
      await act(async () => {});
      expect(music.status).toBe("ready");
    },
    { timeout: 15_000 },
  );
  return { pod, view };
}
const tracks = () => music.snapshot?.library.tracks ?? [];
const named = (name: string, host: ParentNode = document) =>
  [...host.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent?.trim()) === name,
  ) as HTMLElement;
const settled = () =>
  vi.waitFor(async () => {
    await act(async () => {});
    expect(music.saving).toBe(false);
  });
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => vi.stubGlobal("IntersectionObserver", undefined));

const { IDBFactory: Factory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
function withDevice(online: () => boolean, files: Fetch) {
  vi.stubGlobal("indexedDB", new Factory());
  return {
    downloads: true,
    wrap:
      (fetch: Fetch): Fetch =>
      async (input, init) => {
        if (!online()) throw new TypeError("Failed to fetch");
        return String(input).endsWith(".wav") ? files(input, init) : fetch(input, init);
      },
  };
}
const sound: Fetch = async () =>
  new Response("sound", { headers: { "Content-Type": "audio/wav" } });
let device: ReturnType<typeof useDownloads>;
function DeviceProbe() {
  device = useDownloads();
  return null;
}
const until = (check: () => void) =>
  vi.waitFor(
    async () => {
      await act(async () => {});
      check();
    },
    { timeout: 15_000 },
  );

it("keeps the library and downloaded songs without a connection, and only those can be played", async () => {
  let online = true;
  await open(
    h("div", null, h(DeviceProbe), h(MusicScreen, { view: "tracks" })),
    withDevice(() => online, sound),
  );
  const [first, second] = tracks().map(({ contentUrl }) => contentUrl as string);
  await act(async () => device.download([first as string]));
  await until(() => expect(device.kept.has(first as string)).toBe(true));
  expect(music.snapshot?.downloaded?.size).toBe(1);
  // The copy of the library is made by reading it once more.
  await act(async () => music.refresh());
  online = false;
  await act(async () => music.refresh());
  expect(music.status).toBe("ready");
  expect(music.snapshot?.offline).toBe(true);
  expect(music.snapshot?.failures).toEqual([]);
  expect(tracks().map(({ contentUrl }) => contentUrl)).toEqual([first, undefined, undefined]);
  expect(document.body.textContent).toContain("All songsDownloaded");
  online = true;
  await act(async () => window.dispatchEvent(new Event("online")));
  await until(() => expect(tracks()[1]?.contentUrl).toBe(second));

  await act(async () => device.remove([first as string]));
  await until(() => expect(device.kept.size).toBe(0));
  expect(music.snapshot?.downloaded).toBeUndefined();
});

// One dropped request made every song that isn't downloaded unplayable, as if there were no connection.
it("a history that can't be read leaves the other songs playable, and nothing is removed for a copy", async () => {
  let broken = "";
  const available = withDevice(() => true, sound);
  const { pod } = await open(h(DeviceProbe), {
    downloads: true,
    wrap: (fetch) => (input, init) =>
      broken && String(input).includes(broken) && !init?.method
        ? Promise.reject(new TypeError("Failed to fetch"))
        : available.wrap(fetch)(input, init),
  });
  const urls = tracks().map(({ contentUrl }) => contentUrl as string);
  await act(async () => device.download(urls.slice(0, 1)));
  await until(() => expect(device.kept.size).toBe(1));
  await act(async () => music.refresh());
  broken = "history";
  await act(async () => music.refresh());
  expect(music.snapshot?.offline).toBe(false);
  expect(tracks().map(({ contentUrl }) => contentUrl)).toEqual(urls);

  // A song that is newer than the copy of the library leaves neither the queue nor this device.
  const url = `${musicRoot(root)}tracks/new.ttl`;
  const added = new Track(`${url}#it`, new Store()).stampType();
  added.title = "Song 9999";
  added.contentUrl = `${musicRoot(root)}files/new.wav`;
  await createDocument(pod.fetch, root, url, added.dataset as Store);
  await act(async () => music.refresh());
  expect(tracks()).toHaveLength(4);
  await act(async () => player.playTracks(tracks()));
  await act(async () => device.download([added.contentUrl as string]));
  await until(() => expect(device.kept.size).toBe(2));
  broken = musicRoot(root);
  await act(async () => music.refresh());
  expect(tracks()).toHaveLength(3);
  expect(music.snapshot?.offline).toBe(false);
  expect(player.queue.entries).toHaveLength(4);
  expect(device.kept.size).toBe(2);
});

/** Music with a device to keep songs on, and three songs that are not on it yet. */
async function openDevice(files: Fetch = sound) {
  const pod = { online: true, files, asked: [] as string[] };
  const options = withDevice(
    () => pod.online,
    (input, init) => {
      pod.asked.push(String(input));
      return pod.files(input, init);
    },
  );
  const { pod: storage } = await open(h(DeviceProbe), options);
  const urls = tracks().map(({ contentUrl }) => contentUrl as string);
  return { pod, storage, urls };
}
const said = () => mocks.toast.error.mock.calls.map(([text]) => text);
/** An answer that never comes, until nobody waits for it. */
const silence: Fetch = (_input, init) =>
  new Promise((_resolve, reject) =>
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
  );
const databaseOf = async () =>
  (await indexedDB.databases()).map(({ name }) => name as string).filter(Boolean);

it("gives up the songs that the pod refuses, says how many, and takes the others", async () => {
  const { pod, urls } = await openDevice(async (input, init) =>
    String(input).endsWith("1.wav") ? sound(input, init) : new Response("no", { status: 500 }),
  );
  await act(async () => device.download(urls));
  await until(() => expect(device.waiting.size).toBe(0));
  expect(said()).toEqual(["Couldn’t download 2 songs. Please try again."]);
  expect([...device.kept.keys()]).toEqual([urls[1]]);
  // What is here already is not fetched again.
  pod.asked.length = 0;
  await act(async () => device.download([urls[1] as string]));
  expect(device.waiting.size).toBe(0);
  expect(pod.asked).toEqual([]);
});

it("stops downloads that nobody wants any more, also one that is just being saved", async () => {
  const { pod, urls } = await openDevice(silence);
  await act(async () => device.download(urls));
  expect(device.waiting.size).toBe(3);
  await act(async () => device.remove(urls));
  await until(() => expect(device.waiting.size).toBe(0));
  pod.files = async () => {
    const file = new Response("sound", { headers: { "Content-Type": "audio/wav" } });
    // The whole file is here when Stop is pressed.
    vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementationOnce(async () => {
      device.remove([urls[0] as string]);
      return new ArrayBuffer(5);
    });
    return file;
  };
  await act(async () => device.download([urls[0] as string]));
  await until(() => expect(device.waiting.size).toBe(0));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(device.kept.size).toBe(0);
  pod.files = sound;
  expect((await openAgain()).kept.size).toBe(0);
  expect(said()).toEqual([]);
});
/** What a new visit to Music finds on the device. */
async function openAgain({ online = true } = {}) {
  const kept = indexedDB;
  const options = withDevice(() => online, sound);
  vi.stubGlobal("indexedDB", kept);
  await open(h(DeviceProbe), options);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return device;
}

// They used to leave the list of someone who stayed, and only came back at the next visit.
it("keeps songs waiting while the pod can't be reached, and goes on by itself once it can", async () => {
  const { pod, urls } = await openDevice();
  pod.files = async (input, init) => {
    if (pod.asked.length > 1) throw new TypeError("Failed to fetch");
    return sound(input, init);
  };
  await act(async () => device.download(urls));
  await until(() => expect(said()).toHaveLength(1));
  expect(said()).toEqual(["Your pod can’t be reached. 2 songs will be downloaded when it can."]);
  expect(device.kept.size).toBe(1);
  expect(device.waiting.size).toBe(2);
  // Still away: nothing more is said.
  await act(async () => music.refresh());
  expect(device.waiting.size).toBe(2);
  pod.files = sound;
  await act(async () => window.dispatchEvent(new Event("online")));
  await until(() => expect(device.kept.size).toBe(3));
  expect(device.waiting.size).toBe(0);
  expect(said()).toHaveLength(1);
});

it("goes on at the next visit with what was left, one song that never answers aside", async () => {
  const { pod, urls } = await openDevice(silence);
  await act(async () => device.download(urls));
  await until(() => expect(pod.asked).toHaveLength(1));
  await openAgain();
  await until(() => expect(device.kept.size).toBe(3));
  expect(said()).toEqual([]);

  const other = await openDevice(async (input, init) => {
    if (String(input).endsWith("0.wav")) throw new TypeError("The pod stopped answering");
    return sound(input, init);
  });
  await act(async () => device.download(other.urls));
  await until(() => expect(device.kept.size).toBe(2));
  await until(() => expect(said()).toHaveLength(1));
  expect([...device.waiting]).toEqual([other.urls[0]]);
});

// The demo used to stop at its own first question, and pages that were never opened were missing.
it("opens from nothing without a connection, with what was downloaded", async () => {
  const { urls } = await openDevice();
  expect(mocks.remember).not.toHaveBeenCalled();
  await act(async () => device.download(urls.slice(0, 1)));
  await until(() => expect(device.kept.size).toBe(1));
  const pages = mocks.remember.mock.calls.map(([path]) => path);
  expect(pages).toEqual(expect.arrayContaining(["/music", "/music/playlists"]));
  await act(async () => music.refresh());
  await openAgain({ online: false });
  expect(music.snapshot?.offline).toBe(true);
  expect(tracks().map(({ contentUrl }) => contentUrl)).toEqual([urls[0], undefined, undefined]);
});

it("says that the device is full once, and asks for no more songs", async () => {
  const { pod, urls } = await openDevice();
  const full = new DOMException("No room", "QuotaExceededError");
  vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValueOnce(full);
  await act(async () => device.download(urls));
  await until(() => expect(device.waiting.size).toBe(0));
  await until(() => expect(said()).toHaveLength(1));
  expect(said()).toEqual(["This device is full, so 3 songs couldn’t be downloaded."]);
  expect(pod.asked).toHaveLength(1);
  // It was not only for this visit.
  expect((await openAgain()).kept.size).toBe(0);
});

it("says so where the browser has no place for songs, instead of downloading for ever", async () => {
  const { urls } = await openDevice();
  vi.stubGlobal("indexedDB", undefined);
  await act(async () => device.download(urls));
  await until(() => expect(device.waiting.size).toBe(0));
  expect(said()).toEqual(["Couldn’t download 3 songs. Please try again."]);
});

// Songs used to look downloaded after their copies had gone, and new downloads never ended.
it("notices that the copies were cleared, and can download again", async () => {
  const { urls } = await openDevice();
  await act(async () => device.download(urls.slice(0, 2)));
  await until(() => expect(device.kept.size).toBe(2));
  const account = { webId: `${root}profile#me`, storageUrl: root };
  await act(async () => {
    await settleCopies([account], { remove: true });
  });
  await until(() => expect(device.kept.size).toBe(0));
  await act(async () => music.refresh());
  // Nothing that names the account is made again by an open page.
  expect(await databaseOf()).toEqual([]);
  await act(async () => device.download(urls.slice(0, 1)));
  await until(() => expect(device.kept.size).toBe(1));
});

it("lets go of songs that left the library, those still on their way included", async () => {
  const { pod, storage, urls } = await openDevice();
  await act(async () => device.download(urls.slice(0, 1)));
  await until(() => expect(device.kept.size).toBe(1));
  pod.files = silence;
  await act(async () => device.download(urls.slice(1)));
  const document = `${musicRoot(root)}tracks/a.ttl`;
  await storage.fetch(document, { method: "DELETE" });
  await createDocument(storage.fetch, root, document, new Store());
  await act(async () => music.refresh());
  await until(() => expect(device.kept.size).toBe(0));
  expect(device.waiting.size).toBe(0);
});

// The message used to appear before the save, and also when the save failed.
it.each([true, false])("says that songs were added only once they are (saved: %s)", async (ok) => {
  const save = deferred<void>();
  const close = vi.fn();
  const added = vi.fn();
  await open(
    h(AddToPlaylist, {
      trackIds: [`${musicRoot(root)}tracks/a.ttl#0`],
      open: true,
      onOpenChange: close,
      onAdded: added,
    }),
    {
      wrap: (fetch) => async (input, init) => {
        if (init?.method !== "PUT" || !String(input).endsWith("one.ttl")) return fetch(input, init);
        await save.promise;
        return ok ? fetch(input, init) : new Response(null, { status: 500 });
      },
    },
  );
  const choice = [...document.querySelectorAll<HTMLElement>(".mus-playlist-picker button")][0];
  await click(choice as HTMLElement);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(music.saving).toBe(true);
  });
  expect(close).not.toHaveBeenCalled();
  expect(added).not.toHaveBeenCalled();
  expect(mocks.toast.success).not.toHaveBeenCalled();
  await act(async () => save.resolve());
  await settled();
  if (ok) {
    expect(mocks.toast.success).toHaveBeenCalledWith("Added to Mix");
    expect(close).toHaveBeenCalledWith(false);
    expect(added).toHaveBeenCalledOnce();
  } else {
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalled();
    expect(music.notice).not.toContain("other moves and removals");
    expect(close).not.toHaveBeenCalled();
    expect(added).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("add");
  }
});

function KeepUp() {
  useDownloadsKeepUp();
  return null;
}
it("downloads what joins a downloaded playlist, but nothing that was taken off this device", async () => {
  const mix = () => music.snapshot?.playlists.find(({ name }) => name === "Mix") as MusicPlaylist;
  const add = (...songs: string[]) =>
    act(async () => void (await music.edit(mix(), { kind: "add", tracks: songs })));
  const page = h(
    "div",
    null,
    h(DeviceProbe),
    h(KeepUp),
    h(function Page() {
      const snapshot = useMusic().snapshot as MusicSnapshot;
      const { id } = snapshot.playlists[0] as MusicPlaylist;
      return h(DownloadButton, { id, name: "Mix", tracks: listSongs(snapshot, root, id) });
    }),
  );
  await open(
    h(function WhenReady() {
      return useMusic().snapshot ? page : null;
    }),
    withDevice(() => true, sound),
  );
  const ids = tracks().map(({ id }) => id);
  const urls = tracks().map(({ contentUrl }) => contentUrl as string);
  await add(ids[0] as string);
  await settled();
  expect(device.kept.size).toBe(0);
  await click(named("Download Mix"));
  await until(() => expect([...device.kept.keys()]).toEqual([urls[0]]));
  await add(ids[1] as string);
  await until(() => expect([...device.kept.keys()]).toEqual([urls[0], urls[1]]));
  // One song's own "Remove download" stands, whatever else is added.
  await act(async () => device.remove([urls[0] as string]));
  await until(() => expect(device.kept.size).toBe(1));
  await add(ids[2] as string);
  await until(() => expect([...device.kept.keys()]).toEqual([urls[1], urls[2]]));

  // Taking the whole download away ends it.
  await click(named("Download Mix"));
  await until(() => expect(device.kept.size).toBe(3));
  await click(named("Remove the download of Mix"));
  await until(() => expect(device.kept.size).toBe(0));
  await act(async () => music.refresh());
  expect(device.waiting.size).toBe(0);
  expect(device.kept.size).toBe(0);
});
it("says whose songs any list that can be downloaded has now", async () => {
  await open();
  const snapshot = music.snapshot as MusicSnapshot;
  const count = (id: string) => listSongs(snapshot, root, id).length;
  await act(async () => music.like(tracks()[0]?.id as string, true));
  expect(count(LIKED)).toBe(0);
  expect(listSongs(music.snapshot as MusicSnapshot, root, LIKED)).toHaveLength(1);
  expect(count(tracks()[0]?.albumId as string)).toBeGreaterThan(0);
  expect(count(smartId(root, "recently-added"))).toBe(3);
  expect(count("https://elsewhere.test/#gone")).toBe(0);
  await settled();
});

it("finds a song in a playlist, shows it in another order, and edits the right place", async () => {
  await open(
    h(function Page() {
      const [list] = useMusic().snapshot?.playlists ?? [];
      return list ? h(MusicScreen, { view: "playlist", reference: encodeRef(list.id) }) : null;
    }),
  );
  const mix = () => music.snapshot?.playlists[0] as MusicPlaylist;
  const ids = tracks().map(({ id }) => id);
  const [a, b, c] = ids as [string, string, string];
  await act(async () => void (await music.edit(mix(), { kind: "add", tracks: [c, a, b, a] })));
  await settled();
  const titles = () =>
    [...document.querySelectorAll(".mus-row strong")].map((title) => title.textContent);
  const select = document.querySelector('[aria-label="Sort playlist"]') as HTMLSelectElement;
  const sort = (value: string) =>
    act(async () => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  expect(titles()).toEqual(["Song 0002", "Song 0000", "Song 0001", "Song 0000"]);
  await sort("title");
  expect(titles()).toEqual(["Song 0000", "Song 0000", "Song 0001", "Song 0002"]);
  // Nothing about the playlist has changed, and its songs can't be moved while it looks different.
  expect(mix().tracks).toEqual([c, a, b, a]);
  expect(document.querySelector("[data-mus-handle]")).toBeNull();
  await click(named("Play"));
  expect(player.queue.entries.map(({ track }) => track.id)).toEqual([a, a, b, c]);

  await click(named("Find in this playlist"));
  const field = document.querySelector('input[aria-label="Find in this playlist"]');
  expect(document.activeElement).toBe(field);
  const type = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
      field?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await type("0000");
  expect(titles()).toEqual(["Song 0000", "Song 0000"]);
  expect(document.querySelector(".mus-found")?.textContent).toBe("2 of 4");
  // The second of the two found is the last one of the playlist.
  const trigger = document.querySelectorAll('[aria-label="More actions for Song 0000"]')[1];
  await act(async () => (trigger as HTMLElement).focus());
  await key(trigger as Element, "ArrowDown");
  expect(named("Move up")).toBeUndefined();
  await key(named("Remove from playlist"), "Enter");
  await settled();
  expect(mix().tracks).toEqual([c, a, b]);
  await until(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe("More actions for Song 0000"),
  );
  await type("nothing like it");
  expect(document.body.textContent).toContain("nothing like it");
  await click(named("Show all songs"));
  expect(titles()).toHaveLength(3);
  expect(document.activeElement).toBe(field);
  await key(field as Element, "Escape");
  await until(() => expect(document.activeElement).toBe(named("Find in this playlist")));
  await sort("own");
  expect(titles()).toEqual(["Song 0002", "Song 0000", "Song 0001"]);
  expect(document.querySelectorAll("[data-mus-handle]")).toHaveLength(3);
});

it("deletes a playlist at once and brings it back with Undo", async () => {
  const id = `${musicRoot(root)}playlists/one.ttl#it`;
  const { pod, view } = await open(h(MusicScreen, { view: "playlist", reference: encodeRef(id) }));
  await act(async () => {
    await music.edit(music.snapshot?.playlists[0] as never, {
      kind: "add",
      tracks: tracks().map((track) => track.id),
    });
  });
  const trigger = named("More actions for Mix", view.host);
  await act(async () => trigger.focus());
  await key(trigger, "ArrowDown");
  await key(named("Delete"), "Enter");
  await settled();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(mocks.push).toHaveBeenCalledWith("/music/playlists");
  const saved = async () => listPlaylists(await loadLibrary(pod.fetch, root));
  expect(await saved()).toEqual([]);
  const [label, options] = mocks.toast.mock.calls[0] as [
    string,
    { action: { label: string; onClick(): void } },
  ];
  expect([label, options.action.label]).toEqual(["Deleted “Mix”", "Undo"]);
  await act(async () => options.action.onClick());
  await settled();
  expect(await saved()).toMatchObject([
    { id, name: "Mix", description: "For Sunday", tracks: tracks().map((track) => track.id) },
  ]);
  expect(music.snapshot?.playlists).toHaveLength(1);
});

it("corrects a song's track and disc number, and says when they are no numbers", async () => {
  await open(h(MusicScreen, { view: "tracks" }));
  const song = tracks()[1] as MusicTrack;
  const trigger = named(`More actions for ${song.title}`);
  await act(async () => trigger.focus());
  await key(trigger, "ArrowDown");
  await key(named("Edit details…"), "Enter");
  await vi.waitFor(() => expect(document.querySelector('input[name="track"]')).not.toBeNull());
  const field = (name: string) =>
    document.querySelector<HTMLInputElement>(`input[name="${name}"]`) as HTMLInputElement;
  const save = () =>
    act(async () =>
      field("track").form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
  expect([field("track").value, field("disc").value]).toEqual(["", ""]);
  for (const wrong of ["0", "2/9", "first", "-1", "1.5"]) {
    field("track").value = wrong;
    await save();
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
      "whole numbers from 1",
    );
  }
  field("track").value = "07";
  field("disc").value = "2";
  await save();
  await settled();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(tracks().find(({ id }) => id === song.id)).toMatchObject({
    trackNumber: 7,
    discNumber: 2,
  });
});

it("takes a deleted song out of the queue and a new title into it", async () => {
  await open();
  await act(async () => player.playTracks(tracks()));
  const [first, second] = tracks() as [MusicTrack, MusicTrack];
  await act(async () => {
    await music.editTrack(second.id, {
      title: "Renamed",
      artist: second.artist,
      album: second.albumTitle,
      genre: "",
    });
  });
  await act(async () => {
    await music.removeTracks([first.id]);
  });
  await settled();
  expect(player.queue.entries.map(({ track }) => track.title)).toEqual(["Renamed", "Song 0002"]);
  expect(player.current?.title).toBe("Renamed");
});

it("puts songs back into a playlist except those that were deleted meanwhile", async () => {
  await open();
  const ids = tracks().map(({ id }) => id);
  const mix = () => (music.snapshot as NonNullable<typeof music.snapshot>).playlists[0] as never;
  await act(async () =>
    music.edit(mix(), { kind: "add", tracks: [...ids, "https://gone.test/#x"] }),
  );
  const takeOut = async (positions: number[]) => {
    let undo: Awaited<ReturnType<typeof music.takeOut>>;
    await act(async () => {
      undo = await music.takeOut(mix(), positions);
    });
    return () => act(async () => undo?.());
  };
  // One that was unavailable already comes back as it was.
  const both = await takeOut([0, 1, 3]);
  await act(async () => music.removeTracks([ids[1] as string]));
  await both();
  await settled();
  const now = () => music.snapshot?.playlists[0]?.tracks;
  expect(now()).toEqual([ids[0], ids[2], "https://gone.test/#x"]);
  const last = await takeOut([1]);
  await act(async () => music.removeTracks([ids[2] as string]));
  await expect(last()).rejects.toThrow("no longer in your library");
  expect(now()).toEqual([ids[0], "https://gone.test/#x"]);
});

it.each([
  "Escape",
  "Clear selection",
  "Add to queue",
  "Add to playlist",
])("keeps the keyboard's place in the list when %s ends the selection", async (end) => {
  const { view } = await open(h(MusicScreen, { view: "tracks" }));
  await act(async () => player.playTracks(tracks()));
  const row = () => view.host.querySelector('[data-row="1"]') as HTMLElement;
  const more = named(`More actions for ${tracks()[1]?.title}`, row());
  await act(async () => more.focus());
  await key(more, "ArrowDown");
  await key(named("Select"), "Enter");
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("checkbox"));
  if (end === "Escape") await key(document.activeElement as HTMLElement, end);
  else {
    await act(async () => named(end).focus());
    await click(named(end));
  }
  if (end === "Add to playlist") {
    const mix = [...document.querySelectorAll<HTMLElement>("[role=dialog] button")].find((button) =>
      button.textContent?.startsWith("Mix"),
    );
    await click(mix as HTMLElement);
    await settled();
  }
  expect(view.host.querySelector(".mus-selection")).toBeNull();
  // It was on the page's body, so that Tab began at the top again.
  expect(row().contains(document.activeElement)).toBe(true);
  expect((document.activeElement as HTMLElement).tabIndex).toBe(0);
});

it("leaves the focus alone when a selection ends that the keyboard was not in", async () => {
  const { view } = await open(h(MusicScreen, { view: "tracks" }));
  await act(async () =>
    view.host
      .querySelector('[data-row="1"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })),
  );
  expect(view.host.querySelector(".mus-selection")).not.toBeNull();
  await act(async () => (document.activeElement as HTMLElement | null)?.blur());
  await key(document.body, "Escape");
  expect(view.host.querySelector(".mus-selection")).toBeNull();
  expect(document.activeElement).toBe(document.body);
});

it("keeps the queue when a song could not be read", async () => {
  let broken = false;
  await open(null, {
    wrap: (fetch) => async (input, init) =>
      broken && String(input).endsWith("a.ttl") && !init?.method
        ? new Response(null, { status: 404 })
        : fetch(input, init),
  });
  await act(async () => player.playTracks(tracks()));
  broken = true;
  await act(async () => music.refresh());
  expect(tracks()).toHaveLength(0);
  expect(player.queue.entries).toHaveLength(3);
});

it("draws a long queue around the current song and a long picker from the top", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  function Picker() {
    const playlist = useMusic().snapshot?.playlists[0];
    return playlist ? h(AddSongs, { playlist }) : null;
  }
  const { view } = await open(h("div", null, h(MusicPlayer), h(Picker)), { songs: 1_000 });
  await act(async () => player.playTracks(tracks(), { from: 700 }));
  await click(named("Open queue", view.host));
  const rows = () => [...document.querySelectorAll<HTMLElement>(".mus-queue li[aria-posinset]")];
  expect(rows()).toHaveLength(150);
  expect(rows()[0]?.getAttribute("aria-posinset")).toBe("681");
  expect(rows()[0]?.getAttribute("aria-setsize")).toBe("1000");
  await click(named("Show earlier songs"));
  expect(rows()[0]?.getAttribute("aria-posinset")).toBe("531");
  // Moving on within the queue keeps the current song among what is drawn.
  await act(async () => player.jump(player.queue.entries[10]?.id ?? ""));
  expect(document.querySelector('.mus-queue [aria-current="true"]')?.textContent).toContain(
    "Song 0010",
  );
  expect(rows().length).toBeLessThanOrEqual(300);
  await key(document.activeElement as HTMLElement, "Escape");
  await click(named("Add songs", view.host));
  expect(document.querySelectorAll(".mus-song-picker label")).toHaveLength(150);
});

it("knows a playlist is playing when it holds a song twice", async () => {
  let here = false;
  function Here() {
    const { snapshot } = useMusic();
    const [first, second] = snapshot?.library.tracks ?? [];
    here = usePlayingHere(first && second ? [first, second, first] : []);
    return null;
  }
  await open(h(Here));
  const [first, second] = tracks() as [MusicTrack, MusicTrack];
  await act(async () => player.playTracks([first, second, first]));
  expect(here).toBe(true);
});

it("says when the player could not be loaded, and offers to try again", async () => {
  const store = createPlaybackStore();
  const { view } = await open();
  await view.unmount();
  const pod = createDemoPod({ root });
  const session = { fetch: pod.fetch, storageUrl: root, webId: "x", mode: "demo" };
  const again = await mount(
    h(PlaybackContext, {
      value: store,
      children: h(MusicProvider, {
        session: { ...session, subscribe: () => () => {} } as unknown as PodSession,
        children: h(PlayerProvider, {
          session: session as unknown as PodSession,
          children: h(MusicPlayer),
        }),
      }),
    }),
  );
  await act(async () => store.fail());
  expect(again.host.querySelector('[role="alert"]')?.textContent).toContain(
    "Couldn’t load the music player",
  );
  await click(named("Retry", again.host));
  expect(store.failed).toBe(false);
  expect(again.host.querySelector('[role="alert"]')).toBeNull();
});

it("offers Retry when the player's code does not arrive, and asks for it again", async () => {
  let store: PlaybackStore | undefined;
  function Asks() {
    store = useContext(PlaybackContext);
    useEffect(() => store?.want(), []);
    return null;
  }
  await mount(h(MusicPlayback, null, h(Asks)));
  const missed = () => vi.waitFor(() => expect(store?.failed).toBe(true));
  await act(missed);
  await act(async () => store?.retry());
  await act(missed);
});

it("names near days and writes the others the reader's way", async () => {
  const { pod, view } = await open(h(MusicScreen, { view: "history" }));
  const now = new Date();
  const ago = (days: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 0, 0, 1);
  for (const days of [0, 1, 3, 40])
    await recordPlay(pod.fetch, root, {
      iri: `${historyShard(musicRoot(root), ago(days))}#d${days}`,
      trackIri: `${musicRoot(root)}tracks/a.ttl#0`,
      startTime: ago(days),
    });
  await act(async () => music.refresh());
  expect([...view.host.querySelectorAll(".mus-timeline h2")].map((day) => day.textContent)).toEqual(
    [
      "Today",
      "Yesterday",
      ago(3).toLocaleDateString(undefined, { weekday: "long" }),
      new Intl.DateTimeFormat(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(ago(40)),
    ],
  );
});

it("remembers which sleep time was chosen, and leaves nothing to press after the last song", async () => {
  const { view } = await open(h(MusicPlayer));
  await act(async () => player.playTracks(tracks()));
  await act(async () =>
    player.setSleep({ kind: "time", until: Date.now() + 30 * 60_000, minutes: 30 }),
  );
  const moon = named("Sleep timer: 30 minutes left", view.host);
  await act(async () => moon.focus());
  await key(moon, "ArrowDown");
  expect(document.querySelector('[role="menuitemradio"][aria-checked="true"]')?.textContent).toBe(
    "30 minutes",
  );
  const next = () => named("Next song", view.host).getAttribute("aria-disabled");
  expect(next()).toBeNull();
  await act(async () => player.next());
  await act(async () => player.next());
  expect(next()).toBe("true");
  await act(async () => player.next());
  expect(player.current?.title).toBe("Song 0002");
});

it("asks before the page closes on a name that has not been saved", async () => {
  const id = `${musicRoot(root)}playlists/one.ttl#it`;
  const { view } = await open(h(MusicScreen, { view: "playlist", reference: encodeRef(id) }));
  const trigger = named("More actions for Mix", view.host);
  await act(async () => trigger.focus());
  await key(trigger, "ArrowDown");
  await key(named("Edit details…"), "Enter");
  const input = await vi.waitFor(async () => {
    await act(async () => {});
    const found = document.querySelector<HTMLInputElement>('[role="dialog"] input');
    expect(found).not.toBeNull();
    return found as HTMLInputElement;
  });
  expect(leavingNeedsWarning()).toBe(false);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Other");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(leavingNeedsWarning()).toBe(true);
  await key(input, "Escape");
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Discard");
  await click(named("Keep editing"));
  expect(input.isConnected).toBe(true);
  expect(input.value).toBe("Other");
  await click(named("Cancel"));
  expect(leavingNeedsWarning()).toBe(true);
  await click(named("Discard"));
  expect(leavingNeedsWarning()).toBe(false);
});

it("keeps the active song through a reversible range and Select all", async () => {
  const { view } = await open(h(MusicScreen, { view: "tracks" }), { songs: 6 });
  const row = (n: number) =>
    view.host.querySelector<HTMLElement>(`[data-row="${n}"]`) as HTMLElement;
  const more = (n: number) => row(n).querySelector<HTMLElement>(".mus-more") as HTMLElement;
  const press = (value: string, shift = false, ctrl = false) =>
    key(document.activeElement as HTMLElement, value, shift, ctrl);
  const selected = () =>
    [...view.host.querySelectorAll(".mus-row[data-selected]")].map((el) =>
      el.getAttribute("data-row"),
    );
  await act(async () => more(2).focus());
  await press("End");
  expect(document.activeElement).toBe(more(5));
  await press("Home");
  expect(document.activeElement).toBe(more(0));
  await act(async () => more(2).focus());
  await press("ArrowDown", true);
  expect(selected()).toEqual(["2", "3"]);
  await press("ArrowDown", true);
  expect(selected()).toEqual(["2", "3", "4"]);
  await press("ArrowUp", true);
  expect(selected()).toEqual(["2", "3"]);
  await press("Home", true);
  expect(selected()).toEqual(["0", "1", "2"]);
  expect(document.activeElement).toBe(row(0).querySelector('[role="checkbox"]'));
  await press("Escape");
  expect(document.activeElement).toBe(row(0).querySelector('[data-cell="play"]'));
  await press("a", false, true);
  expect(selected()).toHaveLength(6);
  expect(document.activeElement).toBe(row(0).querySelector('[role="checkbox"]'));
  await press("Escape");
  await press("End");
  await press("ArrowUp", true);
  expect(selected()).toEqual(["4", "5"]);
});
