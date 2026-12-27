// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * How many requests Drive's everyday changes may make. Every write is checked again just before it
 * is sent, which these numbers include; they are here so that a change that reads the same thing
 * over and over is noticed. Deleting one file once took over a thousand requests on a real server.
 */
import { beforeEach, expect, it } from "vitest";
import { createSolidDriveClient, type DriveClient } from "../src/apps/drive/lib/client/client";
import {
  createFolder,
  deleteForever,
  listTrash,
  moveItems,
  renameItem,
  restoreItems,
  trashItems,
  uploadFile,
} from "../src/apps/drive/lib/operations/operations";
import { rdfPod } from "./drive-rdf-pod";
import { aclBody, DRIVE, OWNER, PRIVATE, ROOT } from "./drive-wac-pod";

let pod: Awaited<ReturnType<typeof rdfPod>>;
let client: DriveClient;
const HOME = `${DRIVE}home/`;

async function spent(change: () => Promise<unknown>): Promise<number> {
  const before = pod.calls.length;
  const result = await change();
  if (result && typeof result === "object" && "failed" in result) expect(result.failed).toEqual([]);
  return pod.calls.length - before;
}
const fill = async (folder: string, count: number) => {
  for (let n = 0; n < count; n += 1)
    await pod.pod.fetch(`${folder}filler-${n}.txt`, { method: "PUT", body: "x" });
};

beforeEach(async () => {
  pod = await rdfPod();
  pod.policies.set(`${ROOT}.policy`, await aclBody(ROOT));
  client = createSolidDriveClient({ storageUrl: ROOT, fetch: pod.fetch, webId: OWNER });
  await createFolder(client, DRIVE, "home");
  for (const name of ["a.txt", "b.txt"])
    await pod.pod.fetch(`${HOME}${name}`, { method: "PUT", body: name });
});

it.each([
  "refusal",
  "cancel",
])("bounds Trash preflight across folders and drains reads on %s", async (cause) => {
  const folder = (url: string) => ({ url, name: "Team", kind: "folder" as const });
  const picked = [folder(`${HOME}one/`), folder(`${HOME}two/`)];
  const controller = new AbortController();
  let active = 0;
  let peak = 0;
  let reads = 0;
  const list = client.list;
  client.list = async (url, options) => {
    if (!picked.some((item) => url.startsWith(item.url))) return list(url, options);
    if (picked.some((item) => url === item.url))
      return Array.from({ length: 6 }, (_, i) => folder(`${url}nested-${i}/`));
    return Array.from({ length: 10 }, (_, i) => ({
      url: `${url}${i}.txt`,
      name: `${i}.txt`,
      kind: "file" as const,
    }));
  };
  client.stat = async (url) => {
    reads++;
    active++;
    peak = Math.max(peak, active);
    try {
      if (reads === 1) {
        await Promise.resolve();
        if (cause === "refusal") throw new Error("Read refused");
        controller.abort();
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { url, name: "File", kind: "file", etag: '"1"', verifyHeaders: () => undefined };
    } finally {
      active--;
    }
  };
  const outcome = await trashItems(client, DRIVE, picked, {
    webId: OWNER,
    signal: controller.signal,
  });
  expect(outcome.failed).toHaveLength(2);
  expect(outcome.done).toEqual([]);
  expect(peak).toBeGreaterThan(0);
  expect(peak).toBeLessThanOrEqual(8);
  expect(active).toBe(0);
  expect(reads).toBeLessThanOrEqual(8);
  expect(pod.calls.some(({ method }) => method === "DELETE")).toBe(false);
});

it("everyday changes stay within their request budgets", async () => {
  const used: Record<string, number> = {};
  const stat = (name: string) => client.stat(`${HOME}${name}`);
  used.folder = await spent(() => createFolder(client, HOME, "New"));
  used.upload = await spent(() =>
    uploadFile(client, HOME, new Blob(["hello"], { type: "text/plain" }), "c.txt", "fail"),
  );
  used.rename = await spent(async () => renameItem(client, await stat("a.txt"), "d.txt"));
  used.move = await spent(async () => moveItems(client, [await stat("d.txt")], `${HOME}New/`));
  used.trash = await spent(async () =>
    trashItems(client, DRIVE, [await stat("b.txt")], { webId: OWNER }),
  );
  const entries = await listTrash(client, DRIVE);
  used.restore = await spent(() => restoreItems(client, DRIVE, entries));
  await trashItems(client, DRIVE, [await stat("b.txt")], { webId: OWNER });
  const again = await listTrash(client, DRIVE);
  used.forever = await spent(() => deleteForever(client, DRIVE, again));
  // About a tenth above what each takes now. On a Community Solid Server, renaming a file took
  // 244 requests and deleting one 681 before the steps of a change shared what they read.
  const budget: Record<string, number> = {
    folder: 50,
    upload: 80,
    rename: 140,
    move: 160,
    trash: 435,
    restore: 240,
    forever: 80,
  };
  for (const [change, requests] of Object.entries(used))
    expect(requests, `${change} made ${requests} requests`).toBeLessThanOrEqual(
      budget[change] as number,
    );
});

it("deleting a file reads each other item of the pod once, not once for every step", async () => {
  // Every step of a deletion used to walk the whole pod again: five times for one file.
  const trash = async (name: string) =>
    spent(async () =>
      trashItems(client, DRIVE, [await client.stat(`${HOME}${name}`)], { webId: OWNER }),
    );
  await fill(HOME, 2);
  // The first deletion also makes the trash.
  await trash("a.txt");
  const few = await trash("filler-0.txt");
  await fill(PRIVATE, 40);
  const many = await trash("filler-1.txt");
  expect(many - few).toBeGreaterThan(0);
  // The walk itself, and the trash entry the deletion in between left behind.
  expect(many - few).toBeLessThanOrEqual(40 + 6);
});

it("deleting a file records it twice: before it goes, and once it has gone", async () => {
  // A third time noted that a file on its own has no folders whose sharing must be kept.
  const index = `${DRIVE}.trash/index.ttl`;
  const writes = async (url: string) => {
    const before = pod.calls.length;
    await trashItems(client, DRIVE, [await client.stat(url)], { webId: OWNER });
    return pod.calls.slice(before).filter((call) => call.url === index && call.method === "PUT")
      .length;
  };
  // The first one makes the list itself.
  await writes(`${HOME}a.txt`);
  expect(await writes(`${HOME}b.txt`)).toBe(2);
  // A folder's own sharing is noted, to be found again when something is restored into it.
  pod.policies.set(`${HOME}.policy`, await aclBody(HOME));
  expect(await writes(HOME)).toBe(3);
});

it("a read that failed is not used again by the next check", async () => {
  // An answer kept from a moment without a connection would have made every later check fail too.
  const url = `${HOME}a.txt`;
  let failures = 1;
  pod.intercept(async (target, init) =>
    target === `${HOME}.policy` && (init?.method ?? "GET") === "GET" && failures-- > 0
      ? new Response(null, { status: 503 })
      : undefined,
  );
  const item = await client.stat(url);
  await renameItem(client, item, "again.txt").catch(() => undefined);
  await renameItem(client, item, "again.txt").catch(() => undefined);
  expect(pod.pod.has(`${HOME}again.txt`)).toBe(true);
});
