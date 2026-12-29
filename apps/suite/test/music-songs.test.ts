// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_SONGS } from "../src/apps/music/demo/sample";
import { compose, form } from "../src/apps/music/demo/songs/compose";
import { loadSong } from "../src/apps/music/demo/songs/load";
import { renderSong } from "../src/apps/music/demo/songs/render";
import {
  type DemoSong,
  MAX_SONG_SECONDS,
  MIN_SONG_SECONDS,
  SONG_CHANNELS,
  SONG_RATE,
  SONG_STYLES,
  songBytes,
  songMarker,
  songOf,
  WAV_HEADER_BYTES,
} from "../src/apps/music/demo/songs/spec";

const song = (style: DemoSong["style"], seed = 7, seconds = MIN_SONG_SECONDS): DemoSong => ({
  style,
  seed,
  seconds,
});
const encode = (text: string) => new TextEncoder().encode(text);

describe("song recipes", () => {
  it("are read back only when every part is exactly right", () => {
    const recipe = song("horizon", 0xffffffff, MAX_SONG_SECONDS);
    expect(songOf(songMarker(recipe))).toEqual(recipe);
    const good = { style: "rain", seed: 1, seconds: 90 };
    for (const value of [
      null,
      [],
      "rain",
      { ...good, style: "opera" },
      { ...good, style: "constructor" },
      { ...good, seed: -1 },
      { ...good, seed: 1.5 },
      { ...good, seed: 2 ** 32 },
      { ...good, seconds: MIN_SONG_SECONDS - 1 },
      { ...good, seconds: 100_000_000 },
      { ...good, seconds: "90" },
      { ...good, extra: 1 },
      { style: "rain", seed: 1 },
    ])
      expect(
        songOf(encode(`solid-suite-demo-song:${JSON.stringify(value)}`)),
        JSON.stringify(value),
      ).toBeUndefined();
    for (const text of ["", "solid", "solid-suite-demo-song:{", "RIFF"])
      expect(songOf(encode(text))).toBeUndefined();
    expect(songOf(encode(`solid-suite-demo-song:${" ".repeat(200)}`))).toBeUndefined();
    expect(() => songMarker({ ...good, seconds: 1 } as DemoSong)).toThrow(TypeError);
  });

  it("give every sample song its own recipe and a believable length", () => {
    expect(SAMPLE_SONGS).toHaveLength(40);
    for (const recipe of SAMPLE_SONGS) expect(songOf(songMarker(recipe))).toEqual(recipe);
    expect(new Set(SAMPLE_SONGS.map(({ seed }) => seed)).size).toBe(40);
    expect(new Set(SAMPLE_SONGS.map(({ seconds }) => seconds)).size).toBeGreaterThan(25);
  });
});

describe("compositions", () => {
  it("open quietly, close with an ending and never lead into it from a break", () => {
    for (let phrases = 3; phrases < 16; phrases++) {
      const parts = form(phrases);
      expect(parts).toHaveLength(phrases);
      expect(parts[0]).toBe("intro");
      expect(parts.at(-1)).toBe("outro");
      expect(parts.at(-2)).not.toBe("break");
    }
  });

  it("are the same for the same recipe and different for another", () => {
    const notes = (recipe: DemoSong) => JSON.stringify(compose(recipe).notes);
    for (const style of SONG_STYLES) {
      expect(notes(song(style))).toBe(notes(song(style)));
      expect(notes(song(style, 8))).not.toBe(notes(song(style)));
    }
    expect(new Set(SONG_STYLES.map((style) => notes(song(style)))).size).toBe(SONG_STYLES.length);
  });
});

/** Left and right as numbers from -1 to 1. */
function listen(wav: Uint8Array) {
  const view = new DataView(wav.buffer, wav.byteOffset);
  const frames = (wav.byteLength - WAV_HEADER_BYTES) / (SONG_CHANNELS * 2);
  return {
    frames,
    at: (frame: number, channel: number) =>
      view.getInt16(WAV_HEADER_BYTES + (frame * SONG_CHANNELS + channel) * 2, true) / 32768,
  };
}
/** How strongly one pitch sounds in a stretch of the song (Goertzel). */
function strength(
  { at }: ReturnType<typeof listen>,
  hertz: number,
  from: number,
  frames: number,
): number {
  const turn = 2 * Math.cos((2 * Math.PI * hertz) / SONG_RATE);
  let [a, b] = [0, 0];
  for (let i = 0; i < frames; i++) [a, b] = [at(from + i, 0) + turn * a - b, a];
  return Math.sqrt(Math.max(0, a * a + b * b - turn * a * b)) / frames;
}

describe.each(SONG_STYLES)("the %s sound", (style) => {
  const recipe = song(style, 11, 96);
  const wav = renderSong(recipe);
  const sound = listen(wav);

  it("is a WAV of exactly the promised size and length", () => {
    expect(wav.byteLength).toBe(songBytes(recipe));
    const view = new DataView(wav.buffer, wav.byteOffset);
    const word = (offset: number) => new TextDecoder().decode(wav.subarray(offset, offset + 4));
    expect([word(0), word(8), word(12), word(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(view.getUint32(4, true)).toBe(wav.byteLength - 8);
    expect(view.getUint32(24, true)).toBe(SONG_RATE);
    expect(view.getUint32(40, true)).toBe(wav.byteLength - WAV_HEADER_BYTES);
    expect(sound.frames / SONG_RATE).toBe(96);
  });

  it("is comfortably loud, never clips, never falls silent and fades out", () => {
    let peak = 0;
    let energy = 0;
    const seconds: number[] = [];
    for (let second = 0; second < 96; second++) {
      let sum = 0;
      for (let i = 0; i < SONG_RATE; i++)
        for (let channel = 0; channel < 2; channel++) {
          const value = sound.at(second * SONG_RATE + i, channel);
          peak = Math.max(peak, Math.abs(value));
          sum += value * value;
        }
      energy += sum;
      seconds.push(Math.sqrt(sum / (SONG_RATE * 2)));
    }
    expect(peak).toBeGreaterThan(0.4);
    expect(peak).toBeLessThan(0.99);
    const loudness = 20 * Math.log10(Math.sqrt(energy / (sound.frames * 2)));
    expect(loudness).toBeGreaterThan(-23);
    expect(loudness).toBeLessThan(-15);
    // Every second until the closing chord dies away can be heard.
    for (const [second, level] of seconds.slice(1, -4).entries())
      expect(level, `second ${second + 1}`).toBeGreaterThan(0.005);
    expect(seconds.at(-1)).toBeLessThan(0.01);
    expect(Math.abs(sound.at(sound.frames - 1, 0))).toBeLessThan(0.001);
  });

  it("changes harmony as it goes instead of holding one note", () => {
    const strongest = new Set<number>();
    for (let second = 8; second < 80; second += 4) {
      const levels = Array.from({ length: 24 }, (_, i) =>
        strength(sound, 130.81 * 2 ** (i / 12), second * SONG_RATE, SONG_RATE / 2),
      );
      strongest.add(levels.indexOf(Math.max(...levels)));
    }
    expect(strongest.size).toBeGreaterThanOrEqual(3);
  });
});

describe("loading a song", () => {
  afterEach(() => vi.unstubAllGlobals());

  class FakeWorker {
    static made: FakeWorker[] = [];
    onmessage?: (event: { data: unknown }) => void;
    onerror?: () => void;
    terminate = vi.fn();
    postMessage = vi.fn();
    addEventListener(type: string, listener: (event: unknown) => void) {
      Object.assign(this, { [`on${type}`]: listener });
    }
    constructor() {
      FakeWorker.made.push(this);
    }
  }

  it("works away from the page and lets the worker go", async () => {
    const worker = new FakeWorker();
    const loading = loadSong(song("rain"), undefined, () => worker as unknown as Worker);
    expect(worker.postMessage).toHaveBeenCalledWith(song("rain"));
    worker.onmessage?.({ data: new Uint8Array([1, 2]) });
    expect([...(await loading)]).toEqual([1, 2]);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("stops composing a song nobody is waiting for", async () => {
    const worker = new FakeWorker();
    const reading = new AbortController();
    const loading = loadSong(song("rain"), reading.signal, () => worker as unknown as Worker);
    reading.abort();
    await expect(loading).rejects.toThrow();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
