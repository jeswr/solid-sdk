// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { listFolder, renameResource } from "./files.js";
import { chooseViewer } from "./viewers.js";

const folder = "https://pod.example/alice/Lake%20trips%20%E2%80%93%20%C3%A9t%C3%A9/";
const file = `${folder}Field%20notes%20%E2%80%93%20%C3%A9t%C3%A9.md`;
const renamed = `${folder}waders.md`;
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.ttl`, import.meta.url), "utf8");

it("reads the name, type and size of a file made in SolidOS on CSS 7", async () => {
  const items = await listFolder(folder, async () => new Response(fixture("solidos-folder"), {
    headers: { "content-type": "text/turtle" },
  }));
  expect(items.map(item => chooseViewer(item.mimeType, item.url).kind)).toEqual([
    "audio", "image", "text", "image", "video",
  ]);
  const item = items.find(row => row.url === file)!;
  expect(item).toMatchObject({ name: "Field notes – été.md", url: file, size: 34, mimeType: "text/markdown" });
  expect(chooseViewer(item.mimeType, item.url).kind).toBe("text");
});

it("only removes the version that was copied when renaming", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push(method);
    if (method === "GET") return new Response("An avocet", { headers: { etag: '"v1"', "content-type": "text/markdown" } });
    if (method === "DELETE") {
      expect(url).toBe(file);
      return new Response(null, { status: new Headers(init?.headers).get("if-match") === '"v1"' ? 412 : 204 });
    }
    return new Response(null, { status: 201 });
  };
  await expect(renameResource(file, renamed, fetchImpl)).rejects.toMatchObject({ status: 412 });
  expect(calls).toEqual(["GET", "PUT", "DELETE"]);
});

it("refuses to delete a source without a strong validator", async () => {
  const methods: string[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    methods.push(init?.method ?? "GET");
    return new Response("A second writer", { headers: { etag: 'W/"weak"' } });
  };
  await expect(renameResource(file, renamed, fetchImpl)).rejects.toThrow();
  expect(methods).toEqual(["GET"]);
});

it.each(["image/svg+xml", "text/html"])("keeps %s download-only, even on a .md path", async type => {
  const items = await listFolder(folder, async () => new Response(
    fixture("solidos-folder").replace("text/markdown", type),
    { headers: { "content-type": "text/turtle" } },
  ));
  const item = items.find(row => row.url === file)!;
  expect(item.mimeType).toBe(type);
  expect(chooseViewer(item.mimeType, item.url)).toEqual({ kind: "generic", mediaType: type, embeddable: false });
});

it("leaves a named source alone when someone has created the destination", async () => {
  const methods: string[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    methods.push(init?.method ?? "GET");
    if (init?.method === "PUT") return new Response(null, { status: 412 });
    return new Response("Original", { headers: { etag: '"v1"' } });
  };
  await expect(renameResource(file, renamed, fetchImpl)).rejects.toMatchObject({ status: 412 });
  expect(methods).toEqual(["GET", "PUT"]);
});
