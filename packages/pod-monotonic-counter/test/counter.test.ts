// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-counter)
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import { entities } from "../src/generated/model.js";
import {
  CounterConflictError,
  CounterUnverifiableError,
  createPodMonotonicCounter,
} from "../src/index.js";

const root = "https://pod.example/";
const url = new URL("counter.ttl", root).href;
const writer = "urn:uuid:fc564866-b3e4-48d9-9e5e-4efd282f2890";
const laterWriter = "https://identity.example/card#me";
const updatedAt = new Date("2026-12-03T12:00:00.000Z");
const initial = { value: 0, etag: null };
const genesis = { value: 0, commitment: "" };
const first = { value: 1, commitment: 'Opaque ⇧ "unchanged"\n' };
const second = { value: 2, commitment: "checkpoint two" };

async function fixture() {
  const storage = createMemoryStorage({ root });
  const create = vi.fn(storage.create);
  const write = vi.fn(storage.write);
  const read = vi.fn(storage.read);
  const remove = vi.fn(storage.delete);
  const counter = await createPodMonotonicCounter({
    storage: { ...storage, create, write, read, delete: remove },
    url,
    writer,
    clock: () => updatedAt,
  });
  return { counter, storage, create, write, read, remove };
}

describe("pod monotonic counter", () => {
  it("uses the counter's RDF document to distinguish all checkpoint comparisons", async () => {
    const { counter, storage, read, create, write } = await fixture();
    expect(await counter.check(genesis)).toEqual({ status: "missing" });
    expect(await counter.check(first)).toEqual({ status: "unverifiable" });
    await counter.probeConditionalWrites();
    await counter.advance(initial, first);
    const current = await counter.read();
    expect(current).toEqual({ ...first, writer, updatedAt, etag: expect.any(String) });
    const rdf = await storage.readRdf(url);
    const integer = [...rdf.dataset].find(
      (quad) => quad.predicate.value === "http://schema.org/position",
    );
    expect(integer?.object).toMatchObject({
      value: "1",
      datatype: { value: "http://www.w3.org/2001/XMLSchema#integer" },
    });
    expect(create).toHaveBeenLastCalledWith(
      root,
      expect.any(String),
      expect.objectContaining({ exactUrl: url }),
    );
    expect(await counter.check(first)).toEqual({ status: "in-sync", remote: current });
    expect(await counter.check(genesis)).toEqual({ status: "local-behind", remote: current });
    expect(await counter.check({ ...first, commitment: "other branch" })).toEqual({
      status: "local-behind",
      remote: current,
    });
    expect(await counter.check(second)).toEqual({ status: "local-ahead", remote: current });
    expect(read).toHaveBeenLastCalledWith(
      url,
      expect.objectContaining({
        headers: { "Cache-Control": "no-cache, no-store" },
      }),
    );

    if (!current) throw new Error("Expected the first checkpoint");
    await counter.advance(current, second);
    expect(write).toHaveBeenLastCalledWith(
      url,
      expect.any(String),
      expect.objectContaining({ ifMatch: current.etag }),
    );
    expect(await counter.check(second)).toMatchObject({ status: "in-sync" });
    await expect(counter.advance(current, second)).rejects.toBeInstanceOf(CounterConflictError);
  });

  it("requires a successful probe before calling a live mutation", async () => {
    const { counter, create, write, storage } = await fixture();
    await expect(counter.advance(initial, first)).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect(create).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    await counter.probeConditionalWrites();
    expect((await storage.list(root)).items).toEqual([]);
  });

  it("can require a specific writer on both comparison and advance", async () => {
    const { counter, write } = await fixture();
    await counter.probeConditionalWrites();
    await counter.advance(initial, first, { expectedWriter: writer });
    const remote = await counter.read();
    if (!remote) throw new Error("Expected the first checkpoint");
    expect(await counter.check(first, { expectedWriter: writer })).toMatchObject({
      status: "in-sync",
    });
    expect(await counter.check(first, { expectedWriter: laterWriter })).toEqual({
      status: "unverifiable",
    });
    write.mockClear();
    await expect(
      counter.advance(remote, second, { expectedWriter: laterWriter }),
    ).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect(write).not.toHaveBeenCalled();
    await counter.advance(remote, second);
    expect(await counter.check(second)).toMatchObject({ status: "in-sync" });
  });

  it.each([
    null,
    "",
    "unquoted",
    'W/"weak"',
    "*",
    '"one", "two"',
  ])("refuses a live read with unusable ETag %j", async (etag) => {
    const { counter, storage, read, write } = await fixture();
    await counter.probeConditionalWrites();
    await counter.advance(initial, first);
    const current = await counter.read();
    if (!current) throw new Error("Expected the first checkpoint");
    read.mockImplementation(async (target, options) => ({
      ...(await storage.read(target, options)),
      etag,
    }));
    expect(await counter.check(first)).toEqual({ status: "unverifiable" });
    write.mockClear();
    await expect(counter.advance(current, second)).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses forged expected values paired with a current ETag and rejects non-unit steps", async () => {
    const { counter, create, write } = await fixture();
    await counter.probeConditionalWrites();
    create.mockClear();
    write.mockClear();
    for (const next of [
      { ...first, value: 0 },
      second,
      { ...first, value: -1 },
      { ...first, value: 1.1 },
      { ...first, value: NaN },
    ]) {
      await expect(counter.advance(initial, next)).rejects.toBeInstanceOf(RangeError);
    }
    await expect(counter.advance({ value: 1, etag: null }, second)).rejects.toBeInstanceOf(
      CounterUnverifiableError,
    );
    await expect(
      counter.advance(
        { value: Number.MAX_SAFE_INTEGER, etag: '"current"' },
        {
          ...second,
          value: Number.MAX_SAFE_INTEGER + 1,
        },
      ),
    ).rejects.toBeInstanceOf(RangeError);
    expect(create).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    await counter.advance(initial, first);
    const current = await counter.read();
    if (!current) throw new Error("Expected the first checkpoint");
    await expect(counter.advance({ value: 0, etag: current.etag }, first)).rejects.toBeInstanceOf(
      CounterConflictError,
    );
    expect(write).not.toHaveBeenCalled();
    expect(await counter.check(first)).toMatchObject({ status: "in-sync" });
  });

  it("fails closed on malformed RDF and protects sensitive transport errors", async () => {
    const { counter, storage, read, write } = await fixture();
    await counter.probeConditionalWrites();
    await counter.advance(initial, first);
    const current = await counter.read();
    if (!current) throw new Error("Expected the first checkpoint");
    await storage.write(url, "malformed Turtle !", {
      ifMatch: current.etag,
      contentType: "text/turtle",
    });
    expect(await counter.check(first)).toEqual({ status: "unverifiable" });
    write.mockClear();
    await expect(counter.advance(current, second)).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect(write).not.toHaveBeenCalled();
    for (const code of ["forbidden", "unauthenticated", "network"] as const) {
      read.mockRejectedValue(
        new StorageError(code, {
          url,
          method: "GET",
          message: "credential-bearing server message",
          cause: new Error("credential-bearing transport error"),
        }),
      );
      expect(await counter.check(first)).toEqual({ status: "unverifiable" });
      const error = await counter.read().catch((error: unknown) => error);
      expect(error).toBeInstanceOf(CounterUnverifiableError);
      expect(error).toHaveProperty("message", "Could not verify the pod counter");
      expect(error).not.toHaveProperty("cause");
    }
  });

  it("rejects ambiguous commitments, oversized representations and tombstones", async () => {
    const { counter, storage, read } = await fixture();
    await counter.probeConditionalWrites();
    await counter.advance(initial, first);
    const { dataset, etag } = await storage.readRdf(url);
    if (!etag) throw new Error("Expected an ETag");
    const alternate = entities.Counter.build(url, {
      position: 1,
      commitment: "other commitment",
      writer,
      updatedAt,
    });
    for (const quad of alternate) dataset.add(quad);
    const corrupt = await storage.writeRdf(url, dataset, { ifMatch: etag });
    expect(await counter.check(first)).toEqual({ status: "unverifiable" });

    if (!corrupt.etag) throw new Error("Expected an ETag");
    const body = await entities.Counter.serialize(url, {
      position: 1,
      commitment: first.commitment,
      writer,
      updatedAt,
    });
    await storage.write(url, body.padEnd(16_385), {
      ifMatch: corrupt.etag,
      contentType: "text/turtle",
    });
    expect(await counter.check(first)).toEqual({ status: "unverifiable" });

    read.mockRejectedValue(new StorageError("not-found", { url, method: "GET", status: 410 }));
    expect(await counter.check(genesis)).toEqual({ status: "unverifiable" });
  });

  it("uses the supplied transport for both Solid discovery and fresh reads", async () => {
    const storageRoot = "https://discovery.example/alice/";
    const counterUrl = new URL("counter.ttl", storageRoot).href;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const request = new Request(input, init);
      if (request.url === storageRoot && request.method === "HEAD") {
        return new Response(null, {
          headers: {
            Link: '<http://www.w3.org/ns/pim/space#Storage>; rel="type"',
            "Updates-Via": "wss://discovery.example/",
          },
        });
      }
      if (request.url === storageRoot && request.method === "OPTIONS") return new Response(null);
      if (request.url === counterUrl && request.method === "GET") {
        expect(request.headers.get("cache-control")).toBe("no-cache, no-store");
        return new Response(null, { status: 404 });
      }
      throw new Error("Unexpected discovery test request");
    });
    const counter = await createPodMonotonicCounter({
      fetch,
      storageRoot,
      url: counterUrl,
      writer,
    });
    expect(await counter.check(genesis)).toEqual({ status: "missing" });
    expect(fetch).toHaveBeenCalledWith(storageRoot, expect.objectContaining({ method: "HEAD" }));
    expect(fetch).toHaveBeenLastCalledWith(counterUrl, expect.objectContaining({ method: "GET" }));
  });

  it("surfaces an uncertain write without retrying or exposing transport details", async () => {
    const { counter, storage, write } = await fixture();
    await counter.probeConditionalWrites();
    await counter.advance(initial, first);
    const current = await counter.read();
    if (!current) throw new Error("Expected the first checkpoint");
    write.mockClear();
    write.mockImplementationOnce(async (target, body, options) => {
      await storage.write(target, body, options);
      throw new Error("credential-bearing transport error");
    });
    const failure = await counter.advance(current, second).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CounterUnverifiableError);
    expect(failure).toHaveProperty("message", "Could not verify the pod counter");
    expect(failure).not.toHaveProperty("cause");
    expect(write).toHaveBeenCalledTimes(1);
    expect(await counter.check(second)).toMatchObject({ status: "in-sync" });
  });

  it("fails a re-probe that accepts a stale If-Match and never probes on the live resource", async () => {
    const { counter, storage, write } = await fixture();
    await counter.probeConditionalWrites();
    await counter.advance(initial, first);
    const current = await counter.read();
    if (!current) throw new Error("Expected the first checkpoint");
    write.mockClear();
    write.mockImplementation(async (target, body, options) => {
      const { etag } = await storage.head(target);
      if (!etag) throw new Error("Missing memory validator");
      return storage.write(target, body, { ...options, ifMatch: etag });
    });
    await expect(counter.probeConditionalWrites()).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls.every(([target]) => target !== url)).toBe(true);
    expect(await counter.check(first)).toEqual({ status: "unverifiable" });
    await expect(counter.advance(current, second)).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect((await storage.list(root)).items.map((entry) => entry.url)).toEqual([url]);
    expect(await counter.read()).toEqual(current);
  });

  it("fails the probe when If-None-Match is ignored on duplicate creation", async () => {
    const { counter, storage, create, write } = await fixture();
    create.mockImplementationOnce(storage.create);
    create.mockImplementationOnce(async (_parent, body, options) => {
      if (!options?.exactUrl || body === null) throw new Error("Missing probe target or body");
      return storage.write(options.exactUrl, body, {
        contentType: "text/turtle",
        ifMatch: "*",
      });
    });
    await expect(counter.probeConditionalWrites()).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect(create).toHaveBeenCalledTimes(2);
    expect(write).not.toHaveBeenCalled();
    await expect(counter.advance(initial, first)).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect((await storage.list(root)).items).toEqual([]);
  });

  it("fails the probe when conditional writes always reject", async () => {
    const { counter, write } = await fixture();
    write.mockRejectedValue(
      new StorageError("precondition-failed", {
        url,
        method: "PUT",
        status: 412,
      }),
    );
    await expect(counter.probeConditionalWrites()).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("rejects unsafe URLs and malformed local checkpoints before storage requests", async () => {
    const { counter, storage, read, write } = await fixture();
    await counter.probeConditionalWrites();
    read.mockClear();
    write.mockClear();
    for (const badUrl of [
      "/counter.ttl",
      `${root}counter.ttl?`,
      `${root}.acl`,
      "https://u:p@pod.example/counter.ttl",
    ]) {
      await expect(
        createPodMonotonicCounter({ storage, url: badUrl, writer }),
      ).rejects.toBeInstanceOf(TypeError);
    }
    await expect(
      createPodMonotonicCounter({
        storage: createMemoryStorage({ protocol: "lws" }),
        url,
        writer,
      }),
    ).rejects.toBeInstanceOf(CounterUnverifiableError);
    expect(await counter.check({ value: 1, commitment: "" })).toEqual({ status: "unverifiable" });
    for (const commitment of ["", "  ", "x".repeat(1025), "\ud800"]) {
      await expect(counter.advance(initial, { ...first, commitment })).rejects.toBeInstanceOf(
        TypeError,
      );
    }
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("lets exactly one device win an atomic create and an atomic update", async () => {
    const { counter, storage, read, write, create } = await fixture();
    const other = await createPodMonotonicCounter({
      storage: { ...storage, write, read, create },
      url,
      writer: laterWriter,
    });
    await Promise.all([counter.probeConditionalWrites(), other.probeConditionalWrites()]);

    async function race(expected: { value: number; etag: string | null }, value: number) {
      const calls = expected.etag === null ? create : write;
      calls.mockClear();
      // Both client reads finish against the same backend state before either client writes.
      let release!: () => void;
      const bothRead = new Promise<void>((resolve) => {
        release = resolve;
      });
      let readers = 0;
      read.mockImplementation(async (target, opts) => {
        try {
          return await storage.read(target, opts);
        } finally {
          if (++readers === 2) release();
          await bothRead;
        }
      });
      const left = { value, commitment: "tab one" };
      const right = { value, commitment: "tab two" };
      const results = await Promise.allSettled([
        counter.advance(expected, left),
        other.advance(expected, right),
      ]);
      read.mockImplementation(storage.read);
      expect(calls).toHaveBeenCalledTimes(2);
      const winner = results.findIndex((result) => result.status === "fulfilled");
      expect(winner).toBeGreaterThanOrEqual(0);
      expect(results[1 - winner]).toMatchObject({
        status: "rejected",
        reason: expect.any(CounterConflictError),
      });
      const current = await (winner === 0 ? other : counter).read();
      expect(current).toMatchObject({
        ...(winner === 0 ? left : right),
        writer: winner === 0 ? writer : laterWriter,
      });
      if (!current) throw new Error("Expected the winning checkpoint");
      return current;
    }

    const current = await race(initial, 1);
    await race(current, 2);
  });
});
