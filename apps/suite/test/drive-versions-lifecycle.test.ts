// AUTHORED-BY Claude Opus 5.5
/**
 * Version history follows its file (04-drive DRV-13, PR #865 review MEDIUM-1/2):
 * delete forever purges it, move and rename carry it, Trash keeps it with the
 * trashed copy so a new file at the old URL starts clean, and the copies stay
 * owner-only on a pod that enforces WAC.
 */
import { parseRdf } from "@jeswr/fetch-rdf";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DriveAccessError } from "../src/apps/drive/lib/client/access";
import {
  createSolidDriveClient,
  type DriveClient,
  DriveError,
} from "../src/apps/drive/lib/client/client";
import { restoreItems, trashItems } from "../src/apps/drive/lib/operations/operations";
import {
  historiesUnder,
  historyFolderOf,
  listAppVersions,
  moveHistory,
  purgeHistory,
  saveAppVersion,
  versionsFolderOf,
} from "../src/apps/drive/lib/versions";
import {
  addVersionRecord,
  emptyVersionIndex,
  serializeVersionIndex,
} from "../src/apps/drive/lib/versions/version-index";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { ACL, aclClauses, OWNER, ROOT as WAC_ROOT, wacPod } from "./drive-wac-pod";

const NOW = Date.UTC(2026, 9, 26, 12);
const HOUR = 3_600_000;
const DRIVE = `${DEMO_ROOT}drive/`;
const FILE = `${DRIVE}plan.txt`;

afterEach(() => {
  vi.restoreAllMocks();
});

async function setup() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW), now: () => NOW });
  const client = createSolidDriveClient({ storageUrl: DEMO_ROOT, fetch: pod.fetch });
  await put(client, FILE, "first");
  return client;
}

async function put(client: DriveClient, url: string, body: string) {
  await client.write(
    url,
    body,
    { contentType: "text/plain", ifNoneMatch: "*" },
    { kind: "protect-ancestors" },
  );
}

async function overwrite(client: DriveClient, url: string, body: string) {
  const live = await client.readVersion(url);
  await client.write(
    url,
    body,
    { contentType: "text/plain", ifMatch: live.etag as string },
    { kind: "protect-ancestors" },
  );
}

/** Two versions of `url`: "first" (older) then "second". */
async function history(client: DriveClient, url: string) {
  let clock = NOW;
  const options = { webId: DEMO_WEBID, now: () => clock };
  const a = await saveAppVersion(client, DRIVE, url, options);
  await overwrite(client, url, "second");
  clock += HOUR;
  const b = await saveAppVersion(client, DRIVE, url, options);
  await overwrite(client, url, "third");
  return [a, b] as const;
}

async function texts(client: DriveClient, url: string) {
  const listed = await listAppVersions(client, DRIVE, url);
  return Promise.all(listed.map(async (entry) => (await client.read(entry.url)).text()));
}

async function gone(client: DriveClient, url: string) {
  await expect(client.read(url)).rejects.toMatchObject({ kind: "not-found" });
}

describe("delete forever", () => {
  it("purges the file's history: index and every copy", async () => {
    const client = await setup();
    const [a, b] = await history(client, FILE);
    const folder = await historyFolderOf(DRIVE, FILE);
    await purgeHistory(client, DRIVE, FILE);
    await gone(client, `${folder}index.ttl`);
    await gone(client, a.url);
    await gone(client, b.url);
    expect(await listAppVersions(client, DRIVE, FILE)).toEqual([]);
    // Nothing left to purge is not an error.
    await purgeHistory(client, DRIVE, FILE);
  });

  it("purges every file's history under a deleted folder", async () => {
    const client = await setup();
    const inner = `${DRIVE}Work/a.txt`;
    await put(client, inner, "first");
    await history(client, inner);
    await history(client, FILE);
    await purgeHistory(client, DRIVE, `${DRIVE}Work/`);
    expect(await listAppVersions(client, DRIVE, inner)).toEqual([]);
    expect(await texts(client, FILE)).toEqual(["second", "first"]);
  });

  it("treats an index another writer already deleted as purged", async () => {
    const client = await setup();
    const [a] = await history(client, FILE);
    const real = client.remove.bind(client);
    vi.spyOn(client, "remove").mockImplementation(async (url, options) => {
      if (url.endsWith("index.ttl")) {
        await real(url, options);
        throw new DriveError("not-found", 404, url);
      }
      return real(url, options);
    });
    await purgeHistory(client, DRIVE, FILE);
    vi.restoreAllMocks();
    await gone(client, a.url);
  });

  it("surfaces a failed delete other than a missing resource", async () => {
    const client = await setup();
    await history(client, FILE);
    vi.spyOn(client, "remove").mockRejectedValueOnce(new DriveError("forbidden", 403, FILE));
    await expect(purgeHistory(client, DRIVE, FILE)).rejects.toMatchObject({ kind: "forbidden" });
  });
});

describe("move and rename", () => {
  it("moves a file's history with it, keeping content and the revision chain", async () => {
    const client = await setup();
    const [a] = await history(client, FILE);
    const to = `${DRIVE}renamed.txt`;
    await client.move(FILE, to, { kind: "confirm-move" });
    expect(await moveHistory(client, DRIVE, FILE, to, { webId: DEMO_WEBID })).toEqual([]);
    expect(await listAppVersions(client, DRIVE, FILE)).toEqual([]);
    await gone(client, a.url);
    const moved = await listAppVersions(client, DRIVE, to);
    expect(await texts(client, to)).toEqual(["second", "first"]);
    expect(moved[0]?.revisionOf).toBe(moved[1]?.url);
    expect(moved[1]?.revisionOf).toBeUndefined();
    expect(moved.every((entry) => entry.author === DEMO_WEBID)).toBe(true);
    expect(moved[1]?.url.startsWith(await historyFolderOf(DRIVE, to))).toBe(true);
  });

  it("moves the history of every file under a moved folder", async () => {
    const client = await setup();
    const inner = `${DRIVE}Work/deep/a.txt`;
    await put(client, inner, "first");
    await history(client, inner);
    await history(client, FILE);
    expect(await moveHistory(client, DRIVE, `${DRIVE}Work/`, `${DRIVE}Archive/`)).toEqual([]);
    expect(await listAppVersions(client, DRIVE, inner)).toEqual([]);
    expect(await texts(client, `${DRIVE}Archive/deep/a.txt`)).toEqual(["second", "first"]);
    // Unrelated files keep their history.
    expect(await texts(client, FILE)).toEqual(["second", "first"]);
  });

  it("does nothing for a file without history or a move onto itself", async () => {
    const client = await setup();
    expect(await moveHistory(client, DRIVE, FILE, `${DRIVE}x.txt`)).toEqual([]);
    expect(await moveHistory(client, DRIVE, `${DRIVE}Work/`, `${DRIVE}Other/`)).toEqual([]);
    await history(client, FILE);
    expect(await moveHistory(client, DRIVE, FILE, FILE)).toEqual([]);
    expect(await texts(client, FILE)).toEqual(["second", "first"]);
  });

  it("adds to history already kept at the destination", async () => {
    const client = await setup();
    const to = `${DRIVE}b.txt`;
    await put(client, to, "b");
    await saveAppVersion(client, DRIVE, to, { now: () => NOW - 5 * HOUR });
    await history(client, FILE);
    await moveHistory(client, DRIVE, FILE, to);
    expect(await texts(client, to)).toEqual(["second", "first", "b"]);
  });

  it("skips copies another writer thinned, and copies records without a format", async () => {
    const client = await setup();
    const folder = await historyFolderOf(DRIVE, FILE);
    const index = emptyVersionIndex();
    for (const [name, hours, type] of [
      ["thinned", 3, "text/plain"],
      ["typed-by-server", 2, undefined],
      ["untyped", 1, undefined],
    ] as const) {
      const url = `${folder}${name}`;
      if (name !== "thinned")
        await client.write(
          url,
          name,
          { contentType: "text/plain", ifNoneMatch: "*" },
          { kind: "owner-only" },
        );
      addVersionRecord(index, FILE, {
        url,
        createdAt: new Date(NOW - hours * HOUR),
        ...(type ? { contentType: type } : {}),
        revisionOf: name === "untyped" ? `${folder}typed-by-server` : `${folder}thinned`,
      });
    }
    await client.write(
      `${folder}index.ttl`,
      await serializeVersionIndex(index),
      { contentType: "text/turtle", ifNoneMatch: "*" },
      { kind: "owner-only" },
    );
    const real = client.readVersion.bind(client);
    vi.spyOn(client, "readVersion").mockImplementation(async (url, options) => {
      const read = await real(url, options);
      if (!url.endsWith("untyped")) return read;
      const { contentType: _dropped, ...rest } = read;
      return rest;
    });
    const to = `${DRIVE}moved.txt`;
    expect(await moveHistory(client, DRIVE, FILE, to)).toEqual([]);
    const moved = await listAppVersions(client, DRIVE, to);
    expect(moved.map((entry) => entry.contentType)).toEqual([
      "application/octet-stream",
      expect.stringContaining("text/plain"),
    ]);
    // The thinned predecessor is gone, so the oldest survivor starts the chain.
    expect(moved[1]?.revisionOf).toBeUndefined();
    expect(moved[0]?.revisionOf).toBe(moved[1]?.url);
  });

  it("is fail-safe: a history that cannot be moved is deleted, never left behind", async () => {
    const client = await setup();
    const [a] = await history(client, FILE);
    const real = client.write.bind(client);
    vi.spyOn(client, "write").mockImplementation(async (url, ...rest) => {
      if (url.endsWith("index.ttl")) throw new DriveError("forbidden", 403, url);
      return real(url, ...rest);
    });
    const to = `${DRIVE}moved.txt`;
    const errors = await moveHistory(client, DRIVE, FILE, to);
    expect(errors).toEqual([expect.objectContaining({ kind: "forbidden" })]);
    vi.restoreAllMocks();
    expect(await listAppVersions(client, DRIVE, FILE)).toEqual([]);
    expect(await listAppVersions(client, DRIVE, to)).toEqual([]);
    await gone(client, a.url);
  });

  it("reports a failed purge and an unreadable copy", async () => {
    const client = await setup();
    await history(client, FILE);
    vi.spyOn(client, "readVersion").mockRejectedValue(new DriveError("forbidden", 403, FILE));
    vi.spyOn(client, "remove").mockRejectedValue(new Error("offline"));
    const errors = await moveHistory(client, DRIVE, FILE, `${DRIVE}moved.txt`);
    expect(errors).toEqual([expect.objectContaining({ kind: "forbidden" }), expect.any(Error)]);
  });

  it("tolerates an index that vanishes or lists nothing for the file", async () => {
    const client = await setup();
    await history(client, FILE);
    const folder = await historyFolderOf(DRIVE, FILE);
    const real = client.readRdf.bind(client);
    let reads = 0;
    const spy = vi.spyOn(client, "readRdf").mockImplementation(async (url) => {
      // historiesUnder sees the index; the copy step finds it gone.
      if (url === `${folder}index.ttl` && reads++ === 1) return undefined;
      return real(url);
    });
    expect(await moveHistory(client, DRIVE, FILE, `${DRIVE}a.txt`)).toEqual([]);
    spy.mockRestore();
    // An index with no record for its file moves nothing.
    const other = await historyFolderOf(DRIVE, `${DRIVE}b.txt`);
    await client.write(
      `${other}index.ttl`,
      await serializeVersionIndex(emptyVersionIndex()),
      { contentType: "text/turtle", ifNoneMatch: "*" },
      { kind: "owner-only" },
    );
    expect(await moveHistory(client, DRIVE, `${DRIVE}b.txt`, `${DRIVE}c.txt`)).toEqual([]);
    await gone(client, `${other}index.ttl`);
  });
});

describe("historiesUnder", () => {
  it("ignores stray files, unreadable records and indexes that do not belong to their folder", async () => {
    const client = await setup();
    await history(client, FILE);
    const versions = versionsFolderOf(DRIVE);
    await client.write(
      `${versions}stray`,
      "x",
      { contentType: "text/plain", ifNoneMatch: "*" },
      { kind: "owner-only" },
    );
    // An empty history folder (no index).
    await client.write(
      `${versions}0000/keep`,
      "x",
      { contentType: "text/plain", ifNoneMatch: "*" },
      { kind: "owner-only" },
    );
    // An index whose record names a file that does not hash to this folder.
    const index = emptyVersionIndex();
    addVersionRecord(index, `${DRIVE}Work/elsewhere.txt`, {
      url: `${versions}1111/x`,
      createdAt: new Date(NOW),
      revisionOf: undefined,
    });
    await client.write(
      `${versions}1111/index.ttl`,
      await serializeVersionIndex(index),
      { contentType: "text/turtle", ifNoneMatch: "*" },
      { kind: "owner-only" },
    );
    // A record whose file is a literal is unreadable.
    const bad = `${versions}2222/index.ttl`;
    await client.write(
      bad,
      `<${versions}2222/x> a <http://www.w3.org/ns/prov#Entity>; <http://www.w3.org/ns/prov#specializationOf> "${DRIVE}Work/b.txt".`,
      { contentType: "text/turtle", ifNoneMatch: "*" },
      { kind: "owner-only" },
    );
    const inner = `${DRIVE}Work/real.txt`;
    await put(client, inner, "first");
    await history(client, inner);
    const found = await historiesUnder(client, DRIVE, `${DRIVE}Work/`);
    expect([...found]).toEqual([[inner, await historyFolderOf(DRIVE, inner)]]);
  });

  it("finds nothing before any history exists and surfaces other listing failures", async () => {
    const client = await setup();
    expect((await historiesUnder(client, DRIVE, `${DRIVE}Work/`)).size).toBe(0);
    vi.spyOn(client, "list").mockRejectedValueOnce(new DriveError("forbidden", 403, DRIVE));
    await expect(historiesUnder(client, DRIVE, `${DRIVE}Work/`)).rejects.toMatchObject({
      kind: "forbidden",
    });
  });
});

describe("move to Trash", () => {
  it("keeps history with the trashed copy; a new file at the old URL starts clean", async () => {
    const client = await setup();
    await history(client, FILE);
    const trashed = await trashItems(client, DRIVE, [await client.stat(FILE)], {
      webId: DEMO_WEBID,
    });
    const entry = trashed.done[0];
    if (!entry) throw new Error("not trashed");
    await moveHistory(client, DRIVE, entry.original, entry.url);
    // Another file is created at the same URL: it has no history to list or restore.
    await put(client, FILE, "unrelated");
    expect(await listAppVersions(client, DRIVE, FILE)).toEqual([]);
    expect((await historiesUnder(client, DRIVE, FILE)).size).toBe(0);
    // Restoring the trashed file (renamed beside the new one) brings its history back.
    const restored = await restoreItems(client, DRIVE, [entry]);
    const back = restored.done[0];
    if (!back) throw new Error("not restored");
    expect(back.url).not.toBe(FILE);
    await moveHistory(client, DRIVE, entry.url, back.url);
    expect(await texts(client, back.url)).toEqual(["second", "first"]);
    expect(await listAppVersions(client, DRIVE, FILE)).toEqual([]);
    // Delete forever from Trash purges the history kept with the trashed copy.
    const again = await trashItems(client, DRIVE, [await client.stat(back.url)]);
    const second = again.done[0];
    if (!second) throw new Error("not trashed");
    await moveHistory(client, DRIVE, second.original, second.url);
    await purgeHistory(client, DRIVE, second.url);
    expect((await historiesUnder(client, DRIVE, second.url)).size).toBe(0);
  });
});

describe("owner-only copies on a pod that enforces WAC", () => {
  const drive = `${WAC_ROOT}drive/`;
  const file = `${drive}notes.txt`;

  async function wac() {
    const f = await wacPod();
    const client = createSolidDriveClient({ storageUrl: WAC_ROOT, fetch: f.fetch });
    await put(client, file, "secret v1");
    return { f, client };
  }

  async function clauses(body: string | undefined) {
    if (body === undefined) throw new Error("no ACL");
    return aclClauses((await parseRdf(body, "text/turtle")) as never);
  }

  function ownerOnly(resource: string, folder: boolean) {
    return [
      [
        ["accessTo", [resource]],
        ["default", folder ? [resource] : []],
        ["defaultForNew", []],
        ["agent", [OWNER]],
        ["agentClass", []],
        ["agentGroup", []],
        ["origin", []],
        ["mode", [`${ACL}Control`, `${ACL}Read`, `${ACL}Write`]],
      ],
    ];
  }

  it("writes the history folder, each copy and the index with owner-only access", async () => {
    const { f, client } = await wac();
    const version = await saveAppVersion(client, drive, file, { webId: OWNER });
    const versions = versionsFolderOf(drive);
    const folder = await historyFolderOf(drive, file);
    expect(await clauses(f.policies.get(`${versions}.policy`))).toEqual(ownerOnly(versions, true));
    expect(await clauses(f.policies.get(`${version.url}.policy`))).toEqual(
      ownerOnly(version.url, false),
    );
    expect(await clauses(f.policies.get(`${folder}index.ttl.policy`))).toEqual(
      ownerOnly(`${folder}index.ttl`, false),
    );
    // Nobody else can read the copy or the index, although the Drive is public.
    expect((await f.anonymous(file)).status).toBe(200);
    expect((await f.anonymous(version.url)).status).toBe(403);
    expect((await f.anonymous(`${folder}index.ttl`)).status).toBe(403);
    expect((await f.anonymous(folder)).status).toBe(403);
  });

  it("keeps moved copies owner-only", async () => {
    const { f, client } = await wac();
    await saveAppVersion(client, drive, file, { webId: OWNER });
    const to = `${drive}moved.txt`;
    expect(await moveHistory(client, drive, file, to, { webId: OWNER })).toEqual([]);
    const [copy] = await listAppVersions(client, drive, to);
    if (!copy) throw new Error("not moved");
    expect(await clauses(f.policies.get(`${copy.url}.policy`))).toEqual(ownerOnly(copy.url, false));
    expect((await f.anonymous(copy.url)).status).toBe(403);
  });

  it("refuses to keep a copy without the owner's WebID and writes nothing", async () => {
    const { f, client } = await wac();
    await expect(saveAppVersion(client, drive, file)).rejects.toBeInstanceOf(DriveAccessError);
    const versions = versionsFolderOf(drive);
    expect(
      f.calls.filter(({ url, method }) => url.startsWith(versions) && method === "PUT"),
    ).toEqual([]);
    expect(f.policies.has(`${versions}.policy`)).toBe(false);
  });
});
