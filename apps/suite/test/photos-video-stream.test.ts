// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  canStream,
  openVideo,
  PART_BYTES,
  PATIENCE_MS,
  type VideoStream,
} from "../src/apps/photos/lib/browser/video-stream";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { MEDIA_PART } from "../src/shell/lib/service-worker";

const ROOT = "https://stream.demo.pod/";
const CLIP = `${ROOT}photos/originals/clip.mp4`;
const worker = new EventTarget() as EventTarget & { controller?: object | undefined };
const bytes = (length: number, seed = 0) =>
  Uint8Array.from({ length }, (_, at) => (at * 7 + seed + (at >> 12)) % 251);

beforeEach(() => {
  worker.controller = {};
  vi.stubGlobal("navigator", { serviceWorker: worker, vendor: "Google Inc." });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function pod(length: number, type = "video/mp4") {
  const { fetch } = createDemoPod({ root: ROOT });
  const put = (body: Uint8Array) =>
    fetch(CLIP, { method: "PUT", headers: { "content-type": type }, body: body as BodyInit });
  await put(bytes(length));
  return { read: vi.fn(fetch), put };
}
/** What the worker does: it asks the page for the part that starts at `start`. */
async function ask(id: string, start: unknown, { ports = 1, silence = false } = {}) {
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise<{ body: ArrayBuffer; size: number; type: string } | null>(
    (resolve) => {
      port1.onmessage = ({ data }) => resolve(data);
    },
  );
  worker.dispatchEvent(
    Object.assign(new Event("message"), {
      data: { type: MEDIA_PART, id, start },
      ports: ports ? [port2] : [],
    }),
  );
  const silent = new Promise<"silent">((resolve) => {
    if (silence) setTimeout(() => resolve("silent"), 300);
  });
  const given = await Promise.race([answer, silent]);
  port1.close();
  return given;
}
const idOf = (stream: VideoStream) => stream.url.split("/").at(-1) as string;
const long = 2 * PART_BYTES + 10;
async function streamed(read: typeof fetch, signal = new AbortController().signal) {
  const video = await openVideo(read, CLIP, signal);
  expect(video).toMatchObject({ size: long });
  return video as VideoStream;
}

it("streams only beside a worker, and only in browsers it was tried in", () => {
  expect(canStream()).toBe(true);
  // Firefox names no vendor.
  vi.stubGlobal("navigator", { serviceWorker: worker, vendor: "" });
  expect(canStream()).toBe(true);
  vi.stubGlobal("navigator", { serviceWorker: worker, vendor: "Apple Computer, Inc." });
  expect(canStream()).toBe(false);
  worker.controller = undefined;
  vi.stubGlobal("navigator", { serviceWorker: worker, vendor: "Google Inc." });
  expect(canStream()).toBe(false);
  vi.stubGlobal("navigator", { vendor: "Google Inc." });
  expect(canStream()).toBe(false);
});

it("answers with the parts of a long video, to its very end", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  // The address says nothing about the video.
  expect(stream.url).toMatch(/^\/media-part\/[\da-f-]{36}$/);
  expect(stream.broken()).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
  const all = bytes(long);
  const first = await ask(idOf(stream), 0);
  expect(first).toMatchObject({ size: long, type: "video/mp4" });
  expect(first).not.toBe("silent");
  // The last of these is the file's last byte.
  for (const start of [0, 5, PART_BYTES, PART_BYTES + 10, 2 * PART_BYTES + 3, long - 1]) {
    const part = (await ask(idOf(stream), start)) as { body: ArrayBuffer };
    const end = start < PART_BYTES ? PART_BYTES : start + PART_BYTES;
    expect(Buffer.from(part.body).equals(all.slice(start, end))).toBe(true);
  }
  expect(read).toHaveBeenCalledTimes(5);
  expect(stream.broken()).toBe(false);
});

/** Reads that end only when they are given up. */
const stalled = (read: Awaited<ReturnType<typeof pod>>["read"], ended: string[]) =>
  read.mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          ended.push(new Headers(init.headers).get("range") ?? "");
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
  );

it("gives up what the player has left when it seeks on", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  await ask(idOf(stream), 0);
  const ended: string[] = [];
  stalled(read, ended);
  const starts = [1, 2, 3, 4, 5].map((at) => PART_BYTES + at);
  const answers = starts.map((start, at) => ask(idOf(stream), start, { silence: at > 1 }));
  expect(await answers[0]).toBeNull();
  expect(await answers[1]).toBeNull();
  expect(ended).toHaveLength(2);
  expect(ended[0]).toContain(`bytes=${starts[0]}-`);
  // The person moved on; nothing is wrong with the video.
  expect(stream.broken()).toBe(false);
  expect(await answers[4]).toBe("silent");
});

it("says that a part took too long before the worker gives up on this page", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  await ask(idOf(stream), 0);
  const ended: string[] = [];
  stalled(read, ended);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise((resolve) => {
    port1.onmessage = ({ data }) => resolve(data);
  });
  const data = { type: MEDIA_PART, id: idOf(stream), start: PART_BYTES };
  worker.dispatchEvent(Object.assign(new Event("message"), { data, ports: [port2] }));
  expect(PATIENCE_MS).toBeLessThan(30_000);
  await vi.advanceTimersByTimeAsync(PATIENCE_MS);
  expect(await answer).toBeNull();
  port1.close();
  expect(ended).toHaveLength(1);
  expect(stream.broken()).toBe(true);
});

it("answers only the question for its own video", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  expect(await ask("another", 0, { silence: true })).toBe("silent");
  expect(await ask(idOf(stream), 0, { ports: 0, silence: true })).toBe("silent");
  worker.dispatchEvent(Object.assign(new Event("message"), { ports: [] }));
  for (const start of [-1, 1.5, "0", undefined, long])
    expect(await ask(idOf(stream), start)).toBeNull();
  expect(stream.broken()).toBe(true);
});

it("reads nothing more once the video is closed", async () => {
  const { read } = await pod(long);
  const closing = new AbortController();
  const stream = await streamed(read, closing.signal);
  closing.abort();
  expect(await ask(idOf(stream), PART_BYTES, { silence: true })).toBe("silent");
  expect(read).toHaveBeenCalledTimes(1);
});

it("gives nothing more when the video is closed while a part is read", async () => {
  const { read } = await pod(long);
  const closing = new AbortController();
  const stream = await streamed(read, closing.signal);
  const plain = read.getMockImplementation() as typeof fetch;
  read.mockImplementation(async (...given) => {
    closing.abort();
    return plain(given[0], { headers: new Headers(given[1]?.headers) });
  });
  expect(await ask(idOf(stream), PART_BYTES)).toBeNull();
});

it("never joins parts of two versions of a file", async () => {
  const { read, put } = await pod(long);
  const stream = await streamed(read);
  await put(bytes(long, 1));
  expect(await ask(idOf(stream), PART_BYTES)).toBeNull();
  expect(stream.broken()).toBe(true);
});

it("tries a part again after the connection or the server failed for a moment", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, wait: number) => {
    // The pauses between tries pass at once; the test's own waits do not.
    if (wait >= 1000 && wait <= 2000) queueMicrotask(run);
    else setInterval(run, wait).unref();
  }) as typeof setTimeout);
  const plain = read.getMockImplementation() as typeof fetch;
  read.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  read.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect(await ask(idOf(stream), PART_BYTES)).toMatchObject({ size: long });
  expect(stream.broken()).toBe(false);
  // The connection that goes away in the middle of a part.
  const cut = new ReadableStream({ pull: (body) => body.error(new TypeError("network error")) });
  const headers = {
    "content-type": "video/mp4",
    "content-range": `bytes ${PART_BYTES}-${PART_BYTES}/${long}`,
    etag: '"1"',
  };
  read.mockResolvedValueOnce(new Response(cut, { status: 206, headers }));
  expect(await ask(idOf(stream), PART_BYTES)).toMatchObject({ size: long });
  read.mockRejectedValue(new TypeError("Failed to fetch"));
  expect(await ask(idOf(stream), PART_BYTES)).toBeNull();
  expect(read).toHaveBeenCalledTimes(9);
  expect(stream.broken()).toBe(true);
  // The connection is back.
  read.mockImplementation(plain);
  expect(await ask(idOf(stream), PART_BYTES)).toMatchObject({ size: long });
  expect(stream.broken()).toBe(false);
  vi.restoreAllMocks();
});

it("gives a short video whole, from one request where the server allows that", async () => {
  const headers = { "content-type": "video/mp4", "content-range": "bytes 0-3/4", etag: '"1"' };
  const read = vi.fn(async () => new Response("four", { status: 206, headers }));
  const video = (await openVideo(read, CLIP, new AbortController().signal)) as Blob;
  expect(video.type).toBe("video/mp4");
  expect(await video.text()).toBe("four");
  // Community Solid Server refuses a part that is longer than the file.
  const strict = await pod(1000);
  expect(await openVideo(strict.read, CLIP, new AbortController().signal)).toBeUndefined();
});

it("keeps the answer of a server that sends the whole file", async () => {
  const response = new Response("whole", { headers: { "content-type": "video/mp4" } });
  expect(await openVideo(async () => response, CLIP, new AbortController().signal)).toBe(response);
});

it("stops an answer that it doesn't use", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  const cancel = vi.fn();
  read.mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status: 200 }));
  expect(await ask(idOf(stream), PART_BYTES)).toBeNull();
  expect(cancel).toHaveBeenCalled();
});

it("leaves an answer that isn't exactly the part of a video to the plain way", async () => {
  const good = {
    "content-type": "video/mp4; codecs=avc1",
    "content-range": "bytes 0-3/9999999",
    etag: '"1"',
  };
  const open = (headers: Record<string, string>, status = 206, body: string | null = "four") =>
    openVideo(
      async () => new Response(body, { status, headers }),
      CLIP,
      new AbortController().signal,
    );
  expect(await open(good)).toMatchObject({ size: 9_999_999 });
  for (const wrong of [
    { "content-range": "bytes 4-7/9999999" },
    { "content-range": "bytes 0-3/*" },
    { "content-range": "bytes 0-4/9999999" },
    { "content-range": `bytes 0-${PART_BYTES}/9999999` },
    { "content-range": "" },
    { "content-type": "text/html" },
    { "content-type": "video/mp4, text/html" },
    { "content-type": "" },
    { etag: 'W/"1"' },
    { etag: "" },
  ])
    expect(await open({ ...good, ...wrong })).toBeUndefined();
  expect(await open({}, 206, null)).toBeUndefined();
  expect(await open(good, 416)).toBeUndefined();
});
