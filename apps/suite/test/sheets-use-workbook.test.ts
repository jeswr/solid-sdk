// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpenedWorkbook, WorkbookService } from "../src/apps/sheets/lib/contract";
import {
  PrivateWorkbookError,
  WorkbookConflictError,
  WorkbookNotFoundError,
} from "../src/apps/sheets/lib/contract";
import { pendingSaves } from "../src/apps/sheets/lib/pending-saves";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import { act, deferred, h, mount } from "./drive-ui-dom";
import { harness, snapshot, WEBID } from "./sheets-workbook-helpers";

const context = vi.hoisted(() => ({ service: null as WorkbookService | null }));
vi.mock("../src/apps/sheets/state/service", () => ({
  useWorkbookService: () => context.service,
}));

import { useWorkbook } from "../src/apps/sheets/hooks/use-workbook";

let state: ReturnType<typeof useWorkbook>;
function Editor({ container }: { container: string }) {
  state = useWorkbook(container);
  return null;
}
async function setup(online = true) {
  const pod = await harness();
  const book = await pod.service.create({ title: "Hook", snapshot: snapshot() });
  context.service = pod.service;
  vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(online);
  return { ...pod, book };
}
afterEach(() => vi.restoreAllMocks());

describe("workbook editor lifecycle", () => {
  it("keeps a published restore successful when the follow-up reload fails", async () => {
    const { book, service } = await setup();
    const editor = await mount(h(Editor, { container: book.container }));
    const open = vi.spyOn(service, "open");
    open.mockRejectedValueOnce(new Error("offline"));
    const restored = { ...snapshot("Restored"), id: crypto.randomUUID() };
    await act(async () => {
      await expect(state.restore(restored)).resolves.toBeUndefined();
    });
    expect(state.workbook?.snapshot.id).toBe(restored.id);
    await editor.unmount();
  });

  // AUTHORED-BY Claude Opus 5.5
  it("discards the superseded co-editing log after a published restore (sst-kk7a)", async () => {
    const { book, service } = await setup();
    const editor = await mount(h(Editor, { container: book.container }));
    const discard = vi.spyOn(service, "discardLog").mockRejectedValueOnce(new Error("offline"));
    const restored = { ...snapshot("Restored"), id: crypto.randomUUID() };
    await act(async () => {
      await state.restore(restored);
    });
    expect(discard).toHaveBeenCalledWith(book.container, book.snapshot.id);
    // Restoring under the same instance id keeps its log.
    await act(async () => {
      await state.restore({ ...snapshot("Again"), id: restored.id });
    });
    expect(discard).toHaveBeenCalledTimes(1);
    // A service without discardLog restores all the same.
    const { discardLog: _, ...rest } = service;
    context.service = rest as WorkbookService;
    await editor.unmount();
    const again = await mount(h(Editor, { container: book.container }));
    const id = state.workbook?.snapshot.id;
    await act(async () => {
      await expect(
        state.restore({ ...snapshot("Third"), id: crypto.randomUUID() }),
      ).resolves.toBeUndefined();
    });
    expect(state.workbook?.snapshot.id).not.toBe(id);
    expect(discard).toHaveBeenCalledTimes(1);
    await again.unmount();
  });

  it("opens and reloads a shared route using the recipient's distinct storage root", async () => {
    const { book, options, service } = await setup(false);
    const ownerEntry = pendingSaves.acquire(service, book);
    ownerEntry.setOnline(false);
    const ownerEdit = snapshot("Alice's pending edit");
    ownerEntry.schedule(() => ownerEdit);
    await ownerEntry.flush();
    const recipient = createWorkbookService({
      ...options,
      publicFetch: options.fetch,
      podRoot: "https://pod.example/bob/",
      webId: "https://pod.example/bob/profile/card#me",
    });
    context.service = recipient;
    const own = vi.spyOn(recipient, "open");
    const shared = vi.spyOn(recipient, "openShared");
    const editor = await mount(h(Editor, { container: book.container }));
    expect(state.error).toBeUndefined();
    expect(state.readOnly).toBe(true);
    expect(state.workbook?.snapshot).toEqual(book.snapshot);
    await act(async () => {
      expect(await state.reload()).toEqual(book.snapshot);
    });
    expect(own).not.toHaveBeenCalled();
    expect(shared).toHaveBeenCalledTimes(2);
    expect(ownerEntry.workbook.snapshot).toEqual(ownerEdit);
    expect(ownerEntry.workbook.readOnly).not.toBe(true);
    shared.mockRejectedValueOnce(new WorkbookNotFoundError(book.container));
    await act(async () => {
      await expect(state.reload()).rejects.toMatchObject({ reason: "missing" });
    });
    shared.mockRejectedValueOnce(new WorkbookNotFoundError(book.container));
    await act(() => state.retryOpen());
    expect(pendingSaves.get(book.container, WEBID)).toBe(ownerEntry);
    expect(ownerEntry.dirty).toBe(true);
    await editor.unmount();
    pendingSaves.drop(book.container, WEBID);
  });
  it("reuses offline pending edits on reopen and saves them after navigating away again", async () => {
    const { service, book } = await setup(false);
    const open = vi.spyOn(service, "open");
    const first = await mount(h(Editor, { container: book.container }));
    const local = snapshot("Offline\nedit");
    let alive = true;
    await act(() =>
      state.scheduleSave(() => {
        if (!alive) throw new Error("Disposed");
        return local;
      }),
    );
    await first.unmount();
    alive = false;
    const second = await mount(h(Editor, { container: book.container }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(state.workbook?.snapshot).toEqual(local);
    expect(state.status).toBe("offline");
    await second.unmount();
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await pendingSaves.get(book.container, WEBID)?.flush();
    expect((await service.open(book.container)).snapshot).toEqual(local);
    expect(pendingSaves.get(book.container, WEBID)).toBeUndefined();
  });

  it("reopens a detached conflict and supports load theirs, keep mine and discard", async () => {
    const { service, book } = await setup();
    const first = await mount(h(Editor, { container: book.container }));
    await service.rename(book.container, "Remote title", book.version);
    await act(async () => {
      state.scheduleSave(() => snapshot("Mine\nedit"));
      await state.flush();
    });
    expect(state.status).toBe("conflict");
    await first.unmount();
    const second = await mount(h(Editor, { container: book.container }));
    expect(state.status).toBe("conflict");
    let loaded: unknown;
    const onLoad = vi.fn();
    await act(async () => {
      loaded = await state.reload(onLoad);
    });
    expect(loaded).toEqual(book.snapshot);
    expect(onLoad).toHaveBeenCalledExactlyOnceWith(book.snapshot, state.version?.snapshotEtag);
    expect(state.metadata?.title).toBe("Remote title");
    await act(async () => {
      state.rename("Local title");
      await state.flush();
    });
    expect(state.metadata?.title).toBe("Local title");
    const save = vi
      .spyOn(service, "save")
      .mockRejectedValueOnce(new WorkbookConflictError(book.container));
    const mine = snapshot("Keep\nmine");
    await act(async () => {
      state.scheduleSave(() => mine);
      await state.flush();
      await state.retry(true);
    });
    expect(save.mock.calls.at(-1)?.[3]?.force).toBe(true);
    expect(state.workbook?.snapshot).toEqual(mine);
    await act(async () => {
      state.scheduleSave(() => snapshot("Discard\nme"));
      state.discard();
      await state.retry();
    });
    expect(state.status).toBe("saved");
    await second.unmount();
  });

  it("flushes on pagehide and hidden visibility, while retaining the unload guard for edits", async () => {
    const { service, book } = await setup();
    const editor = await mount(h(Editor, { container: book.container }));
    const save = vi.spyOn(service, "save");
    await act(() => state.scheduleSave(() => snapshot("First\nedit")));
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
    await act(async () => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(save).not.toHaveBeenCalled();
      window.dispatchEvent(new Event("pagehide"));
      await state.flush();
    });
    await act(async () => {
      state.scheduleSave(() => snapshot("Second\nedit"));
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await state.flush();
    });
    expect(save).toHaveBeenCalledTimes(2);
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    await editor.unmount();
  });

  it("reports open errors, retries, and ignores a late successful open after unmount", async () => {
    const { service, book } = await setup();
    const error = new Error("Read failed");
    const open = vi.spyOn(service, "open").mockRejectedValueOnce(error);
    const editor = await mount(h(Editor, { container: book.container }));
    expect(state.error).toBe(error);
    await act(() => state.retryOpen());
    expect(state.error).toBeUndefined();
    expect(state.workbook?.container).toBe(book.container);
    await editor.unmount();
    const waiting = deferred<OpenedWorkbook>();
    open.mockReturnValueOnce(waiting.promise);
    const late = await mount(h(Editor, { container: book.container }));
    await act(async () => {
      state.scheduleSave(() => snapshot());
      state.rename("Not loaded");
      await state.retry();
      await state.flush();
      state.discard();
    });
    await late.unmount();
    await act(() => waiting.resolve(book));
    expect(pendingSaves.get(book.container, WEBID)).toBeUndefined();
  });

  it("ignores a late failed open and permits a read without an attached writer", async () => {
    const { service, book } = await setup();
    const waiting = deferred<OpenedWorkbook>();
    const open = vi.spyOn(service, "open").mockReturnValueOnce(waiting.promise);
    const editor = await mount(h(Editor, { container: book.container }));
    window.dispatchEvent(new Event("pagehide"));
    await editor.unmount();
    await act(() => waiting.reject(new Error("Late failure")));
    open.mockResolvedValue(book);
    expect(await state.reload()).toEqual(book.snapshot);
    expect(pendingSaves.get(book.container, WEBID)).toBeUndefined();
  });

  it("validates pending entries on reopen and drops deleted workbooks instead of showing cached data", async () => {
    const { service, book } = await setup(false);
    const editor = await mount(h(Editor, { container: book.container }));
    await act(() => state.scheduleSave(() => snapshot("Offline\nedit")));
    await editor.unmount();
    expect(pendingSaves.get(book.container, WEBID)?.dirty).toBe(true);
    await service.remove(book.container);
    const reopened = await mount(h(Editor, { container: book.container }));
    expect(state.error).toBeInstanceOf(WorkbookNotFoundError);
    expect(state.workbook).toBeNull();
    expect(pendingSaves.get(book.container, WEBID)).toBeUndefined();
    const save = vi.spyOn(service, "save");
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(false);
    expect(save).not.toHaveBeenCalled();
    await reopened.unmount();
  });

  it("ignores stale not-found responses after another editor has acquired pending data", async () => {
    const { service, book } = await setup(false);
    const waiting = deferred<OpenedWorkbook>();
    vi.spyOn(service, "open").mockReturnValueOnce(waiting.promise);
    const editor = await mount(h(Editor, { container: book.container }));
    await editor.unmount();
    const entry = pendingSaves.acquire(service, book);
    entry.setOnline(false);
    entry.schedule(() => snapshot("Newer\nedit"));
    await act(() => waiting.reject(new WorkbookNotFoundError(book.container)));
    expect(pendingSaves.get(book.container, WEBID)).toBe(entry);
    pendingSaves.drop(book.container, WEBID);
  });

  it.each([
    401, 403,
  ])("keeps detached edits and the unload warning when reopen returns %s, then retries", async (status) => {
    const { service, book, setHook } = await setup(false);
    const first = await mount(h(Editor, { container: book.container }));
    const local = snapshot("Offline\nedit");
    await act(() => state.scheduleSave(() => local));
    await first.unmount();
    const pending = pendingSaves.get(book.container, WEBID);
    setHook((call) =>
      call.method === "GET" && call.url.endsWith("workbook.json")
        ? new Response(null, { status })
        : undefined,
    );
    const reopened = await mount(h(Editor, { container: book.container }));
    expect(state.error).toMatchObject({ name: "WorkbookNotFoundError", reason: "forbidden" });
    expect(state.workbook).toBeNull();
    expect(pendingSaves.get(book.container, WEBID)).toBe(pending);
    expect(pending?.workbook.snapshot).toEqual(local);
    expect(pending?.dirty).toBe(true);
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
    setHook(() => undefined);
    await act(() => state.retryOpen());
    expect(state.error).toBeUndefined();
    expect(state.workbook?.snapshot).toEqual(local);
    await reopened.unmount();
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    await pending?.flush();
    expect((await service.open(book.container)).snapshot).toEqual(local);
    expect(pendingSaves.get(book.container, WEBID)).toBeUndefined();
  });

  it("keeps pending edits when loading their version is forbidden", async () => {
    const { book, setHook } = await setup(false);
    const editor = await mount(h(Editor, { container: book.container }));
    const local = snapshot("Unsaved\nedit");
    await act(() => state.scheduleSave(() => local));
    setHook((call) =>
      call.method === "GET" && call.url.endsWith("index.ttl")
        ? new Response(null, { status: 403 })
        : undefined,
    );
    await act(async () => {
      await expect(state.reload()).rejects.toMatchObject({ reason: "forbidden" });
    });
    expect(state.error).toMatchObject({ reason: "forbidden" });
    expect(pendingSaves.get(book.container, WEBID)?.dirty).toBe(true);
    await editor.unmount();
    expect(pendingSaves.get(book.container, WEBID)?.workbook.snapshot).toEqual(local);
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
    pendingSaves.drop(book.container, WEBID);
  });

  it("drops pending data if loading their version discovers deletion, while retaining other read failures", async () => {
    const { service, book } = await setup();
    const editor = await mount(h(Editor, { container: book.container }));
    const open = vi.spyOn(service, "open");
    const transient = new Error("Read failed");
    open.mockRejectedValueOnce(transient);
    await act(async () => {
      await expect(state.reload()).rejects.toBe(transient);
    });
    expect(pendingSaves.get(book.container, WEBID)).toBeDefined();
    await service.remove(book.container);
    await act(async () => {
      await expect(state.reload()).rejects.toBeInstanceOf(WorkbookNotFoundError);
    });
    expect(state.error).toBeInstanceOf(WorkbookNotFoundError);
    expect(pendingSaves.get(book.container, WEBID)).toBeUndefined();
    await editor.unmount();
  });
});

it("suppresses detached pending saves when re-opening reveals view-only access", async () => {
  const { service, book } = await setup(false);
  const entry = pendingSaves.acquire(service, book);
  entry.setOnline(false);
  const local = snapshot("Preserved copy");
  entry.schedule(() => local);
  await entry.flush();
  vi.spyOn(service, "open").mockResolvedValue({ ...book, readOnly: true });
  const save = vi.spyOn(service, "save");
  const editor = await mount(h(Editor, { container: book.container }));
  expect(state.readOnly).toBe(true);
  expect(state.workbook?.snapshot).toEqual(local);
  await act(async () => {
    state.rename("Blocked");
    state.scheduleSave(() => snapshot());
    await state.retry();
  });
  await editor.unmount();
  expect(save).not.toHaveBeenCalled();
  expect(pendingSaves.get(book.container, WEBID)?.dirty).toBe(true);
  pendingSaves.drop(book.container, WEBID);
});

it("retains edits, title and unload protection through repeated view-only navigation after a 403", async () => {
  const { service, book, setHook } = await setup();
  const save = vi.spyOn(service, "save");
  const first = await mount(h(Editor, { container: book.container }));
  const local = snapshot("Keep this unsaved edit");
  setHook((call) => (call.method === "PUT" ? new Response(null, { status: 403 }) : undefined));
  await act(async () => {
    state.scheduleSave(() => local);
    state.rename("Unsaved title");
    await state.flush();
  });
  expect(state.readOnly).toBe(true);
  expect(state.status).toBe("error");
  await first.unmount();
  vi.spyOn(service, "open").mockResolvedValue({ ...book, readOnly: true });
  for (let navigation = 0; navigation < 3; navigation++) {
    const reopened = await mount(h(Editor, { container: book.container }));
    expect(state.readOnly).toBe(true);
    expect(state.workbook?.snapshot).toEqual(local);
    expect(state.metadata?.title).toBe("Unsaved title");
    expect(pendingSaves.get(book.container, WEBID)?.dirty).toBe(true);
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await state.retry();
      await state.flush();
    });
    await reopened.unmount();
  }
  expect(save).toHaveBeenCalledTimes(1);
  expect(pendingSaves.get(book.container, WEBID)?.dirty).toBe(true);
  pendingSaves.drop(book.container, WEBID);
});

it.each([
  true,
  false,
])("restores Write on reopen without losing retained edits (online %s)", async (online) => {
  const { service, book, pod, setHook } = await setup();
  const save = vi.spyOn(service, "save");
  const first = await mount(h(Editor, { container: book.container }));
  const local = snapshot("Retained after revocation");
  let revoked = true;
  setHook(async (call) => {
    if (call.method === "PUT" && revoked) return new Response(null, { status: 403 });
    if (call.method !== "GET") return undefined;
    const response = await pod.fetch(call.url, call.init);
    const headers = new Headers(response.headers);
    headers.set("wac-allow", `user="${revoked ? "read" : "read write"}",public=""`);
    return new Response(response.body, { status: response.status, headers });
  });
  await act(async () => {
    state.scheduleSave(() => local);
    state.rename("Retained title");
    await state.flush();
  });
  expect(state.readOnly).toBe(true);
  await first.unmount();
  const pending = pendingSaves.get(book.container, WEBID);
  const view = await mount(h(Editor, { container: book.container }));
  expect(state.readOnly).toBe(true);
  expect(state.workbook?.snapshot).toEqual(local);
  await view.unmount();
  expect(save).toHaveBeenCalledTimes(1);
  if (!online) {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("offline"));
  }
  revoked = false;
  const writable = await mount(h(Editor, { container: book.container }));
  expect(state.readOnly).toBe(false);
  expect(state.workbook?.snapshot).toEqual(local);
  expect(state.metadata?.title).toBe("Retained title");
  expect(pendingSaves.get(book.container, WEBID)).toBe(pending);
  await act(async () => {
    if (!online) {
      await state.retry();
      expect(save).toHaveBeenCalledTimes(1);
      vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
      window.dispatchEvent(new Event("online"));
    }
    await state.retry();
    await state.flush();
  });
  expect(state.status).toBe("saved");
  expect((await service.open(book.container)).snapshot).toEqual(local);
  expect((await service.open(book.container)).metadata.title).toBe("Retained title");
  await act(async () => {
    state.scheduleSave(() => snapshot("Writable again"));
    await state.flush();
  });
  expect((await service.open(book.container)).snapshot).toEqual(snapshot("Writable again"));
  await writable.unmount();
});

it("keeps a newer grant when an older account read is denied", async () => {
  const { book, options } = await setup();
  const recipient = createWorkbookService({
    ...options,
    publicFetch: options.fetch,
    podRoot: "https://pod.example/bob/",
    webId: "https://pod.example/bob/profile/card#me",
  });
  const first = { revoke: vi.fn() };
  const second = { revoke: vi.fn() };
  recipient.grantShared = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const late = deferred<OpenedWorkbook>();
  const shared = vi
    .spyOn(recipient, "openShared")
    .mockRejectedValueOnce(new PrivateWorkbookError("private"))
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(book);
  context.service = recipient;
  const editor = await mount(h(Editor, { container: book.container }));
  expect(state.error).toBeInstanceOf(PrivateWorkbookError);
  // The first account read is still in flight when consent is given again.
  await act(() => state.openWithAccount?.());
  await act(() => state.openWithAccount?.());
  expect(state.workbook?.snapshot).toEqual(book.snapshot);
  await act(async () => {
    late.reject(new PrivateWorkbookError("denied"));
    await late.promise.catch(() => undefined);
  });
  expect(first.revoke).toHaveBeenCalledOnce();
  expect(second.revoke).not.toHaveBeenCalled();
  expect(shared.mock.calls.slice(1).map(([, opts]) => opts)).toEqual([
    { account: true },
    { account: true },
  ]);
  shared.mockResolvedValueOnce(book);
  await act(async () => {
    await state.reload();
  });
  expect(shared.mock.lastCall?.[1]).toEqual({ account: true });
  await editor.unmount();
});

it.each([
  ["missing (404/410)", () => new WorkbookNotFoundError("https://pod.example/x/", "missing")],
  ["a network failure", () => new TypeError("Failed to fetch")],
])("revokes the grant when the account read fails as %s", async (_label, failure) => {
  const { book, options } = await setup();
  const recipient = createWorkbookService({
    ...options,
    publicFetch: options.fetch,
    podRoot: "https://pod.example/bob/",
    webId: "https://pod.example/bob/profile/card#me",
  });
  const handle = { revoke: vi.fn() };
  recipient.grantShared = vi.fn().mockResolvedValue(handle);
  const shared = vi
    .spyOn(recipient, "openShared")
    .mockRejectedValueOnce(new PrivateWorkbookError("private"))
    .mockRejectedValueOnce(failure());
  context.service = recipient;
  const editor = await mount(h(Editor, { container: book.container }));
  await act(() => state.openWithAccount?.());
  expect(state.error).toEqual(failure());
  expect(handle.revoke).toHaveBeenCalledOnce();
  // The revoked grant is forgotten: a retry reads anonymously again.
  shared.mockRejectedValueOnce(new PrivateWorkbookError("private"));
  await act(async () => state.retryOpen());
  expect(shared.mock.calls.map(([, opts]) => opts)).toEqual([
    undefined,
    { account: true },
    undefined,
  ]);
  expect(handle.revoke).toHaveBeenCalledOnce();
  await editor.unmount();
});

it("starts both Sheets grants within the consent click", async () => {
  const { book, options } = await setup();
  const grantResource = vi.fn(async (_url: string) => ({ revoke: vi.fn() }));
  const recipient = createWorkbookService({
    ...options,
    publicFetch: options.fetch,
    podRoot: "https://pod.example/bob/",
    webId: "https://pod.example/bob/profile/card#me",
    grantResource,
  });
  vi.spyOn(recipient, "openShared")
    .mockRejectedValueOnce(new PrivateWorkbookError("private"))
    .mockResolvedValueOnce(book);
  context.service = recipient;
  const editor = await mount(h(Editor, { container: book.container }));
  await act(async () => {
    const opening = state.openWithAccount?.();
    // Both grants are dispatched synchronously inside the click, before any await.
    expect(grantResource.mock.calls).toEqual([
      [`${book.container}index.ttl`],
      [`${book.container}workbook.json`],
    ]);
    await opening;
  });
  expect(state.workbook?.snapshot).toEqual(book.snapshot);
  await editor.unmount();
});
