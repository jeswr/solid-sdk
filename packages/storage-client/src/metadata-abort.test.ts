// AUTHORED-BY Claude Sonnet 5.5
import { describe, expect, test, vi } from "vitest";
import { StorageError } from "./errors.js";
import { CSS_ROOT } from "./fixtures/css.js";
import { LWS_CONTAINER, LWS_ROOT } from "./fixtures/lws.js";
import { createLwsBackend } from "./lws.js";
import { createMemoryStorage } from "./memory.js";
import { createSolidBackend } from "./solid.js";
import type { AuthFetch, StorageClient } from "./types.js";

async function expectAborted(promise: Promise<unknown>, reason: unknown) {
  const error = await promise.then(
    () => undefined,
    (cause: unknown) => cause,
  );
  expect(error).toBeInstanceOf(StorageError);
  expect((error as StorageError).code).toBe("network");
  expect((error as StorageError).retryable).toBe(false);
  expect((error as StorageError).cause).toBe(reason);
}

type Handler = (call: { method: string; url: string }) => Response;

interface Harness {
  client: StorageClient;
  fetch: ReturnType<typeof vi.fn<AuthFetch>>;
  /** Resource whose metadata is read and written. */
  url: string;
  /** Observed `METHOD url` requests, in order. */
  seen: string[];
  /** Fires after the matching request's response has been produced. */
  afterResponse: Map<string, () => void>;
  /** Stalls the matching request until its signal aborts. */
  stall: Set<string>;
  /** Answers the matching request with headers and a body that never closes. */
  hangBody: Set<string>;
  /** Resolves once something starts reading a hanging body. */
  bodyRequested: Promise<void>;
  /** When set, PATCH answers without an ETag. */
  flags: { patchNoEtag: boolean };
}

function harness(kind: "solid" | "lws"): Harness {
  const url = kind === "solid" ? `${CSS_ROOT}a.ttl` : `${LWS_CONTAINER}a.ttl`;
  const meta = `${url}.meta`;
  const seen: string[] = [];
  const afterResponse = new Map<string, () => void>();
  const stall = new Set<string>();
  const hangBody = new Set<string>();
  const flags = { patchNoEtag: false };
  let readStarted = () => {};
  const bodyRequested = new Promise<void>((resolve) => {
    readStarted = resolve;
  });
  const solidHead: Handler = () =>
    new Response(null, {
      status: 200,
      headers: { link: `<${meta}>; rel="describedby"`, etag: '"r1"' },
    });
  const lwsLinks = [
    `<${LWS_CONTAINER}>; rel="up"`,
    `<${LWS_ROOT}>; rel="https://www.w3.org/ns/lws#storage"`,
    '<https://www.w3.org/ns/lws#DataResource>; rel="type"',
    `<${meta}>; rel="linkset"; type="application/linkset+json"`,
  ].join(", ");
  const lwsHead: Handler = () =>
    new Response(null, { status: 200, headers: { link: lwsLinks, etag: '"r1"' } });
  const handler: Handler = (call) => {
    if (call.method === "HEAD" && call.url === url)
      return (kind === "solid" ? solidHead : lwsHead)(call);
    if (call.method === "GET" && call.url === meta) {
      return kind === "solid"
        ? new Response(`<${url}> <http://www.iana.org/assignments/relation/author> <urn:old> .`, {
            status: 200,
            headers: { "content-type": "text/turtle", etag: '"m1"' },
          })
        : new Response(
            JSON.stringify({ linkset: [{ anchor: url, up: [{ href: LWS_CONTAINER }] }] }),
            {
              status: 200,
              headers: { "content-type": "application/linkset+json", etag: '"m1"' },
            },
          );
    }
    if (call.method === "PATCH" && call.url === meta)
      return new Response(null, {
        status: 204,
        headers: flags.patchNoEtag ? {} : { etag: '"m2"' },
      });
    if (call.method === "HEAD" && call.url === meta)
      return new Response(null, { status: 200, headers: { etag: '"m3"' } });
    return new Response(null, { status: 404 });
  };
  const fetch = vi.fn<AuthFetch>((input, init) => {
    const call = { method: init?.method ?? "GET", url: String(input) };
    const key = `${call.method} ${call.url}`;
    seen.push(key);
    if (stall.has(key)) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    }
    const response = handler(call);
    afterResponse.get(key)?.();
    return respond(key, response);
  });
  const respond = async (key: string, response: Response): Promise<Response> => {
    const hang = hangBody.has(key);
    if (!hang) return response;
    const body = new ReadableStream<Uint8Array>(
      { pull: () => readStarted() },
      { highWaterMark: 0 },
    );
    return new Response(body, { status: response.status, headers: response.headers });
  };
  const client =
    kind === "solid"
      ? createSolidBackend({ root: CSS_ROOT, fetch })
      : createLwsBackend({ root: LWS_ROOT, fetch });
  return { client, fetch, url, seen, afterResponse, stall, hangBody, bodyRequested, flags };
}

const ops = (kind: "solid" | "lws") =>
  [{ op: "add", rel: kind === "solid" ? "author" : "related", href: "urn:new" }] as const;

describe.each([
  "solid",
  "lws",
] as const)("%s backend: metadata/setMetadata honour AbortSignal", (kind) => {
  const metaCall = (h: Harness) => ({
    head: `HEAD ${h.url}`,
    get: `GET ${h.url}.meta`,
    patch: `PATCH ${h.url}.meta`,
  });

  test("metadata: already-aborted signal makes zero requests", async () => {
    const h = harness(kind);
    const reason = new Error("stop");
    await expectAborted(h.client.metadata(h.url, { signal: AbortSignal.abort(reason) }), reason);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  test("setMetadata: already-aborted signal makes zero requests", async () => {
    const h = harness(kind);
    const reason = new Error("stop");
    await expectAborted(
      h.client.setMetadata(h.url, ops(kind), {
        ifMatch: '"m1"',
        signal: AbortSignal.abort(reason),
      }),
      reason,
    );
    expect(h.fetch).not.toHaveBeenCalled();
  });

  test("metadata: abort during the discovery HEAD cancels it and stops", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("mid-head");
    h.stall.add(c.head);
    const pending = h.client.metadata(h.url, { signal: controller.signal });
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalled());
    controller.abort(reason);
    await expectAborted(pending, reason);
    expect(h.seen).toEqual([c.head]);
  });

  test("metadata: abort during the document GET cancels it", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("mid-get");
    h.stall.add(c.get);
    const pending = h.client.metadata(h.url, { signal: controller.signal });
    await vi.waitFor(() => expect(h.seen).toEqual([c.head, c.get]));
    controller.abort(reason);
    await expectAborted(pending, reason);
  });

  test("metadata: abort between HEAD and GET stops before the GET", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("between");
    h.afterResponse.set(c.head, () => controller.abort(reason));
    await expectAborted(h.client.metadata(h.url, { signal: controller.signal }), reason);
    expect(h.seen).toEqual([c.head]);
  });

  test("metadata: the signal reaches every fetch", async () => {
    const h = harness(kind);
    const controller = new AbortController();
    const result = await h.client.metadata(h.url, { signal: controller.signal });
    expect(result.etag).toBe('"m1"');
    expect(h.fetch).toHaveBeenCalledTimes(2);
    for (const [, init] of h.fetch.mock.calls) expect(init?.signal).toBe(controller.signal);
  });

  test("metadata: no signal behaves as before", async () => {
    const h = harness(kind);
    expect((await h.client.metadata(h.url)).etag).toBe('"m1"');
    expect(h.seen).toHaveLength(2);
    for (const [, init] of h.fetch.mock.calls) expect(init?.signal).toBeUndefined();
  });

  test("setMetadata: abort during the discovery HEAD stops before any write", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("mid-head");
    h.stall.add(c.head);
    const pending = h.client.setMetadata(h.url, ops(kind), {
      ifMatch: '"m1"',
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalled());
    controller.abort(reason);
    await expectAborted(pending, reason);
    expect(h.seen).toEqual([c.head]);
  });

  test("setMetadata: abort between HEAD and GET stops before the GET", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("after-head");
    h.afterResponse.set(c.head, () => controller.abort(reason));
    await expectAborted(
      h.client.setMetadata(h.url, ops(kind), { ifMatch: '"m1"', signal: controller.signal }),
      reason,
    );
    expect(h.seen).toEqual([c.head]);
  });

  test("setMetadata: abort once the document response arrives never writes and never succeeds", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("after-read");
    h.afterResponse.set(c.get, () => controller.abort(reason));
    await expectAborted(
      h.client.setMetadata(h.url, ops(kind), { ifMatch: '"m1"', signal: controller.signal }),
      reason,
    );
    expect(h.seen).toEqual([c.head, c.get]);
    expect(h.seen.some((key) => key.startsWith("PATCH"))).toBe(false);
  });

  test("setMetadata: abort once the document is fully read stops at the PATCH pre-check", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("after-read");
    // ifMatch is next read after the document body has been consumed, just before the PATCH.
    const opts = {
      signal: controller.signal,
      get ifMatch() {
        if (h.seen.includes(c.get)) controller.abort(reason);
        return '"m1"';
      },
    };
    await expectAborted(h.client.setMetadata(h.url, ops(kind), opts), reason);
    expect(h.seen).toEqual([c.head, c.get]);
  });

  test("metadata: abort while the document body stalls rejects", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("stalled-body");
    h.hangBody.add(c.get);
    const pending = h.client.metadata(h.url, { signal: controller.signal });
    await h.bodyRequested;
    controller.abort(reason);
    await expectAborted(pending, reason);
  });

  test("setMetadata: abort while the document body stalls rejects without writing", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("stalled-body");
    h.hangBody.add(c.get);
    const pending = h.client.setMetadata(h.url, ops(kind), {
      ifMatch: '"m1"',
      signal: controller.signal,
    });
    await h.bodyRequested;
    controller.abort(reason);
    await expectAborted(pending, reason);
    expect(h.seen).toEqual([c.head, c.get]);
  });

  test("setMetadata: an ETag-less PATCH response sends the follow-up HEAD with the signal", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    h.flags.patchNoEtag = true;
    expect(
      await h.client.setMetadata(h.url, ops(kind), {
        ifMatch: '"m1"',
        signal: controller.signal,
      }),
    ).toEqual({ etag: '"m3"' });
    expect(h.seen).toEqual([c.head, c.get, c.patch, `HEAD ${h.url}.meta`]);
    expect(h.fetch.mock.calls.at(-1)?.[1]?.signal).toBe(controller.signal);
  });

  test("setMetadata: an abort after the PATCH response resolves with etag null and skips the follow-up", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    h.flags.patchNoEtag = true;
    h.afterResponse.set(c.patch, () => controller.abort(new Error("after-patch")));
    expect(
      await h.client.setMetadata(h.url, ops(kind), {
        ifMatch: '"m1"',
        signal: controller.signal,
      }),
    ).toEqual({ etag: null });
    expect(h.seen).toEqual([c.head, c.get, c.patch]);
  });

  test("metadata: bad input rejects instead of throwing synchronously", async () => {
    const h = harness(kind);
    let pending: Promise<unknown> | undefined;
    expect(() => {
      pending = h.client.metadata(h.url, null as never);
    }).not.toThrow();
    await expect(pending).rejects.toBeInstanceOf(TypeError);
  });

  test("setMetadata: abort during the PATCH is an abort error, not a conflict", async () => {
    const h = harness(kind);
    const c = metaCall(h);
    const controller = new AbortController();
    const reason = new Error("mid-patch");
    h.stall.add(c.patch);
    const pending = h.client.setMetadata(h.url, ops(kind), {
      ifMatch: '"m1"',
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(h.seen).toEqual([c.head, c.get, c.patch]));
    controller.abort(reason);
    await expectAborted(pending, reason);
  });

  test("setMetadata: the signal reaches every fetch of the flow", async () => {
    const h = harness(kind);
    const controller = new AbortController();
    const result = await h.client.setMetadata(h.url, ops(kind), {
      ifMatch: '"m1"',
      signal: controller.signal,
    });
    expect(result).toEqual({ etag: '"m2"' });
    expect(h.seen).toEqual([`HEAD ${h.url}`, `GET ${h.url}.meta`, `PATCH ${h.url}.meta`]);
    for (const [, init] of h.fetch.mock.calls) expect(init?.signal).toBe(controller.signal);
  });

  test("setMetadata: no signal behaves as before", async () => {
    const h = harness(kind);
    expect(await h.client.setMetadata(h.url, ops(kind), { ifMatch: '"m1"' })).toEqual({
      etag: '"m2"',
    });
    expect(h.seen).toHaveLength(3);
    for (const [, init] of h.fetch.mock.calls) expect(init?.signal).toBeUndefined();
  });

  test("setMetadata: a precondition mismatch is still reported as such with a live signal", async () => {
    const h = harness(kind);
    const controller = new AbortController();
    const error = await h.client
      .setMetadata(h.url, ops(kind), { ifMatch: '"stale"', signal: controller.signal })
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(StorageError);
    expect((error as StorageError).code).toBe("precondition-failed");
    expect(h.seen.some((key) => key.startsWith("PATCH"))).toBe(false);
  });
});

describe.each([
  ["memory (solid)", () => createMemoryStorage({ root: CSS_ROOT }), CSS_ROOT, "author"],
  [
    "memory (lws)",
    () => createMemoryStorage({ root: LWS_ROOT, protocol: "lws" }),
    LWS_ROOT,
    "related",
  ],
] as const)("%s: metadata/setMetadata honour AbortSignal", (_name, make, root, rel) => {
  const seeded = async () => {
    const client = make();
    const { url } = await client.create(root, "x", { contentType: "text/plain", name: "a.ttl" });
    const etag = (await client.metadata(url)).etag as string;
    return { client, url, etag };
  };

  test("metadata rejects an already-aborted signal", async () => {
    const { client, url } = await seeded();
    const reason = new Error("stop");
    await expectAborted(client.metadata(url, { signal: AbortSignal.abort(reason) }), reason);
  });

  test("setMetadata rejects an already-aborted signal and changes nothing", async () => {
    const { client, url, etag } = await seeded();
    const reason = new Error("stop");
    await expectAborted(
      client.setMetadata(url, [{ op: "add", rel, href: "urn:new" }], {
        ifMatch: etag,
        signal: AbortSignal.abort(reason),
      }),
      reason,
    );
    expect((await client.metadata(url)).etag).toBe(etag);
  });

  test("a queued setMetadata aborted before it runs never applies", async () => {
    const { client, url, etag } = await seeded();
    const reason = new Error("queued");
    const controller = new AbortController();
    const blocker = client.write(url, "y", { contentType: "text/plain", ifMatch: "*" });
    const pending = client.setMetadata(url, [{ op: "add", rel, href: "urn:new" }], {
      ifMatch: etag,
      signal: controller.signal,
    });
    controller.abort(reason);
    await blocker;
    await expectAborted(pending, reason);
    expect((await client.metadata(url)).etag).toBe(etag);
  });

  test("no signal behaves as before", async () => {
    const { client, url, etag } = await seeded();
    const live = new AbortController();
    expect((await client.metadata(url)).etag).toBe(etag);
    const result = await client.setMetadata(url, [{ op: "add", rel, href: "urn:new" }], {
      ifMatch: etag,
      signal: live.signal,
    });
    expect(result.etag).not.toBe(etag);
  });
});
