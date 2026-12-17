// AUTHORED-BY Claude Opus 5.5
// sst-38c8 (worker half): an MP4/MOV is read, and stripped when asked, once, in a dedicated
// worker, so a long video never blocks the page. Where no Worker exists it is read on the
// calling thread; a location refusal keeps its kind and text across the worker boundary.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readMovieInWorker } from "../src/apps/photos/lib/browser/movie";
import {
  type ImageEncoder,
  type MovieReading,
  preparePhoto,
  readMovie,
  readVideoMetadata,
  VideoLocationError,
} from "../src/apps/photos/lib/model";

const ROOT = "https://alice.demo.pod/";
const NOW = "2026-11-11T12:00:00.000Z";
const text = (value: string) => new TextEncoder().encode(value);
function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}
function box(type: string, payload = new Uint8Array()) {
  const header = new Uint8Array(8);
  new DataView(header.buffer).setUint32(0, 8 + payload.length);
  header.set(
    [...type].map((char) => char.charCodeAt(0)),
    4,
  );
  return concat(header, payload);
}
function xyz(value = "+51.5074-000.1278/") {
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint16(0, value.length);
  return box("©xyz", concat(header, text(value)));
}
const mvhd = () => {
  const payload = new Uint8Array(100);
  new DataView(payload.buffer).setUint32(12, 1000);
  new DataView(payload.buffer).setUint32(16, 2500);
  return box("mvhd", payload);
};
const movie = () =>
  new Blob(
    [
      concat(
        box("ftyp", text("isom0000")),
        box("moov", concat(mvhd(), box("udta", xyz()))),
        box("mdat", text("pixels")),
      ),
    ],
    { type: "video/mp4" },
  );
const encoder = (readMovieImpl?: ImageEncoder["readMovie"]): ImageEncoder => ({
  dimensions: async () => ({ width: 1920, height: 1080 }),
  thumbnail: async () => new Blob(["thumbnail"], { type: "image/webp" }),
  stripLocation: vi.fn(async () => {
    throw new Error("an MP4 is never stripped through stripLocation");
  }),
  ...(readMovieImpl && { readMovie: readMovieImpl }),
});
const input = (stripLocation: boolean) => ({
  original: movie(),
  id: "clip",
  name: "Lake",
  stripLocation,
});

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  posted: unknown[] = [];
  postMessage(message: unknown) {
    this.posted.push(message);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("readMovie", () => {
  it("reads the metadata, and only with strip a copy without location", async () => {
    const kept = await readMovie(movie(), false);
    expect(kept.metadata.location).toEqual({ lat: 51.5074, long: -0.1278 });
    expect(kept.metadata.durationSeconds).toBe(2.5);
    expect(kept.stripped).toBeUndefined();
    const stripped = await readMovie(movie(), true);
    expect(stripped.metadata.location).toEqual({ lat: 51.5074, long: -0.1278 });
    expect(stripped.stripped?.type).toBe("video/mp4");
    expect(
      readVideoMetadata(await (stripped.stripped as Blob).arrayBuffer()).location,
    ).toBeUndefined();
  });
});

describe("preparePhoto with an encoder that reads movies elsewhere", () => {
  it("uses the encoder's reading for metadata and the stripped original", async () => {
    const stripped = new Blob(["stripped"], { type: "video/mp4" });
    const read = vi.fn(async (_original: Blob, strip: boolean) => ({
      metadata: { durationSeconds: 7, location: { lat: 1, long: 2 } },
      ...(strip && { stripped }),
    }));
    const kept = await preparePhoto(ROOT, input(false), encoder(read), NOW);
    expect(kept.photo.durationSeconds).toBe(7);
    expect(kept.photo.exif.location).toEqual({ lat: 1, long: 2 });
    const prepared = await preparePhoto(ROOT, input(true), encoder(read), NOW);
    expect(prepared.original).toBe(stripped);
    expect(prepared.photo.exif.location).toBeUndefined();
    expect(read.mock.calls.map(([, strip]) => strip)).toEqual([false, true]);
  });
  it("refuses an encoder that returns no stripped video, or one of another type", async () => {
    const none = async () => ({ metadata: {} });
    await expect(preparePhoto(ROOT, input(true), encoder(none), NOW)).rejects.toThrow(
      "no stripped video",
    );
    const other = async () => ({ metadata: {}, stripped: new Blob(["x"], { type: "video/webm" }) });
    await expect(preparePhoto(ROOT, input(true), encoder(other), NOW)).rejects.toThrow(
      "unexpected media type",
    );
  });
  it("reads on this thread without one, stripping once", async () => {
    const plain = encoder();
    const prepared = await preparePhoto(ROOT, input(true), plain, NOW);
    expect(plain.stripLocation).not.toHaveBeenCalled();
    expect(readVideoMetadata(await prepared.original.arrayBuffer()).location).toBeUndefined();
  });
});

describe("readMovieInWorker", () => {
  it("hands the file to a worker and resolves with its reading, ending the worker", async () => {
    const worker = new FakeWorker();
    const original = movie();
    const pending = readMovieInWorker(original, true, () => worker as unknown as Worker);
    expect(worker.posted).toEqual([{ original, strip: true }]);
    const reading: MovieReading = { metadata: { durationSeconds: 1 } };
    worker.onmessage?.(new MessageEvent("message", { data: { reading } }));
    expect(await pending).toBe(reading);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it("keeps a location refusal's kind and text, and hides any other failure's", async () => {
    const refusing = new FakeWorker();
    const refused = readMovieInWorker(movie(), true, () => refusing as unknown as Worker);
    refusing.onmessage?.(new MessageEvent("message", { data: { refused: "Can't strip this" } }));
    await expect(refused).rejects.toEqual(new VideoLocationError("Can't strip this"));
    await expect(refused).rejects.toBeInstanceOf(VideoLocationError);
    const failing = new FakeWorker();
    const failed = readMovieInWorker(movie(), true, () => failing as unknown as Worker);
    failing.onmessage?.(new MessageEvent("message", { data: {} }));
    await expect(failed).rejects.not.toBeInstanceOf(VideoLocationError);
  });
  it("reads on the page thread when the worker cannot start or crashes before answering (review L4)", async () => {
    for (const end of ["onerror", "onmessageerror"] as const) {
      const worker = new FakeWorker();
      const pending = readMovieInWorker(movie(), false, () => worker as unknown as Worker);
      worker[end]?.();
      expect((await pending).metadata.durationSeconds).toBe(2.5);
      expect(worker.terminate).toHaveBeenCalledOnce();
    }
    const started = await readMovieInWorker(movie(), false, () => {
      throw new Error("CSP");
    });
    expect(started.metadata.durationSeconds).toBe(2.5);
    // The fallback refuses exactly as the worker would have.
    const crashed = new FakeWorker();
    const bad = new Blob([box("moov", box("trak"))], { type: "video/mp4" });
    const refused = readMovieInWorker(bad, true, () => crashed as unknown as Worker);
    crashed.onerror?.();
    await expect(refused).rejects.toBeInstanceOf(VideoLocationError);
  });
  it("reads on the calling thread where no Worker exists, and uses one where it does", async () => {
    // jsdom and Node have no Worker, so the default is the calling-thread fallback.
    expect((await readMovieInWorker(movie(), false)).metadata.durationSeconds).toBe(2.5);
    const created: unknown[] = [];
    vi.stubGlobal(
      "Worker",
      class extends FakeWorker {
        constructor(url: URL) {
          super();
          created.push(url);
        }
      },
    );
    const client = await import("../src/apps/photos/lib/browser/movie");
    client.defaultMovieWorker?.();
    expect(String(created[0])).toMatch(/movie\.worker\.ts$/);
  });
  it("the worker posts the reading, or a refusal's text only", async () => {
    const context = {
      postMessage: vi.fn(),
      onmessage: null as null | ((event: MessageEvent) => Promise<void>),
    };
    vi.stubGlobal("self", context);
    await import("../src/apps/photos/lib/browser/movie.worker");
    await context.onmessage?.(
      new MessageEvent("message", { data: { original: movie(), strip: false } }),
    );
    expect(context.postMessage.mock.lastCall?.[0].reading.metadata.durationSeconds).toBe(2.5);
    const bad = new Blob([box("moov", box("trak"))], { type: "video/mp4" });
    await context.onmessage?.(
      new MessageEvent("message", { data: { original: bad, strip: true } }),
    );
    expect(context.postMessage.mock.lastCall?.[0]).toEqual({
      refused: expect.stringContaining("couldn't be fully checked"),
    });
    const broken = { arrayBuffer: () => Promise.reject(new RangeError("too large")) };
    await context.onmessage?.(
      new MessageEvent("message", { data: { original: broken, strip: true } }),
    );
    expect(context.postMessage.mock.lastCall?.[0]).toEqual({ refused: undefined });
  });
});
