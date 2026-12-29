// AUTHORED-BY Claude Fable 5.2
/**
 * The exported test doubles (`./testing`) are relied on by every adapter suite and by
 * consumers, so their HTTP semantics (validators, preconditions, error statuses) are pinned.
 */
import { describe, expect, it } from "vitest";
import { IntegrationSyncError } from "./errors.js";
import {
  createMemoryPod,
  createStorageMemoryPod,
  expectCleanTurtle,
  fixtureFetch,
  TEST_POD_ROOT,
} from "./testing.js";

const doc = `${TEST_POD_ROOT}notes/a.ttl`;
const turtle = "<#a> <https://schema.org/name> 'A' .";

describe("createMemoryPod", () => {
  it("accepts string, URL and Request inputs and ignores fragments", async () => {
    const pod = createMemoryPod();
    expect((await pod.fetch(`${doc}#a`, { method: "PUT", body: turtle })).status).toBe(201);
    expect(await (await pod.fetch(new URL(doc))).text()).toBe(turtle);
    expect(await (await pod.fetch(new Request(doc))).text()).toBe(turtle);
    expect(pod.get(`${doc}#a`)).toBe(turtle);
  });

  it("lists the storage root and stores an empty document for a PUT without a body", async () => {
    const pod = createMemoryPod();
    expect((await pod.fetch(doc, { method: "PUT" })).status).toBe(201);
    expect(pod.get(doc)).toBe("");
    const listing = await pod.fetch(TEST_POD_ROOT);
    expect(listing.headers.get("link")).toContain("pim/space#Storage");
    expect(await listing.text()).toContain(`<${TEST_POD_ROOT}notes/>`);
    expect((await pod.fetch(TEST_POD_ROOT, { method: "HEAD" })).body).toBeNull();
  });

  it("enforces If-Match on DELETE and rejects unsupported methods", async () => {
    const pod = createMemoryPod();
    await pod.fetch(doc, { method: "PUT", body: turtle });
    const stale = await pod.fetch(doc, { method: "DELETE", headers: { "if-match": '"v9"' } });
    expect(stale.status).toBe(412);
    expect(pod.get(doc)).toBe(turtle);
    expect((await pod.fetch(doc, { method: "POST", body: "x" })).status).toBe(405);
    const fresh = await pod.fetch(doc, { method: "DELETE", headers: { "if-match": '"v1"' } });
    expect(fresh.status).toBe(204);
    expect(pod.get(doc)).toBeUndefined();
  });

  it("flags a leaked undefined literal and treats a missing document as empty", async () => {
    const pod = createMemoryPod();
    expect(expectCleanTurtle(pod, doc).size).toBe(0);
    await pod.fetch(doc, { method: "PUT", body: '<#a> <https://schema.org/name> "undefined" .' });
    expect(() => expectCleanTurtle(pod, doc)).toThrow("contains a literal undefined/null");
  });
});

describe("createStorageMemoryPod HTTP shim", () => {
  it("creates, reads, replaces and deletes with strong validators", async () => {
    const pod = await createStorageMemoryPod();
    const created = await pod.fetch(doc, {
      method: "PUT",
      body: turtle,
      headers: { "content-type": "text/turtle" },
    });
    expect(created.status).toBe(201);
    const etag = created.headers.get("etag") as string;
    const head = await pod.fetch(doc, { method: "HEAD" });
    expect(head.body).toBeNull();
    expect(head.headers.get("etag")).toBe(etag);
    // An unconditional PUT of an existing resource replaces it under its current validator.
    const replaced = await pod.fetch(doc, {
      method: "PUT",
      body: "<#b> <https://schema.org/name> 'B' .",
      headers: { "content-type": "text/turtle" },
    });
    expect(replaced.status).toBe(205);
    expect(pod.get(doc)).toContain("'B'");
    const stale = await pod.fetch(doc, { method: "DELETE", headers: { "if-match": etag } });
    expect(stale.status).toBe(412);
    expect((await pod.fetch(doc, { method: "DELETE" })).status).toBe(205);
    expect(pod.get(doc)).toBeUndefined();
    expect((await pod.fetch(doc)).status).toBe(404);
  });

  it("stores header-less bytes as Turtle and maps a create conflict to 412", async () => {
    const pod = await createStorageMemoryPod();
    const body = new TextEncoder().encode(turtle);
    expect((await pod.fetch(doc, { method: "PUT", body })).status).toBe(201);
    expect(pod.contentType(doc)).toBe("text/turtle");
    const again = await pod.fetch(doc, {
      method: "PUT",
      body,
      headers: { "if-none-match": "*" },
    });
    expect(again.status).toBe(412);
    expect((await pod.fetch(doc, { method: "POST", body: "x" })).status).toBe(405);
  });

  it("keeps no content snapshot for a created container", async () => {
    const pod = await createStorageMemoryPod();
    const created = await pod.storage?.create(TEST_POD_ROOT, "", {
      kind: "container",
      exactUrl: `${TEST_POD_ROOT}notes/`,
    });
    expect(created?.url).toBe(`${TEST_POD_ROOT}notes/`);
    expect(pod.putCount).toBe(1);
    expect(pod.urls()).not.toContain(created?.url);
    expect(pod.get(`${TEST_POD_ROOT}notes/`)).toBeUndefined();
  });

  it("propagates failures that are not HTTP answers", async () => {
    const pod = await createStorageMemoryPod();
    await expect(
      pod.fetch("https://elsewhere.test/a.ttl", { method: "PUT", body: turtle }),
    ).rejects.toThrow();
    expect(pod.urls().some((url) => url.startsWith("https://elsewhere.test/"))).toBe(false);
  });
});

describe("fixtureFetch", () => {
  const routes = [{ url: "https://api.test/items", json: { ok: true } }];

  it("answers string, URL and Request inputs and refuses unrecorded calls", async () => {
    const api = fixtureFetch("toy", routes);
    for (const input of [routes[0]?.url as string, new URL(routes[0]?.url as string)])
      expect(await (await api(input)).json()).toEqual({ ok: true });
    expect(await (await api(new Request(routes[0]?.url as string))).json()).toEqual({ ok: true });
    await expect(api(new Request(routes[0]?.url as string, { method: "POST" }))).rejects.toThrow(
      IntegrationSyncError,
    );
  });
});
