// AUTHORED-BY Codex GPT-6.1-Sol
import { setImmediate } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { parseRdf, RdfFetchError } from "../src/index.js";

const encode = (text: string) => new TextEncoder().encode(text);

describe("stream failure teardown", () => {
  it.each([
    true,
    false,
  ])("cancels unread bodies for malformed headers (aborted: %s)", async (aborted) => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const stream = new ReadableStream<Uint8Array>({ cancel });
    const controller = new AbortController();
    const reason = new Error("stop");
    if (aborted) controller.abort(reason);
    const baseIRI = "https://pod.example/file";
    const result = parseRdf(stream, "invalid", { baseIRI, signal: controller.signal });
    if (aborted) await expect(result).rejects.toBe(reason);
    else await expect(result).rejects.toMatchObject({ contentType: "invalid", url: baseIRI });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  });

  it.each([
    "text/turtle",
    "application/ld+json",
  ])("observes both promises when a %s source fails", async (mediaType) => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const failure = new Error("body stream failed");
    const rejection = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(failure);
      },
    });
    try {
      await parseRdf(stream, mediaType).catch((error: unknown) => {
        rejection(error);
        expect(error).toBeInstanceOf(RdfFetchError);
        expect((error as RdfFetchError).cause).toBe(failure);
      });
      await setImmediate();
      expect(rejection).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
      expect(stream.locked).toBe(false);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("cancels a stalled source after a Turtle parser error", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encode("bad turtle .\n"));
      },
      cancel,
    });
    await expect(parseRdf(stream, "text/turtle")).rejects.toBeInstanceOf(RdfFetchError);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  });
  it("rejects malformed JSON-LD when the stream closes", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encode("{ invalid json"));
        controller.close();
      },
    });
    await expect(parseRdf(stream, "application/ld+json")).rejects.toBeInstanceOf(RdfFetchError);
    expect(stream.locked).toBe(false);
  });
  it("cancels stalled malformed JSON-LD on caller abort", async () => {
    const cancel = vi.fn();
    const controller = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
      start(output) {
        output.enqueue(encode("{ invalid json"));
      },
      cancel,
    });
    const result = parseRdf(stream, "application/ld+json", { signal: controller.signal });
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  });

  it("settles the store if acquiring the body reader throws", async () => {
    const stream = new ReadableStream<Uint8Array>();
    const reader = stream.getReader();
    try {
      await expect(parseRdf(stream, "text/turtle")).rejects.toBeInstanceOf(RdfFetchError);
    } finally {
      reader.releaseLock();
    }
  });

  it("handles backpressure while parsing a large chunk", async () => {
    const text = '<https://example.org/s> <https://example.org/p> "value" .\n'.repeat(2000);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encode(text));
        controller.close();
      },
    });
    expect((await parseRdf(stream, "text/turtle")).size).toBe(1);
  });

  it("handles non-Error stream failures", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error("failed");
      },
    });
    await expect(parseRdf(stream, "text/turtle")).rejects.toMatchObject({
      name: "RdfFetchError",
      cause: "failed",
    });
  });
});

describe("telling a bad document from a lost connection", () => {
  const causeOf = async (result: Promise<unknown>) => {
    const error = await result.catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(RdfFetchError);
    return (error as RdfFetchError).cause;
  };

  it("never reports what a JSON-LD document says as a TypeError", async () => {
    const body = '{"@id":"urn:s","urn:p":{"@value":5,"@direction":"ltr"}}';
    const cause = await causeOf(parseRdf(body, "application/ld+json"));
    expect(cause).toMatchObject({ message: expect.stringContaining("@direction") });
    expect(cause).not.toBeInstanceOf(TypeError);
  });

  it("keeps the TypeError of a body or a context that could not be fetched", async () => {
    const lost = new TypeError("fetch failed");
    const stream = new ReadableStream<Uint8Array>({ pull: (controller) => controller.error(lost) });
    expect(await causeOf(parseRdf(stream, "application/ld+json"))).toBe(lost);
    const body = '{"@id":"urn:s","urn:p":{"@context":"https://ctx.example/","@id":"urn:o"}}';
    const documentLoader = { load: () => Promise.reject(lost) };
    expect(await causeOf(parseRdf(body, "application/ld+json", { documentLoader }))).toBe(lost);
  });
});
