// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (whole folders, a result file by file)
// biome-ignore-all assist/source/organizeImports: Establish the DOM before Radix imports.
import { act, click, h, mount } from "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AddMusicFiles, AddMusicProvider } from "../src/apps/music/components/add-files";
import { importMusic } from "../src/apps/music/lib/data/import";
import { loadLibrary, musicRoot } from "../src/apps/music/lib/data/library";
import { NowPlayingBar } from "../src/apps/music/playback/now-playing-bar";
import { createPlaybackStore, PlaybackContext } from "../src/apps/music/playback/store";
import { MusicProvider, useMusic } from "../src/apps/music/state/music-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import { sampleWav } from "./music-wav";

const push = vi.hoisted(() => vi.fn());
const toasts = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: toasts,
}));
vi.mock("../src/apps/music/demo/sample", () => ({ ensureSample: async () => {} }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => "/music",
}));

const root = "https://upload.test/";
const owner = { webId: `${root}profile#me`, mode: "demo" as const };
let music!: ReturnType<typeof useMusic>;
function Probe() {
  music = useMusic();
  return null;
}
/** Each its own bytes: the same bytes are the same song. */
function wav(seed: number): ArrayBuffer {
  const bytes = new Uint8Array(sampleWav().slice(0));
  bytes[100] = seed;
  return bytes.buffer;
}
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

async function open(
  wrap = (fetch: typeof globalThis.fetch) => fetch,
  accounts: AccountsContextValue | null = null,
) {
  const pod = createDemoPod({ root });
  const session = {
    ...owner,
    publicFetch: pod.fetch,
    displayName: "Listener",
    storageUrl: root,
    fetch: wrap(pod.fetch),
    subscribe: () => () => {},
  } as unknown as PodSession;
  const ui = await mount(
    h(
      AccountsContext,
      { value: accounts },
      h(MusicProvider, {
        session,
        children: h(AddMusicProvider, { children: h("div", null, h(Probe), h(AddMusicFiles)) }),
      }),
    ),
  );
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(music.status).toBe("empty");
  });
  return { pod, ui };
}
async function choose(files: File[]) {
  const input = document.querySelector("#mus-audio-files") as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: files });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
const status = () => dialog()?.querySelector('[role="status"]')?.textContent;
async function said(text: string) {
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(status()).toBe(text);
  });
}

it("adds what it can and names every file that it can't, with the reason", async () => {
  const { pod, ui } = await open();
  await click(ui.host.querySelector("button") as HTMLButtonElement);
  await choose([
    new File([wav(1)], "One.wav", { type: "audio/wav" }),
    new File(["not music"], "Broken.mp3", { type: "audio/mpeg" }),
    new File(["x"], "Old.wma", { type: "audio/x-ms-wma" }),
    new File(["x"], "list.m3u", { type: "audio/x-mpegurl" }),
    new File(["x"], "notes.txt", { type: "text/plain" }),
    new File([wav(2)], "Two.wav", { type: "audio/wav" }),
  ]);
  await said("Added 2 songs. Couldn’t add 2 files.");
  const problems = dialog().querySelector("section")?.textContent;
  expect(problems).toContain("Damaged, or not a music fileBroken.mp3");
  expect(problems).toMatch(/Browsers can’t play this kind of file.*Old\.wma/u);
  expect(problems).not.toMatch(/notes|list/u);
  expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(2);
  // A damaged file stays damaged, so there is nothing to try again.
  expect(dialog().textContent).not.toMatch(/again/u);
  await choose([new File([wav(1)], "One again.wav", { type: "audio/wav" })]);
  await said("Already in your library: 1.");
  await choose([new File(["x"], "notes.txt", { type: "text/plain" })]);
  expect(dialog().querySelector('[role="alert"]')?.textContent).toBe(
    "There are no songs in what you chose.",
  );
});

it("stops at a lost connection, keeps what arrived and offers the rest again", async () => {
  let online = true;
  const { pod, ui } = await open((fetch) => async (input, init) => {
    if (!online) throw new TypeError("Failed to fetch");
    return fetch(input, init);
  });
  await click(ui.host.querySelector("button") as HTMLButtonElement);
  await choose([new File([wav(1)], "One.wav", { type: "audio/wav" })]);
  await said("Added 1 song.");
  online = false;
  await choose([2, 3].map((n) => new File([wav(n)], `${n}.wav`, { type: "audio/wav" })));
  await said("Couldn’t add 2 files.");
  expect(dialog().textContent).toContain("The connection to your pod was lost");
  online = true;
  const again = [...dialog().querySelectorAll("button")].find(
    (button) => button.textContent === "Try 2 songs again",
  );
  await click(again as HTMLButtonElement);
  await said("Added 2 songs.");
  expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(3);
});

it("names a stopped file with an unconfirmed cleanup and lets the person finish it", async () => {
  const sending = Promise.withResolvers<string>();
  const finish = Promise.withResolvers<void>();
  const { pod, ui } = await open((fetch) => async (input, init) => {
    const url = String(input);
    if (url.endsWith(".wav") && init?.method === "DELETE")
      return new Response(null, { status: 403 });
    const response = await fetch(input, init);
    if (url.endsWith(".wav") && init?.method === "PUT") {
      response.headers.delete("etag");
      sending.resolve(url);
      await finish.promise;
    }
    return response;
  });
  await click(ui.host.querySelector("button") as HTMLButtonElement);
  await choose([new File([wav(3)], "Tune.wav", { type: "audio/wav" })]);
  const audio = await sending.promise;
  const control = (label: string) =>
    [...dialog().querySelectorAll("button")].find(
      (button) => button.textContent === label,
    ) as HTMLButtonElement;
  await click(control("Stop"));
  finish.resolve();
  await said("Stopped before 1 song. Music couldn’t safely remove 1 file from your pod.");
  expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(audio.split("/").at(-1));
  expect(pod.has(audio)).toBe(true);
  expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(0);
  await click(control("Add the rest"));
  await said("Added 1 song.");
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.contentUrl).toBe(audio);
});
it("announces a short warning for many leftover files and can show every name", async () => {
  const { ui } = await open(
    (fetch) => async (input, init) =>
      String(input).endsWith(".wav") && init?.method === "PUT"
        ? new Response(null, { status: 202 })
        : fetch(input, init),
  );
  await click(ui.host.querySelector("button") as HTMLButtonElement);
  await choose(
    Array.from(
      { length: 8 },
      (_, i) => new File([wav(i + 1)], `Song ${i + 1}.wav`, { type: "audio/wav" }),
    ),
  );
  await said("Couldn’t add 8 files. Music couldn’t safely remove 8 files from your pod.");
  const alert = dialog().querySelector('[role="alert"]');
  expect(alert?.querySelectorAll("li")).toHaveLength(3);
  const more = [...dialog().querySelectorAll("button")].find(
    (button) => button.textContent === "Show 5 more files",
  );
  expect(more).toBeDefined();
  await click(more as HTMLButtonElement);
  expect(dialog().querySelectorAll('[aria-label="Files to check in music/files"] li')).toHaveLength(
    8,
  );
  expect(dialog().querySelector('[role="status"]')?.textContent).toContain("8 files");
});

it("still offers the rest when the dialog closed while stopping", async () => {
  const sending = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const { ui } = await open((fetch) => async (input, init) => {
    const response = await fetch(input, init);
    if (String(input).endsWith(".wav") && init?.method === "PUT") {
      sending.resolve();
      await finish.promise;
    }
    return response;
  });
  await click(ui.host.querySelector("button") as HTMLButtonElement);
  await choose([new File([wav(3)], "Tune.wav", { type: "audio/wav" })]);
  await sending.promise;
  await click(
    [...dialog().querySelectorAll("button")].find(
      (b) => b.textContent === "Stop",
    ) as HTMLButtonElement,
  );
  await click(
    dialog().querySelector(
      'button[aria-label="Close"], [data-slot="dialog-close"]',
    ) as HTMLButtonElement,
  );
  finish.resolve();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(music.added).toBeDefined();
  });
  expect(toasts.success).not.toHaveBeenCalled();
  expect(toasts).toHaveBeenCalledWith("Stopped before 1 song.", {
    action: { label: "Details", onClick: expect.any(Function) },
  });
  const options = toasts.mock.calls.at(-1)?.[1] as { action: { onClick(): void } };
  await act(() => options.action.onClick());
  await click(
    [...dialog().querySelectorAll("button")].find(
      (b) => b.textContent === "Add the rest",
    ) as HTMLButtonElement,
  );
  await said("Added 1 song.");
});

it("goes on with its window closed, and then says how it went", async () => {
  let arrive = () => {};
  const closed = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const { ui } = await open((fetch) => async (input, init) => {
    if (init?.method === "PUT") await closed;
    return fetch(input, init);
  });
  await click(ui.host.querySelector("button") as HTMLButtonElement);
  await choose([new File([wav(1)], "One.wav", { type: "audio/wav" })]);
  await click(
    dialog().querySelector(
      'button[aria-label="Close"], [data-slot="dialog-close"]',
    ) as HTMLButtonElement,
  );
  expect(toasts.success).not.toHaveBeenCalled();
  arrive();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(toasts.success).toHaveBeenCalledWith("Added 1 song.");
  });
});

it.each([
  "finish",
  "details",
])("ignores an upload's late %s after an account switch", async (when) => {
  let live = true;
  const accounts = {
    active: { id: "owner" },
    sessionVersion: 7,
    isActiveAccount: (id: string, version: number) => live && id === "owner" && version === 7,
  } as AccountsContextValue;
  const pending = Promise.withResolvers<void>();
  const { ui } = await open(
    (fetch) => async (input, init) => {
      if (init?.method === "PUT") await pending.promise;
      return fetch(input, init);
    },
    accounts,
  );
  await click(ui.host.querySelector("button") as HTMLButtonElement);
  await choose([
    new File([wav(1)], "One.wav", { type: "audio/wav" }),
    new File(["not music"], "Private.mp3", { type: "audio/mpeg" }),
  ]);
  await click(
    dialog().querySelector(
      'button[aria-label="Close"], [data-slot="dialog-close"]',
    ) as HTMLButtonElement,
  );
  expect(music.adding).toBeDefined();
  live = when === "details";
  pending.resolve();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(music.added).toBeDefined();
  });
  if (when === "finish") expect(toasts.error).not.toHaveBeenCalled();
  else {
    expect(toasts.error).toHaveBeenCalledOnce();
    live = false;
    const options = toasts.error.mock.calls[0]?.[1] as { action: { onClick(): void } };
    await act(() => options.action.onClick());
    expect(dialog()).toBeNull();
    expect(push).not.toHaveBeenCalled();
  }
});

it("goes on after Music has closed, shows how far it is, and says there how it went", async () => {
  const store = createPlaybackStore();
  const pod = createDemoPod({ root });
  let closed = false;
  let arrive = () => {};
  const held = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const session = {
    ...owner,
    storageUrl: root,
    subscribe: () => () => {},
    // The session of a closed app sends nothing more; the one above it does.
    fetch: (async (input, init) => {
      if (closed) throw new Error("Sign in to continue");
      return pod.fetch(input, init);
    }) as typeof fetch,
  } as unknown as PodSession;
  const above = {
    ...owner,
    storageUrl: root,
    fetch: (async (input, init) => {
      if (String(input).includes("/music/files/") && init?.method === "PUT") await held;
      return pod.fetch(input, init);
    }) as typeof fetch,
  } as unknown as PodSession;
  store.want();
  const unbind = store.adding.bind(() => above);
  const show = () =>
    mount(
      h(PlaybackContext, {
        value: store,
        children: h(MusicProvider, {
          session,
          children: h(AddMusicProvider, { children: h("div", null, h(Probe), h(AddMusicFiles)) }),
        }),
      }),
    );
  const ui = await show();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(music.status).toBe("empty");
  });
  await click(ui.host.querySelector("button") as HTMLButtonElement);
  await choose([
    new File([wav(1)], "One.wav", { type: "audio/wav" }),
    new File(["not music"], "Broken.mp3", { type: "audio/mpeg" }),
  ]);
  await vi.waitFor(() => expect(store.adding.busy).toBe(true));
  await ui.unmount();
  store.release();
  closed = true;
  // The player's host stays for the songs, though nothing is playing.
  expect(store.wanted).toBe(true);
  const elsewhere = await mount(h(NowPlayingBar, { store }));
  const bar = elsewhere.host.querySelector('section[aria-label="Adding music"]') as HTMLElement;
  expect(bar.textContent).toMatch(/Adding music: \d of 2/u);
  expect(document.documentElement.dataset.musicBar).toBe("adding");
  const leaving = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  arrive();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(toasts.error).toHaveBeenCalled();
  });
  const [text, { action }] = toasts.error.mock.calls[0] as [
    string,
    { action: { onClick(): void } },
  ];
  expect(text).toBe("Added 1 song. Couldn’t add 1 file.");
  expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(1);
  expect(elsewhere.host.textContent).toBe("");
  expect(document.documentElement.dataset.musicBar).toBeUndefined();
  expect(store.wanted).toBe(false);
  await elsewhere.unmount();

  // "Details" opens Music with the result, file by file; another visit doesn't show it again.
  action.onClick();
  expect(push).toHaveBeenCalledWith("/music");
  closed = false;
  const back = await show();
  await said("Added 1 song. Couldn’t add 1 file.");
  expect(dialog().textContent).toContain("Broken.mp3");
  await back.unmount();
  await show();
  await act(async () => {});
  expect(dialog()).toBeNull();
  expect(music.added).toBeUndefined();
  unbind();
});

it("stops when asked elsewhere in the suite, and when the person leaves the account", async () => {
  const store = createPlaybackStore();
  const account = { ...owner, storageUrl: root, fetch: vi.fn() };
  const unbind = store.adding.bind(() => account as never);
  const outcome = { added: [], existing: [], failed: [], left: [] };
  const begin = () =>
    store.adding.start(
      [],
      [],
      ({ signal, onProgress }) =>
        new Promise((resolve) => {
          onProgress(0, "");
          signal?.addEventListener("abort", () => resolve(outcome));
        }),
    );
  const first = begin();
  expect(store.adding.busy).toBe(true);
  store.adding.stop();
  expect(store.adding.getState().adding?.stopping).toBe(true);
  await first;
  const second = begin();
  unbind();
  await second;
  expect(store.adding.busy).toBe(false);
  // Requests of another account's work are never sent with this one's sign-in.
  const own = vi.fn();
  store.adding.bind(() => account as never);
  void store.adding.lastingFetch({ ...account, webId: "https://other.test/#me", fetch: own })("/");
  expect(own).toHaveBeenCalledTimes(1);
  expect(account.fetch).not.toHaveBeenCalled();
});

it("writes the library in groups, not once for every song", async () => {
  const pod = createDemoPod({ root });
  let writes = 0;
  const counting: typeof fetch = async (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith("owned.ttl")) writes += 1;
    return pod.fetch(input, init);
  };
  const files = Array.from({ length: 30 }, (_, n) => ({
    path: `${n}.wav`,
    type: "audio/wav",
    read: async () => wav(n),
  }));
  const outcome = await importMusic(files, { fetch: counting, storage: root, owner });
  expect(outcome.added).toHaveLength(30);
  expect(writes).toBe(3);
  const { tracks } = await loadLibrary(pod.fetch, root);
  expect(new Set(tracks.map(({ added }) => added)).size).toBe(1);
});

// Another device can delete a file that was found here before the song has its place.
it("stores a file again that went while its song was being added", async () => {
  const pod = createDemoPod({ root });
  const file = {
    path: "One.wav",
    type: "audio/wav",
    read: async () => wav(1),
    lyrics: async () => "[00:00.00]Paper moon",
  };
  const options = { fetch: pod.fetch, storage: root, owner };
  await importMusic([file], options);
  const [song] = (await loadLibrary(pod.fetch, root)).tracks;
  const urls = [song?.contentUrl, song?.lyricsUrl] as string[];
  const { removeTracks } = await import("../src/apps/music/lib/data/catalog");
  const again = async (refuse = false) => {
    await removeTracks(pod.fetch, root, new Set([song?.id as string]));
    let linked = false;
    return importMusic([file], {
      ...options,
      fetch: async (input, init) =>
        refuse && linked && init?.method === "PUT"
          ? new Response(null, { status: 503 })
          : pod.fetch(input, init),
      async commit(save) {
        for (const url of urls) await pod.fetch(url, { method: "DELETE" });
        await save();
        linked = true;
      },
    });
  };
  expect(await again()).toMatchObject({ added: { length: 1 }, failed: [] });
  for (const url of urls) expect((await pod.fetch(url)).status).toBe(200);
  // No answer to whether a file is still there is no reason to call the song a failure.
  await removeTracks(pod.fetch, root, new Set([song?.id as string]));
  const unsure = await importMusic([file], {
    ...options,
    fetch: async (input, init) => {
      if (init?.method === "HEAD" && urls.includes(String(input)))
        throw new TypeError("Failed to fetch");
      return pod.fetch(input, init);
    },
  });
  expect(unsure).toMatchObject({ added: { length: 1 }, failed: [] });
  // Without its file the song can't be played, so that isn't a success.
  const failed = await again(true);
  expect(failed.failed).toMatchObject([{ problem: "failed" }]);
  expect([failed.added, failed.existing]).toEqual([[], []]);
  const retry = failed.failed.map(({ file }) => file);
  const calls: string[] = [];
  const repaired = await importMusic(retry, {
    ...options,
    needed: async ([url]) => {
      calls.push(`needed ${url}`);
    },
    fetch: async (input, init) => {
      if (init?.method === "PUT" && urls.includes(String(input))) calls.push(`write ${input}`);
      return pod.fetch(input, init);
    },
  });
  expect(repaired).toMatchObject({ added: [song?.id], existing: [], failed: [] });
  expect(calls).toEqual(urls.flatMap((url) => [`needed ${url}`, `write ${url}`]));
  for (const url of urls) expect((await pod.fetch(url)).status).toBe(200);
  expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(1);
});

it("counts neither copy as present after a failed repair, and repairs missing song, cover and words exactly once", async () => {
  const pod = createDemoPod({ root });
  const file = {
    path: "Album/Tune.wav",
    type: "audio/wav",
    read: async () => wav(8),
    tags: { title: "Tune", artist: "Mara", album: "Album" },
    cover: async () => ({ type: "image/jpeg" as const, bytes: new Uint8Array([1, 2, 3]) }),
    lyrics: async () => "[00:00.00]Another song",
  };
  const options = { fetch: pod.fetch, storage: root, owner };
  const first = await importMusic([file], options);
  const { models } = await loadLibrary(pod.fetch, root);
  const urls = [
    models.tracks[0]?.contentUrl,
    models.albums[0]?.imageUrl,
    models.tracks[0]?.lyricsUrl,
  ] as string[];
  expect(urls.every(Boolean)).toBe(true);
  const { removeTracks } = await import("../src/apps/music/lib/data/catalog");
  await removeTracks(pod.fetch, root, new Set(first.added));
  const copies = [file, { ...file, path: "Album/Copy.wav" }];
  let committed = false;
  const needed = vi.fn(async (_urls: readonly string[]) => {});
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (committed && urls.includes(String(input)) && init?.method === "PUT")
      return new Response(null, { status: 503 });
    return pod.fetch(input, init);
  };
  const added = await importMusic(copies, {
    ...options,
    needed,
    fetch,
    commit: async (save) => {
      for (const url of urls) await pod.fetch(url, { method: "DELETE" });
      await save();
      committed = true;
    },
  });
  expect(added).toMatchObject({
    added: [],
    existing: [],
    failed: [{ problem: "failed" }, { problem: "failed" }],
  });
  expect(needed.mock.calls.map(([urls]) => urls)).toEqual([...urls.map((url) => [url]), [urls[0]]]);
  const retry = added.failed.map(({ file }) => file);
  const stillMissing = await importMusic(retry, { ...options, fetch });
  expect(stillMissing).toMatchObject({
    added: [],
    existing: [],
    failed: [{ problem: "failed" }, { problem: "failed" }],
  });
  for (const method of ["HEAD", "PUT"]) {
    const scheduled = await importMusic([file], {
      ...options,
      fetch: async (input, init) =>
        init?.method === method && String(input) === urls[0]
          ? new Response(null, { status: 202 })
          : pod.fetch(input, init),
    });
    expect(scheduled).toMatchObject({ added: [], existing: [], failed: [{ problem: "failed" }] });
    expect(pod.has(urls[0] as string)).toBe(false);
  }
  for (const problem of ["offline", "denied"]) {
    const unavailable = await importMusic([file], {
      ...options,
      fetch: async (input, init) => {
        if (init?.method === "HEAD" && String(input) === urls[0]) {
          if (problem === "offline") throw new TypeError("no answer");
          return new Response(null, { status: 403 });
        }
        return pod.fetch(input, init);
      },
    });
    expect(unavailable).toMatchObject({ added: [], existing: [], failed: [{ problem }] });
  }
  needed.mockClear();
  const done = await importMusic(retry, { ...options, needed });
  expect(done).toMatchObject({ added: first.added, existing: first.added, failed: [] });
  expect(needed.mock.calls.map(([urls]) => urls)).toEqual(urls.map((url) => [url]));
  for (const url of urls) expect((await pod.fetch(url)).status).toBe(200);
  const again = await importMusic([file], options);
  expect(again).toMatchObject({ added: [], existing: first.added, failed: [] });
  // A later copy with no sidecar (or a different format) can't replace the linked cover.
  const { cover: _, ...withoutCover } = file;
  for (const copy of [
    withoutCover,
    { ...file, cover: async () => ({ type: "image/png" as const, bytes: new Uint8Array([9]) }) },
  ]) {
    expect(await importMusic([copy], options)).toMatchObject({
      added: [],
      existing: first.added,
      failed: [],
    });
  }
  expect(new Uint8Array(await (await pod.fetch(urls[1] as string)).arrayBuffer())).toEqual(
    new Uint8Array([1, 2, 3]),
  );
});

it("uses the app's name for an upload in the phone app", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  const held = Promise.withResolvers<void>();
  try {
    const { ui } = await open((fetch) => async (input, init) => {
      if (init?.method === "PUT" && String(input).endsWith(".wav")) await held.promise;
      return fetch(input, init);
    });
    await click(ui.host.querySelector("button") as HTMLButtonElement);
    await choose([new File([wav(1)], "One.wav", { type: "audio/wav" })]);
    await vi.waitFor(() => expect(dialog().textContent).toContain("Keep the app open"));
    expect(dialog().textContent).not.toMatch(/browser|this tab/iu);
  } finally {
    held.resolve();
    vi.unstubAllEnvs();
  }
  await said("Added 1 song.");
});

it("stops when asked, and says which files are left", async () => {
  const pod = createDemoPod({ root });
  const stop = new AbortController();
  const files = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
    path: `${n}.wav`,
    type: "audio/wav",
    read: async () => wav(n),
  }));
  const outcome = await importMusic(files, {
    fetch: pod.fetch,
    storage: root,
    owner,
    signal: stop.signal,
    onProgress: () => stop.abort(),
  });
  expect(outcome.added.length).toBeGreaterThan(0);
  expect(outcome.added.length + outcome.left.length).toBe(8);
  expect(outcome.failed).toEqual([]);
  expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(outcome.added.length);
});

it("reports a full pod and a refusal once, without trying every file", async () => {
  for (const [code, problem] of [
    [507, "full"],
    [403, "denied"],
  ] as const) {
    const pod = createDemoPod({ root });
    let tries = 0;
    const refusing: typeof fetch = async (input, init) => {
      if (init?.method === "PUT" && /files\/.+/u.test(String(input))) {
        tries += 1;
        return new Response(null, { status: code });
      }
      return pod.fetch(input, init);
    };
    const files = Array.from({ length: 12 }, (_, n) => ({
      path: `${n}.wav`,
      type: "audio/wav",
      read: async () => wav(n),
    }));
    const outcome = await importMusic(files, { fetch: refusing, storage: root, owner });
    expect(outcome.failed).toHaveLength(12);
    expect(new Set(outcome.failed.map((failure) => failure.problem))).toEqual(new Set([problem]));
    expect(tries).toBeLessThanOrEqual(3);
  }
});

it("links files that are in the pod already without a copy", async () => {
  const pod = createDemoPod({ root });
  const url = `${root}drive/Song.wav`;
  const files = [{ path: "Song.wav", type: "audio/wav", url, read: async () => wav(1) }];
  const outcome = await importMusic(files, { fetch: pod.fetch, storage: root, owner });
  expect(outcome.added).toHaveLength(1);
  expect((await loadLibrary(pod.fetch, root)).tracks[0]?.contentUrl).toBe(url);
  const own = `${musicRoot(root)}files/`;
  expect(pod.snapshot().resources.filter(([at]) => at.startsWith(own) && at !== own)).toEqual([]);
});

it("names a file that can't be read or has no sound, and stops at once while reading", async () => {
  const pod = createDemoPod({ root });
  const options = { fetch: pod.fetch, storage: root, owner };
  const type = "audio/wav";
  const outcome = await importMusic(
    [
      { path: "gone.wav", type, read: () => Promise.reject(new DOMException("", "NotFoundError")) },
      { path: "silent.wav", type, read: async () => wav(1).slice(0, 44) },
      { path: "fine.wav", type, read: async () => wav(2) },
    ],
    options,
  );
  expect(outcome.failed.map(({ file, problem }) => [file.path, problem]).sort()).toEqual([
    ["gone.wav", "unreadable"],
    ["silent.wav", "unreadable"],
  ]);
  expect(outcome.added).toHaveLength(1);
  const stop = new AbortController();
  const read = vi.fn(async () => {
    stop.abort();
    return wav(3);
  });
  const files = Array.from({ length: 20 }, (_, n) => ({ path: `${n}.wav`, type, read }));
  const stopped = await importMusic(files, { ...options, signal: stop.signal });
  expect(stopped).toMatchObject({ added: [], failed: [] });
  expect(stopped.left).toHaveLength(20);
  expect(read.mock.calls.length).toBeLessThan(20);
});
