// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { parseRdf } from "@jeswr/fetch-rdf";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, it, vi } from "vitest";
import { renameResource, writeRaw } from "./files.js";

const root = "https://pod.example/alice/";
const webId = `${root}profile/card#me`;
const file = `${root}boardwalk.md`;
const body = readFileSync(new URL("./fixtures/solidos-description.ttl", import.meta.url), "utf8");
const metadata = `${file}.meta`;
const target = "urn:npm:solid:community-server:meta:DescriptionResource";

async function source(contentType = "text/markdown", description = body) {
  const storage = createMemoryStorage({ protocol: "solid", root });
  const ttl = contentType === "text/turtle";
  const { etag } = await storage.create(root, ttl ? body : "Waiting for the tide", {
    name: "boardwalk.md", contentType,
  });
  await storage.create(root, description, { name: "boardwalk.md.meta", contentType: "text/turtle" });
  const head = storage.head.bind(storage);
  const seen: string[] = [];
  vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
    const current = await head(url, options);
    if (url === file) return { ...current, metadataUrl: metadata };
    if (url === metadata) return { ...current, links: new Map([["type", [{ target, params: {} }]]]) };
    return current;
  });
  const fetchImpl: typeof fetch = async (_url, init) => {
    seen.push(init?.method ?? "GET");
    return init?.method === "PUT" ? new Response(null, { status: 204 })
      : new Response("Snapshot", { headers: { etag: '"v1"' } });
  };
  const options = { storage, fetchImpl, contentType, etag };
  return { storage, seen, options, fetchImpl };
}

it("does not discard a linked CSS description on a text save or a rename", async () => {
  const { storage, seen, fetchImpl, options } = await source();
  await expect(writeRaw(file, "New text", options)).rejects.toThrow(/description/);
  await expect(renameResource(file, `${root}walk.md`, fetchImpl, { storage, webId })).rejects.toThrow(/description/);
  expect(seen).toEqual([]);
});

it("keeps a CSS description by patching only changed RDF", async () => {
  const { storage, seen, options } = await source("text/turtle");
  const patch = vi.spyOn(storage, "patch");
  const revised = body.replace("Inlet name", "Lagoon");
  const result = await writeRaw(file, revised, options);
  expect(patch).toHaveBeenCalledWith(file, {
    kind: "rdf", inserts: [expect.objectContaining({ object: expect.objectContaining({ value: "Lagoon" }) })],
    deletes: [expect.objectContaining({ object: expect.objectContaining({ value: "Inlet name" }) })],
  }, { ifMatch: options.etag });
  const fresh = await storage.readRdf(file);
  expect(result.etag).toBe(fresh.etag);
  const expected = await parseRdf(revised, "text/turtle", { baseIRI: file });
  expect([...expected].every(q => fresh.dataset.has(q))).toBe(true);
  expect((await storage.readRdf(metadata)).dataset.size).toBe(7);
  expect(seen).toEqual([]);
});

it("refuses a stale text edit before touching the document", async () => {
  const { seen, options } = await source();
  await expect(writeRaw(file, "Broken", { ...options, etag: '"stale"' })).rejects.toMatchObject({ status: 412 });
  expect(seen).toEqual([]);
});

it("allows an ordinary save with only CSS file facts", async () => {
  const generated = body.replace(/dc:subject [^;]+;\s*dc:title [^;]+;\s*/, "");
  const { seen, options } = await source("text/markdown", generated);
  await writeRaw(file, "Common sandpiper", options);
  expect(seen).toEqual(["PUT"]);
});

it("does not mistake arbitrary metadata about a different subject for a file fact", async () => {
  const { seen, options } = await source("text/markdown", body.replace("boardwalk.md", "other.md"));
  await expect(writeRaw(file, "Broken", options)).rejects.toThrow(/description/);
  expect(seen).toEqual([]);
});

it("does not follow a description outside this file or move to a different folder", async () => {
  const { storage, seen, options, fetchImpl } = await source();
  const read = await storage.head(file);
  vi.mocked(storage.head).mockResolvedValueOnce({ ...read, metadataUrl: "https://elsewhere.example/file.meta" });
  await expect(writeRaw(file, "Wrong", options)).rejects.toThrow(/description/);
  expect(storage.head).toHaveBeenCalledTimes(2);
  await expect(renameResource(file, `${root}elsewhere/new.md`, fetchImpl, { storage, webId })).rejects.toThrow(/folder/);
  expect(seen).toEqual([]);
});

it("will not adopt a different writer's version as the receipt", async () => {
  const { storage, options } = await source("text/turtle");
  const current = await storage.readRdf(file);
  vi.spyOn(storage, "readRdf").mockResolvedValueOnce(await storage.readRdf(metadata))
    .mockResolvedValueOnce(current).mockResolvedValueOnce({ ...current, etag: '"different"' });
  await expect(writeRaw(file, body.replace("Inlet name", "Pool"), options)).rejects.toMatchObject({ status: 412 });
});
