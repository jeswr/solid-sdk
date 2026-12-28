// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it, vi } from "vitest";
import { createGuardedFetch, guardedFetch } from "../src/index.js";
import { createPinningDispatcher } from "../src/node.js";

const url = "https://service.example/";
const dnsLookup = async () => [{ address: "1.1.1.1", family: 4 }];
const bytes = (text: string) => new TextEncoder().encode(text);
const type = "text/event-stream";
const headers = { "content-type": type };

it("shows copied chunks before the response ends, leaving the final bytes intact", async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const seen: string[] = [];
  const transport = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(body, { headers }),
  );
  const result = guardedFetch(url, {
    dnsLookup,
    pinningFetch: transport,
    onResponseChunk(chunk, contentType) {
      expect(contentType).toBe(type);
      seen.push(new TextDecoder().decode(chunk));
      chunk.fill(0);
    },
  });
  controller.enqueue(bytes("first"));
  try {
    await vi.waitFor(() => expect(seen).toEqual(["first"]));
  } finally {
    controller.enqueue(bytes("second"));
    controller.close();
  }
  expect(await (await result).text()).toBe("firstsecond");
  expect(seen).toEqual(["first", "second"]);
  expect(transport.mock.calls[0]?.[1]).not.toHaveProperty("onResponseChunk");
});

it("requires the caller to supply its own response observer", async () => {
  const seen = vi.fn();
  const defaults = Object.create({ onResponseChunk: seen });
  const response = await guardedFetch(
    url,
    Object.assign(defaults, {
      dnsLookup,
      pinningFetch: async () => new Response("private", { headers }),
    }),
  );
  expect(await response.text()).toBe("private");
  expect(seen).not.toHaveBeenCalled();
});

it("never reports a redirect, error, disallowed body, or byte past the cap", async () => {
  const replies = [
    new Response("redirect", { status: 302, headers: { location: "/next" } }),
    new Response("private error", { status: 403, headers }),
    new Response("wrong type"),
    new Response("oversized", { headers: { ...headers, "content-length": "999" } }),
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(bytes("allowed"));
          c.enqueue(bytes("added beyond limit"));
          c.close();
        },
      }),
      { headers },
    ),
  ];
  const seen = vi.fn();
  const guarded = createGuardedFetch({
    dnsLookup,
    pinningFetch: async () => replies.shift() as Response,
    allowedContentTypes: [type],
    onResponseChunk: seen,
    maxBytes: 15,
  });
  expect((await guarded(url)).status).toBe(403);
  await expect(guarded(url)).rejects.toThrow(/content-type/);
  await expect(guarded(url)).rejects.toThrow(/cap/);
  await expect(guarded(url)).rejects.toThrow(/cap/);
  expect(seen.mock.calls).toEqual([[bytes("allowed"), type]]);
});

it("cancels the read after a progress refusal or a caller abort", async () => {
  for (const stop of ["throw", "abort"]) {
    const control = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(c) {
        c.enqueue(bytes("a"));
        c.enqueue(bytes("b"));
      },
      cancel,
    });
    const onResponseChunk = vi.fn(() => {
      if (stop === "throw") throw new Error("stopped");
      control.abort();
    });
    await expect(
      guardedFetch(url, {
        dnsLookup,
        signal: control.signal,
        timeoutMs: 2000,
        onResponseChunk,
        pinningFetch: async () => new Response(body, { headers }),
      }),
    ).rejects.toThrow(stop === "throw" ? /stopped/ : /abort/i);
    expect(onResponseChunk).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  }
});

it("rejects even an inherited response observer on a dispatcher alone", async () => {
  let dispatcher: ReturnType<typeof createPinningDispatcher> | undefined;
  try {
    expect(() => {
      dispatcher = createPinningDispatcher(Object.create({ onResponseChunk() {} }));
    }).toThrow("onResponseChunk");
  } finally {
    await dispatcher?.close();
  }
});
