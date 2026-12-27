// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// The list of documents: every one was read whole, one after another, each time it was opened.
import { beforeEach, expect, it, vi } from "vitest";
import { DOCS_LIST_PREFIX, keepListed, readListed } from "../src/apps/docs/lib/list-cache";
import { buildDocument, createDocsStore, serializeTurtle } from "../src/apps/docs/lib/model";
import type { DocumentEntry } from "../src/apps/docs/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://list.test/";
const WEBID = `${ROOT}profile#me`;
const NOW = Date.parse("2026-12-24T12:00:00Z");
const account = { webId: WEBID, storageUrl: ROOT };

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  return () => vi.useRealTimers();
});

async function fixture(count: number) {
  const text = (title: string, url: string) => serializeTurtle(buildDocument(url, { title }));
  const names = Array.from({ length: count }, (_, i) => `d${i}`);
  const pod = createDemoPod({
    root: ROOT,
    seed: [
      {
        path: "profile",
        body: `<${WEBID}> a <http://xmlns.com/foaf/0.1/Person>.`,
        contentType: "text/turtle",
      },
      ...(await Promise.all(
        names.map(async (name) => ({
          path: `docs/${name}.ttl`,
          body: await text(name, `${ROOT}docs/${name}.ttl`),
          contentType: "text/turtle",
        })),
      )),
    ],
  });
  let open = 0;
  let most = 0;
  const http = vi.fn<typeof fetch>(async (input, init) => {
    most = Math.max(most, ++open);
    await new Promise((resolve) => setTimeout(resolve));
    const response = await pod.fetch(input, init);
    open--;
    return response;
  });
  const store = createDocsStore({ podRoot: ROOT, webId: WEBID, fetchImpl: http });
  const read = () =>
    http.mock.calls.map(([url]) => String(url)).filter((url) => /docs\/d/.test(url));
  const rename = async (name: string, title: string) =>
    pod.fetch(`${ROOT}docs/${name}.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await text(title, `${ROOT}docs/${name}.ttl`),
    });
  return { store, http, read, rename, most: () => most };
}

it("keeps the identity of the document chosen from the list", async () => {
  const { store, http } = await fixture(1);
  const url = `${ROOT}docs/d0.ttl`;
  const instanceId = crypto.randomUUID();
  await http(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await serializeTurtle(buildDocument(url, { title: "Plan", instanceId })),
  });
  const entries = await store.list();
  expect(entries[0]?.instanceId).toBe(instanceId);
  keepListed(account, entries);
  expect(readListed(account)?.[0]?.instanceId).toBe(instanceId);
  const key = Object.keys(localStorage).find((name) => name.startsWith(DOCS_LIST_PREFIX)) as string;
  localStorage.setItem(key, JSON.stringify([{ ...entries[0], instanceId: [] }]));
  expect(readListed(account)).toBeUndefined();
});

it("reads several documents at once, and only those that changed the next time", async () => {
  const { store, http, read, rename, most } = await fixture(20);
  vi.setSystemTime(NOW + 60_000);
  const first = await store.list();
  expect(first).toHaveLength(20);
  expect(read()).toHaveLength(20);
  expect(most()).toBe(6);
  http.mockClear();
  await rename("d7", "Renamed");
  vi.setSystemTime(NOW + 120_000);
  const second = await store.list(first);
  expect(read()).toEqual([`${ROOT}docs/d7.ttl`]);
  expect(second.find(({ name }) => name === "d7.ttl")?.title).toBe("Renamed");
  expect(second).toHaveLength(20);
});

it("reads a document again that changed a moment ago: its file may keep its date and size", async () => {
  const { store, http, read } = await fixture(1);
  vi.setSystemTime(NOW + 5_000);
  const first = await store.list();
  expect(first[0]?.stamp).toBeUndefined();
  http.mockClear();
  await store.list(first);
  expect(read()).toHaveLength(1);
});

it("keeps the list for each account, and nothing that isn't one", () => {
  const entry: DocumentEntry = {
    url: `${ROOT}docs/a.ttl`,
    name: "a.ttl",
    title: "A",
    isContainer: false,
    legacy: false,
    readOnly: false,
    modified: undefined,
  };
  expect(readListed(account)).toBeUndefined();
  keepListed(account, [entry]);
  expect(readListed(account)).toEqual([{ ...entry, modified: undefined }]);
  expect(readListed({ ...account, webId: "https://other.test/#me" })).toBeUndefined();
  const key = Object.keys(localStorage).find((name) => name.startsWith(DOCS_LIST_PREFIX)) as string;
  localStorage.setItem(key, '[{"url":1}]');
  expect(readListed(account)).toBeUndefined();
  localStorage.setItem(key, "{");
  expect(readListed(account)).toBeUndefined();
  // Too many to keep: the pod is read each time.
  keepListed(
    account,
    Array.from({ length: 1001 }, () => entry),
  );
  expect(localStorage.getItem(key)).toBeNull();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  expect(() => keepListed(account, [entry])).not.toThrow();
});

it("refreshes earlier cached rows once to remember the version of an unnumbered document", async () => {
  const { store, read, http } = await fixture(1);
  vi.setSystemTime(NOW + 60_000);
  const entries = await store.list();
  expect(entries[0]?.etag).toMatch(/^"/);
  keepListed(account, entries);
  expect(readListed(account)?.[0]?.etag).toBe(entries[0]?.etag);
  http.mockClear();
  const previous = entries.map(({ etag: _etag, ...row }) => row);
  expect(await store.list(previous)).toEqual(entries);
  expect(read()).toHaveLength(1);
});
