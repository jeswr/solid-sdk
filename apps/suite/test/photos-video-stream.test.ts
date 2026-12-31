// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  canStream,
  openVideo,
  PART_BYTES,
  PATIENCE_MS,
  VIDEO_START_MS,
  type VideoStream,
} from "../src/apps/photos/lib/browser/video-stream";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { MEDIA_PART } from "../src/shell/lib/service-worker";

const ROOT = "https://stream.demo.pod/";
const CLIP = `${ROOT}photos/originals/clip.mp4`;
let worker: EventTarget & { controller?: object | undefined };
const bytes = (length: number, seed = 0) =>
  Uint8Array.from({ length }, (_, at) => (at * 7 + seed + (at >> 12)) % 251);

beforeEach(() => {
  worker = new EventTarget();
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
async function ask(
  id: string,
  start: unknown,
  {
    ports = 1,
    silence = false,
    end,
    destination,
  }: {
    ports?: number;
    silence?: boolean;
    end?: unknown;
    destination?: string;
  } = {},
) {
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise<
    | ({
        size: number;
        type: string;
        start: number;
      } & ({ body: ArrayBuffer } | { status: 416 }))
    | null
  >((resolve) => {
    port1.onmessage = ({ data }) => resolve(data);
  });
  worker.dispatchEvent(
    Object.assign(new Event("message"), {
      data: { type: MEDIA_PART, id, start, end, destination },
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

it("streams in Chromium, Firefox and Safari only beside a worker", () => {
  expect(canStream()).toBe(true);
  // Firefox names no vendor.
  vi.stubGlobal("navigator", { serviceWorker: worker, vendor: "" });
  expect(canStream()).toBe(true);
  vi.stubGlobal("navigator", { serviceWorker: worker, vendor: "Apple Computer, Inc." });
  expect(canStream()).toBe(true);
  worker.controller = undefined;
  expect(canStream()).toBe(false);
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
  // The two overlapping requests near the end reused the tail instead of downloading it again.
  expect(read.mock.calls.map(([, init]) => new Headers(init?.headers).get("range"))).toEqual([
    "bytes=0-1048575",
    "bytes=1048576-2097151",
    "bytes=2097152-",
  ]);
  expect(stream.broken()).toBe(false);
});

it("answers Safari's probe, overlapping ranges and a single last byte exactly and privately", async () => {
  vi.stubGlobal("navigator", { serviceWorker: worker, vendor: "Apple Computer, Inc." });
  const { read } = await pod(long);
  const stream = await streamed(read);
  const all = bytes(long);
  const range = async (start: number, end: number) => {
    const reply = await ask(idOf(stream), start, { end });
    const want = all.slice(start, Math.min(end + 1, start + PART_BYTES));
    // No pod address, validator, authentication headers or other fields reach the worker.
    expect(reply).toStrictEqual({ body: want.buffer, size: long, type: "video/mp4", start });
  };
  await range(0, 1);
  expect(stream.broken()).toBe(true); // A probe alone isn't playback.
  await range(0, 1);
  await range(2, 12);
  expect(stream.broken()).toBe(false);
  expect(read).toHaveBeenCalledOnce();
  await range(long - 1, long - 1);
  expect(new Headers(read.mock.calls.at(-1)?.[1]?.headers).get("range")).toBe(`bytes=${long - 2}-`);
  await range(long - 2, long + 100);
  expect(read).toHaveBeenCalledTimes(2);
  await range(PART_BYTES - 1, PART_BYTES + 5);
  await range(PART_BYTES + 10, PART_BYTES + 10);
  await range(0, long - 1);
  await range(PART_BYTES - 1, PART_BYTES + 5);
  expect(read).toHaveBeenCalledTimes(3);
});

it("keeps just three recent parts in addition to the start", async () => {
  const { read } = await pod(6 * PART_BYTES);
  const stream = (await openVideo(read, CLIP, new AbortController().signal)) as VideoStream;
  const at = async (n: number) => {
    const start = n * PART_BYTES;
    const reply = await ask(idOf(stream), start, { end: start + 9 });
    expect(reply).toMatchObject({ size: 6 * PART_BYTES, type: "video/mp4" });
  };
  for (const n of [1, 2, 3, 4, 0, 2, 3, 4]) await at(n);
  expect(read).toHaveBeenCalledTimes(5);
  await at(1);
  expect(read).toHaveBeenCalledTimes(6);
});

it("keeps a revisited part hot and evicts the least recently read part", async () => {
  const { read } = await pod(6 * PART_BYTES);
  const close = new AbortController();
  const stream = (await openVideo(read, CLIP, close.signal)) as VideoStream;
  for (const n of [1, 2, 3, 1, 4, 1, 0]) {
    const start = n * PART_BYTES;
    expect(await ask(idOf(stream), start, { end: start + 2 })).toMatchObject({ start });
  }
  expect(read).toHaveBeenCalledTimes(5);
  await ask(idOf(stream), 2 * PART_BYTES, { end: 2 * PART_BYTES + 2 });
  expect(read).toHaveBeenCalledTimes(6);
  close.abort();
});

it("shares a simultaneous read without letting one cancelled seek stop another", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  const plain = read.getMockImplementation() as typeof fetch;
  const resume = Promise.withResolvers<void>();
  read.mockImplementation(async (...args) => {
    await resume.promise;
    return plain(...args);
  });
  const { port1, port2 } = new MessageChannel();
  const data = { type: MEDIA_PART, id: idOf(stream), start: PART_BYTES, end: PART_BYTES + 20 };
  const cancelled = new Promise((resolve) => {
    port1.onmessage = ({ data }) => resolve(data);
  });
  worker.dispatchEvent(Object.assign(new Event("message"), { data, ports: [port2] }));
  const parallel = ask(idOf(stream), PART_BYTES, { end: PART_BYTES + 11 });
  port1.postMessage(null);
  expect(await cancelled).toBeNull();
  port1.close();
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
  resume.resolve();
  const body = bytes(long).slice(PART_BYTES, PART_BYTES + 12).buffer;
  expect(await parallel).toMatchObject({ body });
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
  for (const end of [-1, 1.5, "2", null, 0, Number.MAX_SAFE_INTEGER + 1])
    expect(await ask(idOf(stream), 1, { end })).toBeNull();
  expect(read).toHaveBeenCalledOnce();
  expect(stream.broken()).toBe(true);
});

it("gives a length only to the correct player while the session is active", async () => {
  const { read } = await pod(long);
  let active = true;
  const stream = (await openVideo(
    read,
    CLIP,
    new AbortController().signal,
    "video",
    () => active,
  )) as VideoStream;
  const id = idOf(stream);
  expect(await ask(id, 0, { destination: "audio" })).toBeNull();
  expect(await ask(id, long, { destination: "audio" })).toBeNull();
  expect(await ask(id, long, { destination: "video" })).toEqual({
    status: 416,
    size: long,
    type: "video/mp4",
    start: long,
  });
  await ask(id, 0, { end: 1, destination: "video" });
  expect(stream.suppliedStart()).toBe(false);
  await ask(id, 0, { end: long - 1, destination: "video" });
  expect(stream.suppliedStart()).toBe(true);
  const closed = vi.fn();
  const stop = stream.onRefusal(closed);
  const gone = vi.fn();
  stream.onRefusal(gone)();
  active = false;
  expect(await ask(id, long, { destination: "video" })).toBeNull();
  expect(await ask(id, 0, { destination: "video" })).toBeNull();
  expect(closed).toHaveBeenCalledExactlyOnceWith("reauth");
  expect(gone).not.toHaveBeenCalled();
  stop();
  const late = vi.fn();
  stream.onRefusal(late)();
  expect(late).toHaveBeenCalledExactlyOnceWith("reauth");
  expect(read).toHaveBeenCalledOnce();
});

it("tells a late subscriber about a failed part until a successful read", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  const away = vi.fn();
  const current = vi.fn();
  stream.onUnavailable(away)();
  const off = stream.onUnavailable(current);
  read.mockResolvedValueOnce(new Response(null, { status: 416 }));
  expect(await ask(idOf(stream), PART_BYTES)).toBeNull();
  expect(away).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledExactlyOnceWith("missing");
  off();
  stream.onUnavailable(away)();
  expect(away).toHaveBeenCalledExactlyOnceWith("missing");
  await ask(idOf(stream), PART_BYTES);
  stream.onUnavailable(away)();
  expect(away).toHaveBeenCalledOnce();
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

it.each([
  [401, "reauth"],
  [403, "forbidden"],
] as const)("stops on a %i without sending a reason or cached bytes to the worker", async (status, why) => {
  const { read } = await pod(long);
  const refusal = new Response(null, { status });
  read.mockResolvedValueOnce(refusal);
  expect(await openVideo(read, CLIP, new AbortController().signal)).toBe(refusal);
  expect(read).toHaveBeenCalledOnce();
  const stream = await streamed(read);
  expect(stream.refusal()).toBeUndefined();
  read.mockResolvedValueOnce(new Response(null, { status }));
  expect(await ask(idOf(stream), PART_BYTES)).toBeNull();
  expect(stream.refusal()).toBe(why);
  expect(await ask(idOf(stream), 0)).toBeNull();
  expect(read).toHaveBeenCalledTimes(3);
});

it("cancels the other reads and retries as soon as one of them is refused", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const ended: string[] = [];
  stalled(read, ended);
  const pending = ask(idOf(stream), PART_BYTES);
  read.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const waiting = ask(idOf(stream), PART_BYTES + 10);
  await vi.advanceTimersByTimeAsync(500);
  read.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await ask(idOf(stream), PART_BYTES + 20)).toBeNull();
  expect(await Promise.all([pending, waiting])).toEqual([null, null]);
  expect(stream.refusal()).toBe("forbidden");
  expect(ended).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(3000);
  expect(read).toHaveBeenCalledTimes(4);
});

it.each([
  [401, "reauth"],
  [403, "forbidden"],
] as const)("a thrown %i on a seek stops all reads, including cached parts", async (status, why) => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  read.mockRejectedValueOnce(Object.assign(new Error("Refused"), { status }));
  expect(await ask(idOf(stream), PART_BYTES, { end: PART_BYTES + 1 })).toBeNull();
  expect(stream.refusal()).toBe(why);
  expect(await ask(idOf(stream), 0, { end: 1 })).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps authenticated range reads out of the browser's ordinary HTTP cache", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  await ask(idOf(stream), PART_BYTES);
  expect(read.mock.calls.map(([, init]) => init?.cache)).toEqual(["no-store", "no-store"]);
});

it("rejects inconsistent and short answers without asking for parts indefinitely", async () => {
  const part = (body: string, start: number, size = long, type = "video/mp4") =>
    new Response(body, {
      status: 206,
      headers: {
        "content-type": type,
        "content-range": `bytes ${start}-${start + body.length - 1}/${size}`,
        etag: '"same"',
      },
    });
  for (const [at, response] of [
    [4, part("more", 4, long + 1)],
    [4, part("more", 4, long, "video/webm")],
    [4, part("cut", 4)],
    [long - 1, part("x", long - 2)],
  ] as const) {
    const read = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(part("head", 0))
      .mockResolvedValueOnce(response);
    const stream = await streamed(read);
    expect(await ask(idOf(stream), at)).toBeNull();
    expect(stream.broken()).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
  }
});

it("does not start a retry after the viewer closed during the delay", async () => {
  const { read } = await pod(long);
  const closing = new AbortController();
  const stream = await streamed(read, closing.signal);
  read.mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const asked = ask(idOf(stream), PART_BYTES);
  await vi.advanceTimersByTimeAsync(500);
  expect(read).toHaveBeenCalledTimes(2);
  closing.abort();
  expect(await asked).toBeNull();
  await vi.advanceTimersByTimeAsync(3000);
  expect(read).toHaveBeenCalledTimes(2);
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
  // Move backwards to an uncached part for each new failure.
  expect(await ask(idOf(stream), PART_BYTES + 8)).toMatchObject({ size: long });
  expect(stream.broken()).toBe(false);
  // The connection that goes away in the middle of a part.
  const cut = new ReadableStream({ pull: (body) => body.error(new TypeError("network error")) });
  const headers = {
    "content-type": "video/mp4",
    "content-range": `bytes ${PART_BYTES + 4}-${PART_BYTES + 4}/${long}`,
    etag: '"1"',
  };
  read.mockResolvedValueOnce(new Response(cut, { status: 206, headers }));
  expect(await ask(idOf(stream), PART_BYTES + 4)).toMatchObject({ size: long });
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

it.each([
  undefined,
  'W/"1"',
])("accepts a complete file in one answer even with validator %s", async (etag) => {
  const headers = new Headers({ "content-type": "video/mp4", "content-range": "bytes 0-3/4" });
  if (etag) headers.set("etag", etag);
  const read = vi.fn(async () => new Response("four", { status: 206, headers }));
  const result = await openVideo(read, CLIP, new AbortController().signal);
  expect(result).toBeInstanceOf(Blob);
  expect(await (result as Blob).text()).toBe("four");
  expect(read).toHaveBeenCalledOnce();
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

it.each([
  401, 403, 404, 410,
])("returns an audio %i without retrying the range or the file", async (status) => {
  const denied = new Response(null, { status });
  const read = vi.fn(async () => denied);
  expect(await openVideo(read, CLIP, new AbortController().signal, "audio")).toBe(denied);
  expect(read).toHaveBeenCalledOnce();
});

it("clips a recording's final byte on a server that refuses a one-byte range", async () => {
  const size = PART_BYTES + 1;
  const { read } = await pod(size, "audio/wav");
  const stream = (await openVideo(
    read,
    CLIP,
    new AbortController().signal,
    "audio",
  )) as VideoStream;
  expect(await ask(idOf(stream), PART_BYTES, { end: PART_BYTES })).toStrictEqual({
    body: bytes(size).slice(-1).buffer,
    start: PART_BYTES,
    size,
    type: "audio/wav",
  });
  expect(read.mock.calls.map(([, init]) => new Headers(init?.headers).get("range"))).toEqual([
    `bytes=0-${PART_BYTES - 1}`,
    `bytes=${PART_BYTES - 1}-`,
  ]);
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

it("stops an overlong body at the declared end even when cancellation fails", async () => {
  const cancel = vi.fn().mockRejectedValue(new Error("Closed"));
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(5));
    },
    cancel,
  });
  const headers = { "content-type": "video/mp4", "content-range": "bytes 0-3/8", etag: '"1"' };
  const read = async () => new Response(body, { status: 206, headers });
  expect(await openVideo(read, CLIP, new AbortController().signal)).toBeUndefined();
  expect(cancel).toHaveBeenCalledOnce();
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
  expect(
    await open({ ...good, "content-encoding": "Identity", "content-length": "4" }),
  ).toMatchObject({
    size: 9_999_999,
  });
  for (const wrong of [
    { "content-range": "bytes 4-7/9999999" },
    { "content-range": "bytes 0-3/*" },
    { "content-range": "bytes 0-4/9999999" },
    { "content-range": "bytes 0-3/3" },
    { "content-range": "bytes 0-3/9007199254740992" },
    { "content-range": "bytes 0-2/9999999" },
    { "content-range": `bytes 0-${PART_BYTES}/9999999` },
    { "content-range": "" },
    { "content-length": "3" },
    { "content-length": "4, 4" },
    { "content-encoding": "gzip" },
    { "content-encoding": "identity, br" },
    { "content-type": "text/html" },
    { "content-type": "video/mp4, text/html" },
    { "content-type": "" },
    { etag: 'W/"1"' },
    { etag: '"unfinished' },
    { etag: "" },
  ])
    expect(await open({ ...good, ...wrong })).toBeUndefined();
  expect(await open({}, 206, null)).toBeUndefined();
  expect(await open(good, 206, null)).toBeUndefined();
  expect(await open(good, 416)).toBeUndefined();
});

it("stops waiting for a range that ignores cancellation and leaves the whole file available", async () => {
  vi.stubGlobal("navigator", { serviceWorker: worker, vendor: "Apple Computer, Inc." });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const never = vi.fn<typeof fetch>(() => new Promise(() => {}));
  const close = new AbortController();
  const opened = openVideo(never, CLIP, close.signal);
  expect(VIDEO_START_MS).toBeLessThanOrEqual(5000);
  await vi.advanceTimersByTimeAsync(VIDEO_START_MS);
  expect(await opened).toBeUndefined();
  expect(never.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(close.signal.aborted).toBe(false);
});

it("cancels a part that streams past its declared end", async () => {
  const cancel = vi.fn();
  let count = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (++count > 6) controller.close();
      else controller.enqueue(bytes(8));
    },
    cancel,
  });
  const headers = { "content-type": "audio/wav", "content-range": "bytes 0-3/100", etag: '"a"' };
  const video = await openVideo(
    async () => new Response(body, { status: 206, headers }),
    CLIP,
    new AbortController().signal,
    "audio",
  );
  expect(video).toBeUndefined();
  expect(cancel).toHaveBeenCalledOnce();
  expect(count).toBeLessThan(6);
});

it("refuses impossible lengths and ambiguous validators on recordings", async () => {
  const good = { "content-type": "audio/wav", "content-range": "bytes 0-3/100", etag: '"a"' };
  for (const bad of [
    { "content-range": "bytes 0-3/3" },
    { "content-range": "bytes 0-3/9007199254740992" },
    { "content-range": "bytes 0-9007199254740992/100" },
    { "content-type": "video/mp4" },
    { etag: '"one", "two"' },
    { etag: '"incomplete' },
  ]) {
    const read = async () => new Response("four", { status: 206, headers: { ...good, ...bad } });
    expect(await openVideo(read, CLIP, new AbortController().signal, "audio")).toBeUndefined();
  }
});

it("does not change the encoding between parts", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  const next = read.getMockImplementation() as typeof fetch;
  read.mockImplementationOnce(async (input, init) => {
    const answer = await next(input, init);
    answer.headers.set("content-type", "video/webm");
    return answer;
  });
  expect(await ask(idOf(stream), PART_BYTES)).toBeNull();
});

it("never mixes a decoded part with byte offsets from a compressed response", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  const next = read.getMockImplementation() as typeof fetch;
  read.mockImplementationOnce(async (input, init) => {
    const answer = await next(input, init);
    answer.headers.set("content-encoding", "br");
    return answer;
  });
  expect(await ask(idOf(stream), PART_BYTES)).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
});

it("stops a stalled body even when the transport ignores cancellation after headers", async () => {
  const cancel = vi.fn();
  const response = new Response(new ReadableStream({ cancel }), {
    status: 206,
    headers: { "content-type": "video/mp4", "content-range": "bytes 0-7/1234", etag: '"one"' },
  });
  const close = new AbortController();
  const opening = openVideo(async () => response, CLIP, close.signal);
  await vi.waitFor(() => expect(response.body?.locked).toBe(true));
  close.abort();
  expect(await opening).toBeUndefined();
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([
  "before",
  "after",
])("cleans up when a transport fails to cancel %s headers", async (when) => {
  const cancel = vi.fn().mockRejectedValue(new Error("Already closed"));
  const response = new Response(new ReadableStream({ cancel }), {
    status: 206,
    headers: { "content-type": "video/mp4", "content-range": "bytes 0-7/1234", etag: '"one"' },
  });
  const close = new AbortController();
  const pending = Promise.withResolvers<Response>();
  const opening = openVideo(() => pending.promise, CLIP, close.signal);
  if (when === "after") {
    pending.resolve(response);
    await vi.waitFor(() => expect(response.body?.locked).toBe(true));
  }
  close.abort();
  expect(await opening).toBeUndefined();
  if (when === "before") pending.resolve(response);
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
});

it("stops reading a part the worker has already given up", async () => {
  const { read } = await pod(long);
  const stream = await streamed(read);
  const ended: string[] = [];
  stalled(read, ended);
  const { port1, port2 } = new MessageChannel();
  try {
    const data = { type: MEDIA_PART, id: idOf(stream), start: PART_BYTES };
    worker.dispatchEvent(Object.assign(new Event("message"), { data, ports: [port2] }));
    expect(read).toHaveBeenCalledTimes(2);
    port1.postMessage(null);
    await vi.waitFor(() => expect(ended).toHaveLength(1));
  } finally {
    port1.close();
  }
});
