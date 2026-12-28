// AUTHORED-BY Claude Opus 5.6
import * as guarded from "@jeswr/guarded-fetch";
import { afterEach, expect, it, vi } from "vitest";
import { createGateway } from "../src/index.js";
import { readInto, responseStream, STREAM_LIMIT } from "../src/openai-stream.js";

afterEach(() => vi.restoreAllMocks());
const never = new AbortController().signal;

it("stops at once when it was given up before the first part", async () => {
  // A body may also refuse to be cancelled. That must not surface as a second error.
  const cancel = vi.fn(async () => Promise.reject(new Error("no")));
  const body = new ReadableStream({ cancel });
  await expect(
    readInto(responseStream(vi.fn()), new Response(body), AbortSignal.abort()),
  ).rejects.toThrow("Stopped");
  expect(cancel).toHaveBeenCalledOnce();
});

it("refuses an endless answer", async () => {
  const line = new TextEncoder().encode(`:${"x".repeat(1024 * 1024 - 2)}\n`);
  let sent = 0;
  const body = new ReadableStream({
    pull(c) {
      sent += line.byteLength;
      c.enqueue(line);
    },
  });
  await expect(readInto(responseStream(vi.fn()), new Response(body), never)).rejects.toThrow(
    "too large",
  );
  expect(sent).toBeLessThan(STREAM_LIMIT + 4 * line.byteLength);
});

it("takes an answer in one piece when the provider does not send parts", async () => {
  const real = guarded.guardedFetch;
  const reply = {
    type: "function_call",
    call_id: "c",
    name: "reply",
    arguments: JSON.stringify({ text: "Hi" }),
  };
  const usage = { input_tokens: 1, output_tokens: 1 };
  const answers = [[reply], []];
  vi.spyOn(guarded, "guardedFetch").mockImplementation((url, init) =>
    real(url, {
      ...init,
      dnsLookup: async () => [{ address: "1.1.1.1", family: 4 }],
      pinningFetch: async () =>
        Response.json({ status: "completed", output: answers.shift(), usage }),
    }),
  );
  const gateway = createGateway({
    provider: "openai",
    model: "m",
    maxTokens: 100,
    account: "a",
    tokens: { read: async () => "key" },
  });
  const onProgress = vi.fn();
  const result = await gateway.proposer.converse?.(
    { kind: "owner-conversation", mode: "reply", turns: [] },
    { pod: {} as never, memoryRecall: vi.fn(), instructions: "", onProgress },
  );
  expect(result?.reply).toBe("Hi");
  expect(onProgress.mock.calls).toEqual([[{ step: "writing" }]]);
});
