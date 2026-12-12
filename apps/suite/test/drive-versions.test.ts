// AUTHORED-BY Claude Opus 5.5
import type { VersionsClient } from "@jeswr/storage-client/versions";
import { DataFactory, Parser, Store, Writer } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  createSolidDriveClient,
  type DriveClient,
  DriveError,
} from "../src/apps/drive/lib/client/client";
import {
  appVersionSource,
  canKeepVersions,
  historyFolderOf,
  listAppVersions,
  restoreAppVersion,
  saveAppVersion,
  serverVersionSource,
  versionSourceFor,
  versionsFolderOf,
} from "../src/apps/drive/lib/versions";
import {
  addVersionRecord,
  emptyVersionIndex,
  removeVersionRecords,
  serializeVersionIndex,
  versionEntries,
  versionIndexFrom,
} from "../src/apps/drive/lib/versions/version-index";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const NOW = Date.UTC(2026, 9, 26, 12);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DRIVE = `${DEMO_ROOT}drive/`;
const FILE = `${DRIVE}plan.txt`;
const PROV = "http://www.w3.org/ns/prov#";

async function setup() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW), now: () => NOW });
  const fetch = vi.fn<typeof globalThis.fetch>(pod.fetch);
  const client = createSolidDriveClient({ storageUrl: DEMO_ROOT, fetch });
  await client.write(
    FILE,
    "first",
    { contentType: "text/plain", ifNoneMatch: "*" },
    { kind: "protect-ancestors" },
  );
  return { client, fetch };
}

async function text(client: DriveClient, url: string) {
  return (await client.read(url)).text();
}

async function overwrite(client: DriveClient, body: string) {
  const live = await client.readVersion(FILE);
  await client.write(
    FILE,
    body,
    { contentType: "text/plain", ifMatch: live.etag as string },
    { kind: "protect-ancestors" },
  );
}

describe("app-managed paths", () => {
  it("keeps copies only for files in the user's Drive outside hidden folders", () => {
    expect(versionsFolderOf(DRIVE)).toBe(`${DRIVE}.versions/`);
    expect(canKeepVersions(DRIVE, FILE)).toBe(true);
    expect(canKeepVersions(DRIVE, `${DRIVE}Work/a.pdf`)).toBe(true);
    expect(canKeepVersions(DRIVE, `${DRIVE}Work/`)).toBe(false);
    expect(canKeepVersions(DRIVE, DRIVE)).toBe(false);
    expect(canKeepVersions(DRIVE, `${DRIVE}.trash/x`)).toBe(false);
    expect(canKeepVersions(DRIVE, `${DRIVE}Work/.hidden`)).toBe(false);
    expect(canKeepVersions(DRIVE, "https://other.example/drive/plan.txt")).toBe(false);
  });

  it("derives a stable, distinct history folder per file", async () => {
    const a = await historyFolderOf(DRIVE, FILE);
    expect(a).toMatch(new RegExp(`^${DRIVE.replace(/[.]/g, "\\.")}\\.versions/[0-9a-f]{32}/$`));
    expect(await historyFolderOf(DRIVE, FILE)).toBe(a);
    expect(await historyFolderOf(DRIVE, `${DRIVE}other.txt`)).not.toBe(a);
  });
});

describe("saveAppVersion / restoreAppVersion", () => {
  it("lists nothing before any copy is kept", async () => {
    const { client } = await setup();
    expect(await listAppVersions(client, DRIVE, FILE)).toEqual([]);
  });

  it("refuses files outside the Drive", async () => {
    const { client } = await setup();
    await expect(listAppVersions(client, DRIVE, `${DEMO_ROOT}elsewhere.txt`)).rejects.toThrow(
      DriveError,
    );
  });

  it("keeps the current content, chains revisions and restores a version", async () => {
    const { client } = await setup();
    let clock = NOW;
    const options = { webId: DEMO_WEBID, now: () => clock };
    const first = await saveAppVersion(client, DRIVE, FILE, options);
    expect(first).toMatchObject({ size: 5, contentType: expect.stringContaining("text/plain") });
    expect(first.author).toBe(DEMO_WEBID);
    expect(await text(client, first.url)).toBe("first");
    await overwrite(client, "second");
    clock += HOUR;
    const second = await saveAppVersion(client, DRIVE, FILE, options);
    const listed = await listAppVersions(client, DRIVE, FILE);
    expect(listed.map((entry) => entry.url)).toEqual([second.url, first.url]);
    expect(listed[0]?.revisionOf).toBe(first.url);

    await overwrite(client, "third");
    clock += HOUR;
    await restoreAppVersion(client, DRIVE, FILE, first.url, options);
    expect(await text(client, FILE)).toBe("first");
    const after = await listAppVersions(client, DRIVE, FILE);
    expect(after).toHaveLength(3);
    // The replaced content is kept as the newest version.
    expect(await text(client, after[0]?.url as string)).toBe("third");
    expect(after[0]?.revisionOf).toBe(second.url);
  });

  it("works without an owner WebID or clock (demo pods)", async () => {
    const { client } = await setup();
    const version = await saveAppVersion(client, DRIVE, FILE);
    expect(version.author).toBeUndefined();
    const source = appVersionSource(client, DRIVE);
    expect(source.kind).toBe("app");
    expect((await source.list(FILE)).map((entry) => entry.url)).toEqual([version.url]);
    await overwrite(client, "changed");
    await source.restore(FILE, version.url);
    expect(await text(client, FILE)).toBe("first");
  });

  it("refuses to restore a URL the history does not list", async () => {
    const { client } = await setup();
    await saveAppVersion(client, DRIVE, FILE);
    await expect(restoreAppVersion(client, DRIVE, FILE, `${DRIVE}plan.txt`)).rejects.toMatchObject({
      kind: "not-found",
    });
  });

  it("refuses to restore over a file without a validator", async () => {
    const { client } = await setup();
    const version = await saveAppVersion(client, DRIVE, FILE);
    const spy = vi.spyOn(client, "readVersion");
    spy.mockResolvedValueOnce({ body: new Blob(["x"]) });
    await expect(restoreAppVersion(client, DRIVE, FILE, version.url)).rejects.toMatchObject({
      kind: "missing-validator",
    });
  });

  it("does not overwrite a file that changed after it was captured", async () => {
    const { client } = await setup();
    const version = await saveAppVersion(client, DRIVE, FILE);
    const real = client.readVersion.bind(client);
    let calls = 0;
    vi.spyOn(client, "readVersion").mockImplementation(async (url, opts) => {
      const result = await real(url, opts);
      // After the live capture, another writer changes the file.
      if (url === FILE && calls++ === 0) await overwrite(client, "concurrent");
      return result;
    });
    await expect(restoreAppVersion(client, DRIVE, FILE, version.url)).rejects.toBeInstanceOf(
      DriveError,
    );
    vi.restoreAllMocks();
    expect(await text(client, FILE)).toBe("concurrent");
  });

  it("falls back to octet-stream when no content type is known", async () => {
    const { client } = await setup();
    const version = await saveAppVersion(client, DRIVE, FILE, {
      captured: { body: new Blob(["raw"]) },
    });
    expect(version.contentType).toBe("application/octet-stream");
  });

  it("retries the index once on a conflict and then gives up", async () => {
    const { client } = await setup();
    const real = client.write.bind(client);
    let conflicts = 1;
    const spy = vi.spyOn(client, "write").mockImplementation(async (url, ...rest) => {
      if (url.endsWith("index.ttl") && conflicts-- > 0) throw new DriveError("conflict", 412, url);
      return real(url, ...rest);
    });
    expect(await saveAppVersion(client, DRIVE, FILE)).toBeDefined();
    conflicts = 2;
    await expect(saveAppVersion(client, DRIVE, FILE)).rejects.toMatchObject({ kind: "conflict" });
    spy.mockImplementation(async (url, ...rest) => {
      if (url.endsWith("index.ttl")) throw new DriveError("forbidden", 403, url);
      return real(url, ...rest);
    });
    await expect(saveAppVersion(client, DRIVE, FILE)).rejects.toMatchObject({ kind: "forbidden" });
  });

  it("thins old copies with the retention plan and deletes them", async () => {
    const { client } = await setup();
    let clock = NOW;
    const options = { now: () => clock, limits: { maxVersions: 2 } };
    const a = await saveAppVersion(client, DRIVE, FILE, options);
    clock += HOUR;
    const b = await saveAppVersion(client, DRIVE, FILE, options);
    clock += HOUR;
    const c = await saveAppVersion(client, DRIVE, FILE, options);
    const listed = await listAppVersions(client, DRIVE, FILE);
    expect(listed.map((entry) => entry.url)).toEqual([c.url, b.url]);
    // The survivor that revised a removed copy now starts the chain.
    expect(listed[1]?.revisionOf).toBeUndefined();
    await expect(client.read(a.url)).rejects.toMatchObject({ kind: "not-found" });
  });

  it("tolerates a failed delete of a thinned copy and future-dated copies", async () => {
    const { client } = await setup();
    let clock = NOW + DAY;
    const options = { now: () => clock, limits: { maxVersions: 1 } };
    await saveAppVersion(client, DRIVE, FILE, options);
    clock = NOW;
    vi.spyOn(client, "remove").mockRejectedValue(new Error("offline"));
    const kept = await saveAppVersion(client, DRIVE, FILE, options);
    expect((await listAppVersions(client, DRIVE, FILE)).map((entry) => entry.url)).toEqual([
      kept.url,
    ]);
  });

  it("reads records another writer kept without size or format", async () => {
    const { client } = await setup();
    const folder = await historyFolderOf(DRIVE, FILE);
    const copy = `${folder}external`;
    await client.write(
      copy,
      "old",
      { contentType: "text/plain", ifNoneMatch: "*" },
      {
        kind: "owner-only",
      },
    );
    const index = emptyVersionIndex();
    addVersionRecord(index, FILE, {
      url: copy,
      createdAt: new Date(NOW - HOUR),
      revisionOf: undefined,
    });
    await client.write(
      `${folder}index.ttl`,
      await serializeVersionIndex(index),
      { contentType: "text/turtle", ifNoneMatch: "*" },
      { kind: "owner-only" },
    );
    expect(await listAppVersions(client, DRIVE, FILE)).toEqual([
      { url: copy, createdAt: new Date(NOW - HOUR) },
    ]);
    const real = client.readVersion.bind(client);
    vi.spyOn(client, "readVersion").mockImplementation(async (url, opts) => {
      const { contentType: _dropped, ...rest } = await real(url, opts);
      return url === copy ? rest : { ...rest, contentType: "text/plain" };
    });
    await restoreAppVersion(client, DRIVE, FILE, copy, { now: () => NOW });
    vi.restoreAllMocks();
    expect(await text(client, FILE)).toBe("old");
    expect((await client.readVersion(FILE)).contentType).toContain("application/octet-stream");
  });

  it("keeps everything when the retention plan rejects its inputs", async () => {
    const { client } = await setup();
    const options = { limits: { maxVersions: -1 } };
    await saveAppVersion(client, DRIVE, FILE, options);
    await saveAppVersion(client, DRIVE, FILE, options);
    expect(await listAppVersions(client, DRIVE, FILE)).toHaveLength(2);
  });
});

describe("version index", () => {
  const folder = `${DRIVE}.versions/abc/`;

  it("skips foreign, nested, untimed and malformed records", async () => {
    const index = emptyVersionIndex();
    addVersionRecord(index, FILE, {
      url: `${folder}good`,
      createdAt: new Date(NOW),
      revisionOf: undefined,
    });
    addVersionRecord(index, FILE, {
      url: `${folder}same-time`,
      createdAt: new Date(NOW),
      revisionOf: undefined,
    });
    addVersionRecord(index, `${DRIVE}other`, {
      url: `${folder}other`,
      createdAt: new Date(NOW),
      revisionOf: undefined,
    });
    addVersionRecord(index, FILE, {
      url: `${DRIVE}outside`,
      createdAt: new Date(NOW),
      revisionOf: undefined,
    });
    addVersionRecord(index, FILE, {
      url: `${folder}nested/x`,
      createdAt: new Date(NOW),
      revisionOf: undefined,
    });
    addVersionRecord(index, FILE, {
      url: `${folder}untimed`,
      createdAt: new Date(NOW),
      revisionOf: undefined,
    });
    index.record(`${folder}untimed`).assign("generatedAt", undefined);
    const store = new Store([...index]);
    const entity = (name: string, ...times: ReturnType<typeof DataFactory.literal>[]) => {
      const subject = DataFactory.namedNode(`${folder}${name}`);
      store.addQuad(
        subject,
        DataFactory.namedNode(`${PROV}specializationOf`),
        DataFactory.namedNode(FILE),
      );
      store.addQuad(
        subject,
        DataFactory.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
        DataFactory.namedNode(`${PROV}Entity`),
      );
      for (const time of times)
        store.addQuad(subject, DataFactory.namedNode(`${PROV}generatedAtTime`), time);
    };
    const dateTime = DataFactory.namedNode("http://www.w3.org/2001/XMLSchema#dateTime");
    entity("bad-date", DataFactory.literal("not a date", dateTime));
    entity("wrong-term", DataFactory.namedNode("urn:date") as never);
    const round = new Store(
      new Parser().parse(await serializeVersionIndex(versionIndexFrom(store))),
    );
    expect(versionEntries(versionIndexFrom(round), folder, FILE).map((entry) => entry.url)).toEqual(
      [`${folder}good`, `${folder}same-time`],
    );
  });

  it("re-links a revision chain across removed records, including cycles", () => {
    const index = emptyVersionIndex();
    const at = new Date(NOW);
    addVersionRecord(index, FILE, { url: `${folder}a`, createdAt: at, revisionOf: undefined });
    addVersionRecord(index, FILE, { url: `${folder}b`, createdAt: at, revisionOf: `${folder}a` });
    addVersionRecord(index, FILE, { url: `${folder}c`, createdAt: at, revisionOf: `${folder}b` });
    addVersionRecord(index, FILE, { url: `${folder}d`, createdAt: at, revisionOf: `${folder}c` });
    removeVersionRecords(index, [`${folder}b`, `${folder}c`]);
    expect(index.record(`${folder}d`).field("revisionOf")).toBe(`${folder}a`);
    expect(index.record(`${folder}a`).field("revisionOf")).toBeUndefined();

    const cyclic = emptyVersionIndex();
    addVersionRecord(cyclic, FILE, { url: `${folder}x`, createdAt: at, revisionOf: `${folder}y` });
    addVersionRecord(cyclic, FILE, { url: `${folder}y`, createdAt: at, revisionOf: `${folder}x` });
    addVersionRecord(cyclic, FILE, { url: `${folder}z`, createdAt: at, revisionOf: `${folder}x` });
    removeVersionRecords(cyclic, [`${folder}x`, `${folder}y`]);
    expect(cyclic.record(`${folder}z`).field("revisionOf")).toBeUndefined();
  });

  it("surfaces serialiser errors", async () => {
    const error = new Error("writer failed");
    vi.spyOn(Writer.prototype, "end").mockImplementationOnce((callback) => {
      (callback as (error: Error, result: string) => void)(error, "");
    });
    await expect(serializeVersionIndex(emptyVersionIndex())).rejects.toBe(error);
  });
});

describe("server versions and source selection", () => {
  const server: VersionsClient = {
    versions: vi.fn(async () => [
      { url: "https://pod.example/v/1", at: new Date(NOW - HOUR), etag: null },
      { url: "https://pod.example/v/2", at: new Date(NOW), etag: '"2"' },
    ]),
    restoreVersion: vi.fn(async () => ({ url: FILE, etag: '"3"' }) as never),
  };

  it("lists server versions newest first and restores through the service", async () => {
    const source = serverVersionSource(server);
    expect(source.kind).toBe("server");
    expect((await source.list(FILE)).map((entry) => entry.url)).toEqual([
      "https://pod.example/v/2",
      "https://pod.example/v/1",
    ]);
    await source.restore(FILE, "https://pod.example/v/1");
    expect(server.restoreVersion).toHaveBeenCalledWith(FILE, "https://pod.example/v/1");
  });

  it("prefers the server, then app copies, else nothing", async () => {
    const { client } = await setup();
    const file = { url: FILE, kind: "file" as const };
    expect(versionSourceFor(file, { server, client, driveRoot: DRIVE })?.kind).toBe("server");
    expect(versionSourceFor(file, { client, driveRoot: DRIVE })?.kind).toBe("app");
    expect(
      versionSourceFor(file, { client, driveRoot: DRIVE, options: { webId: DEMO_WEBID } })?.kind,
    ).toBe("app");
    expect(versionSourceFor(file, { client, driveRoot: undefined })).toBeUndefined();
    expect(
      versionSourceFor(
        { url: `${DRIVE}Work/`, kind: "folder" },
        { server, client, driveRoot: DRIVE },
      ),
    ).toBeUndefined();
    expect(
      versionSourceFor({ url: `${DEMO_ROOT}x`, kind: "file" }, { client, driveRoot: DRIVE }),
    ).toBeUndefined();
  });
});
