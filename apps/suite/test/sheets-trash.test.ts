// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import "./drive-ui-dom";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { listTrash } from "../src/apps/drive/lib/operations/operations";
import { clearSentCopy } from "../src/apps/sheets/lib/collaboration/device-copies";
import { axes, cells, LOCAL_ORIGIN, sheetStates } from "../src/apps/sheets/lib/collaboration/model";
import type { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import { harness, POD, snapshot, WEBID } from "./sheets-workbook-helpers";

vi.mock("../src/apps/sheets/lib/collaboration/device-copies", async (original) => {
  const actual =
    await original<typeof import("../src/apps/sheets/lib/collaboration/device-copies")>();
  return { ...actual, clearSentCopy: vi.fn(actual.clearSentCopy) };
});

async function edited(online = true) {
  const pod_ = await harness();
  const book = await pod_.service.create({ title: "Budget", snapshot: snapshot() });
  const open = async () =>
    (await pod_.service.collaborate?.(
      book.container,
      (
        await pod_.service.open(book.container)
      ).snapshot,
      false,
    )) as WorkbookCollaboration;
  const collaboration = await open();
  const state = sheetStates(collaboration.doc).get("data") as NonNullable<
    ReturnType<ReturnType<typeof sheetStates>["get"]>
  >;
  const { rowIds, colIds } = axes(state);
  // Writes to the log fail from here on.
  if (!online)
    pod_.setHook(({ method, url }) =>
      method === "PUT" && url.startsWith(`${book.container}collab/`)
        ? new Response(null, { status: 503 })
        : undefined,
    );
  collaboration.doc.transact(
    () => cells(state).set(`${rowIds[1]}|${colIds[0]}`, { v: "Only in the log", t: 1 }),
    LOCAL_ORIGIN,
  );
  return { ...pod_, book, open, collaboration };
}

it("moves a spreadsheet to Drive's Trash under its title, and restores its log with it", async () => {
  const { service, book, open, pod } = await edited();
  const trashed = await service.trash(book.container, "Budget");
  expect(trashed.whole).toBe(true);
  expect(await service.list()).toEqual([]);
  const drive = createSolidDriveClient({ storageUrl: POD, webId: WEBID, fetch: pod.fetch });
  const [entry] = await listTrash(drive, `${POD}drive/`);
  expect([entry?.name, entry?.original]).toEqual(["Budget", book.container]);
  expect(await trashed.restore()).toBe(book.container);
  expect((await service.list()).map(({ title }) => title)).toEqual(["Budget"]);
  const back = await open();
  expect(JSON.stringify(sheetStates(back.doc).toJSON())).toContain("Only in the log");
  await back.destroy();
});

it("keeps edits the pod has not received on this device, for when the spreadsheet is back", async () => {
  const { service, book, open, setHook, collaboration } = await edited(false);
  await expect(collaboration.flush()).rejects.toThrow();
  const trashed = await service.trash(book.container, "Budget");
  expect(trashed.whole).toBe(true);
  setHook(() => undefined);
  await trashed.restore();
  const back = await open();
  expect(JSON.stringify(sheetStates(back.doc).toJSON())).toContain("Only in the log");
  await back.destroy();
});

it("keeps unsent edits when the spreadsheet isn't open any more", async () => {
  const { service, book, open, setHook, collaboration } = await edited(false);
  await expect(collaboration.flush()).rejects.toThrow();
  await collaboration.destroy().catch(() => {});
  const trashed = await service.trash(book.container, "Budget");
  expect(trashed.whole).toBe(true);
  setHook(() => undefined);
  await trashed.restore();
  const back = await open();
  expect(JSON.stringify(sheetStates(back.doc).toJSON())).toContain("Only in the log");
  await back.destroy();
});

it("leaves no copy on this device of a spreadsheet whose edits were all sent", async () => {
  const { service, book, collaboration } = await edited();
  await collaboration.flush();
  await collaboration.destroy();
  await service.trash(book.container, "Budget");
  const left = (await indexedDB.databases()).map(({ name }) => name);
  expect(left.filter((name) => name?.includes(book.container))).toEqual([]);
});

it("still moves a spreadsheet when this device's copy can't be opened", async () => {
  const { service, book, collaboration } = await edited();
  await collaboration.flush();
  await collaboration.destroy();
  vi.mocked(clearSentCopy).mockRejectedValueOnce(new Error("blocked"));
  expect((await service.trash(book.container, "Budget")).whole).toBe(true);
  expect(await service.list()).toEqual([]);
});

it("says when only some of it moved, or came back", async () => {
  const { service, book, setHook } = await edited();
  setHook(({ method, url }) =>
    method === "DELETE" && url.startsWith(book.container)
      ? new Response(null, { status: 403 })
      : undefined,
  );
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const trashed = await service.trash(book.container, "Budget");
  expect(trashed.whole).toBe(false);
  setHook(({ method }) => (method === "PUT" ? new Response(null, { status: 507 }) : undefined));
  expect(await trashed.restore()).toBeUndefined();
});

it("only moves the account's own spreadsheets", async () => {
  const { service } = await harness();
  await expect(service.trash("https://bob.example/sheets/plan/", "Plan")).rejects.toThrow();
  await expect(service.trash(`${POD}docs/plan/`, "Plan")).rejects.toThrow();
});
