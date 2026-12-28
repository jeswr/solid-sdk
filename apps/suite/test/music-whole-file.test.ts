// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import { alive, readBlob } from "../src/apps/music/lib/whole-file";

const { signal } = new AbortController();
afterEach(() => vi.useRealTimers());

it("reads a whole file, with its type and how much of it is there", async () => {
  const parts: number[] = [];
  const chunks = [new Uint8Array(1), new Uint8Array(59), new Uint8Array(60)];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  // More than was announced is still no more than all of it.
  const headers = { "Content-Type": "audio/wav", "Content-Length": "100" };
  const file = await readBlob(new Response(body, { headers }), signal, (part) => parts.push(part));
  expect([file.size, file.type]).toEqual([120, "audio/wav"]);
  expect(parts).toEqual([0.6, 1]);
  const plain = await readBlob(new Response(new Uint8Array(3)), signal);
  expect([plain.size, plain.type]).toEqual([3, ""]);
  expect((await readBlob(new Response(null), signal)).size).toBe(0);
});

it("gives up on an answer that stays away, and on one that nobody wants any more", async () => {
  vi.useFakeTimers();
  const silent = alive(new Promise(() => {}), signal);
  silent.catch(() => {});
  await vi.advanceTimersByTimeAsync(30_000);
  await expect(silent).rejects.toThrow(new TypeError("The pod stopped answering"));

  const controller = new AbortController();
  // What goes wrong while letting go of the rest is of no interest.
  const cancel = vi.fn(async () => Promise.reject(new Error("Already closed")));
  const reading = readBlob(
    new Response(new ReadableStream<Uint8Array>({ cancel })),
    controller.signal,
  );
  controller.abort(new Error("Stopped"));
  await expect(reading).rejects.toThrow("Stopped");
  expect(cancel).toHaveBeenCalledOnce();
});

it("bounds whole recordings by both the stated and received size", async () => {
  const cancel = vi.fn();
  const reply = new Response(
    new ReadableStream({
      start(body) {
        body.enqueue(new Uint8Array(1));
        body.close();
      },
    }),
    { headers: { "content-length": String(2 ** 30 + 1) } },
  );
  await expect(readBlob(reply, signal)).rejects.toThrow(/too large/);
  const frame = new Uint8Array(2 ** 20);
  let left = 1025;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (left-- > 0) controller.enqueue(frame);
        else controller.error(new Error("Read past the limit"));
      },
      cancel,
    },
    { highWaterMark: 0 },
  );
  await expect(readBlob(new Response(body), signal)).rejects.toThrow(/too large/);
  expect(cancel).toHaveBeenCalledOnce();
});
