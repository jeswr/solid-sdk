// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before importing browser glue.
import { deferred } from "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type AudioStatus,
  createAudioEngine,
  mediaPosition,
  mediaSession,
} from "../src/apps/music/lib/browser/audio";
import { sampleWav } from "./music-wav";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://audio.test/";
let clock = 0;
const paused = new WeakMap<HTMLMediaElement, boolean>();
const disposals: (() => void)[] = [];
beforeEach(() => {
  clock = 0;
  const proto = window.HTMLMediaElement.prototype;
  vi.spyOn(proto, "paused", "get").mockImplementation(function (this: HTMLMediaElement) {
    return paused.get(this) ?? true;
  });
  vi.spyOn(proto, "duration", "get").mockReturnValue(120);
  vi.spyOn(proto, "play").mockImplementation(async function (this: HTMLMediaElement) {
    paused.set(this, false);
    this.dispatchEvent(new Event("play"));
  });
  vi.spyOn(proto, "pause").mockImplementation(function (this: HTMLMediaElement) {
    paused.set(this, true);
    this.dispatchEvent(new Event("pause"));
  });
  vi.spyOn(proto, "load").mockImplementation(function (this: HTMLMediaElement) {
    this.currentTime = 0;
  });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:owned-audio");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
  vi.restoreAllMocks();
});
async function fixture(
  fetchOverride?: (fetch: typeof globalThis.fetch) => typeof globalThis.fetch,
) {
  const pod = createDemoPod({ root });
  await pod.fetch(`${root}music/files/a.wav`, {
    method: "PUT",
    headers: { "Content-Type": "audio/wav" },
    body: sampleWav(),
  });
  let status: AudioStatus | undefined;
  const ended = vi.fn();
  const engine = createAudioEngine(
    fetchOverride?.(pod.fetch) ?? pod.fetch,
    root,
    (next) => {
      status = next;
    },
    ended,
  );
  disposals.push(engine.dispose);
  const audio = document.querySelector("audio") as HTMLAudioElement;
  return { pod, engine, audio, ended, status: () => status as AudioStatus };
}
it("uses one hidden audio element, counts actual hearing, excludes seeks and pauses, resets and revokes URLs", async () => {
  const { engine, audio, status, ended } = await fixture();
  expect(document.querySelectorAll("audio")).toHaveLength(1);
  expect(audio.hidden).toBe(true);
  await engine.load(`${root}music/files/a.wav`);
  expect(status().playing).toBe(true);
  clock = 10_000;
  audio.currentTime = 10;
  audio.dispatchEvent(new Event("timeupdate"));
  expect(status().listened).toBe(10);
  engine.pause();
  clock = 20_000;
  audio.currentTime = 20;
  audio.dispatchEvent(new Event("timeupdate"));
  expect(status().listened).toBe(10);
  engine.seek(80);
  expect(status().elapsed).toBe(80);
  expect(status().listened).toBe(10);
  await engine.play();
  clock = 21_000;
  audio.currentTime = 81;
  audio.dispatchEvent(new Event("timeupdate"));
  expect(status().listened).toBe(11);
  engine.volume(0.4, true);
  expect(audio.volume).toBe(0.4);
  expect(audio.muted).toBe(true);
  audio.dispatchEvent(new Event("ended"));
  expect(ended).toHaveBeenCalledOnce();
  await engine.load(`${root}music/files/a.wav`);
  expect(status().listened).toBe(0);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:owned-audio");
  engine.stop();
  expect(status()).toMatchObject({ listened: 0, playing: false, loading: false });
});
it("stops a pending authenticated load and prevents stale responses from creating playback URLs", async () => {
  const first = deferred<Response>();
  let requests = 0;
  const { engine, pod, status } = await fixture((fetch) => async (input, init) => {
    if (++requests === 1) return first.promise;
    return fetch(input, init);
  });
  const pending = engine.load(`${root}music/files/a.wav`);
  await engine.load(`${root}music/files/a.wav`);
  first.resolve(await pod.fetch(`${root}music/files/a.wav`));
  await pending;
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(status().playing).toBe(true);
  engine.stop();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
});
it("shows read and codec failures, and an autoplay refusal can be retried", async () => {
  const { engine, audio, status } = await fixture();
  await engine.load(`${root}music/files/missing.wav`);
  expect(status().error).toContain("Couldn't load");
  const play = vi
    .spyOn(window.HTMLMediaElement.prototype, "play")
    .mockRejectedValueOnce(new Error("Denied"));
  await engine.load(`${root}music/files/a.wav`);
  expect(status().error).toContain("couldn't start");
  await engine.play();
  expect(play).toHaveBeenCalledTimes(2);
  expect(status().error).toBe("");
  audio.dispatchEvent(new Event("error"));
  expect(status().error).toContain("audio format");
});
it("registers MediaSession metadata, artwork and controls and clears handlers on teardown", () => {
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
  Object.defineProperty(navigator, "mediaSession", {
    configurable: true,
    value: {
      metadata: null,
      setActionHandler: (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        handlers.set(action, handler);
      },
    },
  });
  vi.stubGlobal(
    "MediaMetadata",
    class {
      constructor(value: MediaMetadataInit) {
        Object.assign(this, value);
      }
    },
  );
  const actions = {
    play: vi.fn(),
    pause: vi.fn(),
    nexttrack: vi.fn(),
    previoustrack: vi.fn(),
    seekto: vi.fn(),
  };
  const cleanup = mediaSession(
    { title: "Chime", artist: "Listener", albumTitle: "Your files" },
    actions,
    "blob:cover",
  );
  expect(navigator.mediaSession.metadata).toMatchObject({
    title: "Chime",
    artwork: [{ src: "blob:cover" }],
  });
  handlers.get("nexttrack")?.({ action: "nexttrack" });
  handlers.get("seekto")?.({ action: "seekto", seekTime: 42 });
  expect(actions.nexttrack).toHaveBeenCalledOnce();
  expect(actions.seekto).toHaveBeenCalledWith(42);
  cleanup();
  expect(navigator.mediaSession.metadata).toBeNull();
  expect([...handlers.values()].every((handler) => handler === null)).toBe(true);
  Reflect.deleteProperty(navigator, "mediaSession");
});

// AUTHORED-BY Codex GPT-6
it("publishes play intent while loading and keeps the current download when intent changes", async () => {
  const response = deferred<Response>();
  const { engine, pod, status } = await fixture(() => () => response.promise);
  const loading = engine.load(`${root}music/files/a.wav`);
  expect(status()).toMatchObject({ loading: true, playing: false, wantsPlay: true });
  engine.pause();
  expect(status()).toMatchObject({ loading: true, playing: false, wantsPlay: false });
  await engine.play();
  expect(status()).toMatchObject({ loading: true, playing: false, wantsPlay: true });
  response.resolve(await pod.fetch(`${root}music/files/a.wav`));
  await loading;
  expect(status()).toMatchObject({ loading: false, playing: true, wantsPlay: true });
});
it("restarts using the same object URL while resetting the listened time", async () => {
  const { engine, audio, status } = await fixture();
  await engine.load(`${root}music/files/a.wav`);
  clock = 10_000;
  audio.currentTime = 10;
  audio.dispatchEvent(new Event("timeupdate"));
  expect(status().listened).toBe(10);
  engine.restart();
  expect(status()).toMatchObject({ elapsed: 0, listened: 0 });
  expect(audio.src).toBe("blob:owned-audio");
  expect(URL.createObjectURL).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  clock = 15_000;
  audio.currentTime = 5;
  audio.dispatchEvent(new Event("timeupdate"));
  expect(status().listened).toBe(5);
});

it("keeps cancelled loads paused and ignores stale failures after stopping", async () => {
  const response = deferred<Response>();
  const { engine, pod, status } = await fixture(() => () => response.promise);
  const loading = engine.load(`${root}music/files/a.wav`);
  engine.pause();
  response.resolve(await pod.fetch(`${root}music/files/a.wav`));
  await loading;
  expect(status()).toMatchObject({ loading: false, playing: false, wantsPlay: false });
  const playing = deferred<void>();
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockReturnValueOnce(playing.promise);
  const pending = engine.play();
  engine.stop();
  playing.reject(new Error("Stale refusal"));
  await pending;
  expect(status().error).toBe("");
  const rejected = deferred<Response>();
  const next = await fixture(() => () => rejected.promise);
  const stopped = next.engine.load(`${root}music/files/a.wav`);
  next.engine.stop();
  rejected.reject(new Error("Aborted"));
  await stopped;
  expect(next.status().error).toBe("");
});
it("excludes browser seeking events from listening time and tolerates unknown durations", async () => {
  vi.spyOn(window.HTMLMediaElement.prototype, "duration", "get").mockReturnValue(NaN);
  const { engine, audio, status } = await fixture();
  await engine.load(`${root}music/files/a.wav`);
  expect(status().duration).toBe(0);
  clock = 10_000;
  audio.currentTime = 80;
  audio.dispatchEvent(new Event("seeking"));
  audio.dispatchEvent(new Event("seeked"));
  audio.dispatchEvent(new Event("timeupdate"));
  expect(status().listened).toBe(0);
});
it("handles missing and partial MediaSession implementations and publishes play/pause state", async () => {
  const { mediaPlaybackState } = await import("../src/apps/music/lib/browser/audio");
  const track = { title: "Chime", artist: "Listener", albumTitle: "Files" };
  const actions = {
    play: vi.fn(),
    pause: vi.fn(),
    nexttrack: vi.fn(),
    previoustrack: vi.fn(),
    seekto: vi.fn(),
  };
  Reflect.deleteProperty(navigator, "mediaSession");
  mediaSession(track, actions)();
  mediaPlaybackState(true);
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
  Object.defineProperty(navigator, "mediaSession", {
    configurable: true,
    value: {
      metadata: null,
      setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
        if (action === "nexttrack") throw new Error("Unsupported action");
        handlers.set(action, handler);
      },
    },
  });
  vi.stubGlobal("MediaMetadata", undefined);
  mediaSession(track, actions)();
  vi.stubGlobal(
    "MediaMetadata",
    class {
      constructor(value: MediaMetadataInit) {
        Object.assign(this, value);
      }
    },
  );
  const cleanup = mediaSession(track, actions);
  expect(navigator.mediaSession.metadata).toMatchObject({ artwork: [] });
  handlers.get("seekto")?.({ action: "seekto" });
  expect(actions.seekto).not.toHaveBeenCalled();
  mediaPlaybackState(true);
  expect(navigator.mediaSession.playbackState).toBe("playing");
  mediaPlaybackState(false);
  expect(navigator.mediaSession.playbackState).toBe("paused");
  cleanup();
  Reflect.deleteProperty(navigator, "mediaSession");
});
it("tells the system where the song is, within its length, and nothing while that is unknown", () => {
  mediaPosition(1, 10);
  const setPositionState = vi.fn();
  const define = (value: object) =>
    Object.defineProperty(navigator, "mediaSession", { configurable: true, value });
  define({});
  mediaPosition(1, 10);
  define({ setPositionState });
  mediaPosition(4, 120);
  mediaPosition(130, 120);
  mediaPosition(-1, 120);
  mediaPosition(4, 0);
  Reflect.deleteProperty(navigator, "mediaSession");
  expect(setPositionState.mock.calls).toEqual([
    [{ duration: 120, position: 4, playbackRate: 1 }],
    [{ duration: 120, position: 120, playbackRate: 1 }],
    [{ duration: 120, position: 0, playbackRate: 1 }],
    [],
  ]);
});
it("says a file that was not served as audio cannot be played, and publishes no URL for it", async () => {
  const { pod, engine, status } = await fixture();
  await pod.fetch(`${root}music/files/page.mp3`, {
    method: "PUT",
    headers: { "Content-Type": "text/html" },
    body: "<p>Page</p>",
  });
  await engine.load(`${root}music/files/page.mp3`);
  expect(status().error).toBe("This isn't an audio file. Try another file.");
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

// AUTHORED-BY Claude Opus 5.6
const song = (name: string) => `${root}music/files/${name}.wav`;
async function two(fetchOverride?: Parameters<typeof fixture>[0]) {
  const made = await fixture(fetchOverride);
  await made.pod.fetch(song("b"), {
    method: "PUT",
    headers: { "Content-Type": "audio/wav" },
    body: sampleWav(),
  });
  return made;
}
it("starts a song that was fetched ahead at once, without another request or an empty element", async () => {
  const requests: string[] = [];
  const { engine, status } = await two((fetch) => (input, init) => {
    requests.push(String(input));
    return fetch(input, init);
  });
  await engine.load(song("a"));
  engine.prepare(song("b"));
  engine.prepare(song("b"));
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const emptied = vi.spyOn(window.HTMLMediaElement.prototype, "load").mockClear();
  void engine.load(song("b"));
  expect(status()).toMatchObject({ loading: false, playing: true });
  expect(emptied).not.toHaveBeenCalled();
  expect(requests).toHaveLength(2);
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
});
it("takes over a song that is still arriving, and gives up on one that is no longer next", async () => {
  const signals: (AbortSignal | null | undefined)[] = [];
  const arriving = deferred<void>();
  const { engine, status } = await two((fetch) => async (input, init) => {
    signals.push(init?.signal);
    if (String(input) === song("b")) await arriving.promise;
    return fetch(input, init);
  });
  await engine.load(song("a"));
  engine.prepare(song("b"));
  const loading = engine.load(song("b"));
  expect(status().loading).toBe(true);
  arriving.resolve();
  await loading;
  expect(status()).toMatchObject({ loading: false, playing: true });
  expect(signals).toHaveLength(2);
  engine.prepare(song("a"));
  engine.prepare(undefined);
  expect(signals[2]?.aborted).toBe(true);
  // One that could not be fetched ahead is loaded, and explained, when its turn comes.
  engine.prepare(song("missing"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(status()).toMatchObject({ playing: true, error: "" });
  await engine.load(song("missing"));
  expect(status()).toMatchObject({ playing: false, broken: true });
});
it("waits out a dropped connection and then plays, wherever it was to start", async () => {
  let down = true;
  let tries = 0;
  const { engine, status, audio } = await fixture((fetch) => async (input, init) => {
    tries += 1;
    if (down) throw new TypeError("Failed to fetch");
    return fetch(input, init);
  });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const loading = engine.load(song("a"), { at: 42 });
  await vi.waitFor(() => expect(status().reconnecting).toBe(true));
  expect(status()).toMatchObject({ loading: true, wantsPlay: true, error: "", elapsed: 42 });
  window.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(tries).toBe(2));
  down = false;
  await vi.waitFor(() => expect(status().reconnecting).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  window.dispatchEvent(new Event("online"));
  await loading;
  audio.dispatchEvent(new Event("loadedmetadata"));
  expect(status()).toMatchObject({ playing: true, reconnecting: false, elapsed: 42 });
});
it("tries a busy pod a few times before it says so, and stops trying when stopped", async () => {
  vi.useFakeTimers();
  try {
    let tries = 0;
    const { engine, status } = await fixture(() => async () => {
      tries += 1;
      return new Response(null, { status: 503 });
    });
    void engine.load(song("a"));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(tries).toBe(5);
    expect(status()).toMatchObject({ loading: false, broken: false });
    expect(status().error).toContain("Couldn't load");
    void engine.load(song("a"));
    await vi.advanceTimersByTimeAsync(10);
    engine.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tries).toBe(6);
    expect(status()).toMatchObject({ loading: false, reconnecting: false, error: "" });
  } finally {
    vi.useRealTimers();
  }
});
it("says how much has arrived, and treats a file that stops arriving as a lost connection", async () => {
  vi.useFakeTimers();
  try {
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const { engine, status } = await fixture(
      () => async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              body = controller;
            },
          }),
          { headers: { "Content-Type": "audio/wav", "Content-Length": "100" } },
        ),
    );
    void engine.load(song("a"));
    await vi.advanceTimersByTimeAsync(0);
    body.enqueue(new Uint8Array(40));
    await vi.advanceTimersByTimeAsync(0);
    expect(status()).toMatchObject({ arrived: 0.4, loading: true });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(status()).toMatchObject({ reconnecting: true, loading: true });
    engine.stop();
  } finally {
    vi.useRealTimers();
  }
});
it.each([
  ["is refused", async () => new Response(null, { status: 404 })],
  ["can't be reached", async () => Promise.reject(new TypeError("Failed to fetch"))],
])("asks once for a next song that %s, however often it is prepared", async (_how, answer) => {
  const requests: string[] = [];
  const { engine, status } = await two((fetch) => (input, init) => {
    requests.push(String(input));
    return String(input) === song("b") ? answer() : fetch(input, init);
  });
  await engine.load(song("a"));
  // The player asks for the next song at every report of the one that plays.
  for (let report = 0; report < 5; report++) {
    engine.prepare(song("b"));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(requests).toEqual([song("a"), song("b")]);
  expect(status()).toMatchObject({ playing: true, error: "" });
  // Another song came between them, so it is worth asking again.
  engine.prepare(song("a"));
  engine.prepare(song("b"));
  await vi.waitFor(() => expect(requests).toHaveLength(4));
});
it("stops the song before when the next one turns out not to be audio", async () => {
  const { engine, pod, status, audio } = await two();
  await pod.fetch(song("page"), {
    method: "PUT",
    headers: { "Content-Type": "text/html" },
    body: "<p>Page</p>",
  });
  await engine.load(song("a"));
  engine.prepare(song("page"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  await engine.load(song("page"));
  expect(status()).toMatchObject({ playing: false, broken: true });
  expect(status().error).toContain("isn't an audio file");
  expect(audio.hasAttribute("src")).toBe(false);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:owned-audio");
});
it("earns permission to play with a moment of silence, once and without counting as a song", async () => {
  const { engine, status } = await fixture();
  vi.mocked(URL.createObjectURL).mockReturnValueOnce("blob:silence");
  const play = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockClear();
  play.mockRejectedValueOnce(new Error("Denied"));
  engine.prime();
  engine.prime();
  expect(play).toHaveBeenCalledOnce();
  const clip = vi.mocked(URL.createObjectURL).mock.calls[0]?.[0] as Blob;
  const bytes = new Uint8Array(await clip.arrayBuffer());
  expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("RIFF");
  expect(clip.type).toBe("audio/wav");
  await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:silence"));
  expect(status()).toBeUndefined();
  // A song that is there already has earned it.
  const other = await fixture();
  await other.engine.load(song("a"));
  play.mockClear();
  other.engine.prime();
  expect(play).not.toHaveBeenCalled();
});
it("begins where someone moves it while the file is on its way", async () => {
  const response = deferred<Response>();
  const { engine, pod, status, audio } = await fixture(() => () => response.promise);
  const loading = engine.load(song("a"), { at: 42 });
  engine.seek(50);
  expect(status().elapsed).toBe(50);
  response.resolve(await pod.fetch(song("a")));
  await loading;
  audio.dispatchEvent(new Event("loadedmetadata"));
  expect(audio.currentTime).toBe(50);
  // The browser can say so again, which must not move the song.
  audio.currentTime = 60;
  audio.dispatchEvent(new Event("loadedmetadata"));
  expect(status().elapsed).toBe(60);
});
it("ignores what still arrives of a song that is no longer wanted", async () => {
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const late = deferred<Response>();
  const { engine, status } = await two((fetch) => (input, init) => {
    if (String(input) === song("late")) return late.promise;
    return fetch(input, init);
  });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      body = controller;
    },
  });
  engine.prepare(song("late"));
  const loading = engine.load(song("late"));
  late.resolve(new Response(stream, { headers: { "Content-Length": "10" } }));
  await new Promise((resolve) => setTimeout(resolve, 5));
  body.enqueue(new Uint8Array(5));
  engine.stop();
  await loading;
  expect(status()).toMatchObject({ arrived: undefined, loading: false, error: "" });
});
it("does not begin a song that was stopped at the moment its last part arrived", async () => {
  let stop = () => {};
  const inTheMeantime = <T>(value: T) => {
    // After the answer has been taken, and before anything was done with it.
    queueMicrotask(() => queueMicrotask(() => stop()));
    return Promise.resolve(value);
  };
  const type = { headers: { "Content-Type": "audio/wav", "Content-Length": "4" } };
  const file = new Blob([sampleWav()], { type: "audio/wav" });
  const whole = Object.assign(new Response(null, type), { blob: () => inTheMeantime(file) });
  const read = () => inTheMeantime({ done: false, value: new Uint8Array(4) });
  const parts = Object.defineProperty(new Response(null, type), "body", {
    value: { getReader: () => ({ read, cancel: async () => {} }) },
  });
  for (const response of [whole, parts]) {
    const { engine, status } = await fixture(() => async () => response);
    stop = engine.stop;
    await engine.load(song("a"));
    expect(status()).toMatchObject({ playing: false, loading: false, arrived: undefined });
  }
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it("reads each file from the folder that it belongs to, and nothing outside that", async () => {
  const theirs = "https://friend.test/music/shared/0123456789abcdef/";
  const asked: string[] = [];
  const engine = createAudioEngine(
    async (input) => {
      asked.push(String(input));
      return new Response(sampleWav(), { headers: { "content-type": "audio/wav" } });
    },
    (url) => (url.startsWith(theirs) ? theirs : root),
    () => {},
    () => {},
  );
  disposals.push(engine.dispose);
  await engine.load(`${theirs}a.wav`);
  await engine.load("https://elsewhere.test/a.wav").catch(() => {});
  expect(asked).toEqual([`${theirs}a.wav`]);
});
