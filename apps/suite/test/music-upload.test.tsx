// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (whole folders, a result file by file)
// biome-ignore-all assist/source/organizeImports: Establish the DOM before Radix imports.
import { act, click, h, mount } from "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AddMusicFiles, AddMusicProvider } from "../src/apps/music/components/add-files";
import { importMusic } from "../src/apps/music/lib/data/import";
import { loadLibrary, musicRoot } from "../src/apps/music/lib/data/library";
import { MusicProvider, useMusic } from "../src/apps/music/state/music-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { sampleWav } from "./music-wav";

const toasts = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: toasts,
}));
vi.mock("../src/apps/music/demo/sample", () => ({ ensureSample: async () => {} }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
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

async function open(wrap = (fetch: typeof globalThis.fetch) => fetch) {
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
    h(MusicProvider, {
      session,
      children: h(AddMusicProvider, { children: h("div", null, h(Probe), h(AddMusicFiles)) }),
    }),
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
