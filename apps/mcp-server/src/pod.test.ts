// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { removePrivateCopy, writeWithWac } from "@jeswr/pkg-memory";
import { createFetchPodPort } from "@jeswr/solid-mcp";
import { expect, it, vi } from "vitest";
import { withCssCompatibility } from "./pod.js";

it("recovers CSS binary write validators only after byte-exact authenticated readback", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(
      new Response("bytes", {
        headers: { "content-type": "application/octet-stream", etag: '"strong"' },
      }),
    );
  const response = await withCssCompatibility(fetcher)("https://pod.example/private/lock", {
    method: "PUT",
    headers: { "content-type": "application/octet-stream", "if-none-match": "*" },
    body: "bytes",
  });
  expect(response.headers.get("etag")).toBe('"strong"');
  const written = fetcher.mock.calls[0]?.[0];
  if (!(written instanceof Request)) throw new Error("Expected snapshot request");
  expect(written.headers.get("if-none-match")).toBe("*");
  expect(fetcher.mock.calls[1]).toEqual([
    "https://pod.example/private/lock",
    { method: "GET", redirect: "manual", cache: "no-store", signal: expect.any(AbortSignal) },
  ]);
});
it.each([
  { body: "changed", contentType: "application/octet-stream", etag: '"strong"', status: 200 },
  { body: "bytes", contentType: "application/octet-stream", etag: 'W/"weak"', status: 200 },
  { body: "bytes", contentType: "text/turtle", etag: '"strong"', status: 200 },
  { body: "bytes", contentType: "application/octet-stream", etag: '"strong"', status: 403 },
])("refuses unverifiable binary validators: %j", async (read) => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(
      new Response(read.body, {
        status: read.status,
        headers: { "content-type": read.contentType, etag: read.etag },
      }),
    );
  await expect(
    withCssCompatibility(fetcher)("https://pod.example/lock", {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: "bytes",
    }),
  ).rejects.toThrow();
});
it("preserves native validators and RDF writes without readback", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(null, { status: 201, headers: { etag: '"native"' } }));
  expect(
    (
      await withCssCompatibility(fetcher)("https://pod.example/r", {
        method: "PUT",
        body: "bytes",
      })
    ).headers.get("etag"),
  ).toBe('"native"');
  expect(fetcher).toHaveBeenCalledOnce();
});

const LOCK = "https://pod.example/private/pkg/mcp/.write-lock";
const storeMarker = (fetch: typeof globalThis.fetch, signal?: AbortSignal) =>
  withCssCompatibility(fetch)(LOCK, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream", "if-none-match": "*" },
    body: "bytes",
    signal,
  });
const binaryHeaders = { "content-type": "application/octet-stream", etag: '"observed"' };

const FACT = "https://pod.example/private/pkg/mcp/0765e993-aa27-41d0-a23c-79d5efddae01.trig";

it("never deletes a later copy of the same private fact on a failed privacy check", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  let present = false;
  const methods: string[] = [];
  const fetch = withCssCompatibility(async (input, init) => {
    const request = new Request(input, init);
    methods.push(request.method);
    if (request.method === "PUT") {
      // The pod omits PUT validators. A sync restores identical bytes as a new version.
      present = true;
      return new Response(null, { status: 201 });
    }
    if (request.method === "DELETE") {
      expect(request.headers.get("if-match")).toBe('"observed"');
      present = false;
      return new Response(null, { status: 204 });
    }
    return present
      ? new Response(bytes, { headers: binaryHeaders })
      : new Response(null, { status: 404 });
  });
  const pod = createFetchPodPort({ fetch, podRoot: "https://pod.example/", readOnly: false });
  await expect(
    writeWithWac(
      () => pod.write(FACT, bytes, "application/octet-stream", { ifNoneMatch: "*" }),
      async () => {
        throw new Error("Access changed");
      },
      (etag) => removePrivateCopy(pod, FACT, etag),
    ),
  ).rejects.toMatchObject({ removed: false });
  expect(methods).toEqual(["PUT"]);
  expect(present).toBe(true);
});

it("leaves binary fact verification to the store on a pod with no strong validator", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(
      new Response("bytes", { headers: { "content-type": "application/octet-stream" } }),
    );
  const response = await withCssCompatibility(fetcher)(FACT, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream", "if-match": '"original"' },
    body: "bytes",
  });
  expect(response.status).toBe(204);
  expect(response.headers.has("etag")).toBe(false);
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each([
  "alias",
  "redirected",
  "partial",
  "queued",
  "invalid tag",
])("refuses an unverified binary readback (%s)", async (kind) => {
  const read = new Response("bytes", {
    headers: binaryHeaders,
    status: kind === "partial" ? 206 : kind === "queued" ? 202 : 200,
  });
  if (kind === "alias") Object.defineProperty(read, "url", { value: `${LOCK}.other` });
  if (kind === "redirected") Object.defineProperty(read, "redirected", { value: true });
  if (kind === "invalid tag") read.headers.set("etag", '"two words"');
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(read);
  await expect(storeMarker(fetch)).rejects.toThrow();
  expect(read.bodyUsed).toBe(true);
});

it("stops a stalled readback when a memory operation expires", async () => {
  const stop = new AbortController();
  const cancel = vi.fn();
  let readSignal: AbortSignal | null | undefined;
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockImplementationOnce(async (_input, init) => {
      readSignal = init?.signal;
      return new Response(new ReadableStream({ cancel }), { headers: binaryHeaders });
    });
  const result = storeMarker(fetch, stop.signal);
  const rejected = expect(result).rejects.toThrow("deadline");
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  stop.abort(new Error("deadline"));
  expect(readSignal?.aborted).toBe(true);
  await rejected;
  expect(cancel).toHaveBeenCalledOnce();
});

it("cancels an overlong read after the first excess byte", async () => {
  const cancel = vi.fn();
  const read = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("bytes!"));
      },
      cancel,
    }),
    { headers: binaryHeaders },
  );
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(read);
  const rejected = expect(storeMarker(fetch)).rejects.toThrow("changed before verification");
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  await rejected;
});

it("does not turn a queued PUT into a binary receipt", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 202 }));
  expect((await storeMarker(fetch)).status).toBe(202);
  expect(fetch).toHaveBeenCalledOnce();
});

it("gives create-only memory mutexes unique owners and refuses a replacement lock", async () => {
  let stored = new Uint8Array();
  let replace = false;
  const markers: Uint8Array[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "PUT") {
      stored = new Uint8Array(await request.arrayBuffer());
      markers.push(stored);
      return new Response(null, { status: 201 });
    }
    return new Response(Buffer.from(replace ? new Uint8Array(32) : stored), {
      headers: { "content-type": "application/octet-stream", etag: '"version"' },
    });
  };
  const run = () =>
    withCssCompatibility(fetcher)("https://pod.example/private/pkg/mcp/.write-lock", {
      method: "PUT",
      headers: { "content-type": "application/octet-stream", "if-none-match": "*" },
      body: "",
    });
  expect((await run()).headers.get("etag")).toBe('"version"');
  replace = true;
  await expect(run()).rejects.toThrow("changed before verification");
  expect(markers[0]).toHaveLength(32);
  expect(markers[0]).not.toEqual(markers[1]);
});

it.each([
  ["<https://pod.example/container/> a <http://www.w3.org/ns/ldp#BasicContainer>.", 412],
  ["<https://other.example/container/> a <http://www.w3.org/ns/ldp#BasicContainer>.", 409],
  ["<https://pod.example/container/> a <https://example.org/Document>.", 409],
  ["not valid Turtle", 409],
])("normalizes only a verified create-only container conflict: %s", async (body, expected) => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("conflict", { status: 409 }))
    .mockResolvedValueOnce(new Response(body, { headers: { "content-type": "text/turtle" } }));
  const response = await withCssCompatibility(fetcher)("https://pod.example/container/", {
    method: "PUT",
    headers: { "if-none-match": "*", "content-type": "text/turtle" },
    body: "",
  });
  expect(response.status).toBe(expected);
});
