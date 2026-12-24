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
    trash: 490,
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

/** The same pod on a server that names access documents after their items, as real servers do. */
function named(suffix = ".acl", except?: string): typeof globalThis.fetch {
  return async (input, init) => {
    const url = String(input);
    const response = await pod.fetch(
      url.endsWith(suffix) ? `${url.slice(0, -suffix.length)}.policy` : input,
      init,
    );
    const link = response.headers.get("link");
    if (!link || url === except) return response;
    const headers = new Headers(response.headers);
    headers.set("link", link.replace(".policy>", `${suffix}>`));
    return new Response(response.body, { status: response.status, headers });
  };
}

it("where names tell access documents apart, a change costs the same in a large pod", async () => {
  client = createSolidDriveClient({ storageUrl: ROOT, fetch: named(), webId: OWNER });
  const trash = async (name: string) =>
    spent(async () =>
      trashItems(client, DRIVE, [await client.stat(`${HOME}${name}`)], { webId: OWNER }),
    );
  await fill(HOME, 3);
  await trash("filler-0.txt");
  const few = await trash("filler-1.txt");
  await fill(PRIVATE, 200);
  const many = await trash("filler-2.txt");
  // The trash entry that the deletion in between left behind.
  expect(many - few).toBeLessThanOrEqual(6);
  const names = () => pod.calls.filter(({ url }) => url.startsWith(`${PRIVATE}filler-`));
  expect(names()).toEqual([]);
  // Nothing is ever written to such a name, whatever the server says about it.
  await expect(uploadFile(client, HOME, new Blob(["x"]), "b.txt.acl", "fail")).rejects.toThrow();
  expect(pod.pod.has(`${HOME}b.txt.acl`)).toBe(false);
});

it.each([
  ["the storage", ROOT],
  ["a folder on the way", HOME],
])("one other name, for %s, and the whole pod is read as before", async (_what, except) => {
  const other = createSolidDriveClient({
    storageUrl: ROOT,
    fetch: named(".acl", except),
    webId: OWNER,
  });
  await fill(PRIVATE, 5);
  pod.calls.length = 0;
  await other
    .write(
      `${HOME}new.txt`,
      "x",
      { contentType: "text/plain", ifNoneMatch: "*" },
      {
        kind: "protect-ancestors",
      },
    )
    .catch(() => undefined);
  expect(pod.calls.filter(({ url }) => url.startsWith(`${PRIVATE}filler-`)).length).toBe(5);
});
