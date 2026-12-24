// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { openLocalMirror } from "@jeswr/y-solid/local";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { Doc } from "yjs";
import {
  forgetOthersWorkbooks,
  showUnsentEdits,
} from "../src/apps/sheets/lib/collaboration/device-copies";
import { axes, cells, LOCAL_ORIGIN, sheetStates } from "../src/apps/sheets/lib/collaboration/model";
import {
  type WorkbookCollaboration,
  workbookMirrorName,
} from "../src/apps/sheets/lib/collaboration/persistence";
import type {
  MountEngine,
  SheetEngine,
  Snapshot,
  WorkbookService,
} from "../src/apps/sheets/lib/contract";
import { openedWorkbooks, rememberWorkbook } from "../src/apps/sheets/lib/opened-shared";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, mount } from "./drive-ui-dom";
import { harness, snapshot } from "./sheets-workbook-helpers";

const mocks = vi.hoisted(() => ({
  service: null as WorkbookService | null,
  session: {},
  mount: vi.fn<MountEngine>(),
  push: vi.fn(),
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ children, context }: { children: ReactNode; context: ReactNode }) =>
    h("main", { id: "main-content", tabIndex: -1 }, context, children),
}));
vi.mock("../src/apps/sheets/state/service", () => ({ useWorkbookService: () => mocks.service }));
vi.mock("../src/apps/sheets/lib/engine", () => ({ loadEngine: async () => mocks.mount }));
vi.mock("../src/apps/sheets/components/sheets-sidebar", () => ({
  SheetsSidebar: () => null,
  workbookHref: (container: string) => `/sheets/${encodeURIComponent(container)}`,
}));

import { SheetEditor } from "../src/apps/sheets/components/sheet-editor";

const { IDBFactory } = createRequire(`${process.cwd()}/../../packages/solid-offline/package.json`)(
  "fake-indexeddb",
) as { IDBFactory: new () => IDBFactory };

const BOB = { webId: "https://bob.example/card#me", storageUrl: "https://bob.example/" };

beforeEach(() => localStorage.clear());

const names = async () => (await indexedDB.databases()).map(({ name }) => name);

/** Alice's workbook, and Bob, whom she lets edit it until `refuse` is called. */
async function shared(change: (snapshot: Snapshot) => Snapshot = (it) => it) {
  const alice = await harness();
  const book = await alice.service.create({ title: "Budget", snapshot: snapshot() });
  const layout = `${book.container}workbook.json`;
  if (change !== undefined) {
    const stored = await alice.pod.fetch(layout).then((response) => response.json());
    await alice.pod.fetch(layout, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(change(stored)),
    });
  }
  const access = { writes: true, says: true, log: true };
  const writes: string[] = [];
  const bob = createDemoPod({ root: BOB.storageUrl, seed: [] });
  const fetchAsBob: typeof fetch = async (input, init) => {
    if (String(input).startsWith(BOB.storageUrl)) return bob.fetch(input, init);
    const method = init?.method ?? "GET";
    if (!access.log && method === "GET" && /\/collab\/[^/]+\/\d[^/]*$/.test(String(input)))
      return new Response(null, { status: 403 });
    if (!["GET", "HEAD"].includes(method)) {
      if (!access.writes) return new Response(null, { status: 403 });
      writes.push(`${method} ${String(input).slice(book.container.length)}`);
    }
    const response = await alice.pod.fetch(input, init);
    if (init?.method && method !== "GET" && method !== "HEAD") return response;
    const headers = new Headers(response.headers);
    if (access.says) headers.set("wac-allow", `user="read${access.writes ? " write" : ""}"`);
    else headers.delete("wac-allow");
    return new Response(method === "HEAD" ? null : response.body, {
      status: response.status,
      headers,
    });
  };
  const visit = async () => {
    const service = createWorkbookService({
      podRoot: BOB.storageUrl,
      webId: BOB.webId,
      fetch: fetchAsBob,
      publicFetch: fetchAsBob,
      grantResource: async () => ({ revoke() {} }),
    });
    await service.grantShared?.(book.container);
    const opened = await service.openShared(book.container);
    return { service, opened };
  };
  const collaborate = async (service: WorkbookService, value: Snapshot, readOnly = false) =>
    (await service.collaborate?.(book.container, value, readOnly)) as WorkbookCollaboration;
  return { alice, book, access, fetchAsBob, writes, visit, collaborate, layout };
}

function write(collaboration: WorkbookCollaboration, value: string) {
  const state = sheetStates(collaboration.doc).get("data");
  if (!state) throw new Error("No sheet");
  const { rowIds, colIds } = axes(state);
  collaboration.doc.transact(
    () => cells(state).set(`${rowIds[1]}|${colIds[0]}`, { v: value, t: 1 }),
    LOCAL_ORIGIN,
  );
}
const shown = (collaboration: WorkbookCollaboration) =>
  JSON.stringify([...cells(sheetStates(collaboration.doc).get("data") as never)]);

/** Bob writes a cell that Alice's pod refuses, then closes the tab. */
async function strand(it: Awaited<ReturnType<typeof shared>>) {
  const { service, opened } = await it.visit();
  const collaboration = await it.collaborate(service, opened.snapshot);
  await collaboration.flush();
  it.access.writes = false;
  write(collaboration, "Bob's last words");
  await collaboration.destroy().catch(() => {});
}

it("shows edits that were refused before a reload, sends none, and drops them once kept", async () => {
  const here = await shared();
  await strand(here);
  const { service, opened } = await here.visit();
  expect(opened.readOnly).toBe(true);
  const viewer = await here.collaborate(service, opened.snapshot, true);
  expect(viewer.unsent).toBe(true);
  expect(shown(viewer)).toContain("Bob's last words");
  await viewer.destroy();
  // Looking at them changes nothing: they are still here on the next visit.
  const again = await here.collaborate(service, opened.snapshot, true);
  expect(again.unsent).toBe(true);
  await service.dropUnsent?.(here.book.container);
  const after = await here.collaborate(service, opened.snapshot, true);
  expect(after.unsent).toBe(false);
  expect(shown(after)).not.toContain("Bob's last words");
  await after.destroy();
});

it("says nothing about edits that all arrived, or that another account made", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  write(writer, "Sent");
  await writer.destroy();
  // Even while part of the log can't be read back.
  here.access.log = false;
  const partial = await here.collaborate(service, opened.snapshot, true);
  expect([partial.skippedUpdates > 0, partial.unsent]).toEqual([true, false]);
  await partial.destroy();
  here.access.log = true;
  const viewer = await here.collaborate(service, opened.snapshot, true);
  expect([viewer.unsent, shown(viewer).includes("Sent")]).toEqual([false, true]);
  await viewer.destroy();
  expect(
    await showUnsentEdits(
      "https://carol.example/#me",
      here.book.container,
      "x",
      viewer.doc,
      undefined,
    ),
  ).toBe(false);
});

it("treats a copy it can't read as having no edits to show", async () => {
  const here = await shared();
  const name = workbookMirrorName(BOB.webId, here.book.container, "x");
  await new Promise<void>((resolve) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  const { opened, service } = await here.visit();
  const viewer = await here.collaborate(service, opened.snapshot, true);
  expect(await showUnsentEdits(BOB.webId, here.book.container, "x", viewer.doc, undefined)).toBe(
    false,
  );
  await viewer.destroy();
});

it("forgets other people's spreadsheets at sign-out, except the only copy of unsent edits", async () => {
  const sent = await shared();
  const first = await sent.visit();
  const writer = await sent.collaborate(first.service, first.opened.snapshot);
  await writer.destroy();
  const own = workbookMirrorName(BOB.webId, `${BOB.storageUrl}sheets/mine/`);
  const other = workbookMirrorName("https://carol.example/#me", sent.book.container);
  for (const name of [own, other, "suite.sheets.workbook:[broken]"]) {
    await new Promise<void>((resolve) => {
      indexedDB.open(name).onsuccess = () => resolve();
    });
  }
  rememberWorkbook(BOB.webId, sent.book.container, "Budget");
  rememberWorkbook(BOB.webId, "https://carol.example/sheets/read-only/", "Only read");
  // Closed before its first edit was kept.
  const unused = workbookMirrorName(BOB.webId, "https://carol.example/sheets/unused/");
  await (await openLocalMirror(unused, new Doc())).destroy();
  await forgetOthersWorkbooks(BOB);
  expect(localStorage).toHaveLength(0);
  expect((await names()).sort()).toEqual([own, other, "suite.sheets.workbook:[broken]"].sort());

  vi.stubGlobal("indexedDB", new IDBFactory());
  const refused = await shared();
  await strand(refused);
  rememberWorkbook(BOB.webId, refused.book.container, "Budget");
  await forgetOthersWorkbooks(BOB);
  expect(openedWorkbooks(BOB.webId).map(({ title }) => title)).toEqual(["Budget"]);
  const { service, opened } = await refused.visit();
  const viewer = await refused.collaborate(service, opened.snapshot, true);
  expect(viewer.unsent).toBe(true);
  await viewer.destroy();

  // Restored by its owner meanwhile: the edits belong to an earlier version, and still stay.
  refused.access.writes = true;
  const replaced = { ...opened.snapshot, id: "restored" };
  await refused.alice.pod.fetch(refused.layout, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(replaced),
  });
  const next = await refused.visit();
  await (await refused.collaborate(next.service, next.opened.snapshot)).destroy();
  await forgetOthersWorkbooks(BOB);
  expect(openedWorkbooks(BOB.webId)).toHaveLength(1);
});

it.each([
  ["can't name its databases", undefined],
  ["refuses to", () => Promise.reject(new Error("Denied"))],
])("clears by the list in a browser that %s", async (_why, databases) => {
  const here = await shared();
  const { service, opened } = await here.visit();
  await (await here.collaborate(service, opened.snapshot)).destroy();
  rememberWorkbook(BOB.webId, here.book.container, "Budget");
  const factory = indexedDB;
  vi.stubGlobal("indexedDB", {
    open: factory.open.bind(factory),
    deleteDatabase: factory.deleteDatabase.bind(factory),
    databases,
  });
  await forgetOthersWorkbooks(BOB);
  expect(localStorage).toHaveLength(0);
  expect(await factory.databases()).toEqual([]);
});

it("keeps a spreadsheet listed while its copy can't be checked for unsent edits", async () => {
  const container = "https://carol.example/sheets/plan/";
  rememberWorkbook(BOB.webId, container, "Plan");
  const databases = async () => [
    {},
    { name: "notes" },
    { name: workbookMirrorName(BOB.webId, container) },
  ];
  const open = () => {
    throw new DOMException("Storage denied", "SecurityError");
  };
  vi.stubGlobal("indexedDB", { databases, open });
  await forgetOthersWorkbooks(BOB);
  expect(openedWorkbooks(BOB.webId)).toHaveLength(1);
  const doc = new Doc();
  expect(await showUnsentEdits(BOB.webId, container, "x", doc, undefined)).toBe(false);
  // Without any storage there is no copy to lose.
  vi.stubGlobal("indexedDB", undefined);
  await forgetOthersWorkbooks(BOB);
  expect(localStorage).toHaveLength(0);
});

it("never changes someone else's workbook by opening it, and names it with the first save", async () => {
  const here = await shared(({ id: _id, ...rest }) => rest as Snapshot);
  const { service, opened } = await here.visit();
  expect(opened.readOnly).toBeUndefined();
  expect(opened.snapshot.id).toEqual(expect.any(String));
  // The same workbook read again is still the same workbook.
  expect((await service.openShared(here.book.container)).snapshot.id).toBe(opened.snapshot.id);
  expect(await here.collaborate(service, opened.snapshot)).toBeUndefined();
  expect(here.writes).toEqual([]);
  here.access.writes = false;
  const reader = await here.visit();
  expect([reader.opened.readOnly, reader.opened.snapshot.id]).toEqual([true, undefined]);
  here.access.writes = true;
  await service.save(here.book.container, opened.snapshot, opened.version);
  const stored = (await here.alice.service.open(here.book.container)).snapshot;
  expect(stored.id).toBe(opened.snapshot.id);
  const collaboration = await here.collaborate(
    service,
    (await service.openShared(here.book.container)).snapshot,
  );
  expect(collaboration.container).toBe(`${here.book.container}collab/${stored.id}/`);
  await collaboration.destroy();
});

it("opens view only when the pod refuses the first write without having said so", async () => {
  const here = await shared();
  here.access.says = false;
  here.access.writes = false;
  const { service, opened } = await here.visit();
  expect(opened.readOnly).toBeUndefined();
  const collaboration = await here.collaborate(service, opened.snapshot);
  expect(collaboration.readOnly).toBe(true);
  await collaboration.destroy();
  await expect(
    service.save(here.book.container, opened.snapshot, opened.version),
  ).rejects.toThrow();
});

/** A grid that shows the edit log's cells, as the real one does. */
const fakeMount: MountEngine = async (_host, options) => {
  let current = options.snapshot;
  const listeners = new Set<() => void>();
  const read = () => {
    const doc = options.collaboration?.doc;
    const state = doc && sheetStates(doc).get("data");
    if (!state) return current;
    const data = Object.values(cells(state).toJSON());
    const sheet = (current.sheets as Record<string, object>).data;
    return { ...current, sheets: { data: { ...sheet, cellData: { 0: { ...data } } } } } as Snapshot;
  };
  const engine: SheetEngine = {
    load: vi.fn(),
    snapshot: read,
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setDark: vi.fn(),
    setReadOnly: vi.fn(),
    dispose: vi.fn(),
    exportCsv: () => "",
    activeSheet: () => ({ id: "data", name: "Data" }),
    importCsv: () => ({ status: "imported" }),
  };
  return Object.assign(engine, {
    type(value: string) {
      const sheet = (current.sheets as Record<string, object>).data;
      current = {
        ...current,
        sheets: { data: { ...sheet, cellData: { 0: { 0: { v: value, t: 1 } } } } },
      } as Snapshot;
      for (const listener of listeners) listener();
    },
  });
};
const grid = async (index: number) =>
  (await mocks.mount.mock.results[index]?.value) as SheetEngine & { type(value: string): void };
const labelled = (label: string) =>
  [...document.querySelectorAll("button")].find((it) => it.textContent?.trim() === label);

async function openEditor(here: Awaited<ReturnType<typeof shared>>) {
  mocks.mount.mockReset().mockImplementation(fakeMount);
  mocks.push.mockReset();
  vi.stubGlobal("matchMedia", window.matchMedia);
  mocks.service = (await here.visit()).service;
  mocks.session = { ...BOB, fetch: here.fetchAsBob, mode: "demo" };
  const editor = await mount(h(SheetEditor, { container: here.book.container }));
  await act(() => vi.waitFor(() => expect(mocks.mount).toHaveBeenCalledTimes(1)));
  return editor;
}

it("offers edits that were never sent as a copy when the spreadsheet reopens view only", async () => {
  const here = await shared();
  await strand(here);
  const editor = await openEditor(here);
  await act(() => vi.waitFor(() => expect(labelled("Keep my changes as a copy")).toBeTruthy()));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("your latest changes");
  const keep = labelled("Keep my changes as a copy") as HTMLButtonElement;
  await act(() => vi.waitFor(() => expect(keep.disabled).toBe(false)));
  await click(keep);
  await act(() => vi.waitFor(() => expect(mocks.push).toHaveBeenCalledTimes(1)));
  const copy = decodeURIComponent(String(mocks.push.mock.calls[0]?.[0]).slice("/sheets/".length));
  await editor.unmount();
  const again = await here.visit();
  expect(copy.startsWith(BOB.storageUrl)).toBe(true);
  const kept = await again.service.open(copy);
  expect(kept.metadata.title).toBe("Budget (my copy)");
  expect(JSON.stringify(kept.snapshot)).toContain("Bob's last words");
  const viewer = await here.collaborate(again.service, again.opened.snapshot, true);
  expect(viewer.unsent).toBe(false);
  await viewer.destroy();
});

it("turns view only, with nothing to keep, when the first write is refused", async () => {
  const here = await shared();
  here.access.says = false;
  here.access.writes = false;
  const editor = await openEditor(here);
  await act(() => vi.waitFor(() => expect(document.body.textContent).toContain("View only.")));
  // And whose it is, by its pod's host: that pod names no owner here.
  expect(document.body.textContent).toContain("From pod.example.");
  expect(labelled("Keep my changes as a copy")).toBeUndefined();
  expect(labelled("Make a copy")).toBeTruthy();
  await editor.unmount();
});

it("opens the grid on the edit log once someone else's spreadsheet has its first save", async () => {
  const here = await shared(({ id: _id, ...rest }) => rest as Snapshot);
  const editor = await openEditor(here);
  expect(mocks.mount.mock.calls[0]?.[1].collaboration).toBeUndefined();
  expect(here.writes).toEqual([]);
  const first = await grid(0);
  await act(() =>
    vi.waitFor(() => expect(document.querySelector('[data-editable="true"]')).toBeTruthy()),
  );
  await act(async () => first.type("Bob was here"));
  // One render at a time: nothing is drawn while an `act` is still waiting.
  for (let wait = 0; wait < 40 && mocks.mount.mock.calls.length < 2; wait++)
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
  const next = mocks.mount.mock.calls[1]?.[1];
  expect(shown(next?.collaboration as WorkbookCollaboration)).toContain("Bob was here");
  const stored = await here.alice.service.open(here.book.container);
  expect(JSON.stringify(stored.snapshot)).toContain("Bob was here");
  await editor.unmount();
});
