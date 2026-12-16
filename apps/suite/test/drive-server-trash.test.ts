// AUTHORED-BY Claude Opus 5.5
import { StorageError } from "@jeswr/storage-client/errors";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createTrashClient, type TrashClient } from "@jeswr/storage-client/trash";
import { describe, expect, it, vi } from "vitest";
import { DriveError, type DriveItem } from "../src/apps/drive/lib/client/client";
import {
  asDriveError,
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
    const second = await trashOnServer(trash, [file(`${DRIVE}Work/Report.pdf`)]);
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
    const result = await trashOnServer(trash, [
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
