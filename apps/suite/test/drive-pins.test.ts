// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom

import { Blob } from "node:buffer";
import { createRequire } from "node:module";
import { createOutbox } from "@jeswr/suite-sdk/offline";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pinItem, purgeDrivePins, savedFile, unpin } from "../src/apps/drive/state/pins";
import {
  pinScope,
  resolveShortcut,
  savedItems,
  toggleShortcut,
} from "../src/apps/drive/state/saved-items";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { clearSavedCopies } from "../src/shell/lib/settings-offline";

const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };
const root = "https://pod.example/";
const scope = { webId: "https://alice.example/#me", storageUrl: root };
const folder = `${root}drive/Work/`;
const file = `${folder}Plans/read.txt`;
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  vi.stubGlobal("Blob", Blob);
  // fake-indexeddb clones into Node's realm. Match its typed arrays when checking hydrated bodies.
  vi.stubGlobal("Uint8Array", structuredClone(new Uint8Array()).constructor);
  vi.stubGlobal("BroadcastChannel", undefined);
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});
async function fixture() {
  const pod = createDemoPod({ root, seed: [] });
  await pod.fetch(file, { method: "PUT", body: "Saved offline" });
  await pod.fetch(`${folder}.private/data`, { method: "PUT", body: "ignore" });
  return { ...scope, fetch: vi.fn(pod.fetch) };
}
it("cold opens a folder after clearing other copies, scopes pins, and preserves overlapping pins and pending writes", async () => {
  const session = await fixture();
  const outbox = createOutbox({ webId: scope.webId, idb: indexedDB });
  await outbox.ready;
  const pending = await outbox.enqueue({
    op: "write",
    url: file,
    body: "pending",
    contentType: "text/plain",
    ifMatch: '"one"',
  });
  expect(await outbox.localBody(pending.id)).toEqual(new TextEncoder().encode("pending"));
  const tree = await pinItem(session, folder);
  expect(tree.partial).toBe(false);
  expect(tree.items).toEqual([folder, `${folder}Plans/`, file]);
  expect(session.fetch.mock.calls.some(([input]) => String(input).includes(".private"))).toBe(
    false,
  );
  await pinItem(session, file);
  session.fetch.mockRejectedValue(new Error("unreachable"));
  session.fetch.mockClear();
  localStorage.setItem("suite.recent.v1.alice", "other");
  await clearSavedCopies({
    databaseFactory: indexedDB,
    storage: localStorage,
    webIds: [scope.webId],
  });
  expect(await (await savedFile(scope, file)).text()).toBe("Saved offline");
  expect(localStorage.getItem("suite.recent.v1.alice")).toBeNull();
  expect(session.fetch).not.toHaveBeenCalled();
  for (const other of [
    { ...scope, webId: "https://bob.example/#me" },
    { ...scope, storageUrl: `${root}other/` },
  ]) {
    expect(savedItems(other).pins).toEqual([]);
    await expect(savedFile(other, file)).rejects.toThrow("Not pinned");
  }
  await unpin(scope, folder);
  expect(await (await savedFile(scope, file)).text()).toBe("Saved offline");
  const before = localStorage.getItem(pinScope(scope)) as string;
  await unpin(scope, file);
  localStorage.setItem(pinScope(scope), before);
  await expect(savedFile(scope, file)).rejects.toThrow();
  session.fetch.mockRestore();
  await pinItem(await fixture(), file);
  await purgeDrivePins(scope);
  expect(savedItems(scope).pins).toEqual([]);
  localStorage.setItem(pinScope(scope), before);
  await expect(savedFile(scope, file)).rejects.toThrow();
  outbox.close();
  const reopened = createOutbox({ webId: scope.webId, idb: indexedDB });
  await reopened.ready;
  expect(reopened.pending().map((item) => item.id)).toContain(pending.id);
  expect(await reopened.localBody(pending.id)).toEqual(new TextEncoder().encode("pending"));
  reopened.close();
});
it("marks no-store, unreachable and over-depth children as partial without admitting them", async () => {
  const session = await fixture();
  const uncacheable = `${folder}private.txt`;
  const missing = `${folder}missing.txt`;
  const deep = `${folder}${"sub/".repeat(9)}hidden.txt`;
  for (const url of [uncacheable, missing, deep])
    await session.fetch(url, { method: "PUT", body: "data" });
  const base = session.fetch.getMockImplementation() as typeof fetch;
  session.fetch.mockImplementation(async (input, init) => {
    if (String(input) === missing) return new Response(null, { status: 403 });
    const response = await base(input, init);
    if (String(input) === uncacheable) response.headers.set("cache-control", "no-store");
    return response;
  });
  const result = await pinItem(session, folder);
  expect(result.partial).toBe(true);
  expect(result.items).toContain(file);
  for (const url of [missing, uncacheable, deep]) expect(result.items).not.toContain(url);
  await expect(pinItem(session, uncacheable)).rejects.toThrow();
  await expect(pinItem(session, "https://remote.example/file")).rejects.toThrow();
  expect(savedItems(scope).pins).toEqual([result]);
});
it("rejects late completions from a switched account", async () => {
  const session = await fixture();
  let active = true;
  const base = session.fetch.getMockImplementation() as typeof fetch;
  session.fetch.mockImplementation(async (...args) => {
    const response = await base(...args);
    active = false;
    return response;
  });
  await expect(pinItem({ ...session, active: () => active }, file)).rejects.toThrow();
  expect(savedItems(scope).pins).toEqual([]);
});

it("pins a readable shared file without sending account credentials and evicts it on removal", async () => {
  const url = "https://other.example/shared/plan.txt";
  const publicFetch = vi.fn<typeof fetch>(
    async () =>
      new Response("Shared plan", {
        headers: { "Content-Type": "text/plain", "WAC-Allow": 'user="read"', ETag: '"v1"' },
      }),
  );
  const session = { ...scope, fetch: vi.fn<typeof fetch>(), publicFetch };
  const pin = await pinItem(session, url);
  expect(pin.items).toEqual([url]);
  expect(savedItems(scope).pins).toEqual([pin]);
  expect(publicFetch).toHaveBeenCalledExactlyOnceWith(
    url,
    expect.objectContaining({
      method: "GET",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
    }),
  );
  expect(session.fetch).not.toHaveBeenCalled();
  publicFetch.mockRejectedValue(new Error("offline"));
  expect(await (await savedFile(scope, url)).text()).toBe("Shared plan");
  await expect(savedFile({ ...scope, webId: "https://bob.example/#me" }, url)).rejects.toThrow(
    "Not pinned",
  );
  expect(publicFetch).toHaveBeenCalledOnce();
  const previous = localStorage.getItem(pinScope(scope)) as string;
  await unpin(scope, url);
  expect(savedItems(scope).pins).toEqual([]);
  localStorage.setItem(pinScope(scope), previous);
  await expect(savedFile(scope, url)).rejects.toThrow();
});

it("keeps foreign folders, hidden paths, failed and non-cacheable reads out of pins", async () => {
  const publicFetch = vi.fn<typeof fetch>();
  const session = { ...scope, fetch: vi.fn<typeof fetch>(), publicFetch };
  const remote = "https://other.example/";
  for (const url of [
    remote,
    `${remote}folder/`,
    `${remote}.private/x`,
    `${remote}data.acl`,
    `${remote}bad%2Fname`,
    "https://localhost/data",
    "http://other.example/file",
    "https://user@other.example/data",
    `${root}settings/data`,
  ]) {
    await expect(pinItem(session, url)).rejects.toThrow();
  }
  expect(publicFetch).not.toHaveBeenCalled();
  const redirected = new Response("wrong resource");
  Object.defineProperty(redirected, "url", { value: `${remote}different` });
  publicFetch
    .mockResolvedValueOnce(redirected)
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response("private", { headers: { "Cache-Control": "no-store" } }));
  await expect(pinItem(session, `${remote}redirect`)).rejects.toThrow();
  await expect(pinItem(session, `${remote}denied`)).rejects.toThrow();
  await expect(pinItem(session, `${remote}private`)).rejects.toThrow();
  expect(publicFetch).toHaveBeenCalledTimes(3);
  expect(session.fetch).not.toHaveBeenCalled();
  expect(savedItems(scope).pins).toEqual([]);
});
it("resolves only bounded, acyclic shortcuts to visible files and folders within the pod", () => {
  toggleShortcut(scope, file);
  const [row] = savedItems(scope).shortcuts;
  expect(row?.item).toBe(file);
  const link = (id: string, item: string) => ({ id, type: "schema:ListItem" as const, item });
  const a = link("shortcut:a", "shortcut:b");
  expect(resolveShortcut(a.id, [a, link(a.item, folder)], root)).toBe(folder);
  for (const invalid of [
    a.id,
    a.item,
    "https://other.example/x",
    `${folder}.trash/data`,
    `${folder}bad%2Fname`,
  ])
    expect(resolveShortcut(a.id, [a, link(a.item, invalid)], root)).toBeUndefined();
  toggleShortcut(scope, file);
  expect(savedItems(scope).shortcuts).toEqual([]);
});
