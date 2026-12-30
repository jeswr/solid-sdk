// AUTHORED-BY Claude Opus 5.6
// A writer whose saves meet somebody else's: what it merges, and when it stops and asks.
import { expect, it, vi } from "vitest";
import {
  type OpenedWorkbook,
  type Snapshot,
  WorkbookConflictError,
  WorkbookNotFoundError,
  type WorkbookService,
} from "../src/apps/sheets/lib/contract";
import { createPendingSaves } from "../src/apps/sheets/lib/pending-saves";

const container = "https://pod.example/alice/sheets/budget/";
const snap = (value: string): Snapshot => ({ id: "one", value });
const book = (value: string, etag: string, more: Partial<OpenedWorkbook> = {}): OpenedWorkbook =>
  ({
    container,
    snapshot: snap(value),
    metadata: { title: "Budget" },
    version: { snapshotEtag: etag },
    ...more,
  }) as unknown as OpenedWorkbook;

function setup(service: Partial<WorkbookService> = {}) {
  let revision = 1;
  const save = vi.fn(async (_container: string, _snapshot: Snapshot) => ({
    ...book("", `"${++revision}"`),
    snapshot: undefined,
  }));
  const latest = vi.fn(async () => book("theirs", '"7"'));
  const merge = vi.fn((_c: string, _base: Snapshot, mine: Snapshot, theirs: Snapshot) => ({
    snapshot: snap(`${mine.value}+${theirs.value}`),
    adopted: true,
  }));
  const full = { webId: "me", save, latest, merge, ...service } as unknown as WorkbookService;
  const registry = createPendingSaves();
  const entry = registry.acquire(full, book("first", '"1"'));
  const detach = entry.subscribe(() => {});
  return { save, latest, merge, registry, entry, detach };
}
const conflict = () => Promise.reject(new WorkbookConflictError("changed"));

it("asks the person when the storage can't merge, or keeps changing underneath", async () => {
  const plain = setup({ latest: undefined, merge: undefined } as never);
  plain.save.mockImplementation(conflict);
  plain.entry.schedule(() => snap("mine"));
  await plain.entry.flush();
  expect(plain.entry.status).toBe("conflict");

  const busy = setup();
  busy.save.mockImplementation(conflict);
  busy.entry.schedule(() => snap("mine"));
  await busy.entry.flush();
  expect(busy.entry.status).toBe("conflict");
  expect(busy.latest).toHaveBeenCalledTimes(5);
  expect(busy.entry.dirty).toBe(true);
  expect(busy.entry.workbook.snapshot).toEqual(snap("mine"));
});

it("stops, keeping the edit, when the other save shows this account can only read", async () => {
  const f = setup();
  f.save.mockImplementationOnce(conflict);
  f.latest.mockResolvedValue(book("theirs", '"7"', { readOnly: true }));
  f.entry.schedule(() => snap("mine"));
  await f.entry.flush();
  expect(f.save).toHaveBeenCalledOnce();
  expect(f.entry.workbook.readOnly).toBe(true);
  expect(f.entry.dirty).toBe(true);
  expect(f.entry.workbook.snapshot).toEqual(snap("mine"));
});

it("writes nothing more for a workbook deleted while it was reading the other save", async () => {
  const f = setup();
  f.save.mockImplementationOnce(conflict);
  f.latest.mockImplementation(async () => {
    f.entry.drop();
    return book("theirs", '"7"');
  });
  f.entry.schedule(() => snap("mine"));
  await f.entry.flush();
  expect(f.save).toHaveBeenCalledOnce();
  expect(f.merge).not.toHaveBeenCalled();
});

it("keeps a name typed here over one changed elsewhere", async () => {
  const f = setup();
  f.save.mockImplementationOnce(conflict);
  f.latest.mockResolvedValue(book("theirs", '"7"', { metadata: { title: "Hers" } as never }));
  f.entry.rename("Mine");
  await f.entry.flush();
  expect(f.save.mock.calls.at(-1)).toEqual([
    container,
    snap("first+theirs"),
    expect.objectContaining({ snapshotEtag: '"7"' }),
    expect.objectContaining({ title: "Mine" }),
  ]);
});

it("shows another person's save once, and only when there is something to show", async () => {
  const f = setup();
  const show = vi.fn(() => snap("shown"));
  f.entry.catchUp(show);
  expect(show).not.toHaveBeenCalled();
  await f.entry.refresh('"7"');
  expect(f.entry.behind).toBe(true);
  // An edit made meanwhile goes first.
  f.entry.schedule(() => snap("mine"));
  f.entry.catchUp(show);
  expect(show).not.toHaveBeenCalled();
  await f.entry.flush();
  f.merge.mockImplementationOnce((_c, _b, mine) => ({ snapshot: mine, adopted: false }));
  f.entry.catchUp(show);
  expect(show).not.toHaveBeenCalled();
  expect(f.entry.behind).toBe(false);
  await f.entry.refresh('"9"');
  f.entry.catchUp(show);
  expect(show).toHaveBeenCalledOnce();
  expect(f.entry.workbook.snapshot).toEqual(snap("shown"));
});

it("takes changed access with someone else's save, and gives editing back", async () => {
  const f = setup();
  f.latest.mockResolvedValueOnce(book("theirs", '"7"', { readOnly: true }));
  await f.entry.refresh('"7"');
  expect(f.entry.workbook.readOnly).toBe(true);
  await f.entry.refresh('"8"');
  expect(f.entry.workbook.readOnly).toBeUndefined();
  f.entry.schedule(() => snap("mine"));
  await f.entry.flush();
  expect(f.save).toHaveBeenCalledOnce();
});

it("treats a spreadsheet that has gone as view only, and a lost connection as nothing", async () => {
  const f = setup();
  f.latest.mockRejectedValueOnce(new TypeError("offline"));
  await f.entry.refresh('"7"');
  expect(f.entry.workbook.readOnly).toBeUndefined();
  f.latest.mockRejectedValueOnce(new WorkbookNotFoundError(container));
  await f.entry.refresh('"7"');
  expect(f.entry.workbook.readOnly).toBe(true);
});

it("leaves the screen alone when an edit, a deletion or a restore overtakes the read", async () => {
  const f = setup();
  f.latest.mockImplementationOnce(async () => {
    f.entry.schedule(() => snap("typed meanwhile"));
    return book("theirs", '"7"');
  });
  await f.entry.refresh('"7"');
  expect(f.merge).not.toHaveBeenCalled();
  expect(f.entry.workbook.version.snapshotEtag).toBe('"1"');
  await f.entry.flush();
  f.merge.mockReturnValueOnce(undefined as never);
  await f.entry.refresh('"7"');
  expect(f.entry.behind).toBe(false);
  expect(f.entry.workbook.version.snapshotEtag).toBe('"2"');
});

// The next merge has to know what the file counts of the log, or cells that another program
// writes in it afterwards look like old news and are put back.
it("starts the next merge from as much of the log as the last save counted", async () => {
  const f = setup();
  const typed = { ...snap("mine"), collaboration: { sheets: {}, stateVector: "before" } };
  f.save.mockResolvedValueOnce({
    ...book("", '"2"', { version: { snapshotEtag: '"2"', logged: "after" } as never }),
    snapshot: undefined,
  });
  f.entry.schedule(() => typed);
  await f.entry.flush();
  await f.entry.refresh('"7"');
  expect(f.merge.mock.lastCall?.[1]).toEqual({
    ...typed,
    collaboration: { sheets: {}, stateVector: "after" },
  });
});

it("keeps a refused save and its validator separate from each newer readable revision", async () => {
  const f = setup();
  const mine = snap("mine");
  let shown = mine;
  f.entry.schedule(() => shown);
  f.entry.setReadOnly(true);
  const retained = f.entry.edit;
  const show = vi.fn((data: Snapshot) => {
    shown = data;
    return shown;
  });
  f.latest.mockRejectedValueOnce(new TypeError("offline"));
  await f.entry.refresh('"7"');
  expect(f.entry.behind).toBe(false);
  expect(f.entry.sharedView?.snapshot).toEqual(snap("first"));
  await f.entry.refresh('"7"');
  f.entry.catchUp(show);
  await f.entry.refresh('"7"');
  expect(f.latest).toHaveBeenCalledTimes(2);
  expect(show).toHaveBeenCalledWith(snap("theirs"), '"7"');
  f.latest.mockResolvedValueOnce(book("again", '"8"', { readOnly: true }));
  await f.entry.refresh('"8"');
  f.entry.catchUp(show);
  expect(f.entry.sharedView?.snapshot).toEqual(snap("again"));
  expect(f.entry.workbook.snapshot).toEqual(mine);
  expect(f.entry.workbook.version.snapshotEtag).toBe('"1"');
  expect(f.entry.edit).toBe(retained);
  f.detach();
  expect(f.entry.workbook.snapshot).toEqual(mine);
  await f.entry.retry();
  expect(f.save).not.toHaveBeenCalled();
  expect(f.merge).not.toHaveBeenCalled();
});

it("lets a newer revision overtake a delayed read and ignores the old response", async () => {
  const f = setup();
  f.entry.schedule(() => snap("kept"));
  f.entry.setReadOnly();
  const late = Promise.withResolvers<OpenedWorkbook>();
  f.latest.mockReturnValueOnce(late.promise).mockResolvedValueOnce(book("new", '"3"'));
  const first = f.entry.refresh('"2"');
  await f.entry.refresh('"2"');
  await f.entry.refresh('"3"');
  late.resolve(book("old", '"2"'));
  await first;
  expect(f.latest).toHaveBeenCalledTimes(2);
  const show = vi.fn((data: Snapshot) => data);
  f.entry.catchUp(show);
  expect(show).toHaveBeenCalledExactlyOnceWith(snap("new"), '"3"');
  f.entry.discard();
  f.detach();
});

it("keeps the newer reader current when a superseded read fails", async () => {
  const f = setup();
  f.entry.setReadOnly();
  const late = Promise.withResolvers<OpenedWorkbook>();
  f.latest
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(book("new", '"3"', { readOnly: true }));
  const first = f.entry.refresh('"2"');
  await f.entry.refresh('"3"');
  late.reject(new WorkbookNotFoundError(container));
  await first;
  expect(f.entry.outdated).toBe(false);
  f.entry.catchUp((next) => next);
  expect(f.entry.workbook.snapshot).toEqual(snap("new"));
});

it("leaves an editor on its own log until the replacement is opened", async () => {
  const f = setup();
  f.latest.mockResolvedValueOnce(book("", '"2"', { snapshot: { id: "different" } }));
  await f.entry.refresh('"2"');
  expect(f.entry.workbook.snapshot).toEqual(snap("first"));
  expect(f.entry.outdated).toBe(false);
  expect(f.merge).not.toHaveBeenCalled();
});

it("leaves a replacement and a changed access decision to the next open", async () => {
  const f = setup();
  f.entry.schedule(() => snap("kept"));
  f.entry.setReadOnly();
  f.latest.mockResolvedValueOnce(book("", '"2"', { snapshot: { id: "different" } }));
  await f.entry.refresh('"2"');
  expect(f.entry.behind).toBe(false);
  f.latest.mockImplementationOnce(async () => {
    f.entry.reset(book("replacement", '"8"'));
    return book("old", '"3"');
  });
  await f.entry.refresh('"3"');
  expect(f.entry.workbook.snapshot).toEqual(snap("replacement"));
  expect(f.entry.behind).toBe(false);
});

it("applies an unedited reader's saved layout as it stands, then hands back a clean grid", async () => {
  const f = setup();
  f.latest.mockResolvedValueOnce(book("reader", '"2"', { readOnly: true }));
  await f.entry.refresh('"2"');
  f.entry.catchUp((data) => data);
  expect(f.entry.workbook.snapshot).toEqual(snap("reader"));
  expect(f.entry.dirty).toBe(false);
  expect(f.merge).not.toHaveBeenCalled();
  await f.entry.refresh('"7"');
  expect(f.entry.workbook.readOnly).toBeUndefined();
  expect(f.entry.status).toBe("saved");
});

it("keeps the last edit typed while a save was waiting for a refusal", async () => {
  const f = setup();
  const pending = Promise.withResolvers<never>();
  f.save.mockReturnValueOnce(pending.promise);
  f.entry.schedule(() => snap("first edit"));
  const saving = f.entry.flush();
  await Promise.resolve();
  const last = snap("last edit");
  f.entry.schedule(() => last);
  pending.reject(Object.assign(new Error("View only"), { status: 403 }));
  await saving;
  expect(f.entry.workbook.readOnly).toBe(true);
  expect(f.entry.workbook.snapshot).toEqual(last);
  const screen = vi.fn(() => snap("now on screen"));
  f.entry.follow(screen);
  await f.entry.refresh('"7"');
  f.entry.catchUp(screen);
  expect(f.entry.workbook.snapshot).toEqual(last);
  f.entry.discard();
  f.detach();
});

it("follows a view-only file even when its layout cannot be merged with this edit", async () => {
  const f = setup({ merge: () => undefined });
  f.save.mockImplementationOnce(conflict);
  const next = book("shared", '"7"', { readOnly: true });
  f.latest.mockResolvedValueOnce(next);
  f.entry.schedule(() => snap("local"));
  await f.entry.flush();
  expect(f.entry.workbook.readOnly).toBe(true);
  expect(f.entry.workbook.snapshot).toEqual(snap("local"));
  expect(f.entry.workbook.version.snapshotEtag).toBe('"1"');
  expect(f.entry.sharedView).toEqual(next);
  expect(f.entry.status).toBe("error");
  f.entry.setOnline(true);
  await f.entry.retry(true);
  expect(f.save).toHaveBeenCalledOnce();
});

it("checks access again before publishing a merge requested before a refusal", async () => {
  const f = setup();
  f.save.mockImplementationOnce(conflict);
  f.latest.mockImplementationOnce(async () => {
    f.entry.setReadOnly(true);
    return book("other", '"7"');
  });
  f.entry.schedule(() => snap("local"));
  await f.entry.flush();
  expect(f.entry.workbook.readOnly).toBe(true);
  expect(f.entry.workbook.snapshot).toEqual(snap("local"));
  expect(f.entry.workbook.version.snapshotEtag).toBe('"1"');
  expect(f.save).toHaveBeenCalledOnce();
});

it("checks access when a scheduled save reaches the writer", async () => {
  const f = setup();
  f.entry.schedule(() => snap("local"));
  const submitted = f.entry.flush();
  f.entry.setReadOnly(true);
  await submitted;
  expect(f.save).not.toHaveBeenCalled();
  expect(f.entry.dirty).toBe(true);
  expect(f.entry.workbook.snapshot).toEqual(snap("local"));
});

it.each([
  400, 403, 405, 413, 415, 422,
])("keeps a copy and stops sending after a permanent refusal (%i)", async (status) => {
  const f = setup();
  f.save.mockRejectedValueOnce(
    new Error("Save failed", { cause: Object.assign(new Error("Refused"), { status }) }),
  );
  f.entry.schedule(() => snap("local"));
  await f.entry.flush();
  expect(f.entry.workbook.readOnly).toBe(true);
  expect(f.entry.sharedView?.snapshot).toEqual(snap("first"));
  expect(f.entry.workbook.snapshot).toEqual(snap("local"));
  f.entry.setOnline(true);
  await f.entry.retry();
  expect(f.save).toHaveBeenCalledOnce();
});

it.each([
  401, 408, 425, 429, 503, 507,
])("keeps retry available for a temporary failure (%i)", async (status) => {
  const f = setup();
  f.save.mockRejectedValueOnce(Object.assign(new Error("Try again"), { status }));
  f.entry.schedule(() => snap("local"));
  await f.entry.flush();
  expect(f.entry.workbook.readOnly).toBeUndefined();
  await f.entry.retry();
  expect(f.save).toHaveBeenCalledTimes(2);
  expect(f.entry.dirty).toBe(false);
});

it("marks a reader behind an unreadable revision until the next complete read", async () => {
  const f = setup();
  f.entry.schedule(() => snap("stay here"));
  f.entry.setReadOnly();
  f.latest.mockRejectedValueOnce(new Error("offline"));
  await f.entry.refresh('"7"');
  expect(f.entry.outdated).toBe(true);
  expect(f.entry.workbook.snapshot).toEqual(snap("stay here"));
  await f.entry.refresh('"7"');
  expect(f.entry.outdated).toBe(false);
  f.entry.catchUp(() => {
    throw new Error("Unreadable resource");
  });
  expect(f.entry.outdated).toBe(true);
  expect(f.entry.behind).toBe(false);
  expect(f.entry.dirty).toBe(true);
  f.entry.setReadOnly(true, book("reloaded", '"8"'));
  expect(f.entry.outdated).toBe(false);
  expect(f.entry.sharedView?.snapshot).toEqual(snap("reloaded"));
  expect(f.entry.workbook.snapshot).toEqual(snap("stay here"));
});

it("keeps the last reader and indicates a replacement until reopening the right log", async () => {
  const f = setup();
  f.entry.setReadOnly();
  const next = book("next", '"2"', { snapshot: { id: "new" } });
  f.latest.mockResolvedValueOnce(next);
  await f.entry.refresh('"2"');
  expect(f.entry.outdated).toBe(true);
  expect(f.entry.workbook.snapshot).toEqual(snap("first"));
  f.entry.reset(next);
  expect(f.entry.outdated).toBe(false);
  expect(f.entry.workbook.snapshot).toEqual(next.snapshot);
});

it("follows a reloaded reader's new instance while the original file remains recoverable", async () => {
  const f = setup();
  f.entry.schedule(() => snap("held"));
  const next = book("", '"2"', { readOnly: true, snapshot: { id: "new" } });
  f.entry.setReadOnly(true, next);
  const updated = { id: "new", value: "later" };
  f.latest.mockResolvedValueOnce(book("", '"3"', { readOnly: true, snapshot: updated }));
  await f.entry.refresh('"3"');
  const show = vi.fn((data: Snapshot) => data);
  f.entry.catchUp(show);
  expect(show).toHaveBeenCalledWith(updated, '"3"');
  expect(f.entry.outdated).toBe(false);
  expect(f.entry.workbook.snapshot).toEqual(snap("held"));
  expect(f.entry.workbook.version.snapshotEtag).toBe('"1"');
});

it("pauses edits made while a read that reports view-only access is in flight", async () => {
  const f = setup();
  const later = Promise.withResolvers<OpenedWorkbook>();
  f.latest.mockReturnValueOnce(later.promise);
  const reading = f.entry.refresh('"2"');
  f.entry.schedule(() => snap("just typed"));
  later.resolve(book("published", '"2"', { readOnly: true }));
  await reading;
  await f.entry.flush();
  expect(f.save).not.toHaveBeenCalled();
  expect(f.entry.workbook.readOnly).toBe(true);
  expect(f.entry.sharedView?.snapshot).toEqual(snap("published"));
  expect(f.entry.workbook.snapshot).toEqual(snap("just typed"));
  expect(f.entry.dirty).toBe(true);
});
