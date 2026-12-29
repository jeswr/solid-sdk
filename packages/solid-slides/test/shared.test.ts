// AUTHORED-BY Claude Opus 5.6
import type { TypeIndex } from "@jeswr/pod-type-index";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, it, vi } from "vitest";
import { newDeck } from "../src/deck.js";
import { serializeDeck } from "../src/model.js";
import { createDeckRepository, DeckConflictError, openDeckRepository } from "../src/repository.js";

const mine = "https://pod.example/bob/";
const theirs = "https://pod.example/alice/slides/";
const index = { register: async () => undefined } as unknown as TypeIndex;
const opened = vi.hoisted(() => ({ storage: undefined as unknown }));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: async () => ({ storage: opened.storage }),
}));

/** A server holding Alice's one presentation, answering with the given access. */
async function alice(allow?: string, patched?: number) {
  const url = `${theirs}plan.ttl`;
  let body = await serializeDeck(url, newDeck("Plan", new Date(0)));
  let version = 1;
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const headers = {
      "content-type": "text/turtle",
      etag: `"${version}"`,
      link: '<http://www.w3.org/ns/ldp#Resource>; rel="type"',
      ...(allow ? { "wac-allow": allow } : {}),
      ...(patched ? { "accept-patch": "text/n3" } : {}),
    };
    if (request.url !== url) return new Response(null, { status: 404 });
    if (request.method === "PUT") {
      if (request.headers.get("if-match") !== `"${version}"`)
        return new Response(null, { status: 412 });
      body = await request.text();
      version++;
      return new Response(null, { status: 205, headers: { etag: `"${version}"` } });
    }
    if (request.method === "PATCH") return new Response(null, { status: patched });
    if (request.method === "DELETE") return new Response(null, { status: 205 });
    return new Response(request.method === "HEAD" ? null : body, { headers });
  }) as unknown as typeof globalThis.fetch;
  opened.storage = createMemoryStorage({ root: mine });
  const repo = await openDeckRepository({
    fetch: vi.fn(),
    storageUrl: mine,
    profile: `${mine}profile/card#me`,
    sharedFetch: fetch,
  });
  return { repo, url, fetch };
}

it("opens and saves a presentation in another person's storage, keeping conflict protection", async () => {
  const { repo, url } = await alice('user="read write", public="read"');
  expect(repo.isOwn(url)).toBe(false);
  expect(repo.isOwn(`${mine}slides/a.ttl`)).toBe(true);
  const first = await repo.read(url);
  expect(first).toMatchObject({ canWrite: true, deck: { name: "Plan" } });
  const saved = await repo.save(first, { ...first.deck, name: "Bob's plan" });
  expect(saved).toMatchObject({ canWrite: true, etag: '"2"' });
  await expect(repo.save(first, { ...first.deck, name: "Old" })).rejects.toBeInstanceOf(
    DeckConflictError,
  );
  await repo.remove(saved);
});
it("says when a presentation can only be read, and nothing when the server doesn't say", async () => {
  const viewer = await alice('user="read"');
  expect((await viewer.repo.read(viewer.url)).canWrite).toBe(false);
  const silent = await alice();
  expect(await silent.repo.read(silent.url)).not.toHaveProperty("canWrite");
});
it("asks a server that doesn't say whether the reader may change it", async () => {
  const viewer = await alice(undefined, 403);
  expect((await viewer.repo.read(viewer.url)).canWrite).toBe(false);
  const editor = await alice(undefined, 409);
  expect((await editor.repo.read(editor.url)).canWrite).toBe(true);
});
it("says nothing of a file anyone may read, whose answer isn't about the reader's account", async () => {
  const anyone = await alice('user="read", public="read"');
  expect(await anyone.repo.read(anyone.url)).not.toHaveProperty("canWrite");
  const wiki = await alice('user="read write",public="read write"');
  expect((await wiki.repo.read(wiki.url)).canWrite).toBe(true);
  const broken = await alice("user=read");
  expect(await broken.repo.read(broken.url)).not.toHaveProperty("canWrite");
});
it("refuses addresses that are not one plain file, or any when sharing isn't set up", async () => {
  const { repo, url, fetch } = await alice();
  for (const address of [
    "ftp://pod.example/a.ttl",
    "https://user:pw@other.example/a.ttl",
    `${url}?x=1`,
    `${url}#x`,
  ])
    await expect(repo.read(address)).rejects.toThrow("can't be opened");
  expect(fetch).not.toHaveBeenCalled();
  const own = createDeckRepository(createMemoryStorage({ root: mine }), { profile: mine, index });
  await expect(own.read(url)).rejects.toThrow("can't be opened");
});
it("tries again after a client for another storage could not be made", async () => {
  const shared = vi
    .fn()
    .mockRejectedValueOnce(new Error("chunk"))
    .mockResolvedValue(createMemoryStorage({ root: theirs }));
  const repo = createDeckRepository(createMemoryStorage({ root: mine }), {
    profile: mine,
    index,
    shared,
  });
  await expect(repo.read(`${theirs}a.ttl`)).rejects.toThrow("chunk");
  await expect(repo.read(`${theirs}a.ttl`)).rejects.toThrow("not-found");
  await expect(repo.read(`${theirs}b.ttl`)).rejects.toThrow("not-found");
  expect(shared).toHaveBeenCalledTimes(2);
});
