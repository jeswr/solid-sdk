// @vitest-environment jsdom
// AUTHORED-BY Claude Sonnet 5.5
import { expect, it } from "vitest";
import { cells, LOCAL_ORIGIN, sheetStates } from "../src/apps/sheets/lib/collaboration/model";
import type { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { harness } from "./sheets-workbook-helpers";

const base: Snapshot = {
  id: "ignored",
  sheetOrder: ["data"],
  styles: {},
  sheets: {
    data: {
      id: "data",
      name: "Data",
      rowCount: 3,
      columnCount: 2,
      cellData: { 0: { 0: { v: "Yesterday" } } },
    },
  },
};

function edit(runtime: WorkbookCollaboration, value: string) {
  const state = sheetStates(runtime.doc).get("data");
  const key = [...cells(state as NonNullable<typeof state>).keys()][0] as string;
  runtime.doc.transact(
    () => cells(state as NonNullable<typeof state>).set(key, { v: value }),
    LOCAL_ORIGIN,
  );
}
const text = (runtime: WorkbookCollaboration) => JSON.stringify(sheetStates(runtime.doc).toJSON());

it("restoring over a non-empty log starts a fresh log seeded from the version, so the restored cells survive reopen", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Restore", snapshot: base });
  const yesterday = book.snapshot;
  const first = (await h.service.collaborate?.(
    book.container,
    yesterday,
    false,
  )) as WorkbookCollaboration;
  edit(first, "Today");
  await first.flush();
  // Control: restoring under the SAME instance id leaves the log authoritative.
  const stale = (await h.service.collaborate?.(
    book.container,
    yesterday,
    false,
  )) as WorkbookCollaboration;
  expect(text(stale)).toContain("Today");
  await stale.destroy();

  // Restore as the editor does: the old version under a fresh instance id.
  const restored = { ...yesterday, id: crypto.randomUUID() };
  await h.service.save(book.container, restored, book.version, { force: true });
  await first.destroy().catch(() => {});

  const reopened = (await h.service.collaborate?.(
    book.container,
    restored,
    false,
  )) as WorkbookCollaboration;
  expect(text(reopened)).toContain("Yesterday");
  expect(text(reopened)).not.toContain("Today");
  await reopened.destroy();
  // A later reload reconciles against the new log and still shows the restored cells.
  const again = (await h.service.collaborate?.(
    book.container,
    restored,
    false,
  )) as WorkbookCollaboration;
  expect(text(again)).toContain("Yesterday");
  expect(text(again)).not.toContain("Today");
  await again.destroy();
  expect(
    h.calls.some((call) => call.method === "PUT" && call.url.includes(`/collab/${restored.id}/`)),
  ).toBe(true);
});

// AUTHORED-BY Claude Opus 5.5
it("discards the superseded log after a restore, never the current one (sst-kk7a)", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Discard", snapshot: base });
  const oldId = book.snapshot.id as string;
  const first = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  edit(first, "Today");
  await first.flush();
  await first.destroy();
  const oldLog = `${book.container}collab/${oldId}/`;
  const head = async (url: string) => (await h.options.fetch(url, { method: "HEAD" })).status;
  expect(await head(oldLog)).toBe(200);

  // The current instance's log is refused, and so is an id that is not an instance id.
  await h.service.discardLog?.(book.container, oldId);
  await h.service.discardLog?.(book.container, "..");
  expect(await head(oldLog)).toBe(200);

  const restored = { ...book.snapshot, id: crypto.randomUUID() };
  await h.service.save(book.container, restored, book.version, { force: true });
  const reopened = (await h.service.collaborate?.(
    book.container,
    restored,
    false,
  )) as WorkbookCollaboration;
  await h.service.discardLog?.(book.container, oldId);
  expect(await head(oldLog)).toBe(404);
  // The new log is untouched, and a second discard of a missing log is done.
  expect(await head(`${book.container}collab/${restored.id}/`)).toBe(200);
  await expect(h.service.discardLog?.(book.container, oldId)).resolves.toBeUndefined();
  await reopened.destroy();
  // Never outside this pod's Sheets folder.
  await expect(
    h.service.discardLog?.("https://pod.example/bob/sheets/x/", oldId),
  ).rejects.toThrow();
});

// AUTHORED-BY Claude Opus 5.5
it("closes this browser's live writer on the old log before discarding it, and a peer's late append retires and cleans up (review M5)", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Live", snapshot: base });
  const oldId = book.snapshot.id as string;
  const oldLog = `${book.container}collab/${oldId}/`;
  const head = async (url: string) => (await h.options.fetch(url, { method: "HEAD" })).status;
  // A peer tab (its own service over the same pod) also writes the old log.
  const { createWorkbookService } = await import("../src/apps/sheets/lib/workbook");
  const peerService = createWorkbookService(h.options);
  const live = (await h.service.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  const peer = (await peerService.collaborate?.(
    book.container,
    book.snapshot,
    false,
  )) as WorkbookCollaboration;
  edit(live, "Before");
  await live.flush();

  const restored = { ...book.snapshot, id: crypto.randomUUID() };
  await h.service.save(book.container, restored, book.version, { force: true });
  // Both writers append inside their currency cache period, so neither checks first.
  edit(live, "Unsaved");
  edit(peer, "Peer");
  await peer.flush();
  // The live writer is still open: discardLog closes it before deleting its log.
  await h.service.discardLog?.(book.container, oldId);
  expect(live.isRetired).toBe(true);
  expect(await head(oldLog)).toBe(404);
  // The peer's next append recreates the old log; its currency check finds the workbook
  // replaced and deletes what it wrote, then the empty log folder.
  edit(peer, "Late");
  await peer.flush().catch(() => {});
  await peer.destroy().catch(() => {});
  expect(peer.isRetired).toBe(true);
  expect(await head(oldLog)).toBe(404);
  // The live writer's teardown is idempotent: a remount's destroy awaits the same close.
  await expect(live.destroy()).resolves.toBeUndefined();
  expect(await head(`${book.container}collab/`)).toBe(200);
});
