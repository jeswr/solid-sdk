// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before Radix imports.
import { act, click, h, key, mount } from "./drive-ui-dom";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { AudioStatus } from "../src/apps/music/lib/browser/audio";
import { AddMusicProvider } from "../src/apps/music/components/add-files";
import { MusicScreen } from "../src/apps/music/components/music-screen";
import { SharedListScreen } from "../src/apps/music/components/shared-list";
import { SharedWithYou } from "../src/apps/music/components/shared-with-you";
import { CopyingStatus } from "../src/apps/music/components/sharing-status";
import { loadHistory } from "../src/apps/music/lib/data/history";
import { loadLibrary } from "../src/apps/music/lib/data/library";
import { listPlaylists } from "../src/apps/music/lib/data/playlists";
import { sharedFolder, sharedHref } from "../src/apps/music/lib/shared/address";
import { type SharedList, writeList } from "../src/apps/music/lib/shared/list";
import { serializeMusic } from "../src/apps/music/lib/model";
import { readWithAccount } from "../src/apps/music/lib/shared/open";
import { MusicProvider, useMusic } from "../src/apps/music/state/music-context";
import { PlayerProvider, usePlayer } from "../src/apps/music/state/player-context";
import { SharingProvider, useSharing } from "../src/apps/music/state/sharing-context";
import { FRIENDS_ROOT } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { seedFriendsPod } from "../src/lib/demo-pod/seed-friends";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { sampleWav } from "./music-wav";
import {
  albumId,
  found,
  type Fixture,
  library,
  run,
  share,
  songId,
  storage,
} from "./music-sharing-fixtures";

vi.stubGlobal("matchMedia", window.matchMedia);
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
interface DialogProps {
  onOpenChange(open: boolean): void;
  onSaved(): void;
  notice: ReactNode;
  url: string;
  suiteHref: string;
  name: string;
}
const mocks = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
  push: vi.fn(),
  session: undefined as unknown,
  path: "/music",
  load: vi.fn(),
  audio: (_status: Partial<AudioStatus>) => {},
  items: [] as { url: string; name: string; sharedBy?: string }[],
  hidden: new Set<string>(),
  dialog: undefined as DialogProps | undefined,
  audience: undefined as string | undefined,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => mocks.path,
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({
    status: "ready",
    session: mocks.session,
    extension: { present: false },
  }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("@/lib/shared/use-shared-items", () => ({
  useSharedItems: () => ({
    items: mocks.items.filter(({ url }) => !mocks.hidden.has(url)),
    remove: (url: string) => mocks.hidden.add(url) !== undefined,
    restore: (url: string) => mocks.hidden.delete(url),
  }),
}));
// The dialog and its adapter have tests of their own; here it is what they do to a list.
vi.mock("@/shell/share", () => ({
  wacShareCapabilities: {},
  ShareDialog: (props: DialogProps) => {
    mocks.dialog = props;
    return h("section", { "aria-label": `Share ${props.name}` }, props.notice);
  },
}));
vi.mock("@/shell/share/verified-wac-adapter", () => ({ VerifiedWacSharingAdapter: class {} }));
vi.mock("../src/apps/music/lib/shared/access", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  audienceOf: async () => mocks.audience,
}));
vi.mock("../src/apps/music/lib/browser/audio", () => ({
  mediaPlaybackState: vi.fn(),
  mediaPosition: () => {},
  mediaSession: () => () => {},
  createAudioEngine: (_fetch: unknown, _root: unknown, update: (status: AudioStatus) => void) => {
    const now = { elapsed: 0, duration: 0, listened: 0, error: "", loading: false };
    mocks.audio = (status) => update({ ...now, playing: true, wantsPlay: true, ...status });
    return {
      prime: vi.fn(),
      load: async (url: string) => {
        mocks.load(url);
        update({ ...now, playing: true, wantsPlay: true });
      },
      restart: vi.fn(),
      play: vi.fn(),
      pause: () => update({ ...now, playing: false, wantsPlay: false }),
      seek: vi.fn(),
      stop: vi.fn(),
      volume: vi.fn(),
      prepare: vi.fn(),
      dispose: vi.fn(),
    };
  },
}));

type Http = typeof globalThis.fetch;
let music: ReturnType<typeof useMusic>;
let player: ReturnType<typeof usePlayer>;
let sharing: ReturnType<typeof useSharing>;
function Probe() {
  music = useMusic();
  player = usePlayer();
  sharing = useSharing();
  return null;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.items = [];
  mocks.hidden.clear();
  mocks.dialog = undefined;
  mocks.audience = undefined;
  mocks.path = "/music";
});
afterEach(() => vi.useRealTimers());

const Sidebar = () => h(SharedWithYou, { session: mocks.session as PodSession });
const until = (check: () => void | Promise<void>) =>
  vi.waitFor(
    async () => {
      await act(async () => {});
      await check();
    },
    { timeout: 10_000 },
  );
const words = (host: ParentNode = document) =>
  (host as HTMLElement).textContent ?? document.body.textContent;
const named = (name: string, host: ParentNode = document) =>
  [...host.querySelectorAll<HTMLElement>("button, a, [role=menuitem]")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent?.trim()) === name,
  ) as HTMLElement;
const choose = async (menu: string, item: string) => {
  await key(named(menu), "ArrowDown");
  await key(named(item, document.querySelector('[role="menu"]') as Element), "Enter");
  await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
};
/** Music as its owner has it open; `http` answers for everything it asks. */
async function open(
  child: ReactNode,
  http: Http,
  more: Partial<PodSession> = {},
  status: typeof music.status = "ready",
) {
  const listeners = new Set<(url: string) => void>();
  const session = {
    mode: "demo",
    webId: `${storage}profile#me`,
    displayName: "Owner",
    storageUrl: storage,
    fetch: http,
    subscribe: (listener: (url: string) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ...more,
  } as unknown as PodSession;
  mocks.session = session;
  const view = await mount(
    h(MusicProvider, {
      session,
      children: h(PlayerProvider, {
        session,
        children: h(SharingProvider, {
          session,
          children: h(AddMusicProvider, { children: h("div", null, h(Probe), child) }),
        }),
      }),
    }),
  );
  await until(() => {
    expect(music.status).toBe(status);
    if (status === "ready") expect(sharing.sharing).toBeDefined();
  });
  return {
    view,
    session,
    changed: (url: string) =>
      act(() => {
        for (const listener of listeners) listener(url);
      }),
  };
}
const playlistPage = (pod: Fixture) =>
  h(MusicScreen, { view: "playlist", reference: encodeRef(pod.playlist.id) });

it("shares a playlist: says what is copied, waits for access, copies, follows edits and ends", async () => {
  const pod = await library();
  const id = pod.playlist.id;
  const { view } = await open(playlistPage(pod), pod.http);
  await choose("More actions for Evening", "Share…");
  await until(() => expect(mocks.dialog).toBeDefined());
  const folder = mocks.dialog?.url as string;
  expect(folder).toMatch(/^https:\/\/owner\.test\/music\/shared\/[A-Za-z0-9-]+\/$/u);
  expect(mocks.dialog?.suiteHref).toBe(`https://suite.example${sharedHref(folder)}`);
  await until(() =>
    expect(words(view.host)).toMatch(/They get copies of 3 songs \(.+B\) to play/u),
  );
  expect(words(view.host)).toContain("so send them the link");
  // Nothing is in it while nobody else can open it.
  expect((await pod.http(`${folder}list.ttl`)).status).toBe(404);
  expect(document.querySelector('section[aria-label="Sharing"]')).toBeNull();

  mocks.audience = "Shared with 1 person";
  await act(async () => mocks.dialog?.onSaved());
  await until(async () => expect((await found(pod.http, folder)).playable).toBe(3));
  await act(async () => mocks.dialog?.onOpenChange(false));
  await until(() => {
    const status = document.querySelector('section[aria-label="Sharing"]') as HTMLElement;
    expect(status.textContent).toContain("Shared with 1 person");
    expect(status.textContent).not.toContain("Copying");
  });

  // A song added to the playlist reaches the others without being asked for.
  await act(async () => {
    await music.edit(music.snapshot?.playlists[0] as never, { kind: "add", tracks: [songId(4)] });
  });
  await until(async () => expect((await found(pod.http, folder)).playable).toBe(4));

  await click(named("Stop sharing"));
  const asking = document.querySelector('[role="dialog"], [role="alertdialog"]') as HTMLElement;
  expect(asking.textContent).toContain("the copies made for them are deleted");
  await click(named("Stop sharing", asking));
  await until(async () => expect((await pod.http(folder)).status).toBe(404));
  await until(() => {
    expect(document.querySelector('section[aria-label="Sharing"]')).toBeNull();
    expect(mocks.toast.success).toHaveBeenCalledWith("“Evening” is no longer shared");
    // The button that asked for it has gone, and the keyboard goes on from the page's title.
    expect(document.activeElement?.textContent).toBe("Evening");
  });
  expect(
    (await loadLibrary(pod.http, storage)).models.playlists.map(({ value }) => value),
  ).toContain(id);
});

it("leaves nothing behind when the dialog closes without giving anyone access", async () => {
  const pod = await library(1);
  await open(playlistPage(pod), pod.http);
  await choose("More actions for Evening", "Share…");
  await until(() => expect(mocks.dialog).toBeDefined());
  const folder = mocks.dialog?.url as string;
  await act(async () => mocks.dialog?.onOpenChange(false));
  await act(async () => {});
  expect((await pod.http(`${folder}list.ttl`)).status).toBe(404);
  expect(document.querySelector('section[aria-label="Sharing"]')).toBeNull();
});

it("ends the sharing when the last person is taken off in the dialog", async () => {
  const pod = await library(1);
  const folder = await share(pod, pod.playlist.id);
  await run(pod.http, pod.playlist.id);
  mocks.audience = "Shared with 1 person";
  await open(playlistPage(pod), pod.http);
  await until(() => expect(named("Manage access")).toBeTruthy());
  await click(named("Manage access"));
  await until(() => expect(mocks.dialog?.url).toBe(folder));
  mocks.audience = undefined;
  await act(async () => mocks.dialog?.onSaved());
  await act(async () => mocks.dialog?.onOpenChange(false));
  await until(async () => expect((await pod.http(folder)).status).toBe(404));
});

it("says why a playlist could not be made ready, and tries again", async () => {
  const pod = await library(1);
  let refuse = true;
  const { view } = await open(playlistPage(pod), async (input, init) =>
    refuse && init?.method === "PUT" ? new Response(null, { status: 507 }) : pod.http(input, init),
  );
  await choose("More actions for Evening", "Share…");
  await until(() => expect(words(document.body)).toContain("Nothing has been shared."));
  expect(document.querySelector('[role="dialog"] [role="alert"]')).not.toBeNull();
  refuse = false;
  await click(named("Try again"));
  await until(() => expect(words(view.host)).toContain("They get copies of"));
});

it("stops copying, says how far it is, and goes on when asked", async () => {
  const pod = await library(24);
  const id = pod.playlist.id;
  await pod.links.load();
  const list = await (await import("../src/apps/music/lib/data/playlists")).editPlaylist(
    pod.http,
    storage,
    pod.playlist,
    { kind: "add", tracks: Array.from({ length: 20 }, (_, i) => songId(i + 4)) },
  );
  expect(list.tracks).toHaveLength(24);
  const folder = await share(pod, id);
  let copied = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const http: Http = async (input, init) => {
    if (init?.method === "PUT" && /-[0-9a-f]{32}\.mp3$/u.test(String(input)) && ++copied > 12)
      await Promise.race([
        held,
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
        ),
      ]);
    return pod.http(input, init);
  };
  mocks.audience = "Shared with 1 person";
  await open(h("div", null, playlistPage(pod), h(CopyingStatus)), http);
  await until(() => expect(named("Stop copying")).toBeTruthy());
  await until(() => expect(words(document.body)).toContain("of 23 songs can be played so far."));
  // Other pages of Music say so too, with the way back.
  expect(words(document.body)).toMatch(/Copying “Evening” to share: \d+ of 23/u);
  await click(named("Stop copying"));
  await until(() => expect(words(document.body)).toContain("Copying has stopped."));
  expect(await found(pod.http, folder)).toMatchObject({ broken: [] });
  release();
  await click(named("Continue copying"));
  await until(async () => expect((await found(pod.http, folder)).playable).toBe(23));
  await until(() => expect(named("Continue copying")).toBeUndefined());
});

it("says when copying failed, and tries again", async () => {
  const pod = await library(3);
  const folder = await share(pod, pod.playlist.id);
  let full = true;
  mocks.audience = "Shared with 1 person";
  await open(h("div", null, playlistPage(pod), h(CopyingStatus)), async (input, init) =>
    full && init?.method === "PUT" && String(input).endsWith(".mp3")
      ? new Response(null, { status: 507 })
      : pod.http(input, init),
  );
  await until(() => expect(words(document.body)).toContain("Your pod is full."));
  expect(words(document.body)).toContain("Sharing “Evening” needs your attention");
  full = false;
  await click(named("Try again"));
  await until(async () => expect((await found(pod.http, folder)).playable).toBe(3));
});

it("deletes a shared playlist only after asking, and its shared copies with it", async () => {
  const pod = await library(3);
  const folder = await share(pod, pod.playlist.id);
  await run(pod.http, pod.playlist.id);
  mocks.audience = "Shared with 1 person";
  let refuse = true;
  await open(playlistPage(pod), async (input, init) =>
    refuse && init?.method === "DELETE" && String(input).startsWith(folder)
      ? new Response(null, { status: 500 })
      : pod.http(input, init),
  );
  await until(() => expect(document.querySelector('section[aria-label="Sharing"]')).not.toBeNull());
  await choose("More actions for Evening", "Delete");
  const asking = document.querySelector('[role="dialog"], [role="alertdialog"]') as HTMLElement;
  expect(asking.textContent).toContain("The people you shared it with can’t open it any more");
  await click(named("Delete", asking));
  type Said = [string, { action: { label: string; onClick(): void } }];
  await until(() => expect(mocks.toast.error).toHaveBeenCalled());
  const [problem, { action: again }] = mocks.toast.error.mock.calls[0] as Said;
  expect(problem).toMatch(
    /^Nobody else can open “Evening” any more, but some of its copies couldn’t be deleted yet/u,
  );
  expect(again.label).toBe("Try again");
  refuse = false;
  await act(async () => again.onClick());
  await until(async () => expect((await pod.http(folder)).status).toBe(404));
  expect(listPlaylists(await loadLibrary(pod.http, storage))).toEqual([]);

  // Undo brings back the playlist, says that nobody else has it, and offers to share it again.
  const [label, { action: undo }] = mocks.toast.mock.calls[0] as Said;
  expect([label, undo.label]).toEqual(["Deleted “Evening”", "Undo"]);
  await act(async () => undo.onClick());
  await until(() => expect(mocks.toast).toHaveBeenCalledTimes(2));
  const [back, { action: shareAgain }] = mocks.toast.mock.calls[1] as Said;
  expect(back).toBe("“Evening” is back, but it’s no longer shared");
  expect(listPlaylists(await loadLibrary(pod.http, storage))).toHaveLength(1);
  await act(async () => shareAgain.onClick());
  await until(() => expect(mocks.dialog?.name).toBe("Evening"));
});

it.each([
  "album",
  "playlist",
])("doesn't claim access ended after deleting or undoing a shared %s when closure is unconfirmed", async (kind) => {
  const pod = await library(1);
  const album = kind === "album";
  const id = album ? albumId : pod.playlist.id;
  const folder = await share(pod, id);
  await run(pod.http, id);
  mocks.audience = "Shared with 1 person";
  let refuse = false;
  await open(album ? h(MusicScreen, { view: "tracks" }) : playlistPage(pod), async (input, init) =>
    refuse && String(input).startsWith(folder)
      ? new Response(null, { status: 503 })
      : pod.http(input, init),
  );
  await until(() => expect(sharing.keeper.getState().jobs[id]?.state).toBe("done"));
  refuse = true;
  const title = album ? "Song 1" : "Evening";
  await choose(`More actions for ${title}`, "Delete");
  if (!album) await click(named("Delete", document.querySelector('[role="dialog"]') as Element));
  await until(() => {
    expect(mocks.toast.error.mock.calls.some(([text]) => /People may still/.test(text))).toBe(true);
    expect(mocks.toast).toHaveBeenCalledOnce();
  });
  const [label, { action }] = mocks.toast.mock.calls[0] as [
    string,
    { action: { label: string; onClick(): void } },
  ];
  expect(label).toBe(`Deleted “${title}”`);
  expect(action.label).toBe("Undo");
  await act(async () => action.onClick());
  await until(() =>
    expect(album ? music.snapshot?.library.tracks : music.snapshot?.playlists).toHaveLength(1),
  );
  await until(() => expect(music.saving).toBe(false));
  expect((await pod.http(`${folder}list.ttl`)).status).toBe(200);
  expect(mocks.toast.mock.calls.map(([text]) => text)).toEqual([label]);
  refuse = false;
  await act(async () => sharing.keeper.end(id));
  expect((await pod.http(folder)).status).toBe(404);
});

// The album left the library with its last song, and its sharing ended without a word.
it("says that a shared album is closed when its last songs are deleted, also after Undo", async () => {
  const pod = await library(1);
  const folder = await share(pod, albumId);
  await run(pod.http, albumId);
  mocks.audience = "Shared with 1 person";
  let refuse = true;
  await open(h(MusicScreen, { view: "tracks" }), async (input, init) =>
    refuse && init?.method === "PUT" && String(input).endsWith("tracks/owned.ttl")
      ? new Response(null, { status: 503 })
      : pod.http(input, init),
  );
  await until(() => expect(sharing.keeper.getState().jobs[albumId]?.state).toBe("done"));
  // Nothing was deleted, so nobody loses anything.
  await choose("More actions for Song 1", "Delete");
  await until(() => {
    expect(music.notice).toBeTruthy();
    expect(named("More actions for Song 1")).toBeTruthy();
  });
  expect(sharing.keeper.folder(albumId)).toBe(folder);
  expect((await pod.http(folder)).status).toBe(200);
  expect(mocks.toast).not.toHaveBeenCalled();
  refuse = false;
  await choose("More actions for Song 1", "Delete");
  type Said = [string, { action: { label: string; onClick(): void } }];
  await until(() => expect(mocks.toast).toHaveBeenCalledOnce());
  const [label, { action: undo }] = mocks.toast.mock.calls[0] as Said;
  expect(label).toBe("Deleted “Song 1”. “Fictional Skies” is no longer shared");
  await until(async () => expect((await pod.http(folder)).status).toBe(404));
  await act(async () => undo.onClick());
  await until(() => expect(mocks.toast).toHaveBeenCalledTimes(2));
  expect(mocks.toast.mock.calls[1]?.[0]).toBe(
    "“Fictional Skies” is back, but it’s no longer shared",
  );
});

const friendsList = `${FRIENDS_ROOT}music/shared/songs-for-the-road/`;
async function friends(own: Fixture): Promise<Http> {
  const pod = createDemoPod({ root: FRIENDS_ROOT, seed: await seedFriendsPod(0) });
  return (input, init) =>
    String(input).startsWith(FRIENDS_ROOT) ? pod.fetch(input, init) : own.http(input, init);
}
const page = (folder: string) => h(SharedListScreen, { reference: encodeRef(folder) });

it("opens a friend's list and plays it, with the friend's songs in the usual queue", async () => {
  const own = await library(1);
  const { view } = await open(page(friendsList), await friends(own));
  await until(() => expect(document.querySelector("h1")?.textContent).toBe("Songs for the road"));
  expect(words(view.host)).toContain("4 songs");
  expect(words(view.host)).toContain("Shared from friends.demo.pod");
  expect(document.querySelectorAll(".mus-row")).toHaveLength(4);
  await click(named("Play Two Lane Morning"));
  await until(() => expect(mocks.load).toHaveBeenLastCalledWith(`${friendsList}song-2.wav`));
  expect(player.queue.entries.map(({ track }) => track.title)).toEqual([
    "Harbour Lights",
    "Two Lane Morning",
    "Rest Stop",
    "Last Bend Before Home",
  ]);
  await until(() => expect(named("Pause Two Lane Morning")).toBeTruthy());
  // The listening history is about the person's own library.
  await act(async () => mocks.audio({ elapsed: 140, duration: 141, listened: 140 }));
  await act(async () => {});
  expect(await loadHistory(own.http, storage, new Date())).toEqual([]);
  await click(named("Pause Two Lane Morning"));
  await until(() => expect(player.active).toBe(false));
  // A change to the person's own library doesn't take them out of the queue.
  await act(async () => {
    await music.edit(music.snapshot?.playlists[0] as never, { kind: "rename", name: "New" });
  });
  expect(player.queue.entries).toHaveLength(4);
  // The arrow keys go from row to row.
  const first = named("Play Harbour Lights");
  await act(async () => first.focus());
  await key(first, "ArrowDown");
  expect(document.activeElement).toBe(named("Play Two Lane Morning"));
  await key(document.activeElement as Element, "End");
  expect(document.activeElement).toBe(named("Play Last Bend Before Home"));
  await choose("More actions for Rest Stop", "Play next");
  expect(player.queue.entries).toHaveLength(5);
});

it("lists what others shared in the sidebar, once each, and only names a sharer it can be sure of", async () => {
  const own = await library(1);
  const elsewhere = "https://eve.example/music/shared/0123456789abcdef/";
  mocks.items = [
    { url: friendsList, name: "Songs for the road", sharedBy: `${FRIENDS_ROOT}profile/card#me` },
    { url: elsewhere, name: "Mix", sharedBy: "https://bob.example/profile/card#me" },
    { url: "https://eve.example/docs/plan.ttl", name: "Plan" },
    { url: sharedFolder(storage, "0123456789abcdef"), name: "My own" },
  ];
  const http = await friends(own);
  mocks.path = sharedHref(friendsList);
  const { view } = await open(h("div", null, h(Sidebar), page(friendsList)), http);
  await until(() => {
    const links = [...view.host.querySelectorAll<HTMLAnchorElement>("ul a")];
    expect(links.map((link) => link.textContent)).toEqual(["Mix", "Songs for the road"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      sharedHref(elsewhere),
      sharedHref(friendsList),
    ]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([null, "page"]);
    expect(links[0]?.title).toBe("Mix");
  });
  await until(() => expect(named("More actions for Songs for the road")).toBeTruthy());
  await choose("More actions for Songs for the road", "Remove from the sidebar");
  expect(mocks.hidden.has(friendsList)).toBe(true);
  const [text, { action }] = mocks.toast.success.mock.calls.at(-1) as [
    string,
    { action: { label: string; onClick(): void } },
  ];
  expect([text, action.label]).toEqual(["Removed “Songs for the road” from the sidebar", "Undo"]);
  await act(async () => action.onClick());
  await until(async () =>
    expect((await own.links.load()).opened).toMatchObject([
      { url: friendsList, name: "Songs for the road" },
    ]),
  );
  expect(mocks.hidden.size).toBe(0);
});

it("adds a friend's song to the person's own music, as the list describes it", async () => {
  const own = await library(1);
  const http = await friends(own);
  const { view } = await open(page(friendsList), async (input, init) =>
    // A short recording instead of the demo's song, which only a browser can make.
    String(input).endsWith(".wav") && String(input).startsWith(FRIENDS_ROOT)
      ? new Response(sampleWav(), { headers: { "content-type": "audio/wav" } })
      : http(input, init),
  );
  await until(() => expect(named("More actions for Rest Stop")).toBeTruthy());
  await choose("More actions for Rest Stop", "Add to my music");
  await until(async () => {
    expect(mocks.toast.success).toHaveBeenCalledWith("Added 1 song.");
    const { tracks } = await loadLibrary(own.http, storage);
    expect(tracks.find(({ title }) => title === "Rest Stop")).toMatchObject({
      artist: "Echo Orchard",
      albumTitle: "Postcards",
      contentUrl: expect.stringMatching(/^https:\/\/owner\.test\/music\/files\//u),
    });
  });
  expect(named("Add to my music", view.host)).toBeTruthy();
});

it("adds a friend's song once the person's own library has opened, however early they ask", async () => {
  const own = await library(1);
  const http = await friends(own);
  const ready = Promise.withResolvers<void>();
  const slow: Http = async (input, init) => {
    const url = String(input);
    if (url.startsWith(FRIENDS_ROOT) && url.endsWith(".wav"))
      return new Response(sampleWav(), { headers: { "content-type": "audio/wav" } });
    if (url.startsWith(`${storage}music/tracks/`)) await ready.promise;
    return http(input, init);
  };
  await open(page(friendsList), slow, {}, "loading");
  await until(() => expect(named("More actions for Rest Stop")).toBeTruthy());
  await choose("More actions for Rest Stop", "Add to my music");
  expect(mocks.toast).toHaveBeenCalledWith(
    "Your library is still opening. The songs are added next.",
  );
  ready.resolve();
  await until(() => expect(mocks.toast.success).toHaveBeenCalledWith("Added 1 song."));
});

const theirs = "https://friend.example/music/shared/0123456789abcdef/";
/** Someone's server that answers with a list, or with what `answer` says. */
function server(answer: (account: boolean) => Response) {
  const outside = vi.fn(async () => answer(false));
  vi.stubGlobal("fetch", outside);
  return {
    outside,
    http:
      (own: Http): Http =>
      async (input, init) =>
        String(input).startsWith("https://friend.example/") ? answer(true) : own(input, init),
  };
}
const first = { key: "one", title: "First", artists: ["Someone"], audio: "one.mp3" };
const second = { key: "two", title: "Second", artists: ["Someone"] };
const described = new Map<string, string>();
beforeAll(async () => {
  for (const songs of [[first, second], [first], [second]]) {
    const order = songs.map(({ key }) => key);
    const list = { kind: "playlist", name: "Theirs", description: "", order, songs, albums: [] };
    described.set(
      order.join(" "),
      await serializeMusic(writeList(theirs, list as unknown as SharedList)),
    );
  }
});
const turtle = (songs: string) =>
  new Response(described.get(songs), { headers: { "content-type": "text/turtle" } });

it("asks before it contacts another server, and uses the account only when told to", async () => {
  const own = await library(1);
  let access = 403;
  const { outside, http } = server((account) =>
    account && access === 200
      ? turtle("one two")
      : new Response(null, { status: access === 200 ? 401 : access }),
  );
  const revoke = vi.fn();
  const grantResource = vi.fn(async () => ({ revoke }));
  const { view } = await open(page(theirs), http(own.http), {
    mode: "solid",
    grantResource,
  } as unknown as Partial<PodSession>);
  expect(words(view.host)).toContain("It is kept at friend.example");
  expect(outside).not.toHaveBeenCalled();
  await click(named("Open"));
  await until(() => expect(words(view.host)).toContain("shared with certain people"));
  // The account has no access either: it is not used any longer.
  await click(named("Open with your account"));
  await until(() => expect(words(view.host)).toContain("You can’t open this music"));
  expect(grantResource).toHaveBeenCalledWith(theirs);
  expect(revoke).toHaveBeenCalledOnce();

  access = 200;
  await view.unmount();
  const again = await open(page(theirs), http(own.http), {
    mode: "solid",
    grantResource,
  } as unknown as Partial<PodSession>);
  await click(named("Open"));
  await until(() => expect(named("Open with your account")).toBeTruthy());
  await click(named("Open with your account"));
  await until(() => expect(document.querySelector("h1")?.textContent).toBe("Theirs"));
  expect(words(again.view.host)).toContain("1 song is still being copied");
  expect(words(again.view.host)).toContain("Still being copied");
  expect(named("Play Second")).toBeUndefined();
  readWithAccount({ webId: `${storage}profile#me` }, theirs, false);
});

it("looks again for songs that were still being copied, and keeps the page through a bad moment", async () => {
  const own = await library(1);
  let songs = "two";
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  let down = false;
  const { http } = server(() => {
    if (down) throw new TypeError("Failed to fetch");
    return turtle(songs);
  });
  const { view } = await open(page(theirs), http(own.http), { mode: "solid" });
  await click(named("Open"));
  await until(() => expect(words(view.host)).toContain("The songs are still being copied."));
  down = true;
  await act(async () => window.dispatchEvent(new Event("focus")));
  await act(async () => {});
  expect(document.querySelector("h1")?.textContent).toBe("Theirs");
  down = false;
  songs = "one";
  await act(async () => window.dispatchEvent(new Event("focus")));
  await until(() => expect(named("Play First")).toBeTruthy());
});

it("asks for the account again when it is no longer let in", async () => {
  const own = await library(1);
  readWithAccount({ webId: `${storage}profile#me` }, theirs, true);
  let allowed = false;
  const { http } = server((account) =>
    account && allowed ? turtle("one") : new Response(null, { status: 403 }),
  );
  const grantResource = vi.fn(async () => ({ revoke: vi.fn() }));
  const { view } = await open(page(theirs), http(own.http), {
    mode: "solid",
    grantResource,
  } as unknown as Partial<PodSession>);
  if (named("Open")) await click(named("Open"));
  await until(() => expect(named("Open with your account")).toBeTruthy());
  expect(words(view.host)).not.toContain("You can’t open this music");
  allowed = true;
  await click(named("Open with your account"));
  await until(() => expect(named("Play First")).toBeTruthy());
  // A list that closes while it is open says so, rather than ask for the account once more.
  allowed = false;
  for (let look = 0; look < 2; look++) {
    await act(async () => window.dispatchEvent(new Event("focus")));
    await until(() => expect(words(view.host)).toContain("You can’t open this music"));
  }
  readWithAccount({ webId: `${storage}profile#me` }, theirs, false);
});

it("doesn't promise songs that have not come for a while, and asks for them less often", async () => {
  const own = await library(1);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  let songs = "one two";
  let asked = 0;
  const { http } = server(() => {
    asked++;
    return turtle(songs);
  });
  const { view } = await open(page(theirs), http(own.http), { mode: "solid" });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 15_000)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
  };
  await click(named("Open"));
  await pass(60_000);
  expect(words(view.host)).toContain("1 song is still being copied");
  await pass(150_000);
  expect(words(view.host)).not.toContain("still being copied");
  expect(words(view.host)).toContain("can’t be played here yet");
  const before = asked;
  await pass(10 * 60_000);
  expect(asked - before).toBeLessThan(8);
  songs = "one";
  await pass(6 * 60_000);
  expect(words(view.host)).not.toContain("yet");
});

it("says on every page that a deleted playlist may still be open to others, and tries again", async () => {
  const pod = await library(1);
  const folder = await share(pod, pod.playlist.id);
  await run(pod.http, pod.playlist.id);
  mocks.audience = "Shared with 1 person";
  let refuse = true;
  const http: Http = async (input, init) =>
    refuse && String(input).startsWith(folder) && init?.method && init.method !== "GET"
      ? new Response(null, { status: 503 })
      : pod.http(input, init);
  const { view } = await open(playlistPage(pod), http);
  await until(() => expect(named("Stop sharing")).toBeTruthy());
  await choose("More actions for Evening", "Delete");
  await click(named("Delete", document.querySelector('[role="dialog"]') as Element));
  await until(() => expect(mocks.toast.error).toHaveBeenCalled());
  await view.unmount();
  // Another visit, on another page.
  await open(h(CopyingStatus), http);
  await until(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "People may still be able to open a list",
  );
  refuse = false;
  await click(named("Try again"));
  await until(async () => expect((await pod.http(folder)).status).toBe(404));
  await until(() => expect(document.querySelector('[role="alert"]')).toBeNull());
});

it("says when a list has ended, can't be reached or isn't one, and what to do", async () => {
  const own = await library(1);
  let answer: () => Response = () => new Response(null, { status: 404 });
  const { http } = server(() => answer());
  mocks.items = [{ url: theirs, name: "Theirs" }];
  const first = await open(page(theirs), http(own.http), { mode: "solid" });
  await click(named("Open"));
  await until(() => expect(words(first.view.host)).toContain("no longer shared"));
  await click(named("Remove from the sidebar"));
  expect(mocks.hidden.has(theirs)).toBe(true);
  await first.view.unmount();

  answer = () => {
    throw new TypeError("Failed to fetch");
  };
  const { view } = await open(page(theirs), http(own.http), { mode: "solid" });
  await click(named("Open"));
  await until(() => expect(words(view.host)).toContain("Couldn’t reach friend.example"));
  answer = () => new Response("what is this", { headers: { "content-type": "text/turtle" } });
  await click(named("Try again"));
  await until(() => expect(words(view.host)).toContain("This list can’t be read"));
  await view.render(null);
  const broken = await open(h(SharedListScreen, { reference: "nonsense" }), own.http);
  expect(words(broken.view.host)).toContain("This link isn’t a shared list");
});

it("shows owners what others get, with the way back", async () => {
  mocks.audience = "Shared with 1 person";
  const pod = await library(3);
  const folder = await share(pod, pod.playlist.id);
  await run(pod.http, pod.playlist.id);
  const { view } = await open(page(folder), pod.http);
  await until(() => expect(document.querySelector("h1")?.textContent).toBe("Evening"));
  expect(words(view.host)).toContain("This is what the people you shared it with can open.");
  expect(named("Go to your own playlist").getAttribute("href")).toBe(
    `/music/p/${encodeRef(pod.playlist.id)}`,
  );
  expect(named("Add to my music")).toBeUndefined();
});
