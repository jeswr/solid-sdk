// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearOfflineCopy,
  legacyOfflineCopyName,
  loadOfflineCopy,
  offlineCopyName,
  saveOfflineCopy,
} from "../src/apps/sheets/lib/collaboration/offline-copy";
import type { OpenedWorkbook, WorkbookService } from "../src/apps/sheets/lib/contract";
import { WorkbookLinkError, WorkbookNotFoundError } from "../src/apps/sheets/lib/contract";
import { pendingSaves } from "../src/apps/sheets/lib/pending-saves";
import { clearSavedCopies } from "../src/shell/lib/settings-offline";
import { act, deferred, h, mount } from "./drive-ui-dom";
import { harness, snapshot, WEBID } from "./sheets-workbook-helpers";

const context = vi.hoisted(() => ({ service: null as WorkbookService | null }));
vi.mock("../src/apps/sheets/state/service", () => ({
  useWorkbookService: () => context.service,
}));

import { useWorkbook } from "../src/apps/sheets/hooks/use-workbook";

const OTHER = "https://pod.example/bob/profile/card#me";
const SAVED = new Date("2026-11-20T09:30:00Z");

const names = async () => (await indexedDB.databases()).map((item) => item.name);
async function put(name: string, value: unknown) {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => request.result.createObjectStore("copy");
  const db = await new Promise<IDBDatabase>((resolve) => {
    request.onsuccess = () => resolve(request.result);
  });
  await new Promise((resolve) => {
    db.transaction("copy", "readwrite").objectStore("copy").put(value, "workbook").onsuccess =
      resolve;
  });
  db.close();
}

afterEach(() => vi.restoreAllMocks());

describe("offline workbook copies", () => {
  it("keeps one view-only copy per account and workbook and replaces it on save", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Budget", snapshot: snapshot() });
    expect(await loadOfflineCopy(WEBID, book.container)).toBeUndefined();
    // Looking for a copy leaves no empty database behind.
    expect(await names()).toEqual([]);
    expect(await saveOfflineCopy(WEBID, book, SAVED)).toBe(true);
    expect(await names()).toEqual([offlineCopyName(WEBID, book.container)]);
    expect(await loadOfflineCopy(WEBID, book.container)).toEqual({
      saved: SAVED,
      workbook: {
        readOnly: true,
        container: book.container,
        metadata: book.metadata,
        snapshot: book.snapshot,
        version: book.version,
      },
    });
    expect(await loadOfflineCopy(OTHER, book.container)).toBeUndefined();
    expect(await loadOfflineCopy(WEBID, `${book.container}other/`)).toBeUndefined();
    const edited = { ...book, snapshot: snapshot("Edited\n1") };
    const before = Date.now();
    expect(await saveOfflineCopy(WEBID, edited)).toBe(true);
    const latest = await loadOfflineCopy(WEBID, book.container);
    expect(latest?.workbook.snapshot).toEqual(edited.snapshot);
    expect(latest?.saved.getTime()).toBeGreaterThanOrEqual(before);
    await clearOfflineCopy(WEBID, book.container);
    expect(await names()).toEqual([]);
    expect(await loadOfflineCopy(WEBID, book.container)).toBeUndefined();
  });

  it.each([
    ["an unknown format", { format: 2 }],
    ["another workbook", { container: "https://pod.example/alice/sheets/other/" }],
    ["a missing date", { saved: "2026-11-20" }],
    ["a missing snapshot", { snapshot: undefined }],
    ["an empty snapshot", { snapshot: null }],
  ])("discards a stored record with %s", async (_label, change) => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Budget", snapshot: snapshot() });
    const name = offlineCopyName(WEBID, book.container);
    await put(name, {
      format: 1,
      container: book.container,
      metadata: book.metadata,
      snapshot: book.snapshot,
      version: book.version,
      saved: SAVED,
      ...change,
    });
    expect(await loadOfflineCopy(WEBID, book.container)).toBeUndefined();
    expect(await names()).toEqual([]);
  });

  it("never fails when storage is missing, denied or refuses the write", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Budget", snapshot: snapshot() });
    const unclonable = { ...book, snapshot: { broken: () => {} } } as unknown as OpenedWorkbook;
    expect(await saveOfflineCopy(WEBID, unclonable)).toBe(false);
    vi.stubGlobal("indexedDB", {
      open: () => {
        const request = {} as { onerror?: () => void; error: Error };
        request.error = new Error("denied");
        queueMicrotask(() => request.onerror?.());
        return request;
      },
      deleteDatabase: () => {
        throw new Error("denied");
      },
    });
    expect(await saveOfflineCopy(WEBID, book)).toBe(false);
    expect(await loadOfflineCopy(WEBID, book.container)).toBeUndefined();
    await expect(clearOfflineCopy(WEBID, book.container)).resolves.toBeUndefined();
    vi.stubGlobal("indexedDB", undefined);
    expect(await saveOfflineCopy(WEBID, book)).toBe(false);
    expect(await loadOfflineCopy(WEBID, book.container)).toBeUndefined();
    await expect(clearOfflineCopy(WEBID, book.container)).resolves.toBeUndefined();
  });

  it("is removed by Clear saved copies, which only removes suite- databases", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Budget", snapshot: snapshot() });
    expect(offlineCopyName(WEBID, book.container).startsWith("suite-")).toBe(true);
    expect(await saveOfflineCopy(WEBID, book, SAVED)).toBe(true);
    await clearSavedCopies({ databaseFactory: indexedDB });
    expect(await names()).not.toContain(offlineCopyName(WEBID, book.container));
    expect(await loadOfflineCopy(WEBID, book.container)).toBeUndefined();
  });

  it("deletes a copy left under the earlier name when loading or clearing", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Budget", snapshot: snapshot() });
    const legacy = legacyOfflineCopyName(WEBID, book.container);
    const record = {
      format: 1,
      container: book.container,
      metadata: book.metadata,
      snapshot: book.snapshot,
      version: book.version,
      saved: SAVED,
    };
    await put(legacy, record);
    // The old copy is never shown: Clear saved copies couldn't have removed it.
    expect(await loadOfflineCopy(WEBID, book.container)).toBeUndefined();
    expect(await names()).toEqual([]);
    await put(legacy, record);
    expect(await saveOfflineCopy(WEBID, book, SAVED)).toBe(true);
    await clearOfflineCopy(WEBID, book.container);
    expect(await names()).toEqual([]);
    // A storage error while dropping the old copy doesn't stop the current one loading.
    expect(await saveOfflineCopy(WEBID, book, SAVED)).toBe(true);
    const original = indexedDB.deleteDatabase.bind(indexedDB);
    vi.spyOn(indexedDB, "deleteDatabase").mockImplementation((name) => {
      if (name === legacy) throw new Error("denied");
      return original(name);
    });
    expect((await loadOfflineCopy(WEBID, book.container))?.saved).toEqual(SAVED);
    await clearOfflineCopy(WEBID, book.container);
    expect(await names()).toEqual([]);
  });

  it("removes the copy when the workbook is deleted", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Budget", snapshot: snapshot() });
    expect(pod.service.webId).toBe(WEBID);
    await saveOfflineCopy(WEBID, book);
    await pod.service.remove(book.container);
    expect(await names()).not.toContain(offlineCopyName(WEBID, book.container));
  });
});

let state: ReturnType<typeof useWorkbook>;
function Editor({ container }: { container: string }) {
  state = useWorkbook(container);
  return null;
}
const online = (value: boolean) =>
  vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(value);
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

describe("opening a workbook without a connection", () => {
  it("stores the opened workbook and each acknowledged save", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Stored", snapshot: snapshot() });
    context.service = pod.service;
    online(true);
    const editor = await mount(h(Editor, { container: book.container }));
    await settle();
    expect(state.offlineCopy).toBeUndefined();
    expect((await loadOfflineCopy(WEBID, book.container))?.workbook.snapshot).toEqual(
      book.snapshot,
    );
    const edited = snapshot("Saved\nedit");
    await act(async () => {
      state.scheduleSave(() => edited);
      await state.flush();
    });
    await settle();
    expect((await loadOfflineCopy(WEBID, book.container))?.workbook.snapshot).toEqual(edited);
    await editor.unmount();
    pendingSaves.drop(book.container, WEBID);
  });

  it("falls back to the stored copy offline, view only, and reloads on reconnect", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Offline", snapshot: snapshot() });
    await saveOfflineCopy(WEBID, book, SAVED);
    context.service = pod.service;
    online(false);
    const open = vi.spyOn(pod.service, "open").mockRejectedValue(new TypeError("Failed to fetch"));
    const editor = await mount(h(Editor, { container: book.container }));
    await settle();
    expect(state.error).toBeUndefined();
    expect(state.offlineCopy).toEqual(SAVED);
    expect(state.readOnly).toBe(true);
    expect(state.status).toBe("saved");
    expect(state.workbook?.snapshot).toEqual(book.snapshot);
    // There is no writer: edits can't be queued against a stale revision.
    expect(state.scheduleSave(() => snapshot("Ignored"))).toBeUndefined();
    expect(pendingSaves.get(book.container, WEBID)).toBeUndefined();
    await expect(state.restore(snapshot("Restored"))).rejects.toThrow("Write access required");
    open.mockRestore();
    online(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();
    expect(state.offlineCopy).toBeUndefined();
    expect(state.readOnly).toBe(false);
    expect(state.workbook?.snapshot).toEqual(book.snapshot);
    // The reconnect listener is gone once the pod's workbook is open.
    const opens = vi.spyOn(pod.service, "open");
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();
    expect(opens).not.toHaveBeenCalled();
    await editor.unmount();
    pendingSaves.drop(book.container, WEBID);
  });

  it("reloads at once when the connection returned while the copy was being read", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Back", snapshot: snapshot() });
    await saveOfflineCopy(WEBID, book, SAVED);
    context.service = pod.service;
    const status = online(false);
    const open = vi
      .spyOn(pod.service, "open")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    // The connection returns, and its `online` event fires, before the copy has been read.
    const read = indexedDB.open.bind(indexedDB);
    const spy = vi.spyOn(indexedDB, "open");
    spy.mockImplementation((name, version) => {
      if (name === offlineCopyName(WEBID, book.container)) {
        spy.mockRestore();
        status.mockReturnValue(true);
        window.dispatchEvent(new Event("online"));
      }
      return read(name, version);
    });
    const editor = await mount(h(Editor, { container: book.container }));
    await settle();
    await settle();
    expect(open).toHaveBeenCalledTimes(2);
    expect(state.error).toBeUndefined();
    expect(state.offlineCopy).toBeUndefined();
    expect(state.readOnly).toBe(false);
    expect(state.workbook?.snapshot).toEqual(book.snapshot);
    await editor.unmount();
    pendingSaves.drop(book.container, WEBID);
  });

  it("shows edits still queued from an earlier visit over the stored cells", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Queued", snapshot: snapshot() });
    await saveOfflineCopy(WEBID, book, SAVED);
    context.service = pod.service;
    online(false);
    const entry = pendingSaves.acquire(pod.service, book);
    entry.setOnline(false);
    const queued = snapshot("Queued\nedit");
    entry.schedule(() => queued);
    await entry.flush();
    vi.spyOn(pod.service, "open").mockRejectedValue(new TypeError("Failed to fetch"));
    const editor = await mount(h(Editor, { container: book.container }));
    await settle();
    expect(state.offlineCopy).toEqual(SAVED);
    expect(state.workbook?.snapshot).toEqual(queued);
    expect(state.readOnly).toBe(true);
    expect(pendingSaves.get(book.container, WEBID)).toBe(entry);
    await editor.unmount();
    pendingSaves.drop(book.container, WEBID);
  });

  it("keeps the load error when there is no copy, a connection, or a definite answer", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Errors", snapshot: snapshot() });
    context.service = pod.service;
    const open = vi.spyOn(pod.service, "open");
    const failure = new TypeError("Failed to fetch");
    // Offline with nothing stored.
    online(false);
    open.mockRejectedValue(failure);
    let editor = await mount(h(Editor, { container: book.container }));
    await settle();
    expect(state.error).toBe(failure);
    expect(state.workbook).toBeNull();
    await editor.unmount();
    await saveOfflineCopy(WEBID, book, SAVED);
    // Online: an unreachable pod is reported, not papered over with an old copy.
    online(true);
    editor = await mount(h(Editor, { container: book.container }));
    await settle();
    expect(state.error).toBe(failure);
    expect(state.offlineCopy).toBeUndefined();
    await editor.unmount();
    // Offline, but the pod already answered that the workbook is gone or the link is unsafe.
    online(false);
    for (const answer of [
      new WorkbookNotFoundError(book.container, "forbidden"),
      new WorkbookLinkError(),
    ]) {
      open.mockRejectedValue(answer);
      editor = await mount(h(Editor, { container: book.container }));
      await settle();
      expect(state.error).toBe(answer);
      expect(state.offlineCopy).toBeUndefined();
      await editor.unmount();
    }
    // A service without an account has no copies.
    open.mockRejectedValue(failure);
    context.service = { ...pod.service, webId: undefined } as unknown as WorkbookService;
    editor = await mount(h(Editor, { container: book.container }));
    await settle();
    expect(state.error).toBe(failure);
    await editor.unmount();
  });

  it("ignores a stored copy that arrives after the editor has gone", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Gone", snapshot: snapshot() });
    await saveOfflineCopy(WEBID, book, SAVED);
    context.service = pod.service;
    online(false);
    const failure = deferred<never>();
    vi.spyOn(pod.service, "open").mockReturnValue(failure.promise);
    const listen = vi.spyOn(window, "addEventListener");
    const listeners = () => listen.mock.calls.filter(([type]) => type === "online").length;
    const editor = await mount(h(Editor, { container: book.container }));
    const before = listeners();
    // The read of the stored copy starts, and the editor unmounts before it finishes.
    failure.reject(new TypeError("Failed to fetch"));
    await Promise.resolve();
    await Promise.resolve();
    await editor.unmount();
    await settle();
    expect(listeners()).toBe(before);
    expect(state.workbook).toBeNull();
  });

  it("does not store shared workbooks or open them from a copy", async () => {
    const pod = await harness();
    const book = await pod.service.create({ title: "Shared", snapshot: snapshot() });
    const { createWorkbookService } = await import("../src/apps/sheets/lib/workbook");
    const recipient = createWorkbookService({
      ...pod.options,
      publicFetch: pod.options.fetch,
      podRoot: "https://pod.example/bob/",
      webId: OTHER,
    });
    context.service = recipient;
    online(true);
    let editor = await mount(h(Editor, { container: book.container }));
    await settle();
    expect(state.workbook?.snapshot).toEqual(book.snapshot);
    expect(await loadOfflineCopy(OTHER, book.container)).toBeUndefined();
    await editor.unmount();
    await saveOfflineCopy(OTHER, book, SAVED);
    online(false);
    const failure = new TypeError("Failed to fetch");
    vi.spyOn(recipient, "openShared").mockRejectedValue(failure);
    editor = await mount(h(Editor, { container: book.container }));
    await settle();
    expect(state.error).toBe(failure);
    await editor.unmount();
  });
});
