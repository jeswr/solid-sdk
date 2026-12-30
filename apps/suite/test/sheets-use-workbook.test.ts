// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { afterEach, describe, expect, it, vi } from "vitest";
import * as deviceCopies from "../src/apps/sheets/lib/collaboration/device-copies";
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
  it("keeps a later edit when an earlier copy finishes", async () => {
    const { book } = await setup(false);
    const editor = await mount(h(Editor, { container: book.container }));
    await act(() => {
      state.scheduleSave(() => snapshot("First"));
      state.refuse();
    });
    const finish = state.discardAfterCopy();
    const entry = pendingSaves.get(book.container, WEBID);
    if (!entry) throw new Error("Missing writer");
    await act(() => {
      entry.setReadOnly(false);
      state.scheduleSave(() => snapshot("Second"));
    });
    await act(() => {
      expect(finish()).toBe(false);
    });
    expect(state.isUnsaved()).toBe(true);
    const again = state.discardAfterCopy();
    await act(() => {
      state.scheduleSave(() => snapshot("Third"));
      expect(again()).toBe(false);
      expect(state.isUnsaved()).toBe(true);
      expect(state.discardAfterCopy()()).toBe(true);
    });
    expect(state.isUnsaved()).toBe(false);
    await editor.unmount();
  });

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

  it("resumes a paused edit only through the session that obtained the new grant", async () => {
    const { service, book } = await setup();
    const first = await mount(h(Editor, { container: book.container }));
    const old = vi.spyOn(service, "resumeWriting");
    const pending = snapshot("Kept here");
    await act(() => {
      state.scheduleSave(() => pending);
      state.refuse();
    });
    await first.unmount();
    const resumeWriting = vi.fn();
    context.service = { ...service, resumeWriting };
    const next = await mount(h(Editor, { container: book.container }));
    try {
      expect(old).not.toHaveBeenCalled();
      expect(resumeWriting).toHaveBeenCalledWith(book.container);
      await act(() => state.flush());
      expect((await service.open(book.container)).snapshot).toEqual(pending);
    } finally {
      await next.unmount();
      pendingSaves.drop(book.container, WEBID);
    }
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

/** Bob, who is shown Alice's private workbook. */
async function guest(fetchAs: (allowed: typeof fetch) => typeof fetch) {
  const pod = await setup();
  const grants: { revoke: ReturnType<typeof vi.fn> }[] = [];
  const grantResource = vi.fn(async (_url: string) => {
    const grant = { revoke: vi.fn() };
    grants.push(grant);
    return grant;
  });
  const sessionFetch = vi.fn<typeof fetch>(fetchAs(pod.options.fetch));
  context.service = createWorkbookService({
    ...pod.options,
    podRoot: "https://pod.example/bob/",
    webId: "https://pod.example/bob/profile/card#me",
    fetch: sessionFetch,
    publicFetch: async () => new Response(null, { status: 401 }),
    grantResource,
  });
  return { ...pod, grants, grantResource, sessionFetch };
}

it("keeps a newer grant when an older account read is denied", async () => {
  const late = deferred<Response>();
  let first = true;
  const { book, grants } = await guest((allowed) => (input, init) => {
    if (!first) return allowed(input, init);
    first = false;
    return late.promise;
  });
  const editor = await mount(h(Editor, { container: book.container }));
  expect(state.error).toBeInstanceOf(PrivateWorkbookError);
  // The first account read is still in flight when consent is given again.
  await act(() => state.openWithAccount?.());
  await act(() => state.openWithAccount?.());
  await vi.waitFor(() => expect(state.workbook?.snapshot).toEqual(book.snapshot));
  await act(async () => {
    late.resolve(new Response(null, { status: 403 }));
    await vi.waitFor(() => expect(grants[0]?.revoke).toHaveBeenCalled());
  });
  expect(grants[1]?.revoke).not.toHaveBeenCalled();
  await act(async () => {
    await state.reload();
  });
  expect(state.workbook?.account).toBe(true);
  expect(grants).toHaveLength(2);
  await editor.unmount();
});

it.each([
  ["missing (404/410)", async () => new Response(null, { status: 404 })],
  [
    "a network failure",
    async () => {
      throw new TypeError("Failed to fetch");
    },
  ],
])("revokes the grant when the account read fails as %s", async (_label, failure) => {
  const { book, grants, sessionFetch } = await guest(() => failure);
  const editor = await mount(h(Editor, { container: book.container }));
  await act(() => state.openWithAccount?.());
  await vi.waitFor(() => expect(grants[0]?.revoke).toHaveBeenCalledOnce());
  expect(state.error).not.toBeInstanceOf(PrivateWorkbookError);
  // The revoked grant is forgotten: a retry reads anonymously again.
  sessionFetch.mockClear();
  await act(async () => state.retryOpen());
  expect(state.error).toBeInstanceOf(PrivateWorkbookError);
  expect(sessionFetch).not.toHaveBeenCalled();
  expect(grants[0]?.revoke).toHaveBeenCalledOnce();
  await editor.unmount();
});

it("asks for the workbook's folder, and nothing else, within the consent click", async () => {
  const { book, grantResource } = await guest((allowed) => allowed);
  const editor = await mount(h(Editor, { container: book.container }));
  await act(async () => {
    const opening = state.openWithAccount?.();
    // Dispatched synchronously inside the click, before any await.
    expect(grantResource.mock.calls).toEqual([[book.container]]);
    await opening;
  });
  await vi.waitFor(() => expect(state.workbook?.snapshot).toEqual(book.snapshot));
  expect(state.openWithAccount).toBeUndefined();
  await editor.unmount();
});

// AUTHORED-BY Claude Opus 5.6
it.each([
  ["deleted", (container: string) => new WorkbookNotFoundError(container)],
  ["no longer shared", () => new PrivateWorkbookError("denied")],
])("shows edits still waiting when the owner's spreadsheet is %s", async (_why, failure) => {
  const { book, options } = await setup();
  const guest = createWorkbookService({
    ...options,
    podRoot: "https://pod.example/bob/",
    webId: "https://pod.example/bob/profile/card#me",
  });
  context.service = guest;
  vi.spyOn(guest, "openShared").mockRejectedValue(failure(book.container));
  const held = pendingSaves.acquire(guest, { ...book, account: true });
  held.setOnline(false);
  const edit = snapshot("Bob's last words");
  held.schedule(() => edit);
  const editor = await mount(h(Editor, { container: book.container }));
  expect(state.error).toBeUndefined();
  expect(state.workbook?.snapshot).toEqual(edit);
  expect([state.readOnly, state.stranded, state.lostEditing, state.isUnsaved()]).toEqual([
    true,
    true,
    true,
    true,
  ]);
  await act(() => state.discard());
  expect(state.isUnsaved()).toBe(false);
  await editor.unmount();
  pendingSaves.drop(book.container, guest.webId);
});

it("asks its writer to take someone else's save, and to show it", async () => {
  const { book, service } = await setup();
  const editor = await mount(h(Editor, { container: book.container }));
  const entry = pendingSaves.get(book.container, WEBID);
  if (!entry) throw new Error("Missing writer");
  const refresh = vi.spyOn(entry, "refresh").mockRejectedValueOnce(new Error("offline"));
  const catchUp = vi.spyOn(entry, "catchUp");
  const show = vi.fn();
  await act(async () => {
    state.refresh('"2"');
    state.catchUp(show);
  });
  expect(refresh).toHaveBeenCalledWith('"2"');
  expect(catchUp).toHaveBeenCalledWith(show);
  expect(show).not.toHaveBeenCalled();
  expect(service).toBe(context.service);
  await editor.unmount();
});

it.each([
  true,
  false,
])("reopens the shared revision separately from a refused save with Write %s", async (write) => {
  const { book, options } = await setup();
  const reader = createWorkbookService({ ...options, podRoot: "https://pod.example/reader/" });
  context.service = reader;
  const held = pendingSaves.acquire(reader, { ...book, account: true });
  const local = { ...book.snapshot, charts: { local: "Not for sharing" } };
  held.schedule(() => local);
  held.setReadOnly(true);
  const latest: OpenedWorkbook = {
    ...book,
    account: true,
    readOnly: !write,
    snapshot: { ...book.snapshot, charts: { current: "Published" } },
    version: { ...book.version, snapshotEtag: '"new"' },
  };
  vi.spyOn(reader, "openShared").mockResolvedValue(latest);
  const send = vi.spyOn(reader, "save");
  const editor = await mount(h(Editor, { container: book.container }));
  try {
    expect(state.readOnly).toBe(true);
    expect(state.sharedView).toEqual(latest);
    expect(state.workbook?.snapshot).toEqual(local);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await state.retry();
      await state.flush();
    });
    expect(send).not.toHaveBeenCalled();
    expect(state.isUnsaved()).toBe(true);
  } finally {
    await editor.unmount();
    pendingSaves.drop(book.container, reader.webId);
  }
});

it("follows the public file without attaching this account's waiting edits", async () => {
  const { book, options } = await setup();
  const reader = createWorkbookService({
    ...options,
    publicFetch: options.fetch,
    podRoot: "https://pod.example/reader/",
  });
  context.service = reader;
  const held = pendingSaves.acquire(reader, { ...book, account: true });
  held.setOnline(false);
  held.schedule(() => snapshot("Held"));
  held.setReadOnly(true);
  const latest = { ...book.snapshot, name: "Changed" };
  const read = vi.spyOn(reader, "latest").mockResolvedValue({
    ...book,
    readOnly: true,
    version: { ...book.version, snapshotEtag: '"2"' },
    snapshot: latest,
  });
  const editor = await mount(h(Editor, { container: book.container }));
  try {
    expect(state.workbook?.account).toBeUndefined();
    await act(async () => state.refresh('"2"'));
    expect(read).toHaveBeenCalledOnce();
    expect(state.behind).toBe(true);
    await act(() => state.catchUp((next) => next));
    expect(state.workbook?.snapshot).toEqual(latest);
    expect(state.isUnsaved()).toBe(false);
    expect(held.workbook.snapshot).toEqual(snapshot("Held"));
  } finally {
    await editor.unmount();
    pendingSaves.drop(book.container, reader.webId);
  }
});

it("rechecks access against the active workbook and follows its shared title", async () => {
  const { book, options } = await setup();
  const reader = createWorkbookService({
    ...options,
    podRoot: "https://pod.example/checking/",
    webId: "https://pod.example/checking/profile/card#me",
  });
  context.service = reader;
  const held = pendingSaves.acquire(reader, { ...book, account: true });
  held.schedule(() => snapshot("Local value"));
  const latest = {
    ...book,
    account: true as const,
    readOnly: true,
    metadata: { ...book.metadata, title: "Shared name" },
  };
  const open = vi.spyOn(reader, "openShared").mockResolvedValue(latest);
  const editor = await mount(h(Editor, { container: book.container }));
  try {
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(state.metadata?.title).toBe("Shared name");
    });
    expect(state.workbook?.metadata.title).toBe("Hook");
    expect(state.privateVersions).toHaveLength(1);
    open.mockResolvedValue({ ...latest, readOnly: false });
    await act(async () => expect(await state.checkAccess()).toBe(true));
    expect(state.readOnly).toBe(true);
    expect(state.sharedView?.readOnly).toBe(false);
    const finish = state.discardAfterCopy();
    await act(async () => {
      expect(finish()).toBe(true);
      expect(await state.checkAccess()).toBe(true);
    });
    expect(state.readOnly).toBe(false);
    expect(state.sharedView).toBeUndefined();
    expect(state.status).toBe("saved");
    await expect(state.checkAccess()).resolves.toBe(false);
  } finally {
    await editor.unmount();
    pendingSaves.drop(book.container, reader.webId);
  }
});

it("ignores a delayed access check after leaving a reader", async () => {
  const { book, options } = await setup();
  const reader = createWorkbookService({ ...options, podRoot: "https://pod.example/reader/" });
  context.service = reader;
  const latest = { ...book, account: true as const, readOnly: true };
  const open = vi.spyOn(reader, "openShared").mockResolvedValue(latest);
  const editor = await mount(h(Editor, { container: book.container }));
  const slow = Promise.withResolvers<OpenedWorkbook>();
  open.mockReturnValueOnce(slow.promise);
  const checking = state.checkAccess();
  await editor.unmount();
  slow.resolve({ ...latest, readOnly: false });
  await expect(checking).resolves.toBe(false);
  await expect(state.checkAccess()).resolves.toBe(false);
});

it("pauses the shared writer as soon as access is known, even while device storage is busy", async () => {
  const { book, options } = await setup(false);
  const reader = createWorkbookService({ ...options, podRoot: "https://pod.example/reader/" });
  context.service = reader;
  const held = pendingSaves.acquire(reader, { ...book, account: true });
  held.setOnline(false);
  held.schedule(() => snapshot("Held here"));
  vi.spyOn(reader, "openShared").mockResolvedValue({ ...book, account: true, readOnly: true });
  const send = vi.spyOn(reader, "save");
  const waiting = Promise.withResolvers<deviceCopies.PrivateVersion[]>();
  const list = vi.spyOn(deviceCopies, "privateVersions").mockReturnValueOnce(waiting.promise);
  const editor = await mount(h(Editor, { container: book.container }));
  try {
    expect(list).toHaveBeenCalledOnce();
    expect(held.workbook.readOnly).toBe(true);
    held.setOnline(true);
    await held.flush();
    expect(send).not.toHaveBeenCalled();
  } finally {
    await editor.unmount();
    waiting.resolve([]);
  }
  try {
    const current = held.keptVersion;
    if (!current) throw new Error("Expected the held version");
    const other = { ...current, key: "another key" };
    list.mockResolvedValueOnce([current, other]);
    const reopened = await mount(h(Editor, { container: book.container }));
    expect(state.privateVersions).toEqual([current, other]);
    const copiedWords = state.discardAfterCopy();
    await act(() => {
      expect(copiedWords()).toBe(true);
    });
    expect(state.privateVersions).toEqual([current, other]);
    await act(() => state.copiedVersion(other.key));
    expect(state.privateVersions).toEqual([current]);
    await reopened.unmount();
  } finally {
    pendingSaves.drop(book.container, reader.webId);
  }
});

it("reloads an anonymous reader without joining an account or unlocking the editor", async () => {
  const { book, options } = await setup();
  const reader = createWorkbookService({
    ...options,
    publicFetch: options.fetch,
    podRoot: "https://pod.example/reader/",
  });
  context.service = reader;
  const editor = await mount(h(Editor, { container: book.container }));
  try {
    await act(async () => expect(await state.checkAccess()).toBe(true));
    expect(state.workbook?.account).toBeUndefined();
    expect(state.readOnly).toBe(true);
    expect(state.isUnsaved()).toBe(false);
  } finally {
    await editor.unmount();
  }
});

it("keeps a separately saved layout within reach after copying just the cell values", async () => {
  const { book, options } = await setup();
  const reader = createWorkbookService({
    ...options,
    podRoot: "https://pod.example/copying/",
    webId: "https://pod.example/copying/profile/card#me",
  });
  context.service = reader;
  const opened = { ...book, account: true as const };
  vi.spyOn(reader, "openShared").mockResolvedValue(opened);
  const editor = await mount(h(Editor, { container: book.container }));
  try {
    await act(() => {
      state.scheduleSave(() => snapshot("Local layout"));
      state.refuse();
    });
    const held = state.privateVersions[0];
    if (!held) throw new Error("Expected the held layout");
    const finish = state.discardAfterCopy();
    await act(async () => {
      expect(finish()).toBe(true);
      expect(await state.checkAccess()).toBe(true);
    });
    expect(state.readOnly).toBe(false);
    expect(state.privateVersions).toEqual([held]);
    await act(() => state.copiedVersion(held.key));
    expect(state.privateVersions).toEqual([]);
  } finally {
    await editor.unmount();
    pendingSaves.drop(book.container, reader.webId);
  }
});

it("offers a fresh consent click after an interrupted access check, retaining the same private edit", async () => {
  let offline = false;
  const { book, grants, grantResource, sessionFetch } = await guest((allowed) => (input, init) => {
    if (offline) throw new TypeError("Offline");
    return allowed(input, init);
  });
  const editor = await mount(h(Editor, { container: book.container }));
  try {
    await act(() => state.openWithAccount?.());
    await vi.waitFor(() => expect(state.workbook?.account).toBe(true));
    await act(() => {
      state.scheduleSave(() => snapshot("Unsent"));
      state.refuse();
    });
    const local = state.privateVersions[0];
    offline = true;
    await act(async () => expect(await state.checkAccess()).toBe(false));
    expect(grants[0]?.revoke).toHaveBeenCalledOnce();
    expect(state.openWithAccount).toBeDefined();
    expect(state.privateVersions[0]).toBe(local);
    expect(state.readOnly).toBe(true);
    expect(grants).toHaveLength(1);
    await act(async () => {
      await expect(state.openWithAccount?.()).rejects.toThrow();
    });
    expect(grants[1]?.revoke).toHaveBeenCalledOnce();
    expect(state.openWithAccount).toBeDefined();
    sessionFetch.mockClear();
    offline = false;
    await act(async () => {
      const opening = state.openWithAccount?.();
      expect(grantResource).toHaveBeenLastCalledWith(book.container);
      expect(grantResource).toHaveBeenCalledTimes(3);
      await opening;
    });
    expect(state.openWithAccount).toBeUndefined();
    expect(state.sharedView?.account).toBe(true);
    expect(state.sharedView?.readOnly).not.toBe(true);
    expect(state.workbook?.snapshot).toEqual(snapshot("Unsent"));
    expect(state.privateVersions[0]).toBe(local);
    expect(state.readOnly).toBe(true);
    expect(sessionFetch.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(
      true,
    );
  } finally {
    await act(() => state.discard());
    await editor.unmount();
  }
});

it("keeps the account's reader isolated when an access check returns a public file", async () => {
  const { book } = await guest((allowed) => allowed);
  const editor = await mount(h(Editor, { container: book.container }));
  try {
    await act(() => state.openWithAccount?.());
    await act(() => state.refuse());
    const published = { ...book, readOnly: true, snapshot: snapshot("Public") };
    vi.spyOn(context.service as WorkbookService, "openShared").mockResolvedValueOnce(published);
    await act(async () => expect(await state.checkAccess()).toBe(false));
    expect(state.openWithAccount).toBeDefined();
    expect(state.workbook?.snapshot).toEqual(book.snapshot);
  } finally {
    await editor.unmount();
  }
});

it("reports an interrupted anonymous reload without asking for account access", async () => {
  const { book, options } = await setup();
  const reader = createWorkbookService({
    ...options,
    publicFetch: options.fetch,
    podRoot: "https://pod.example/reader/",
  });
  context.service = reader;
  const editor = await mount(h(Editor, { container: book.container }));
  try {
    vi.spyOn(reader, "openShared").mockRejectedValueOnce(new TypeError("Offline"));
    await expect(state.checkAccess()).rejects.toThrow("Offline");
    expect(state.needsAccount).toBe(false);
    expect(state.workbook?.snapshot).toEqual(book.snapshot);
  } finally {
    await editor.unmount();
  }
});

it("leaves an interrupted account check behind when its reader has closed", async () => {
  const { book } = await guest((allowed) => allowed);
  const editor = await mount(h(Editor, { container: book.container }));
  await act(() => state.openWithAccount?.());
  await act(() => state.refuse());
  const delayed = Promise.withResolvers<OpenedWorkbook>();
  vi.spyOn(context.service as WorkbookService, "openShared").mockReturnValueOnce(delayed.promise);
  const check = state.checkAccess();
  await editor.unmount();
  delayed.reject(new Error("Connection lost"));
  await expect(check).resolves.toBe(false);
});
