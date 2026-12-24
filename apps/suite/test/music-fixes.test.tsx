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
import { createPlaylist, listPlaylists } from "../src/apps/music/lib/data/playlists";
import { historyShard, Store, Track } from "../src/apps/music/lib/model";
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
import { MusicProvider, useMusic } from "../src/apps/music/state/music-context";
import { PlayerProvider, usePlayer } from "../src/apps/music/state/player-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";

vi.stubGlobal("matchMedia", window.matchMedia);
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
  audio: (_status: Partial<AudioStatus>) => {},
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => "/music",
}));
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
    children: h(PlayerProvider, { session, children: h("div", null, h(Probe), child) }),
  });
  const view = await mount(downloads ? h(DownloadsProvider, { session, children: app }) : app);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(music.status).toBe("ready");
  });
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
  vi.waitFor(async () => {
    await act(async () => {});
    check();
  });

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

it("says which downloads failed, stops the ones nobody wants any more, and goes on later", async () => {
  let online = true;
  let answer: Fetch = async () => new Response("no", { status: 500 });
  const options = withDevice(
    () => online,
    (input, init) => answer(input, init),
  );
  await open(h(DeviceProbe), options);
  const urls = tracks().map(({ contentUrl }) => contentUrl as string);
  await act(async () => device.download(urls.slice(0, 2)));
  await until(() => expect(device.waiting.size).toBe(0));
  expect(mocks.toast.error).toHaveBeenCalledWith(
    "Couldn’t download 2 songs. Check your connection and try again.",
  );
  expect(device.kept.size).toBe(0);

  mocks.toast.error.mockClear();
  answer = (_input, init) =>
    new Promise((_resolve, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
    );
  await act(async () => device.download(urls));
  expect(device.waiting.size).toBe(3);
  await act(async () => device.remove(urls));
  await until(() => expect(device.waiting.size).toBe(0));
  expect(mocks.toast.error).not.toHaveBeenCalled();

  // The connection goes while they are on their way: they wait for the next visit.
  vi.stubGlobal("navigator", Object.create(navigator, { onLine: { get: () => online } }));
  online = false;
  await act(async () => device.download(urls));
  await until(() => expect(device.waiting.size).toBe(0));
  expect(mocks.toast.error).toHaveBeenCalledTimes(1);
  online = true;
  answer = sound;
  const kept = indexedDB;
  const again = withDevice(() => online, sound);
  vi.stubGlobal("indexedDB", kept);
  await open(h(DeviceProbe), again);
  await until(() => expect(device.kept.size).toBe(3));
});

// The message used to appear before the save, and also when the save failed.
it.each([true, false])("says that songs were added only once they are (saved: %s)", async (ok) => {
  const save = deferred<void>();
  await open(
    h(AddToPlaylist, {
      trackIds: [`${musicRoot(root)}tracks/a.ttl#0`],
      open: true,
      onOpenChange() {},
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
  expect(mocks.toast.success).not.toHaveBeenCalled();
  await act(async () => save.resolve());
  await settled();
  if (ok) expect(mocks.toast.success).toHaveBeenCalledWith("Added to Mix");
  else {
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalled();
  }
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
  await click(named("Cancel"));
  expect(leavingNeedsWarning()).toBe(false);
});
