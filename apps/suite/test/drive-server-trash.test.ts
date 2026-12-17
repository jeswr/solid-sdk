// AUTHORED-BY Claude Opus 5.5
import { StorageError } from "@jeswr/storage-client/errors";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createTrashClient, type TrashClient } from "@jeswr/storage-client/trash";
import { describe, expect, it, vi } from "vitest";
import { type DriveClient, DriveError, type DriveItem } from "../src/apps/drive/lib/client/client";
import { DriveOperationInProgressError } from "../src/apps/drive/lib/client/source-operations";
import {
  asDriveError,
  batchTrashClient,
  listServerTrash,
  mergeBatches,
  purgeOnServer,
  restoreOnServer,
  splitTrashEntries,
  trashOnServer,
  unavailable,
} from "../src/apps/drive/lib/operations/server-trash";
import type { TrashEntry } from "../src/apps/drive/lib/operations/trash-index";

const ROOT = "https://memory.example/";
const DRIVE = `${ROOT}drive/`;

async function seeded() {
  let now = Date.parse("2026-12-01T10:00:00Z");
  const storage = createMemoryStorage({ trash: true, strictConditional: false, clock: () => now });
  await storage.write(`${DRIVE}notes.md`, "# notes", { contentType: "text/markdown" } as never);
  await storage.write(`${DRIVE}Work/Report.pdf`, new Uint8Array([1, 2, 3]), {
    contentType: "application/pdf",
  } as never);
  const trash = createTrashClient(storage);
  return {
    storage,
    trash,
    tick: () => {
      now += 60_000;
    },
  };
}

/** Drive's client as trashOnServer uses it: only `stat` (and optionally `exclusive`). */
function drive(
  storage: { head(url: string): Promise<{ etag: string | null }> },
  extra: Partial<DriveClient> = {},
): DriveClient {
  return {
    stat: async (url: string) => {
      const { etag } = await storage.head(url);
      return { url, name: "", kind: "file", ...(etag ? { etag } : {}) };
    },
    ...extra,
  } as DriveClient;
}

const file = (url: string, extra: Partial<DriveItem> = {}): DriveItem => ({
  url,
  name: decodeURIComponent(url.slice(url.lastIndexOf("/") + 1)),
  kind: "file",
  ...extra,
});

describe("server trash adapter", () => {
  it("trashes through the service, lists newest first, restores and purges", async () => {
    const { storage, trash, tick } = await seeded();
    const now = new Date("2026-12-02T00:00:00Z");
    const trashed = await trashOnServer(
      drive(storage),
      trash,
      [file(`${DRIVE}notes.md`, { contentType: "text/markdown", size: 7 })],
      { webId: "https://memory.example/profile#me", now },
    );
    expect(trashed.failed).toEqual([]);
    const [entry] = trashed.done;
    expect(entry).toMatchObject({
      original: `${DRIVE}notes.md`,
      name: "notes.md",
      contentType: "text/markdown",
      size: 7,
      trashedBy: "https://memory.example/profile#me",
      trashedAt: now,
    });
    expect(entry?.url.startsWith(`${ROOT}.trash/`)).toBe(true);
    tick();
    const second = await trashOnServer(drive(storage), trash, [file(`${DRIVE}Work/Report.pdf`)]);
    expect(second.done[0]).not.toHaveProperty("trashedBy");
    expect(second.done[0]).not.toHaveProperty("contentType");
    expect(second.done[0]?.trashedAt).toBeInstanceOf(Date);
    // Drive's own .trash/ index is never written on this path.
    expect(await storage.head(`${DRIVE}.trash/index.ttl`).catch((error) => error.code)).toBe(
      "not-found",
    );

    const listed = await listServerTrash(trash);
    expect(listed.map((item) => item.name)).toEqual(["Report.pdf", "notes.md"]);
    expect(listed[0]).toMatchObject({ contentType: "application/pdf", size: 3 });

    const restored = await restoreOnServer(trash, [listed[1] as TrashEntry]);
    expect(restored.done).toEqual([{ entry: listed[1], url: `${DRIVE}notes.md`, renamed: false }]);
    expect((await storage.head(`${DRIVE}notes.md`)).kind).toBe("resource");

    const purged = await purgeOnServer(trash, [listed[0] as TrashEntry]);
    expect(purged).toEqual({ done: [listed[0]], failed: [] });
    expect(await listServerTrash(trash)).toEqual([]);
  });

  it("reports each failure in Drive's terms and carries on", async () => {
    const { storage, trash } = await seeded();
    const result = await trashOnServer(drive(storage), trash, [
      file(`${DRIVE}missing.txt`),
      file(`${DRIVE}notes.md`),
    ]);
    expect(result.done.map((entry) => entry.original)).toEqual([`${DRIVE}notes.md`]);
    expect(result.failed[0]?.url).toBe(`${DRIVE}missing.txt`);
    expect(result.failed[0]?.error).toBeInstanceOf(DriveError);
    expect(result.failed[0]?.error).toMatchObject({ kind: "not-found" });

    // The original is occupied again: the server refuses the restore.
    await storage.write(`${DRIVE}notes.md`, "new", { contentType: "text/markdown" } as never);
    const entry = result.done[0] as TrashEntry;
    const restored = await restoreOnServer(trash, [entry]);
    expect(restored.done).toEqual([]);
    expect(restored.failed[0]?.url).toBe(entry.url);

    const gone = { ...entry, url: `${ROOT}.trash/nothing` };
    const purged = await purgeOnServer(trash, [gone]);
    expect(purged.failed[0]?.error).toMatchObject({ kind: "not-found" });
  });

  it("refuses an item changed since it was listed and keeps the name Drive showed (L1, L9)", async () => {
    const { storage, trash } = await seeded();
    const { etag } = await storage.head(`${DRIVE}notes.md`);
    const stale = await trashOnServer(drive(storage), trash, [
      file(`${DRIVE}notes.md`, { etag: '"old"' }),
    ]);
    expect(stale.done).toEqual([]);
    expect(stale.failed[0]?.error).toMatchObject({ kind: "conflict", status: 412 });
    const current = await trashOnServer(drive(storage), trash, [
      file(`${DRIVE}Work/Report.pdf`, { name: "Quarterly report" }),
      file(`${DRIVE}notes.md`, { etag: etag as string }),
    ]);
    expect(current.failed).toEqual([]);
    expect(current.done.map((entry) => entry.name)).toEqual(["Quarterly report", "notes.md"]);
  });

  it("holds Drive's reservations: a busy item is not trashed (L1)", async () => {
    const { storage, trash } = await seeded();
    const busy = drive(storage, {
      exclusive: async (urls) => {
        throw new DriveOperationInProgressError(urls[0] as string);
      },
    });
    const move = vi.spyOn(trash, "trash");
    const result = await trashOnServer(busy, trash, [file(`${DRIVE}notes.md`)]);
    expect(move).not.toHaveBeenCalled();
    expect(result.failed[0]?.error).toBeInstanceOf(DriveOperationInProgressError);
    const scoped = vi.fn();
    const held = drive(storage, {
      exclusive: async (urls, work) => {
        scoped(urls);
        return work(drive(storage));
      },
    });
    expect((await trashOnServer(held, trash, [file(`${DRIVE}notes.md`)])).failed).toEqual([]);
    expect(scoped).toHaveBeenCalledWith([`${DRIVE}notes.md`]);
  });

  it("lists the server's trash once for a whole purge or restore batch (M3)", async () => {
    const { storage, trash, tick } = await seeded();
    const items = [];
    for (let index = 0; index < 4; index++) {
      const url = `${DRIVE}f${index}.txt`;
      await storage.write(url, "x", { contentType: "text/plain" } as never);
      items.push(file(url));
      tick();
    }
    await trashOnServer(drive(storage), trash, items);
    const entries = await listServerTrash(trash);
    const metadata = vi.spyOn(storage, "metadata");
    const batch = batchTrashClient(createTrashClient(storage));
    const restored = await restoreOnServer(batch, entries.slice(0, 2));
    expect(restored.failed).toEqual([]);
    const purged = await purgeOnServer(batch, entries.slice(2));
    expect(purged.failed).toEqual([]);
    // One listing (one metadata read per entry), not one per restored or purged entry.
    expect(metadata).toHaveBeenCalledTimes(entries.length);
    expect(await listServerTrash(trash)).toEqual([]);
  });

  it("lists again after a failed batch listing", async () => {
    const listTrash = vi
      .fn<TrashClient["listTrash"]>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue([]);
    const batch = batchTrashClient({ listTrash } as unknown as TrashClient);
    await expect(batch.listTrash()).rejects.toThrow("down");
    expect(await batch.listTrash()).toEqual([]);
    expect(await batch.listTrash()).toEqual([]);
    expect(listTrash).toHaveBeenCalledTimes(2);
  });

  it("maps storage error codes and passes other errors through", () => {
    const at = (code: StorageError["code"], status: number | null) =>
      new StorageError(code, { status, url: "https://pod/x", method: "POST" });
    expect(asDriveError(at("conflict", 409), "u")).toMatchObject({ kind: "conflict", status: 409 });
    expect(asDriveError(at("precondition-failed", null), "u")).toMatchObject({
      kind: "conflict",
      status: 409,
    });
    expect(asDriveError(at("forbidden", null), "u")).toMatchObject({
      kind: "forbidden",
      status: 400,
    });
    expect(asDriveError(at("unauthenticated", 401), "u")).toMatchObject({
      kind: "unauthenticated",
    });
    expect(
      asDriveError(new StorageError("not-found", { status: 404, url: "", method: "GET" }), "u"),
    ).toMatchObject({ kind: "not-found", url: "u" });
    const network = at("network", null);
    expect(asDriveError(network, "u")).toBe(network);
    const plain = new Error("x");
    expect(asDriveError(plain, "u")).toBe(plain);
  });

  it("splits, merges and refuses entries without a service", () => {
    const app = { url: `${DRIVE}.trash/1/a`, original: `${DRIVE}a`, name: "a" } as TrashEntry;
    const server = { url: `${ROOT}.trash/b`, original: `${DRIVE}b`, name: "b" } as TrashEntry;
    expect(splitTrashEntries([app, server], `${DRIVE}.trash/`)).toEqual({
      app: [app],
      server: [server],
    });
    const warning = new Error("index") as never;
    expect(
      mergeBatches(
        { done: [1], failed: [], warnings: [warning] },
        { done: [2], failed: [{ url: "x", error: 1 }] },
      ),
    ).toEqual({ done: [1, 2], failed: [{ url: "x", error: 1 }], warnings: [warning] });
    expect(mergeBatches({ done: [], failed: [] }, { done: [], failed: [] })).toEqual({
      done: [],
      failed: [],
    });
    const refused = unavailable([server]);
    expect(refused.done).toEqual([]);
    expect(refused.failed[0]?.error).toMatchObject({ kind: "failed", status: 503 });
  });

  it("drops a non-numeric size and empty content type from the listing", async () => {
    const trash = {
      listTrash: vi.fn(async () => [
        {
          url: `${ROOT}.trash/x/`,
          original: `${DRIVE}Folder/`,
          trashedAt: new Date(0),
          size: null,
          contentType: null,
        },
      ]),
    } as unknown as TrashClient;
    expect(await listServerTrash(trash)).toEqual([
      {
        url: `${ROOT}.trash/x/`,
        original: `${DRIVE}Folder/`,
        trashedAt: new Date(0),
        name: "Folder",
      },
    ]);
  });
});
