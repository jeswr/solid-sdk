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
