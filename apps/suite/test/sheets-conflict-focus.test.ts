// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withCharts } from "../src/apps/sheets/lib/charts/spec";
import { cells, LOCAL_ORIGIN, sheetStates } from "../src/apps/sheets/lib/collaboration/model";
import type {
  MountEngine,
  SheetEngine,
  Snapshot,
  WorkbookService,
} from "../src/apps/sheets/lib/contract";
import { pendingSaves } from "../src/apps/sheets/lib/pending-saves";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";
import { harness, snapshot, WEBID } from "./sheets-workbook-helpers";

const mocks = vi.hoisted(() => ({
  service: null as WorkbookService | null,
  session: null as { fetch: typeof fetch; storageUrl: string; webId: string; mode: "demo" } | null,
  mount: vi.fn<MountEngine>(),
  push: vi.fn(),
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({
    children,
    context,
    actions,
  }: {
    children: ReactNode;
    context: ReactNode;
    actions: ReactNode;
  }) => h("main", { id: "main-content", tabIndex: -1 }, context, actions, children),
}));
vi.mock("../src/apps/sheets/state/service", () => ({ useWorkbookService: () => mocks.service }));
vi.mock("../src/apps/sheets/lib/engine", () => ({ loadEngine: async () => mocks.mount }));
vi.mock("../src/apps/sheets/components/sheets-sidebar", () => ({
  SheetsSidebar: () => null,
  workbookHref: () => "/sheets/book",
}));

import { SheetEditor } from "../src/apps/sheets/components/sheet-editor";
import { SheetsList } from "../src/apps/sheets/components/sheets-list";

function fakeEngine(initial: Snapshot) {
  let current = initial;
  const engine: SheetEngine = {
    load: vi.fn((next) => {
      current = next;
    }),
    snapshot: vi.fn(() => current),
    onChange: vi.fn(() => () => {}),
    setDark: vi.fn(),
    setReadOnly: vi.fn(),
    dispose: vi.fn(),
    exportCsv: vi.fn(() => ""),
    activeSheet: vi.fn(() => ({ id: "data", name: "Data" })),
    importCsv: vi.fn(() => ({ status: "imported" as const })),
  };
  return engine;
}
function button(root: ParentNode, label: string) {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}
async function setup(online = true) {
  const pod = await harness();
  const book = await pod.service.create({ title: "Conflict", snapshot: snapshot() });
  mocks.service = pod.service;
  mocks.session = { ...pod.options, storageUrl: pod.options.podRoot, mode: "demo" };
  vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(online);
  return { ...pod, book };
}
async function conflict() {
  const pod = await setup();
  const local = snapshot("Local\nedit");
  const remote = snapshot("Remote\nvalues");
  const entry = pendingSaves.acquire(pod.service, pod.book);
  await pod.service.save(pod.book.container, remote, pod.book.version, { title: "Remote title" });
  entry.schedule(() => local);
  await entry.flush();
  expect(entry.status).toBe("conflict");
  return { ...pod, local, remote, entry };
}
beforeEach(() => {
  mocks.mount.mockReset();
  mocks.mount.mockImplementation(async (_host, options) => fakeEngine(options.snapshot));
  mocks.push.mockReset();
  vi.stubGlobal("matchMedia", window.matchMedia);
});
afterEach(() => vi.restoreAllMocks());

it("opens online with a visible durability note when IndexedDB is denied and still deletes", async () => {
  const { service, book } = await setup();
  vi.spyOn(indexedDB, "open").mockImplementation(() => {
    throw new DOMException("Storage denied", "SecurityError");
  });
  const editor = await mount(h(SheetEditor, { container: book.container }));
  try {
    await act(async () => {
      await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
    });
    expect(editor.host.textContent).toContain("Offline edits won't be kept on this device.");
    expect(editor.host.textContent).not.toContain("Couldn't load the spreadsheet engine");
    const runtime = mocks.mount.mock.calls[0]?.[1].collaboration;
    if (!runtime) throw new Error("Missing online collaboration");
    expect(runtime.localMirrorUnavailable).toBe(true);
    const state = sheetStates(runtime.doc).get("data");
    if (!state) throw new Error("Missing collaborative sheet");
    const key = [...cells(state).keys()][0] as string;
    runtime.doc.transact(
      () => cells(state).set(key, { v: "Online edit without a mirror" }),
      LOCAL_ORIGIN,
    );
    await runtime.flush();
    const viewer = await service.collaborate?.(book.container, book.snapshot, true);
    if (!viewer) throw new Error("Missing online viewer");
    try {
      expect(JSON.stringify(sheetStates(viewer.doc).toJSON())).toContain(
        "Online edit without a mirror",
      );
    } finally {
      await viewer.destroy();
    }
    await expect(service.remove(book.container)).resolves.toBeUndefined();
    await expect(service.open(book.container)).rejects.toThrow("doesn't exist");
  } finally {
    await editor.unmount();
  }
});

it("remounts a logged grid on the remote snapshot (never engine.load) and returns conflict focus to File", async () => {
  const { service, book, remote, entry } = await conflict();
  const collaborate = vi.spyOn(service, "collaborate");
  const editor = await mount(h(SheetEditor, { container: book.container }));
  await act(async () => {
    await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  });
  const engine = await mocks.mount.mock.results[0]?.value;
  const first = mocks.mount.mock.calls[0]?.[1].collaboration;
  if (!first) throw new Error("Missing collaboration");
  expect(mocks.mount.mock.calls[0]?.[1].commentsLoading).toBe(true);
  expect(document.activeElement?.textContent).toBe("Load their version");
  await click(button(document, "Load their version"));
  // sst-a4v3: loading in place under the same instance id would reconcile their snapshot
  // against a log that may not have pulled their updates yet. Remount on a fresh read.
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalledTimes(2));
  expect(engine.load).not.toHaveBeenCalled();
  expect(engine.dispose).toHaveBeenCalledOnce();
  const options = mocks.mount.mock.calls[1]?.[1];
  expect(options?.snapshot).toEqual(remote);
  expect(options?.workbookRevision).toBe(entry.workbook.version.snapshotEtag);
  expect(options?.collaboration).toBeDefined();
  expect(options?.collaboration).not.toBe(first);
  expect(collaborate).toHaveBeenCalledTimes(2);
  expect(entry.workbook.snapshot).toEqual(remote);
  expect(entry.status).toBe("saved");
  await vi.waitFor(() => expect(document.activeElement).toBe(button(editor.host, "File")));
  await editor.unmount();
});

it("still loads in place when the mounted grid has no cell log", async () => {
  const { service, book, remote, entry } = await conflict();
  vi.spyOn(service, "collaborate").mockResolvedValue(undefined as never);
  const editor = await mount(h(SheetEditor, { container: book.container }));
  await act(async () => {
    await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  });
  const engine = await mocks.mount.mock.results[0]?.value;
  expect(mocks.mount.mock.calls[0]?.[1].collaboration).toBeUndefined();
  await click(button(document, "Load their version"));
  expect(engine.load).toHaveBeenCalledWith(remote, entry.workbook.version.snapshotEtag);
  expect(mocks.mount).toHaveBeenCalledOnce();
  expect(entry.status).toBe("saved");
  await editor.unmount();
});

it("acknowledges saved workbook revisions for both renames and engine edits", async () => {
  const { book } = await setup();
  mocks.mount.mockImplementationOnce(async (_host, options) => ({
    ...fakeEngine(options.snapshot),
    setWorkbookRevision: vi.fn(),
  }));
  const editor = await mount(h(SheetEditor, { container: book.container }));
  await act(async () => {
    await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  });
  const engine = await mocks.mount.mock.results[0]?.value;
  expect(mocks.mount.mock.calls[0]?.[1].workbookRevision).toBe(book.version.snapshotEtag);
  const entry = pendingSaves.get(book.container, WEBID);
  await act(async () => {
    entry?.rename("Renamed before editing");
    await entry?.flush();
  });
  expect(engine.setWorkbookRevision).toHaveBeenCalledWith(
    entry?.workbook.version.snapshotEtag,
    book.snapshot,
  );
  await act(async () => {
    vi.mocked(engine.onChange).mock.calls[0]?.[0]();
    await entry?.flush();
  });
  expect(engine.setWorkbookRevision).toHaveBeenLastCalledWith(
    entry?.workbook.version.snapshotEtag,
    engine.snapshot(),
  );
  await editor.unmount();
});

it.each([
  "https://192.168.0.1/sheets/book/",
  "not a URL",
])("explains the credential boundary when rejecting shared workbook link %s", async (container) => {
  const { calls } = await setup();
  calls.length = 0;
  const editor = await mount(h(SheetEditor, { container }));
  expect(editor.host.querySelector('[role="alert"]')?.textContent).toContain(
    "direct link to a spreadsheet",
  );
  expect(calls).toEqual([]);
  expect(mocks.mount).not.toHaveBeenCalled();
  await editor.unmount();
});

it("opens a private shared workbook with the account after the consent click", async () => {
  const { book, options, pod } = await setup();
  const publicFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
  let access = false;
  const sessionFetch = vi.fn<typeof fetch>(async (input, init) =>
    access ? pod.fetch(input, init) : new Response(null, { status: 403 }),
  );
  const revoke = vi.fn();
  const grantResource = vi.fn(async (_url: string) => ({ revoke }));
  const reader = {
    ...options,
    podRoot: "https://pod.example/bob/",
    webId: "https://pod.example/bob/#me",
    fetch: sessionFetch,
    publicFetch,
    grantResource,
  };
  mocks.service = createWorkbookService(reader);
  const editor = await mount(h(SheetEditor, { container: book.container }));
  const alert = () => editor.host.querySelector('[role="alert"]')?.textContent ?? "";
  expect(alert()).toContain("This spreadsheet is private");
  expect(sessionFetch).not.toHaveBeenCalled();
  await click(button(editor.host, "Open with your account"));
  await vi.waitFor(() => expect(alert()).toContain("Ask its owner to share it with you."));
  expect(revoke).toHaveBeenCalledOnce();
  access = true;
  sessionFetch.mockClear();
  await click(button(editor.host, "Retry"));
  expect(sessionFetch).not.toHaveBeenCalled();
  const address = new URL(book.container);
  expect(alert()).toContain(`${address.host}${address.pathname}`);
  expect(alert()).toContain("everything inside it");
  await click(button(editor.host, "Open with your account"));
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  // The folder is granted, so the grid opens with the edit log, and only with the account.
  expect(mocks.mount.mock.calls[0]?.[1].collaboration?.readOnly).toBe(false);
  expect(mocks.mount.mock.calls[0]?.[1].readOnly).toBe(false);
  const collab = (calls: unknown[][]) =>
    calls.some(([input]) =>
      String(input instanceof Request ? input.url : input).includes("/collab/"),
    );
  expect(collab(sessionFetch.mock.calls)).toBe(true);
  expect(collab(publicFetch.mock.calls)).toBe(false);
  // Nothing outside the one workbook, and none of the reader's own files.
  expect(sessionFetch.mock.calls.every(([input]) => String(input).startsWith(book.container))).toBe(
    true,
  );
  await editor.unmount();
});

it("requires fresh consent when the active workbook reader changes", async () => {
  const { book, options, pod } = await setup();
  const reader = {
    ...options,
    podRoot: "https://pod.example/bob/",
    webId: "https://pod.example/bob/#me",
    fetch: pod.fetch,
    publicFetch: vi.fn(async () => new Response(null, { status: 401 })),
    grantResource: vi.fn(async () => ({ revoke: vi.fn() })),
  };
  mocks.service = createWorkbookService(reader);
  const editor = await mount(h(SheetEditor, { container: book.container }));
  await click(button(editor.host, "Open with your account"));
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  const nextFetch = vi.fn(async () => new Response(null, { status: 403 }));
  const nextGrant = vi.fn(async () => ({ revoke: vi.fn() }));
  mocks.service = createWorkbookService({
    ...reader,
    webId: "https://pod.example/carol/#me",
    fetch: nextFetch,
    grantResource: nextGrant,
  });
  await editor.render(h(SheetEditor, { container: book.container }));
  expect(nextFetch).not.toHaveBeenCalled();
  await click(button(editor.host, "Open with your account"));
  expect(nextGrant).toHaveBeenCalledTimes(1);
  await editor.unmount();
});

it.each([
  401, 403,
])("explains unsupported private recipient access (%s) before mounting a grid", async (status) => {
  const { book, options } = await setup();
  const publicFetch = vi.fn<typeof fetch>(async (_input, init) => {
    expect(init?.credentials).toBe("omit");
    return new Response(null, { status });
  });
  mocks.service = createWorkbookService({
    ...options,
    podRoot: "https://pod.example/bob/",
    publicFetch,
  });
  const editor = await mount(h(SheetEditor, { container: book.container }));
  expect(editor.host.querySelector('[role="alert"]')?.textContent).toContain(
    "This spreadsheet is private. You need access from its owner's pod to open it.",
  );
  expect(mocks.mount).not.toHaveBeenCalled();
  // The owner pod's storage-discovery HEAD, then the two workbook reads.
  expect(publicFetch).toHaveBeenCalledTimes(3);
  expect(publicFetch.mock.calls[0]?.[1]?.method).toBe("HEAD");
  await editor.unmount();
});

it("remounts a still-loading grid with the remote snapshot when resolving a reopened conflict", async () => {
  const { book, local, remote, entry } = await conflict();
  const waiting = deferred<SheetEngine>();
  mocks.mount.mockImplementationOnce(() => waiting.promise);
  const editor = await mount(h(SheetEditor, { container: book.container }));
  expect(mocks.mount.mock.calls[0]?.[1].snapshot).toEqual(local);
  await click(button(document, "Load their version"));
  expect(mocks.mount).toHaveBeenCalledTimes(2);
  expect(mocks.mount.mock.calls[1]?.[1].snapshot).toEqual(remote);
  const active = await mocks.mount.mock.results[1]?.value;
  expect(active.snapshot()).toEqual(remote);
  expect(entry.workbook.snapshot).toEqual(remote);
  expect(entry.status).toBe("saved");
  const discarded = fakeEngine(local);
  await act(() => waiting.resolve(discarded));
  expect(discarded.dispose).toHaveBeenCalledOnce();
  expect(active.snapshot()).toEqual(remote);
  await vi.waitFor(() => expect(document.activeElement).toBe(button(editor.host, "File")));
  await editor.unmount();
});

it("returns conflict focus after Keep mine finishes and File becomes enabled", async () => {
  const { service, book, local, entry } = await conflict();
  const editor = await mount(h(SheetEditor, { container: book.container }));
  const waiting = deferred<void>();
  const original = service.save.bind(service);
  const save = vi.spyOn(service, "save").mockImplementationOnce(async (...args) => {
    await waiting.promise;
    return original(...args);
  });
  await click(button(document, "Keep mine"));
  const file = button(editor.host, "File");
  expect(entry.status).toBe("saving");
  expect(file.disabled).toBe(true);
  await act(async () => {
    waiting.resolve();
    await entry.flush();
  });
  expect(save.mock.calls[0]?.[3]?.force).toBe(true);
  expect(entry.status).toBe("saved");
  expect((await service.open(book.container)).snapshot).toEqual(local);
  expect(file.disabled).toBe(false);
  await vi.waitFor(() => expect(document.activeElement).toBe(file));
  await editor.unmount();
});

it("remounts local edits after Load their version is forbidden, then keeps those edits", async () => {
  const { service, book, setHook } = await setup();
  const editor = await mount(h(SheetEditor, { container: book.container }));
  const engine = await mocks.mount.mock.results[0]?.value;
  const local = snapshot("Local\nunsaved edits", true);
  engine.load(local);
  const entry = pendingSaves.get(book.container, WEBID);
  if (!entry) throw new Error("Missing pending writer");
  await service.save(book.container, snapshot("Remote\nedits"), book.version);
  await act(async () => {
    vi.mocked(engine.onChange).mock.calls[0]?.[0]();
    await entry.flush();
  });
  expect(entry.status).toBe("conflict");
  expect(entry.workbook.snapshot).toEqual(local);
  setHook((call) =>
    call.method === "GET" && call.url.endsWith("workbook.json")
      ? new Response(null, { status: 403 })
      : undefined,
  );
  await click(button(document, "Load their version"));
  expect(editor.host.textContent).toContain("Couldn't open this spreadsheet");
  expect(engine.dispose).toHaveBeenCalledOnce();
  expect(entry.workbook.snapshot).toEqual(local);
  setHook(() => undefined);
  await click(button(editor.host, "Retry"));
  expect(mocks.mount.mock.calls.at(-1)?.[1].snapshot).toEqual(local);
  await click(button(document, "Keep mine"));
  await act(() => vi.waitFor(() => expect(entry.status).toBe("saved")));
  expect((await service.open(book.container)).snapshot).toEqual(local);
  await editor.unmount();
});

it("starts the grid from the new workbook's snapshot when navigating between containers", async () => {
  const { service, book } = await setup();
  const other = await service.create({ title: "Other", snapshot: snapshot("Other\nvalues") });
  const editor = await mount(h(SheetEditor, { container: book.container }));
  await editor.render(h(SheetEditor, { container: other.container }));
  expect(mocks.mount.mock.calls.at(-1)?.[1].snapshot).toEqual(other.snapshot);
  await editor.unmount();
});

it.each([
  401, 403, 404, 410,
])("renders the appropriate open error and pending-edit actions for %s", async (status) => {
  const { service, book, setHook } = await setup(false);
  if (typeof book.snapshot.id !== "string") throw new Error("Missing workbook instance ID");
  const local = { ...snapshot("Offline\nedit"), id: book.snapshot.id };
  const entry = pendingSaves.acquire(service, book);
  entry.setOnline(false);
  entry.schedule(() => local);
  await entry.flush();
  setHook((call) =>
    call.method === "GET" && call.url.endsWith("workbook.json")
      ? new Response(null, { status })
      : undefined,
  );
  const editor = await mount(h(SheetEditor, { container: book.container }));
  const forbidden = status === 401 || status === 403;
  expect(editor.host.textContent).toContain(
    forbidden ? "Couldn't open this spreadsheet" : "This item isn't here any more",
  );
  // A refused read is an access problem, not "Can't reach your storage" (pr563 F-1).
  expect(editor.host.querySelector("[data-category]")?.getAttribute("data-category")).toBe(
    forbidden ? "forbidden" : "not-found",
  );
  const closing = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(closing);
  expect(closing.defaultPrevented).toBe(forbidden);
  if (forbidden) {
    expect(pendingSaves.get(book.container, WEBID)).toBe(entry);
    setHook(() => undefined);
    await click(button(editor.host, "Retry"));
    await act(async () => {
      await vi.waitFor(() => expect(mocks.mount.mock.calls.at(-1)?.[1].snapshot).toEqual(local));
    });
  } else {
    expect(editor.host.querySelector("button")).toBeNull();
    expect(pendingSaves.get(book.container, WEBID)).toBeUndefined();
  }
  await editor.unmount();
  pendingSaves.drop(book.container, WEBID);
});

it.each([
  "list",
  "editor",
])("deletes from the %s only once every edit is on the pod, so Undo has them", async (view) => {
  const { service, book } = await setup(false);
  const entry = pendingSaves.acquire(service, book);
  entry.setOnline(false);
  entry.schedule(() => snapshot("Offline\nedit"));
  await entry.flush();
  const screen = await mount(
    view === "list" ? h(SheetsList) : h(SheetEditor, { container: book.container }),
  );
  const remove = async () => {
    const trigger =
      view === "list"
        ? screen.host.querySelector<HTMLButtonElement>('[aria-label="Actions for Conflict"]')
        : button(screen.host, "File");
    if (!trigger) throw new Error("Missing menu trigger");
    await key(trigger, "ArrowDown");
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      ({ textContent }) => textContent === "Delete",
    );
    if (!item) throw new Error("Missing delete menu item");
    await click(item);
  };
  const trash = vi.spyOn(service, "trash");
  await remove();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(trash).not.toHaveBeenCalled();
  expect(entry.dirty).toBe(true);
  expect((await service.open(book.container)).metadata.title).toBe("Conflict");
  await act(async () => {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    entry.setOnline(true);
    await vi.waitFor(() => expect(entry.dirty).toBe(false));
  });
  await remove();
  await act(async () => {
    await vi.waitFor(() => expect(trash).toHaveBeenCalled());
    await trash.mock.results[0]?.value;
  });
  await act(async () => {});
  await expect(service.open(book.container)).rejects.toMatchObject({
    name: "WorkbookNotFoundError",
  });
  expect(pendingSaves.get(book.container, WEBID)).toBeUndefined();
  const save = vi.spyOn(service, "save");
  window.dispatchEvent(new Event("online"));
  const closing = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(closing);
  expect(closing.defaultPrevented).toBe(false);
  expect(save).not.toHaveBeenCalled();
  if (view === "editor") expect(mocks.push).toHaveBeenCalledWith("/sheets");
  await screen.unmount();
});

it.each([
  "editor",
  "list",
])("opens the shell sharing dialog for the workbook container from the %s", async (view) => {
  const { book, calls } = await setup();
  for (const name of [
    "HTMLFormElement",
    "HTMLSelectElement",
    "HTMLButtonElement",
    "SVGElement",
    "DocumentFragment",
  ] as const)
    vi.stubGlobal(name, window[name]);
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  const screen = await mount(
    view === "editor" ? h(SheetEditor, { container: book.container }) : h(SheetsList),
  );
  if (view === "editor") await click(button(screen.host, "Share"));
  else {
    const trigger = screen.host.querySelector<HTMLButtonElement>(
      '[aria-label="Actions for Conflict"]',
    );
    if (!trigger) throw new Error("Missing menu");
    await key(trigger, "ArrowDown");
    const share = [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent === "Share",
    );
    if (!share) throw new Error("Missing Share");
    await click(share);
  }
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("People with access"),
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Share Conflict");
  expect(calls.some((call) => call.method === "HEAD" && call.url === book.container)).toBe(true);
  expect(calls.some((call) => call.method === "PUT" && call.url === `${book.container}.acl`)).toBe(
    true,
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Commenter");
  await click(button(document, "Done"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await screen.unmount();
});

it("shows View only, disables engine editing and skips autosave for a reader", async () => {
  const { book, pod, service, setHook } = await setup();
  const chartSnapshot = withCharts(book.snapshot, [
    {
      id: "chart",
      sheetId: "data",
      range: "A1:B2",
      type: "column",
      title: "Shared chart",
      legend: true,
      series: "columns",
    },
  ]);
  await service.save(book.container, chartSnapshot, book.version);
  mocks.mount.mockImplementationOnce(async (_host, options) => ({
    ...fakeEngine(options.snapshot),
    setCharts: vi.fn(),
  }));
  setHook(async (call) => {
    if (call.method !== "GET" || !call.url.startsWith(book.container)) return undefined;
    const response = await pod.fetch(call.url, call.init);
    const headers = new Headers(response.headers);
    headers.set("wac-allow", 'user="read",public=""');
    return new Response(response.body, { status: response.status, headers });
  });
  const save = vi.spyOn(service, "save");
  const editor = await mount(h(SheetEditor, { container: book.container }));
  const engine = await mocks.mount.mock.results[0]?.value;
  expect(mocks.mount.mock.calls[0]?.[1].readOnly).toBe(true);
  expect(engine.setReadOnly).toHaveBeenCalledWith(true);
  expect(editor.host.textContent).toContain("View only");
  expect(button(editor.host, "Share").disabled).toBe(true);
  // This engine has nowhere to draw over its cells, so the panel shows the chart itself.
  await click(editor.host.querySelector('[aria-label="Show charts"]') as Element);
  await vi.waitFor(async () => {
    await act(() => {});
    expect(editor.host.querySelector("svg title")?.textContent).toBe("Shared chart");
  });
  expect(button(editor.host, "Insert chart").disabled).toBe(true);
  expect(button(editor.host, "Edit chart").disabled).toBe(true);
  await click(button(editor.host, "Insert chart"));
  await click(button(editor.host, "Edit chart"));
  expect(editor.host.querySelector('[aria-label="Chart editor"]')).toBeNull();
  expect(engine.setCharts).not.toHaveBeenCalled();
  await act(async () => {
    vi.mocked(engine.onChange).mock.calls[0]?.[0]();
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("online"));
    await pendingSaves.get(book.container, WEBID)?.flush();
  });
  expect(save).not.toHaveBeenCalled();
  await key(button(editor.host, "File"), "ArrowDown");
  const items = [...document.querySelectorAll('[role="menuitem"]')];
  expect(
    items.find((item) => item.textContent === "Import CSV")?.getAttribute("aria-disabled"),
  ).toBe("true");
  expect(items.find((item) => item.textContent === "Delete")?.getAttribute("aria-disabled")).toBe(
    "true",
  );
  await key(button(editor.host, "File"), "Escape");
  await editor.unmount();
  expect(save).not.toHaveBeenCalled();
});

it("switches the mounted editor to View only after a forbidden save", async () => {
  const { book, service, setHook } = await setup();
  const editor = await mount(h(SheetEditor, { container: book.container }));
  const engine = await mocks.mount.mock.results[0]?.value;
  const save = vi.spyOn(service, "save");
  setHook((call) => (call.method === "PUT" ? new Response(null, { status: 403 }) : undefined));
  await act(async () => {
    vi.mocked(engine.onChange).mock.calls[0]?.[0]();
    await pendingSaves.get(book.container, WEBID)?.flush();
  });
  expect(editor.host.textContent).toContain("View only");
  expect(engine.setReadOnly).toHaveBeenLastCalledWith(true);
  await act(async () => {
    vi.mocked(engine.onChange).mock.calls[0]?.[0]();
    window.dispatchEvent(new Event("online"));
    await pendingSaves.get(book.container, WEBID)?.retry();
  });
  expect(save).toHaveBeenCalledOnce();
  await editor.unmount();
  pendingSaves.drop(book.container, WEBID);
});

it("opens File version history, previews independently and restores through the conflict reload path", async () => {
  const { book, service } = await setup();
  const history = service.versions?.(book.container);
  await history?.capture("Original workbook");
  const changed = await service.save(book.container, snapshot("Current workbook"), book.version);
  const editor = await mount(h(SheetEditor, { container: book.container }));
  const engine = await mocks.mount.mock.results[0]?.value;
  const load = vi.spyOn(service, "open");
  await key(button(editor.host, "File"), "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (node) => node.textContent === "Version history",
  );
  if (!item) throw new Error("Missing version history menu item");
  await click(item);
  await act(async () => {
    await import("../src/apps/sheets/components/version-history");
  });
  expect(document.querySelector('[aria-label="Spreadsheet versions"]')).not.toBeNull();
  // History locks only the editing UI; collaboration access is unchanged.
  expect(engine.setReadOnly).toHaveBeenLastCalledWith(true, false);
  const version = [
    ...document.querySelectorAll<HTMLButtonElement>('[aria-label="Spreadsheet versions"] button'),
  ].find((node) => node.textContent?.includes("Original workbook"));
  if (!version) throw new Error("Missing original version");
  await click(version);
  expect(mocks.mount.mock.calls.at(-1)?.[1].readOnly).toBe(true);
  expect(engine.load).not.toHaveBeenCalled();
  await click(button(document, "Restore this version"));
  // The editor, and a preview for each version looked at.
  const before = mocks.mount.mock.calls.length;
  await click(button(document, "Restore"));
  // Restore remounts the grid on a fresh collaboration instance instead of loading the
  // old cells into an engine bound to the current log.
  await vi.waitFor(() => expect(mocks.mount.mock.calls.length).toBeGreaterThan(before));
  const opened = await service.open(book.container);
  const remounted = mocks.mount.mock.calls.at(-1)?.[1].snapshot as Snapshot;
  expect(engine.load).not.toHaveBeenCalled();
  expect(engine.dispose).toHaveBeenCalled();
  expect(remounted.id).not.toBe(book.snapshot.id);
  expect({ ...remounted, id: undefined }).toEqual({ ...book.snapshot, id: undefined });
  expect(opened.snapshot).toEqual(remounted);
  expect(opened.version.snapshotEtag).not.toBe(changed.version.snapshotEtag);
  expect(load).toHaveBeenCalled();
  await editor.unmount();
});

// The header said "Saved to your pod" while a cell held text that leaving would have lost.
it("doesn't say saved while a cell holds text that isn't in the workbook yet", async () => {
  const { book } = await setup();
  let typing = (_: boolean) => {};
  mocks.mount.mockImplementation(async (_host, options) => ({
    ...fakeEngine(options.snapshot),
    onTyping: (listener) => {
      typing = listener;
      return () => {};
    },
  }));
  const editor = await mount(h(SheetEditor, { container: book.container }));
  try {
    await act(async () => {
      await vi.waitFor(() => expect(editor.host.textContent).toContain("Saved to your pod"));
    });
    await act(() => typing(true));
    expect(editor.host.textContent).toContain("Not saved yet");
    expect(editor.host.textContent).not.toContain("Saved to your pod");
    await act(() => typing(false));
    expect(editor.host.textContent).toContain("Saved to your pod");
  } finally {
    await editor.unmount();
  }
});

it("keeps the desktop menus below the title and shares workbook stars with Drive", async () => {
  const { book } = await setup();
  const storage = `suite.drive.prefs.${WEBID}`;
  localStorage.setItem(
    storage,
    JSON.stringify({ starred: ["https://pod.example/another/"], view: "grid" }),
  );
  const editor = await mount(h(SheetEditor, { container: book.container }));
  const top = editor.host.querySelector(".sht-actions");
  expect(top?.querySelector(".sht-save")?.textContent).toBe("Saved to your pod");
  expect(editor.host.querySelector('.sht-editor [aria-label="Spreadsheet menus"]')).not.toBeNull();
  const star = editor.host.querySelector<HTMLButtonElement>('[aria-label="Star spreadsheet"]');
  expect(star?.getAttribute("aria-pressed")).toBe("false");
  await click(star as HTMLButtonElement);
  expect(JSON.parse(localStorage.getItem(storage) as string)).toMatchObject({
    starred: ["https://pod.example/another/", book.container],
    view: "grid",
  });
  expect(star?.getAttribute("aria-pressed")).toBe("true");
  await click(star as HTMLButtonElement);
  expect(JSON.parse(localStorage.getItem(storage) as string).starred).toEqual([
    "https://pod.example/another/",
  ]);
  await editor.unmount();
  localStorage.removeItem(storage);
});

it("names the permission required to read the edit log and waits for an explicit retry", async () => {
  const { book, setHook } = await setup();
  let refused = 0;
  setHook(({ url, method }) => {
    if (url.includes("/collab/") && method === "GET") {
      refused++;
      return new Response(null, { status: 403 });
    }
    return undefined;
  });
  const editor = await mount(h(SheetEditor, { container: book.container }));
  try {
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(editor.host.querySelector(".sht-grid-loading [role=alert]")).toBeTruthy();
    });
    expect(editor.host.textContent).toContain("access to the edits");
    expect(mocks.mount).not.toHaveBeenCalled();
    expect(refused).toBe(1);
    setHook(() => undefined);
    await click(button(editor.host, "Retry"));
    await act(async () => {
      await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalledOnce());
    });
  } finally {
    await editor.unmount();
  }
});

it("includes the words still being typed when making a copy from File", async () => {
  const { book, service } = await setup();
  const editor = await mount(h(SheetEditor, { container: book.container }));
  await act(() => vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled()));
  const engine = (await mocks.mount.mock.results[0]?.value) as SheetEngine;
  const latest = snapshot("Latest words");
  engine.commitEdit = vi.fn(() => {
    engine.load(latest);
    return true;
  });
  const create = vi.spyOn(service, "create");
  await key(button(editor.host, "File"), "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (node) => node.textContent === "Make a copy",
  );
  if (!item) throw new Error("Missing copy command");
  await click(item);
  await act(() => vi.waitFor(() => expect(mocks.push).toHaveBeenCalledOnce()));
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ snapshot: latest, copy: true }));
  await editor.unmount();
});
