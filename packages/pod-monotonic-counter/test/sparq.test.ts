// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-counter)
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { createSolidPod, type SolidPod } from "@sparq-org/solid-server";
import { expect, it } from "vitest";
import { CounterConflictError, createPodMonotonicCounter } from "../src/index.js";

const root = "http://counter-test.example/";
const url = new URL("checkpoints/counter.ttl", root).href;
const writer = "https://identity.example/card#me";

it("enforces counter preconditions against the offline sparq Solid server", async () => {
  const pod = await createSolidPod({ baseUrl: root, ownerWebid: writer, oidc: false });
  const livePuts: Headers[] = [];
  let armReadBarrier: (() => Promise<void>) | undefined;
  const transport = dispatcherFetch(pod, async (request) => {
    if (request.url !== url) return;
    if (request.method === "PUT") livePuts.push(request.headers);
    if (request.method === "GET") await armReadBarrier?.();
  });
  try {
    for (const container of [root, new URL("checkpoints/", root).href]) {
      const seeded = await transport(container, {
        method: "PUT",
        headers: {
          "Content-Type": "text/turtle",
          Link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
          "If-None-Match": "*",
        },
        body: "",
      });
      expect(seeded.status).toBe(201);
    }
    // Pinned sparq lacks storage discovery links. Inject its scoped Solid backend directly.
    const storage = createSolidBackend({ root, fetch: transport });
    const a = await createPodMonotonicCounter({ storage, url, writer });
    const b = await createPodMonotonicCounter({
      storage,
      url,
      writer: "urn:uuid:994c51cc-e8e3-4e13-b78d-ae3c38f63703",
    });
    await Promise.all([a.probeConditionalWrites(), b.probeConditionalWrites()]);
    expect(await a.check({ value: 0, commitment: "" })).toEqual({ status: "missing" });
    const first = { value: 1, commitment: "initial checkpoint" };
    await a.advance({ value: 0, etag: null }, first);
    expect(livePuts).toHaveLength(1);
    expect(livePuts[0]?.get("If-None-Match")).toBe("*");

    const current = await a.read();
    if (!current) throw new Error("Expected the first Solid checkpoint");
    const changes = [
      { value: 2, commitment: "checkpoint from device A" },
      { value: 2, commitment: "checkpoint from device B" },
    ] as const;
    // Pause after dispatch so both clients actually see the old document.
    let arrivals = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    armReadBarrier = async () => {
      if (++arrivals === 2) release();
      await bothRead;
    };
    const outcomes = await Promise.allSettled([
      a.advance(current, changes[0]),
      b.advance(current, changes[1]),
    ]);
    armReadBarrier = undefined;
    expect(livePuts).toHaveLength(3);
    expect(livePuts.slice(1).map((headers) => headers.get("If-Match"))).toEqual([
      current.etag,
      current.etag,
    ]);
    const winner = outcomes.findIndex((outcome) => outcome.status === "fulfilled");
    expect(winner).toBeGreaterThanOrEqual(0);
    expect(outcomes[1 - winner]).toMatchObject({
      status: "rejected",
      reason: expect.any(CounterConflictError),
    });
    expect(await b.read()).toMatchObject(changes[winner === 0 ? 0 : 1]);
    expect(await a.check(first)).toMatchObject({ status: "local-behind" });
    expect(await a.check(changes[winner === 0 ? 1 : 0])).toMatchObject({ status: "local-behind" });
  } finally {
    pod.free();
  }
}, 15_000);

function dispatcherFetch(
  pod: SolidPod,
  afterDispatch: (request: Request) => Promise<void>,
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const target = new URL(request.url);
    if (target.origin !== new URL(pod.baseUrl).origin) throw new Error("Foreign test pod request");
    request.signal.throwIfAborted();
    const result = await pod.dispatch({
      method: request.method,
      url: target.pathname + target.search,
      rawHeaders: [...request.headers].flat(),
      body: new Uint8Array(await request.arrayBuffer()),
    });
    await afterDispatch(request);
    request.signal.throwIfAborted();
    const headers = new Headers();
    for (let i = 0; i < result.headers.length; i += 2) {
      const name = result.headers[i];
      const value = result.headers[i + 1];
      if (name === undefined || value === undefined) throw new Error("Invalid server headers");
      headers.append(name, value);
    }
    const response = new Response(
      request.method === "HEAD" || [204, 205, 304].includes(result.status)
        ? null
        : new Uint8Array(result.body),
      { status: result.status, headers },
    );
    Object.defineProperty(response, "url", { value: request.url });
    return response;
  };
}
