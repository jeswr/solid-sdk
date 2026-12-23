// AUTHORED-BY Claude Opus 5.6

import type { LinkTarget, StorageClient } from "@jeswr/storage-client";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, test, vi } from "vitest";
import { checkOwnerOnly, checkOwnerOnlyAuto, createOwnerOnlySweep } from "./index.js";

const ROOT = "https://pod.example/alice/";
const FOLDER = `${ROOT}private/`;
const OWNER = "https://alice.example/#me";
const ACL = "http://www.w3.org/ns/auth/acl#";

function rule(resource: string, agent: string) {
  return `[] a <${ACL}Authorization>; <${ACL}accessTo> <${resource}>; <${ACL}default> <${resource}>;
    <${ACL}agent> <${agent}>; <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control>.`;
}

/** WAC storage where only FOLDER, and any item in `own`, has its own ACL. */
async function fixture(own: Record<string, string> = {}) {
  const memory = createMemoryStorage({ root: ROOT });
  const acls = new Map<string, string>();
  const grant = async (resource: string, agent: string) => {
    const name = `acl-${acls.size}.ttl`;
    await memory.create(ROOT, rule(resource, agent), { name, contentType: "text/turtle" });
    acls.set(resource, `${ROOT}${name}`);
  };
  for (const [resource, agent] of Object.entries({ [FOLDER]: OWNER, ...own }))
    await grant(resource, agent);
  const base = await memory.head(ROOT);
  const head = vi.fn(async (url: string) => {
    if ([...acls.values()].includes(url) || url.endsWith(".missing")) return memory.head(url);
    const links = new Map<string, LinkTarget[]>([
      ["acl", [{ target: acls.get(url) ?? `${url}.missing`, params: {} }]],
    ]);
    const kind = url.endsWith("/") ? ("container" as const) : ("resource" as const);
    return { ...base, url, kind, links };
  });
  const storage: StorageClient = {
    ...memory,
    features: {
      ...memory.features,
      accessControl: { state: "available", detail: { model: "wac" }, evidence: "fixture" },
    },
    head,
    read: vi.fn(memory.read),
  };
  return { storage, head, grant };
}
const items = ["a", "b", "c"].map((name) => `${FOLDER}${name}.ttl`);

test("a sweep reads the shared folder policy once and gives the same verdicts", async () => {
  const shared = `${FOLDER}b.ttl`;
  const { storage, head } = await fixture({ [shared]: "https://bob.example/#me" });
  const alone = await Promise.all(
    items.map((url) => checkOwnerOnly({ storage, url, ownerWebId: OWNER })),
  );
  head.mockClear();
  const sweep = createOwnerOnlySweep();
  const together = [];
  for (const url of items)
    together.push(await checkOwnerOnly({ storage, url, ownerWebId: OWNER, sweep }));
  expect(together).toEqual(alone);
  expect(together.map((result) => result.private)).toEqual([true, false, true]);
  expect(head.mock.calls.filter(([url]) => url === FOLDER)).toHaveLength(1);
  // Each item is still examined itself: its own HEAD and its own access document.
  for (const url of items) expect(head.mock.calls.filter(([seen]) => seen === url)).toHaveLength(1);
  // Three policy reads when checked one by one, two (folder, own document) in the sweep.
  expect(storage.read).toHaveBeenCalledTimes(3 + 2);
});

test("a sweep shares what detection reads too, and gives the same verdicts", async () => {
  const exposed = `${FOLDER}b.ttl`;
  const { storage, head } = await fixture({ [exposed]: "https://bob.example/#me" });
  const alone = await Promise.all(
    items.map((url) => checkOwnerOnlyAuto({ storage, url, ownerWebId: OWNER })),
  );
  head.mockClear();
  vi.mocked(storage.read).mockClear();
  const sweep = createOwnerOnlySweep();
  const together = await Promise.all(
    items.map((url) => checkOwnerOnlyAuto({ storage, url, ownerWebId: OWNER, sweep })),
  );
  expect(together).toEqual(alone);
  expect(together.map((result) => result.private)).toEqual([true, false, true]);
  // Nothing twice: detection and the walk of every item share one HEAD and one read each.
  const heads = head.mock.calls.map(([url]) => url);
  expect(new Set(heads).size).toBe(heads.length);
  expect(storage.read).toHaveBeenCalledTimes(2);
});

test("checks waiting for the same failed read are all refused, never private", async () => {
  const { storage, head } = await fixture();
  const sweep = createOwnerOnlySweep();
  const answer = head.getMockImplementation() as typeof head;
  head.mockImplementation(async (url: string) => {
    if (url === FOLDER) throw new StorageError("network", { url, method: "HEAD" });
    return answer(url);
  });
  const all = () =>
    Promise.all(items.map((url) => checkOwnerOnlyAuto({ storage, url, ownerWebId: OWNER, sweep })));
  expect((await all()).map((result) => result.private)).toEqual([false, false, false]);
  head.mockImplementation(answer);
  expect((await all()).map((result) => result.private)).toEqual([true, true, true]);
});

test("a check without the sweep sees a policy that changed after it", async () => {
  const { storage, grant } = await fixture();
  const url = items[0] as string;
  const sweep = createOwnerOnlySweep();
  const check = (shared?: typeof sweep) =>
    checkOwnerOnlyAuto({ storage, url, ownerWebId: OWNER, sweep: shared });
  expect((await check(sweep)).private).toBe(true);
  await grant(url, "https://bob.example/#me");
  expect((await check()).private).toBe(false);
});

test("a failed read refuses that check and is asked again by the next one", async () => {
  const { storage, head } = await fixture();
  const sweep = createOwnerOnlySweep();
  head.mockRejectedValueOnce(
    new StorageError("network", { url: items[0] as string, method: "HEAD" }),
  );
  const check = () =>
    checkOwnerOnly({ storage, url: items[0] as string, ownerWebId: OWNER, sweep });
  expect((await check()).private).toBe(false);
  expect((await check()).private).toBe(true);
});

/** How many requests in a row, each waiting for the one before, `run` needs. */
async function rounds(storage: StorageClient, head: ReturnType<typeof vi.fn>, run: () => unknown) {
  let last = 0;
  const turn = async () => {
    const mine = last + 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    last = Math.max(last, mine);
  };
  const answer = head.getMockImplementation() as (url: string) => Promise<unknown>;
  head.mockImplementation(async (url: string) => {
    await turn();
    return answer(url);
  });
  const read = vi.mocked(storage.read).getMockImplementation() as typeof storage.read;
  vi.mocked(storage.read).mockImplementation(async (...args) => {
    await turn();
    return read(...args);
  });
  await run();
  return last;
}

test("a deep folder is judged in as few rounds as a shallow one, reading everything afresh", async () => {
  // The first visit to an app checks folders four levels down before each write. Asking for one
  // folder at a time, twice over, took 20 requests in a row here and seconds on a real server.
  const deep = `${FOLDER}a/b/c/item.ttl`;
  const { storage, head } = await fixture();
  const result = { private: false };
  const chain = await rounds(storage, head, async () => {
    result.private = (await checkOwnerOnlyAuto({ storage, url: deep, ownerWebId: OWNER })).private;
  });
  expect(result.private).toBe(true);
  // Detection: item, its document, the folders, their documents, the policy. Then the judgement:
  // all of those headers, their documents, the policy.
  expect(chain).toBeLessThanOrEqual(8);
  // Judging asks again for everything it rests on, and reads only the policy that decides.
  for (const url of [deep, `${FOLDER}a/`, FOLDER])
    expect(head.mock.calls.filter(([seen]) => seen === url)).toHaveLength(2);
  expect(storage.read).toHaveBeenCalledTimes(2);
});

test("a folder above that cannot be reached does not matter below the policy that decides", async () => {
  const { storage, head } = await fixture();
  const answer = head.getMockImplementation() as typeof head;
  head.mockImplementation(async (url: string) => {
    if (url === ROOT) throw new StorageError("network", { url, method: "HEAD" });
    return answer(url);
  });
  const url = `${FOLDER}a/item.ttl`;
  expect((await checkOwnerOnlyAuto({ storage, url, ownerWebId: OWNER })).private).toBe(true);
});

test("a folder that cannot be reached before a policy decides refuses", async () => {
  const { storage, head } = await fixture();
  const answer = head.getMockImplementation() as typeof head;
  head.mockImplementation(async (url: string) => {
    if (url === `${FOLDER}a/`) throw new StorageError("network", { url, method: "HEAD" });
    return answer(url);
  });
  const url = `${FOLDER}a/item.ttl`;
  expect((await checkOwnerOnlyAuto({ storage, url, ownerWebId: OWNER })).private).toBe(false);
  expect((await checkOwnerOnly({ storage, url, ownerWebId: OWNER })).private).toBe(false);
});
