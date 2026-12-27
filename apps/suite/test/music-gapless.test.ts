// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before importing browser glue.
import "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type AudioStatus,
  createAudioEngine,
  LONG_BYTES,
} from "../src/apps/music/lib/browser/audio";
import { MEDIA_PART } from "../src/shell/lib/service-worker";

const root = "https://audio.test/";
const song = (name: string) => `${root}music/files/${name}.wav`;
// The service worker, its messages and the fetch AbortSignals belong to the same realm.
const worker = new EventTarget() as EventTarget & { controller?: object | undefined };
const paused = new WeakMap<HTMLMediaElement, boolean>();
const over = new WeakSet<HTMLMediaElement>();
/** What the engine asks of its elements, in order. */
let played: HTMLMediaElement[] = [];
let ready = 4;
let clock = 0;
let addresses = 0;
let disposals: (() => void)[] = [];
const say = (element: EventTarget, type: string) => element.dispatchEvent(new Event(type));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  [played, ready, clock, addresses] = [[], 4, 0, 0];
  const proto = window.HTMLMediaElement.prototype;
  vi.spyOn(proto, "paused", "get").mockImplementation(function (this: HTMLMediaElement) {
    return paused.get(this) ?? true;
  });
  vi.spyOn(proto, "ended", "get").mockImplementation(function (this: HTMLMediaElement) {
    return over.has(this);
  });
  vi.spyOn(proto, "readyState", "get").mockImplementation(() => ready);
  vi.spyOn(proto, "duration", "get").mockReturnValue(120);
  vi.spyOn(proto, "play").mockImplementation(async function (this: HTMLMediaElement) {
    played.push(this);
    paused.set(this, false);
    say(this, "play");
  });
  vi.spyOn(proto, "pause").mockImplementation(function (this: HTMLMediaElement) {
    paused.set(this, true);
    say(this, "pause");
  });
  vi.spyOn(proto, "load").mockImplementation(function (this: HTMLMediaElement) {
    this.currentTime = 0;
  });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++addresses}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(navigator, "vendor", "get").mockReturnValue("Google Inc.");
  worker.controller = undefined;
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: worker });
});
afterEach(() => {
  for (const dispose of disposals) dispose();
  disposals = [];
  Reflect.deleteProperty(navigator, "serviceWorker");
  Reflect.deleteProperty(window.HTMLMediaElement.prototype, "error");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const wav = { headers: { "Content-Type": "audio/wav" } };
function engineOf(fetch: typeof globalThis.fetch = async () => new Response("RIFF", wav)) {
  let status: AudioStatus | undefined;
  const ended = vi.fn();
  const engine = createAudioEngine(
    fetch,
    root,
    (next) => {
      status = next;
    },
    ended,
  );
  disposals.push(engine.dispose);
  return {
    engine,
    ended,
    status: () => status as AudioStatus,
    audio: () => document.querySelector("audio") as HTMLAudioElement,
  };
}
const settled = async () => {
  // Reading a body takes a few turns.
  for (let turn = 0; turn < 5; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(0);
  }
};
/** Song a plays, song b waits behind it. */
async function waiting(fetch?: typeof globalThis.fetch) {
  const made = engineOf(fetch);
  await made.engine.load(song("a"));
  made.engine.prepare(song("b"));
  await settled();
  played = [];
  return made;
}
/** The playhead of the song that plays, as the browser reports it. */
function at(audio: HTMLAudioElement, seconds: number) {
  audio.currentTime = seconds;
  say(audio, "timeupdate");
}
/** The browser first says that it paused, then that the song is over. */
function end(audio: HTMLAudioElement) {
  audio.currentTime = 120;
  over.add(audio);
  paused.set(audio, true);
  say(audio, "pause");
  say(audio, "ended");
}

it("starts the next song as this one ends, before anyone asks for it", async () => {
  const { engine, ended, audio, status } = await waiting();
  const first = audio();
  at(first, 100);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(played).toEqual([]);
  at(first, 119.5);
  await vi.advanceTimersByTimeAsync(400);
  // A slow report: the timer finds that there is still time, and waits for the rest of it.
  expect(played).toEqual([]);
  first.currentTime = 119.9;
  await vi.advanceTimersByTimeAsync(100);
  first.currentTime = 119.99;
  await vi.advanceTimersByTimeAsync(100);
  expect(played).toHaveLength(1);
  const second = played[0] as HTMLAudioElement;
  expect(second).not.toBe(first);
  // Until the player moves on, the page and the reports are about the first song.
  expect(audio()).toBe(first);
  expect(status()).toMatchObject({ playing: true });
  second.currentTime = 0.005;
  clock = 20;
  ended.mockImplementation(() => void engine.load(song("b")));
  end(first);
  expect(ended).toHaveBeenCalledOnce();
  await settled();
  expect(document.querySelectorAll("audio")).toHaveLength(1);
  expect(audio()).toBe(second);
  expect(status()).toMatchObject({ playing: true, loading: false, elapsed: 0.005, listened: 0 });
  // It was not started twice.
  expect(played).toHaveLength(1);
  expect(first.hasAttribute("src")).toBe(false);
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:1");
  clock = 1_020;
  at(second, 1.005);
  expect(status().listened).toBe(1);
  // What the emptied element still says is not about a song.
  say(first, "error");
  expect(status().error).toBe("");
});

it("goes straight to a song that waits when someone skips to it, as loud as the one before", async () => {
  const { engine, audio, status } = await waiting();
  const first = audio();
  engine.volume(0.3, true);
  void engine.load(song("b"));
  await settled();
  expect(audio()).not.toBe(first);
  expect(audio()).toMatchObject({ volume: 0.3, muted: true });
  expect(status()).toMatchObject({ playing: true, loading: false });
  expect(played).toEqual([audio()]);
  // The first element is where the song after this one waits.
  engine.prepare(song("c"));
  await settled();
  await engine.load(song("c"));
  expect(audio()).toBe(first);
});

it("takes the next song back when this one goes on after all", async () => {
  const { engine, ended, audio } = await waiting();
  const first = audio();
  const begin = async () => {
    played = [];
    paused.set(first, false);
    at(first, 119.995);
    await settled();
    expect(played).toHaveLength(1);
    return played[0] as HTMLAudioElement;
  };
  const second = await begin();
  second.currentTime = 0.01;
  engine.pause();
  expect(second).toMatchObject({ paused: true, currentTime: 0 });
  for (const move of [
    () => engine.seek(60),
    () => say(first, "seeking"),
    // The player stops after this song, or begins it again.
    () => end(first),
    () => {
      ended.mockImplementationOnce(() => engine.restart());
      end(first);
    },
  ]) {
    over.delete(first);
    await begin();
    move();
    expect(second.paused).toBe(true);
    expect(audio()).toBe(first);
  }
});

it("drops a song that waits when another is next, or nothing", async () => {
  const { engine, audio, status } = await waiting();
  const first = audio();
  at(first, 119.995);
  await settled();
  const [second] = played as [HTMLAudioElement];
  engine.prepare(song("c"));
  expect(second.paused).toBe(true);
  expect(URL.revokeObjectURL).toHaveBeenLastCalledWith("blob:2");
  await settled();
  expect(second.src).toBe("blob:3");
  engine.prepare(undefined);
  expect(second.hasAttribute("src")).toBe(false);
  at(first, 119.999);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(played).toHaveLength(1);
  expect(status()).toMatchObject({ playing: true, error: "" });
});

it.each([
  ["is not ready yet", () => (ready = 1)],
  [
    "can't be read there",
    () => {
      const failed = { configurable: true, value: { code: 4 } };
      Object.defineProperty(window.HTMLMediaElement.prototype, "error", failed);
    },
  ],
])("uses one element when the next song %s", async (_why, make) => {
  const { engine, audio, status } = await waiting();
  const first = audio();
  make();
  await engine.load(song("b"));
  expect(audio()).toBe(first);
  expect(first.src).toBe("blob:3");
  expect(status()).toMatchObject({ playing: true, loading: false });
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:2");
});

it("starts a song that waits from elsewhere, or paused, as it is asked to", async () => {
  const { engine, audio, status } = await waiting();
  await engine.load(song("b"), { at: 42 });
  expect(status().elapsed).toBe(42);
  say(audio(), "loadedmetadata");
  expect(audio().currentTime).toBe(42);
  engine.prepare(song("c"));
  await settled();
  at(audio(), 119.995);
  await settled();
  await engine.load(song("c"), { paused: true });
  expect(status()).toMatchObject({ playing: false, wantsPlay: false });
});

it("plays in the usual way when the browser refuses to start the next song by itself", async () => {
  const { engine, audio, status } = await waiting();
  const first = audio();
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValueOnce(new Error("Denied"));
  at(first, 119.995);
  await settled();
  await engine.load(song("b"));
  expect(played).toEqual([audio()]);
  expect(status()).toMatchObject({ playing: true, error: "" });
});

it("keeps to one element for what is not audio, and in browsers this was not tried in", async () => {
  const page = await waiting(
    async (input) =>
      new Response(
        "x",
        String(input) === song("b") ? { headers: { "Content-Type": "text/html" } } : wav,
      ),
  );
  const first = page.audio();
  at(first, 119.995);
  await vi.advanceTimersByTimeAsync(100);
  expect(played).toEqual([]);
  await page.engine.load(song("b"));
  expect(page.status()).toMatchObject({ playing: false, broken: true });
  page.engine.dispose();
  vi.spyOn(navigator, "vendor", "get").mockReturnValue("Apple Computer, Inc.");
  const { engine, audio } = await waiting();
  const only = audio();
  at(only, 119.995);
  await settled();
  expect(played).toEqual([]);
  await engine.load(song("b"));
  expect(audio()).toBe(only);
});

/** A pod with one recording of this size, which can refuse. */
function pod(size: number) {
  const asked: string[] = [];
  const state = { down: false, status: 206 };
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    const range = new Headers(init?.headers).get("range");
    asked.push(range ?? "whole");
    if (state.down) throw new TypeError("Failed to fetch");
    if (!range || state.status === 200) return new Response("RIFF whole", wav);
    const start = Number(/=(\d+)/u.exec(range)?.[1]);
    const length = Math.min(2 ** 20, size - start);
    return new Response(new Uint8Array(length), {
      status: 206,
      headers: {
        ...wav.headers,
        etag: '"1"',
        "Content-Range": `bytes ${start}-${start + length - 1}/${size}`,
      },
    });
  };
  return { asked, state, fetch };
}
/** The worker asks for a part, as the player does through it. */
async function part(audio: HTMLAudioElement, start: number) {
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise<unknown>((resolve) => {
    port1.onmessage = ({ data }) => resolve(data);
  });
  worker.dispatchEvent(
    new MessageEvent("message", {
      data: { type: MEDIA_PART, id: audio.src.split("/").at(-1), start },
      ports: [port2],
    }),
  );
  await vi.advanceTimersByTimeAsync(10_000);
  const given = await answer;
  port1.close();
  return given;
}
const long = { long: true };

it("recovers on WebKit when the range probe never starts playback or raises an error", async () => {
  worker.controller = {};
  ready = 0;
  vi.spyOn(navigator, "vendor", "get").mockReturnValue("Apple Computer, Inc.");
  vi.spyOn(window.HTMLMediaElement.prototype, "duration", "get").mockReturnValue(Number.NaN);
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementationOnce(
    () => new Promise(() => {}),
  );
  const { asked, fetch } = pod(LONG_BYTES);
  const { engine, audio, status } = engineOf(fetch);
  const loading = engine.load(song("silent"), { ...long, at: 34 });
  await settled();
  expect(audio().src).toContain("/media-part/");
  await vi.advanceTimersByTimeAsync(5_000);
  await settled();
  expect(asked).toEqual(["bytes=0-1048575", "whole"]);
  expect(audio().src).toMatch(/^blob:/u);
  await loading;
  say(audio(), "loadedmetadata");
  expect(status()).toMatchObject({ elapsed: 34, playing: true, error: "" });
});

it.each(["pause", "stop"] as const)("does not restart a silent stream after %s", async (action) => {
  worker.controller = {};
  ready = 0;
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementationOnce(
    () => new Promise(() => {}),
  );
  const { asked, fetch } = pod(LONG_BYTES);
  const { engine, status } = engineOf(fetch);
  void engine.load(song("silent"), long);
  await settled();
  engine[action]();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toEqual(["bytes=0-1048575"]);
  expect(status()).toMatchObject({ playing: false, wantsPlay: false, error: "" });
});

it("aborts a silent whole request before trying again", async () => {
  const requests: (AbortSignal | null | undefined)[] = [];
  const { engine, status } = engineOf(async (_input, init) => {
    requests.push(init?.signal);
    if (requests.length === 1) return new Promise<Response>(() => {});
    return new Response("RIFF whole", wav);
  });
  const loading = engine.load(song("slow"));
  await vi.advanceTimersByTimeAsync(31_000);
  await settled();
  await loading;
  expect(requests).toHaveLength(2);
  expect(requests[0]?.aborted).toBe(true);
  expect(requests[1]?.aborted).toBe(false);
  expect(status()).toMatchObject({ playing: true, error: "" });
});

it("discards a failed first range and starts the retry with a fresh signal", async () => {
  worker.controller = {};
  const hour = pod(LONG_BYTES);
  const signals: (AbortSignal | null | undefined)[] = [];
  const { engine, status, audio } = engineOf((input, init) => {
    signals.push(init?.signal);
    return hour.fetch(input, init);
  });
  hour.state.down = true;
  const loading = engine.load(song("concert"), long);
  await settled();
  expect(status()).toMatchObject({ reconnecting: true, playing: false, loading: true });
  expect(signals[0]?.aborted).toBe(true);
  hour.state.down = false;
  await vi.advanceTimersByTimeAsync(1_000);
  await loading;
  expect(hour.asked).toEqual(["bytes=0-1048575", "bytes=0-1048575"]);
  expect(signals[1]?.aborted).toBe(false);
  expect(audio().src).toContain("/media-part/");
  expect(status()).toMatchObject({ playing: true, loading: false, reconnecting: false });
});

it("keeps the access error if the server breaks off while dismissing its response", async () => {
  worker.controller = {};
  const cancel = vi.fn(async () => {
    throw new Error("Closed");
  });
  const read = vi.fn(async () => new Response(new ReadableStream({ cancel }), { status: 403 }));
  const { engine, status } = engineOf(read);
  await engine.load(song("closed"), long);
  await settled();
  expect(read).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  expect(status().error).toContain("access");
});

it("stops at a refusal, even when the first request was for part of a recording", async () => {
  worker.controller = {};
  const read = vi.fn(async () => new Response(null, { status: 403 }));
  const { engine, status } = engineOf(read);
  await engine.load(song("private"), long);
  expect(read).toHaveBeenCalledOnce();
  expect(status()).toMatchObject({ loading: false, playing: false, reconnecting: false });
  expect(status().error).toContain("access");
});

it.each([
  [401, true],
  [403, false],
] as const)("stops at a %i during playback even if the element stays silent", async (code, mediaError) => {
  worker.controller = {};
  const hour = pod(LONG_BYTES);
  const fetch = vi.fn(hour.fetch);
  const { engine, status, audio } = engineOf(fetch);
  await engine.load(song("private"), long);
  at(audio(), 25);
  fetch.mockResolvedValueOnce(new Response(null, { status: code }));
  expect(await part(audio(), 2 ** 20)).toBeNull();
  if (mediaError) say(audio(), "error");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(status()).toMatchObject({
    loading: false,
    playing: false,
    wantsPlay: false,
    reconnecting: false,
    elapsed: 25,
  });
  expect(status().error).toContain(code === 401 ? "Sign in" : "access");
  await engine.load(song("private"), { ...long, at: 25 });
  say(audio(), "loadedmetadata");
  expect(status()).toMatchObject({ playing: true, elapsed: 25, error: "" });
});

it("does not start a refused recording from the spare element", async () => {
  worker.controller = {};
  const hour = pod(LONG_BYTES);
  const fetch = vi.fn(hour.fetch);
  const { engine, status, audio } = engineOf(fetch);
  await engine.load(song("first"));
  const create = vi.spyOn(document, "createElement");
  engine.prepare(song("private"), true);
  await settled();
  const spare = create.mock.results.find(({ value }) => value?.tagName === "AUDIO")?.value;
  expect(spare?.src).toContain("/media-part/");
  fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await part(spare, 2 ** 20)).toBeNull();
  expect(status().playing).toBe(true);
  expect(status().error).toBe("");
  at(audio(), 119.999);
  await engine.load(song("private"), long);
  expect(played).not.toContain(spare);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(status().error).toContain("access");
  expect(status().playing).toBe(false);
});

it("holds the next song back when the current song is paused or seeking", async () => {
  const { engine, audio } = await waiting();
  const first = audio();
  first.currentTime = 119.996;
  engine.pause();
  expect(played).toHaveLength(0);
  await engine.play();
  played = [];
  vi.spyOn(first, "seeking", "get").mockReturnValue(true);
  at(first, 119.996);
  expect(played).toHaveLength(0);
});

it("plays a long recording from its first part, and one that is not so large whole", async () => {
  worker.controller = {};
  const hour = pod(LONG_BYTES);
  const { engine, audio, status } = engineOf(hour.fetch);
  await engine.load(song("hour"), long);
  expect(audio().src).toMatch(/\/media-part\/[\da-f-]{36}$/u);
  expect(hour.asked).toEqual([`bytes=0-${2 ** 20 - 1}`]);
  expect(status()).toMatchObject({ playing: true, loading: false });
  expect(await part(audio(), 2 ** 20)).toMatchObject({ size: LONG_BYTES, type: "audio/wav" });
  // It says when it waits for a part, which is no reason to stop.
  say(audio(), "waiting");
  expect(status()).toMatchObject({ loading: true, playing: true });
  say(audio(), "playing");
  expect(status().loading).toBe(false);
  over.add(audio());
  say(audio(), "waiting");
  expect(status().loading).toBe(false);
  for (const [size, asked] of [
    [LONG_BYTES - 1, 2],
    [100, 1],
  ] as const) {
    const small = pod(size);
    const other = engineOf(small.fetch);
    await other.engine.load(song("small"), long);
    expect(other.status().playing).toBe(true);
    expect(small.asked).toHaveLength(asked);
    say(document.querySelectorAll("audio")[1] as HTMLAudioElement, "waiting");
    say(document.querySelectorAll("audio")[1] as HTMLAudioElement, "playing");
    expect(other.status().loading).toBe(false);
    other.engine.dispose();
  }
});

it("reads it whole beside no worker, or from a server that sends no parts", async () => {
  const { asked, state, fetch } = pod(LONG_BYTES);
  const { engine, audio } = engineOf(fetch);
  await engine.load(song("hour"), long);
  expect(asked).toEqual(["whole"]);
  worker.controller = {};
  state.status = 200;
  await engine.load(song("hour"), long);
  expect(asked).toHaveLength(2);
  expect(audio().src).toMatch(/^blob:/u);
});

it("lets a long recording wait behind the song before it", async () => {
  worker.controller = {};
  const { fetch } = pod(LONG_BYTES);
  const { engine, audio, status } = engineOf(fetch);
  await engine.load(song("a"));
  engine.prepare(song("hour"), true);
  await settled();
  await engine.load(song("hour"), long);
  expect(audio().src).toMatch(/\/media-part\//u);
  expect(status().playing).toBe(true);
  expect(await part(audio(), 0)).toMatchObject({ size: LONG_BYTES });
});

it("takes a long recording up again where it broke off", async () => {
  worker.controller = {};
  const { asked, state, fetch } = pod(LONG_BYTES);
  const { engine, audio, status } = engineOf(fetch);
  await engine.load(song("hour"), long);
  clock = 60_000;
  at(audio(), 60);
  state.down = true;
  expect(await part(audio(), 2 ** 21)).toBeNull();
  say(audio(), "error");
  expect(status()).toMatchObject({ reconnecting: true, loading: true, error: "", elapsed: 60 });
  state.down = false;
  asked.length = 0;
  await vi.advanceTimersByTimeAsync(1_000);
  say(audio(), "loadedmetadata");
  expect(asked).toEqual([`bytes=0-${2 ** 20 - 1}`]);
  expect(status()).toMatchObject({ playing: true, reconnecting: false, elapsed: 60 });
  // What was heard before still counts.
  expect(status().listened).toBe(60);
  at(audio(), 70);
  // It never stays away for good without saying so.
  for (const wait of [1_000, 3_000, 8_000, 20_000]) {
    say(audio(), "error");
    await vi.advanceTimersByTimeAsync(wait);
    expect(status().playing).toBe(true);
    say(audio(), "loadedmetadata");
  }
  say(audio(), "error");
  expect(status()).toMatchObject({ playing: false, loading: false, elapsed: 70 });
  expect(status().error).toContain("Couldn't load");
});

it("reads it whole when the player makes nothing of the parts, and stops when stopped", async () => {
  worker.controller = {};
  const { asked, fetch } = pod(LONG_BYTES);
  const { engine, audio, status } = engineOf(fetch);
  await engine.load(song("hour"), long);
  await part(audio(), 0);
  say(audio(), "error");
  await settled();
  expect(asked.at(-1)).toBe("whole");
  expect(audio().src).toMatch(/^blob:/u);
  say(audio(), "error");
  expect(status()).toMatchObject({ broken: true });
  await engine.load(song("hour"), long);
  say(audio(), "error");
  engine.stop();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(status()).toMatchObject({ playing: false, loading: false, error: "" });
});
