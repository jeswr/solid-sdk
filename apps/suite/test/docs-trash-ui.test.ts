// AUTHORED-BY Codex
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BatchResult } from "../src/apps/drive/lib/operations/operations";
import { TrashIndexWarning } from "../src/apps/drive/lib/operations/operations";
import type { TrashEntry } from "../src/apps/drive/lib/operations/trash-index";
import type { PodSession } from "../src/lib/session/pod-session";

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  restore: vi.fn(),
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));
vi.mock("@jeswr/suite-ui", () => ({ toast: mocks.toast }));
vi.mock("../src/apps/docs/editor/operations", () => ({
  deleteDocument: mocks.remove,
  restoreDocument: mocks.restore,
}));

import { trashDocumentsWithUndo } from "../src/apps/docs/components/trash-actions";
import { DocumentReplacedError } from "../src/apps/docs/lib/model/incarnation";

const session = {} as PodSession;
const documents = (...urls: string[]) => urls.map((url) => ({ url, title: `Plan ${url}` }));
const entries: TrashEntry[] = ["plan.ttl", "plan/"].map((name) => ({
  url: `https://pod.test/drive/.trash/slot/${name}`,
  original: `https://pod.test/docs/${name}`,
  name,
  trashedAt: new Date("2026-10-26"),
}));
const warning = new TrashIndexWarning("index.ttl", new Error("unavailable"));
afterEach(() => vi.resetAllMocks());
describe("Docs trash feedback", () => {
  it.each([
    false,
    true,
  ])("round37 Undo passes the confirmed document URL after renamed=%s restore", async (renamed) => {
    mocks.remove.mockResolvedValue({ done: entries, failed: [] });
    const original = entries[0]?.original as string;
    const url = renamed ? "https://pod.test/docs/plan%20(restored).ttl" : original;
    mocks.restore.mockResolvedValue({
      done: [
        { entry: entries[1], url: "https://pod.test/docs/plan%20(restored)/", renamed },
        { entry: entries[0], url, renamed },
      ],
      failed: [],
    });
    const onRestored = vi.fn();
    await trashDocumentsWithUndo(documents(original), session, onRestored);
    await mocks.toast.mock.calls[0]?.[1].action.onClick();
    expect(onRestored).toHaveBeenCalledExactlyOnceWith(new Map([[original, url]]));
  });

  it("passes the version shown when the selected document predates identifiers", async () => {
    mocks.remove.mockResolvedValue({ done: entries, failed: [] });
    await trashDocumentsWithUndo([{ url: "a", title: "Plan", etag: '"one"' }], session, vi.fn());
    expect(mocks.remove).toHaveBeenCalledWith("a", session, "Plan", { etag: '"one"' });
  });

  it("asks to reopen a replacement before a new choice", async () => {
    const instanceId = crypto.randomUUID();
    const document = { url: "a", title: "Plan", instanceId };
    mocks.remove.mockRejectedValue(new DocumentReplacedError());
    expect(await trashDocumentsWithUndo([document], session, vi.fn())).toEqual([]);
    expect(mocks.remove).toHaveBeenCalledWith("a", session, "Plan", instanceId);
    expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringMatching(/open.*again/i));
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("offers Undo by name only for a complete batch, and restores both records", async () => {
    mocks.remove.mockResolvedValue({ done: entries, failed: [] });
    mocks.restore.mockResolvedValue({
      done: entries.map((entry) => ({ entry, url: entry.original, renamed: false })),
      failed: [],
    });
    const refresh = vi.fn();
    expect(await trashDocumentsWithUndo(documents("a"), session, refresh)).toEqual(["a"]);
    expect(mocks.remove).toHaveBeenCalledWith("a", session, "Plan a");
    expect(mocks.toast).toHaveBeenCalledWith(
      "Deleted “Plan a”",
      expect.objectContaining({ action: { label: "Undo", onClick: expect.any(Function) } }),
    );
    const undo = mocks.toast.mock.calls[0]?.[1].action.onClick;
    await undo();
    expect(mocks.restore).toHaveBeenCalledWith(entries, session);
    expect(mocks.toast.success).toHaveBeenCalledWith("Restored “Plan a”");
    expect(refresh).toHaveBeenCalledOnce();
  });
  const failures: BatchResult<TrashEntry>[] = [
    {
      done: [entries[0] as TrashEntry],
      failed: [{ url: "companion", error: new Error("failed") }],
    },
    { done: entries, failed: [], warnings: [warning] },
    { done: [], failed: [{ url: "document", error: new Error("failed") }], warnings: [warning] },
    { done: [], failed: [] },
  ];
  it.each(
    failures,
  )("never claims success or offers Undo for a failed or warned batch (%#)", async (result) => {
    mocks.remove.mockResolvedValue(result);
    expect(await trashDocumentsWithUndo(documents("a"), session, vi.fn())).toEqual([]);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalled();
    if (result.warnings?.length) expect(mocks.toast.error).toHaveBeenCalledWith(warning.message);
  });
  it.each([
    "partial",
    "warning",
    "throw",
  ])("never claims a successful Undo after %s restore", async (failure) => {
    mocks.remove.mockResolvedValue({ done: entries, failed: [] });
    if (failure === "throw") mocks.restore.mockRejectedValue(new Error("offline"));
    else
      mocks.restore.mockResolvedValue(
        failure === "warning"
          ? { done: entries, failed: [], warnings: [warning] }
          : { done: [entries[0]], failed: [{ url: "companion", error: new Error("failed") }] },
      );
    await trashDocumentsWithUndo(documents("a"), session, vi.fn());
    await mocks.toast.mock.calls[0]?.[1].action.onClick();
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalled();
  });
  it("moves several documents at once and brings them all back with one Undo", async () => {
    mocks.remove.mockResolvedValue({ done: entries, failed: [] });
    mocks.restore.mockResolvedValue({
      done: entries.map((entry) => ({ entry, url: entry.original, renamed: false })),
      failed: [],
    });
    mocks.toast.loading.mockReturnValue(7);
    const refresh = vi.fn();
    expect(await trashDocumentsWithUndo(documents("a", "b"), session, refresh)).toEqual(["a", "b"]);
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
      "Deleted 2 documents",
      expect.objectContaining({ action: { label: "Undo", onClick: expect.any(Function) } }),
    );
    await mocks.toast.mock.calls[0]?.[1].action.onClick();
    expect(mocks.restore).toHaveBeenCalledTimes(2);
    expect(mocks.toast.loading).toHaveBeenCalledWith("Restoring 2 documents…");
    expect(mocks.toast.dismiss).toHaveBeenCalledWith(7);
    expect(mocks.toast.success).toHaveBeenCalledWith("Restored 2 documents");
    expect(refresh).toHaveBeenCalledOnce();
  });
  it("offers Undo only for the documents that moved, and says when one could not", async () => {
    mocks.remove
      .mockResolvedValueOnce({ done: entries, failed: [] })
      .mockRejectedValueOnce(new Error("offline"));
    mocks.restore.mockRejectedValue(new Error("offline"));
    const refresh = vi.fn();
    expect(await trashDocumentsWithUndo(documents("a", "b", "c"), session, refresh)).toEqual(["a"]);
    expect(mocks.remove).toHaveBeenCalledTimes(2);
    expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't delete “Plan b”. Try again.");
    expect(mocks.toast.mock.calls[0]?.[0]).toBe("Deleted “Plan a”");
    await mocks.toast.mock.calls[0]?.[1].action.onClick();
    expect(mocks.toast.success).not.toHaveBeenCalled();
    expect(mocks.toast.dismiss).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
  });
  // On a server that takes long over it, nothing used to be said, or offered, until it was done.
  it.each([
    ["", []],
    [" of which a part could not be moved", [{ url: "a", error: new Error("no") }]],
  ])("takes back a deletion that is still under way%s", async (_case, failed) => {
    const gate = Promise.withResolvers<BatchResult<TrashEntry>>();
    mocks.remove.mockReturnValue(gate.promise);
    mocks.restore.mockResolvedValue({
      done: entries.map((entry) => ({ entry, url: entry.original, renamed: false })),
      failed: [],
    });
    for (const id of [1, 2, 3]) mocks.toast.loading.mockReturnValueOnce(id);
    const refresh = vi.fn();
    const running = trashDocumentsWithUndo(documents("a", "b"), session, refresh);
    expect(mocks.toast.loading).toHaveBeenCalledWith("Deleting 2 documents…", expect.anything());
    mocks.toast.loading.mock.calls[0]?.[1].action.onClick();
    // Said at once, as the server can take a while to finish what it is at.
    expect(mocks.toast.loading).toHaveBeenLastCalledWith("Restoring 2 documents…");
    expect(mocks.restore).not.toHaveBeenCalled();
    gate.resolve({ done: entries, failed });
    // The second one is left where it is.
    expect(await running).toEqual(["a"]);
    expect(mocks.remove).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(mocks.toast.success).toHaveBeenCalledWith("Restored “Plan a”");
    expect(mocks.toast.dismiss.mock.calls).toEqual([[2], [3]]);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });
  it("offers nothing to undo when nothing moved", async () => {
    mocks.remove.mockResolvedValue({ done: [], failed: [{ url: "a", error: new Error("no") }] });
    expect(await trashDocumentsWithUndo(documents("a"), session, vi.fn())).toEqual([]);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalled();
  });
});

describe("keeping a move to Trash together", () => {
  afterEach(() => vi.unstubAllGlobals());
  const closing = () => {
    const event = new Event("beforeunload", { cancelable: true });
    Object.defineProperty(event, "returnValue", { writable: true, value: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  it("asks before closing while Delete or Undo is still moving the document", async () => {
    vi.stubGlobal("window", new EventTarget());
    const deletion = Promise.withResolvers<BatchResult<TrashEntry>>();
    const undo = Promise.withResolvers<{ done: never[]; failed: never[] }>();
    mocks.remove.mockReturnValue(deletion.promise);
    mocks.restore.mockReturnValue(undo.promise);
    expect(closing()).toBe(false);
    const work = trashDocumentsWithUndo(documents("a"), session, vi.fn());
    const held = closing();
    deletion.resolve({ done: entries, failed: [] });
    await work;
    expect(held).toBe(true);
    expect(closing()).toBe(false);
    const back = mocks.toast.mock.calls[0]?.[1].action.onClick();
    const restoring = closing();
    undo.resolve({ done: [], failed: [] });
    await back;
    expect(restoring).toBe(true);
    expect(closing()).toBe(false);
  });
  it("runs a requested Undo once and leaves another signed-in account alone", async () => {
    mocks.remove.mockResolvedValue({ done: entries, failed: [] });
    mocks.restore.mockResolvedValue({
      done: [{ entry: entries[0], url: "a", renamed: false }],
      failed: [],
    });
    let active = true;
    const original = { ...session, active: () => active };
    await trashDocumentsWithUndo(documents("a"), original, vi.fn());
    const undo = mocks.toast.mock.calls[0]?.[1].action.onClick;
    await Promise.all([undo(), undo()]);
    expect(mocks.restore).toHaveBeenCalledOnce();
    await trashDocumentsWithUndo(documents("b"), original, vi.fn());
    active = false;
    await mocks.toast.mock.calls[1]?.[1].action.onClick();
    expect(mocks.restore).toHaveBeenCalledOnce();
  });
});
