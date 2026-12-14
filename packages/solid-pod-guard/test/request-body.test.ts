// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test, vi } from "vitest";
import { readBoundedBody } from "../src/request-body.js";

function post(stream: ReadableStream<Uint8Array>, headers?: HeadersInit) {
  return new Request("https://app.example/", {
    method: "POST",
    body: stream,
    duplex: "half",
    headers,
  } as RequestInit);
}

test("releases the consumed request and reports repeat reads as malformed", async () => {
  const request = new Request("https://app.example/", { method: "POST", body: "ok" });
  expect(await readBoundedBody(request)).toBe("ok");
  expect(request.body?.locked).toBe(false);
  expect(await readBoundedBody(request)).toMatchObject({ status: 400 });
});

test("a locked stream produces a normal read error without taking ownership", async () => {
  const request = post(new ReadableStream());
  const reader = request.body?.getReader();
  try {
    const result = await readBoundedBody(request);
    expect(result).toMatchObject({ status: 400 });
    expect(request.body?.locked).toBe(true);
  } finally {
    reader?.releaseLock();
  }
});

test.each([true, false])("releases an oversize request (declared %s)", async (declared) => {
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(65_537));
    },
    cancel,
  });
  const request = post(stream, declared ? { "content-length": "65537" } : {});
  expect(await readBoundedBody(request)).toMatchObject({ status: 413 });
  expect(cancel).toHaveBeenCalledOnce();
  expect(stream.locked).toBe(false);
});

test("releases the reader on timeout", async () => {
  vi.useFakeTimers();
  try {
    const cancel = vi.fn();
    const request = post(new ReadableStream({ cancel }));
    const result = readBoundedBody(request);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toMatchObject({ status: 408 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(request.body?.locked).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

test("handles empty and failed streams", async () => {
  expect(await readBoundedBody(new Request("https://app.example/"))).toBe("");
  const request = post(
    new ReadableStream({
      pull(controller) {
        controller.error(new Error("read"));
      },
    }),
  );
  expect(await readBoundedBody(request)).toMatchObject({ status: 400 });
  expect(request.body?.locked).toBe(false);
});
