// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import { openLocalMirror, prepareLocalMirror, storeState } from "@jeswr/y-solid/local";
import type { IWorkbookData } from "@univerjs/core";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import {
  CELL_COPY,
  cellCopies,
  clearCopiedEdits,
  clearSentCopy,
  copiedVersion,
  earlierCopy,
  forgetOthersWorkbooks,
  keepVersion,
  privateVersions,
  showUnsentEdits,
} from "../src/apps/sheets/lib/collaboration/device-copies";
import {
  axes,
  cells,
  LOCAL_ORIGIN,
  SEED_ORIGIN,
  seedSheets,
  sheetStates,
} from "../src/apps/sheets/lib/collaboration/model";
import {
  type WorkbookCollaboration,
  workbookMirrorName,
} from "../src/apps/sheets/lib/collaboration/persistence";
import {
  deviceRows,
  type RefusedCells,
  recoverySheet,
} from "../src/apps/sheets/lib/collaboration/recovery";
import type {
  MountEngine,
  SheetEngine,
  Snapshot,
  WorkbookService,
} from "../src/apps/sheets/lib/contract";
import { openedWorkbooks, rememberWorkbook } from "../src/apps/sheets/lib/opened-shared";
import { pendingSaves } from "../src/apps/sheets/lib/pending-saves";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { settleCopies } from "../src/lib/session/device-databases";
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
  const access = { writes: true, says: true, log: true, list: true, offline: false };
  const writes: string[] = [];
  const bob = createDemoPod({ root: BOB.storageUrl, seed: [] });
  const fetchAsBob: typeof fetch = async (input, init) => {
    if (String(input).startsWith(BOB.storageUrl)) return bob.fetch(input, init);
    if (access.offline) throw new TypeError("Offline");
    const method = init?.method ?? "GET";
    if (!access.list && method === "GET" && /\/collab\/[^/]+\/$/.test(String(input)))
      return new Response(null, { status: 403 });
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

it("sends a pending cell once when shared editing resumes on the same workbook", async () => {
  const here = await shared();
  await strand(here);
  here.access.writes = true;
  here.writes.length = 0;
  const { service, opened } = await here.visit();
  const editor = await here.collaborate(service, opened.snapshot);
  expect(shown(editor)).toContain("Bob's last words");
  await editor.destroy();
  expect(here.writes.filter((write) => write.startsWith("PUT collab/"))).toHaveLength(1);
  const viewer = await here.collaborate(service, opened.snapshot, true);
  expect(viewer.unsent).toBe(false);
  expect(shown(viewer)).toContain("Bob's last words");
  await viewer.destroy();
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
    const { rowIds, colIds } = axes(state);
    const data: Record<number, Record<number, unknown>> = {};
    for (const [key, cell] of cells(state)) {
      const [row, col] = key.split("|");
      const index = rowIds.indexOf(row as string);
      data[index] ??= {};
      data[index][colIds.indexOf(col as string)] = cell;
    }
    const sheet = (current.sheets as Record<string, object>).data;
    return {
      ...current,
      sheetOrder: ["data"],
      sheets: { data: { ...sheet, cellData: data } },
    } as Snapshot;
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
    selectedCell: () => ({ sheetId: "data", cell: "C5", deleted: false }),
    selectCell: vi.fn(),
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

async function strandedSheet(change?: (snapshot: Snapshot) => Snapshot) {
  const here = await shared(change);
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  await writer.flush();
  const imported = snapshot(undefined, true);
  here.access.writes = false;
  writer.doc.transact(() => seedSheets(writer.doc, imported), LOCAL_ORIGIN);
  await expect(writer.flush()).rejects.toMatchObject({ status: 403 });
  await writer.destroy().catch(() => {});
  return { here, imported };
}

it("shows the local sheet beside the saved sheets after write access ends", async () => {
  const { here } = await strandedSheet();
  const editor = await openEditor(here);
  try {
    const options = mocks.mount.mock.calls[0]?.[1];
    if (!options?.collaboration) throw new Error("Expected an open workbook");
    expect(options.snapshot.sheetOrder).toEqual(["data", "other"]);
    expect(options?.snapshot.sheets).toMatchObject({
      other: { id: "other", name: "Recovered sheet 1" },
    });
    expect(JSON.stringify(sheetStates(options.collaboration.doc).get("other")?.toJSON())).toContain(
      "value",
    );
    expect((await here.visit()).opened.snapshot.sheetOrder).toEqual(["data"]);
  } finally {
    await editor.unmount();
  }
});

it.each([
  true,
  false,
])("opens late cell text separately after a restore and sign-out with write access %s", async (writeAccess) => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const old = await here.collaborate(service, opened.snapshot);
  await old.flush();
  await here.alice.pod.fetch(here.layout, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...opened.snapshot, id: crypto.randomUUID() }),
  });
  write(old, "The words from my old tab");
  await old.destroy().catch(() => {});
  expect(old.isRetired).toBe(true);
  expect((await settleCopies([BOB], { remove: true })).spreadsheets).toBe(1);
  here.access.writes = writeAccess;
  const editor = await openEditor(here);
  try {
    const current = mocks.mount.mock.calls[0]?.[1].collaboration as WorkbookCollaboration;
    expect(JSON.stringify((await grid(0)).snapshot())).not.toContain("The words from my old tab");
    expect(current.unsent).toBe(false);
    const writes = here.writes.slice();
    const earlier = labelled("View earlier copy");
    expect(earlier).toBeTruthy();
    await click(earlier as HTMLButtonElement);
    const text = document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Earlier cells"]',
    );
    expect(text?.value).toContain("Sheet 1");
    expect(text?.value).toContain("A2");
    expect(text?.value).toContain("The words from my old tab");
    expect(text?.readOnly).toBe(true);
    expect(here.writes).toEqual(writes);
    expect(JSON.stringify(sheetStates(current.doc).toJSON())).not.toContain(
      "The words from my old tab",
    );
    expect(mocks.push).not.toHaveBeenCalled();
  } finally {
    await editor.unmount();
  }
  expect((await settleCopies([BOB], { remove: true })).spreadsheets).toBe(1);
});

it("shows a previous instance's pending edits when the next visit is view only", async () => {
  const here = await shared();
  await strand(here);
  await here.alice.pod.fetch(here.layout, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...here.book.snapshot, id: crypto.randomUUID() }),
  });
  const { service, opened } = await here.visit();
  const current = await here.collaborate(service, opened.snapshot, true);
  try {
    expect(current.earlierCopy?.text).toContain("Bob's last words");
    expect(current.unsent).toBe(false);
  } finally {
    await current.destroy();
  }
});

it("reads only this account's earlier copies of this workbook without database enumeration", async () => {
  const here = await shared();
  const folder = here.book.container;
  const namespace = workbookMirrorName(BOB.webId, folder);
  const name = (webId: string, book: string) => `${workbookMirrorName(webId, book, "old")}:retired`;
  const copies = [
    [name(BOB.webId, folder), "Earlier values"],
    [name("someone else", folder), "Another account"],
    [name(BOB.webId, `${folder}other/`), "Another book"],
    [`${namespace}:retired`, "Another copy"],
  ] as const;
  for (const [key, value] of copies) {
    const doc = new Doc();
    const mirror = await openLocalMirror(key, doc);
    seedSheets(doc, snapshot(value));
    await mirror.destroy();
    doc.destroy();
  }
  const factory = indexedDB;
  vi.stubGlobal("indexedDB", { open: factory.open.bind(factory) });
  const doc = new Doc();
  const registry = await openLocalMirror(namespace, doc);
  try {
    expect(await earlierCopy(BOB.webId, folder, "now")).toBeUndefined();
    await registry.set("retiredMirrors", "{}");
    // The registry stores arrays directly in IndexedDB.
    (await registry._db)
      .transaction("custom", "readwrite")
      .objectStore("custom")
      .put([], "retainedMirrors");
    expect(await earlierCopy(BOB.webId, folder, "now")).toBeUndefined();
    await registry.set(
      "retiredMirrors",
      JSON.stringify([...copies.map(([key]) => key), 5, "elsewhere"]),
    );
    const found = await earlierCopy(BOB.webId, folder, "now");
    expect(found?.text).toContain("Earlier values");
    expect(found?.text).toContain("Another copy");
    expect(found?.text).not.toContain("Another account");
    expect(found?.text).not.toContain("Another book");
  } finally {
    await registry.destroy();
    doc.destroy();
  }
});

it("reads a late delta with its earlier base even if the old tab confirmed its upload", async () => {
  const folder = "https://pod.example/sheets/example/";
  const registry = workbookMirrorName(BOB.webId, folder);
  const name = (id: string) => workbookMirrorName(BOB.webId, folder, id);
  await prepareLocalMirror(registry, name("earlier"));
  const doc = new Doc();
  const mirror = await openLocalMirror(name("earlier"), doc);
  try {
    seedSheets(doc, snapshot());
    await mirror.set("confirmed", Uint8Array.from(encodeStateAsUpdate(doc)).buffer);
    expect(await earlierCopy(BOB.webId, folder, "current")).toBeUndefined();
    await prepareLocalMirror(registry, name("current"));
    expect(await earlierCopy(BOB.webId, folder, "current")).toBeUndefined();
    write({ doc } as WorkbookCollaboration, "A late change");
    await mirror.set("confirmed", Uint8Array.from(encodeStateAsUpdate(doc)).buffer);
    const copy = await earlierCopy(BOB.webId, folder, "current");
    expect(copy?.text).toContain("A2\nA late change");
  } finally {
    await mirror.destroy();
    doc.destroy();
  }
});

it("opens the current workbook even when its earlier copy list is unreadable", async () => {
  const here = await shared();
  const folder = here.book.container;
  const doc = new Doc();
  const registry = await openLocalMirror(workbookMirrorName(BOB.webId, folder), doc);
  await registry.set("retiredMirrors", "[");
  await registry.destroy();
  doc.destroy();
  vi.stubGlobal("indexedDB", { open: indexedDB.open.bind(indexedDB) });
  const { service, opened } = await here.visit();
  const viewer = await here.collaborate(service, opened.snapshot, true);
  expect(viewer.earlierCopy).toBeUndefined();
  await viewer.destroy();
});

it("keeps an owner's private import separate from the log until a personal copy is saved", async () => {
  const h = await harness();
  const book = await h.service.create({ title: "Data", snapshot: snapshot() });
  const open = async (viewer: boolean) =>
    (await h.service.collaborate?.(book.container, book.snapshot, viewer)) as WorkbookCollaboration;
  const writer = await open(false);
  h.setHook(({ url, method }) =>
    method === "PUT" && url.includes("/collab/") ? new Response(null, { status: 403 }) : undefined,
  );
  writer.doc.transact(() => seedSheets(writer.doc, snapshot(undefined, true)), SEED_ORIGIN);
  await expect(writer.flush()).rejects.toMatchObject({ status: 403 });
  await writer.destroy().catch(() => {});
  const viewer = await open(true);
  expect(viewer.unsent).toBe(true);
  expect(viewer.recoveredSnapshot).toBeUndefined();
  expect(sheetStates(viewer.doc).has("other")).toBe(false);
  const copying = h.service.create({
    title: "Kept",
    snapshot: viewer.snapshotForCopy(book.snapshot),
    copy: true,
  });
  expect(await h.service.dropUnsent?.(book.container, copying)).toBe(true);
  const kept = await h.service.open((await copying).container);
  expect(JSON.stringify(kept.snapshot)).toContain("value");
  const after = await open(true);
  expect(after.unsent).toBe(false);
  await after.destroy();
});

it("shows the readable copies when an earlier store has an unfamiliar format", async () => {
  const folder = "https://pod.example/sheets/records/";
  const earlier = (id: string) => `${workbookMirrorName(BOB.webId, folder, id)}:retired`;
  await new Promise<void>((resolve) => {
    const request = indexedDB.open(earlier("first"));
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  const local = new Doc();
  const mirror = await openLocalMirror(earlier("second"), local);
  seedSheets(local, snapshot("Readable"));
  await mirror.destroy();
  local.destroy();
  expect((await earlierCopy(BOB.webId, folder, "now"))?.text).toContain("Readable");
  expect(await names()).toContain(earlier("first"));
});

async function uploadedImport() {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  const imported = { ...snapshot(undefined, true), id: opened.snapshot.id as string };
  writer.doc.transact(() => seedSheets(writer.doc, imported), SEED_ORIGIN);
  await writer.flush();
  here.access.writes = false;
  await expect(service.save(opened.container, imported, opened.version)).rejects.toThrow();
  await writer.destroy();
  return { here, service, opened, imported };
}

it.each([
  false,
  true,
])("offers an imported tab until its layout is saved, including across sign-out (%s)", async (signOut) => {
  const { here, service, opened, imported } = await uploadedImport();
  const sent = here.writes.slice();
  if (signOut) expect((await settleCopies([BOB], { remove: true })).spreadsheets).toBe(1);
  const editor = await openEditor(here);
  try {
    const options = mocks.mount.mock.calls[0]?.[1];
    if (!options?.collaboration) throw new Error("Expected an open workbook");
    expect(sheetStates(options.collaboration.doc).has("other")).toBe(true);
    expect(options.snapshot.sheetOrder).toEqual(["data", "other"]);
    expect(options.snapshot.sheets).toMatchObject({ other: { name: "Recovered sheet 1" } });
    expect(labelled("Keep my changes as a copy")).toBeTruthy();
    expect((await here.visit()).opened.snapshot.sheetOrder).toEqual(["data"]);
    expect(here.writes).toEqual(sent);
    const copy = service.create({ title: "Saved", snapshot: imported, copy: true });
    expect(await mocks.service?.dropUnsent?.(opened.container, copy)).toBe(true);
    expect((await service.open((await copy).container)).snapshot.sheetOrder).toEqual([
      "data",
      "other",
    ]);
  } finally {
    await editor.unmount();
  }
  const next = await here.visit();
  const viewer = await here.collaborate(next.service, next.opened.snapshot, true);
  expect(viewer.unsent).toBe(false);
  await viewer.destroy();
});

it("keeps an imported tab recoverable when the owner saves a different cell", async () => {
  const { here, opened } = await uploadedImport();
  const owner = here.alice.service;
  const latest = await owner.open(opened.container);
  const editing = await here.collaborate(owner, latest.snapshot);
  expect(sheetStates(editing.doc).has("other")).toBe(true);
  write(editing, "Revised");
  const saved = structuredClone(latest.snapshot);
  const cell = (saved as unknown as IWorkbookData).sheets.data?.cellData?.[1]?.[0];
  if (!cell) throw new Error("Expected a value in A2");
  cell.v = "Revised";
  saved.collaboration = editing.checkpoint();
  await owner.save(opened.container, saved, latest.version);
  await editing.destroy();

  const next = await here.visit();
  expect(next.opened.snapshot.sheetOrder).toEqual(["data"]);
  expect(next.opened.snapshot.collaboration).toMatchObject({
    sheets: { other: expect.anything() },
  });
  const viewer = await here.collaborate(next.service, next.opened.snapshot, true);
  try {
    expect(shown(viewer)).toContain("Revised");
    expect(viewer.unsent).toBe(true);
    expect(viewer.recoveredSnapshot?.sheetOrder).toEqual(["data", "other"]);
    expect(JSON.stringify(sheetStates(viewer.doc).get("other")?.toJSON())).toContain("value");
  } finally {
    await viewer.destroy();
  }
  expect((await settleCopies([BOB], { remove: true })).spreadsheets).toBe(1);
});

it.each([
  false,
  true,
])("respects a saved layout including an intentional tab removal (%s)", async (removed) => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  const imported = snapshot(undefined, true);
  writer.doc.transact(() => seedSheets(writer.doc, imported), SEED_ORIGIN);
  const saved = {
    ...(removed ? opened.snapshot : imported),
    id: opened.snapshot.id as string,
    collaboration: writer.checkpoint(),
  };
  await service.save(opened.container, saved, opened.version);
  await writer.destroy();
  expect((await settleCopies([BOB], { remove: false })).spreadsheets).toBe(0);
  here.access.writes = false;
  const next = await here.visit();
  const viewer = await here.collaborate(next.service, next.opened.snapshot, true);
  expect(viewer.unsent).toBe(false);
  expect(viewer.recoveredSnapshot).toBeUndefined();
  await viewer.destroy();
});

it("keeps a tab removed under an older checkpoint out of a viewer's recovered sheets", async () => {
  const here = await shared((book) => ({ ...snapshot(undefined, true), id: book.id as string }));
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  const { sheets, stateVector } = writer.checkpoint();
  expect(sheets.other).toBeDefined();
  const saved = {
    ...snapshot(),
    id: opened.snapshot.id as string,
    collaboration: { sheets, stateVector },
  };
  await service.save(opened.container, saved, opened.version);
  await writer.destroy();

  here.access.writes = false;
  const next = await here.visit();
  const viewer = await here.collaborate(next.service, next.opened.snapshot, true);
  try {
    expect(viewer.recoveredSnapshot).toBeUndefined();
    expect(viewer.unsent).toBe(false);
  } finally {
    await viewer.destroy();
  }
});

it("keeps a local import beside each revision until the owner gives its tab a place", async () => {
  const { here, imported } = await strandedSheet();
  const { service, opened } = await here.visit();
  const viewer = await service.collaborate?.(opened.container, opened.snapshot, true, true);
  if (!viewer) throw new Error("Expected a viewer");
  try {
    const renamed = structuredClone(opened.snapshot);
    const data = (renamed.sheets as Record<string, Snapshot>).data as Snapshot;
    data.name = "Recovered sheet 1";
    const shown = viewer.viewLayout(renamed);
    expect(shown.sheetOrder).toEqual(["data", "other"]);
    expect(shown.sheets).toMatchObject({ other: { name: "Recovered sheet 2" } });
    expect(renamed.sheetOrder).toEqual(["data"]);
    const placed = { ...imported, id: opened.snapshot.id as string };
    expect(viewer.viewLayout(placed)).toBe(placed);
    const removed = { ...renamed, collaboration: { layoutSheets: ["data", "other"] } };
    expect(viewer.viewLayout(removed)).toBe(removed);
  } finally {
    await viewer.destroy();
  }
});

it("keeps the words from a removed tab without requiring that tab in a new copy", async () => {
  const here = await shared((book) => ({ ...snapshot(undefined, true), id: book.id as string }));
  await strand(here);
  const { service, opened } = await here.visit();
  const viewer = await service.collaborate?.(opened.container, opened.snapshot, true, true);
  if (!viewer) throw new Error("Expected a viewer");
  try {
    const oldCopy = viewer.snapshotForCopy(opened.snapshot);
    const oldProof = viewer.copiedEdits();
    expect(oldProof.included(oldCopy)).toBe(true);
    const other = (opened.snapshot.sheets as Record<string, Snapshot>).other as Snapshot;
    const removed = {
      ...opened.snapshot,
      sheets: { other },
      sheetOrder: ["other"],
      collaboration: { layoutSheets: ["data", "other"] },
    };
    const displayed = viewer.viewLayout(removed);
    const copy = viewer.snapshotForCopy(displayed);
    expect(copy.sheetOrder).toEqual([expect.any(String), "other"]);
    expect(JSON.stringify(copy)).toContain("Bob's last words");
    expect(oldProof.included(oldCopy)).toBe(false);
    expect(viewer.copiedEdits().included(removed)).toBe(false);
    expect(viewer.copiedEdits().included(copy)).toBe(true);
    const saving = service.create({ title: "Private", snapshot: copy, copy: true });
    expect(await service.dropUnsent?.(opened.container, saving)).toBe(true);
  } finally {
    await viewer.destroy();
  }
});

it("chooses a distinct recovery name and checks the same revision the copy started with", async () => {
  const { here, imported } = await strandedSheet((book) => {
    const data = (book.sheets as Record<string, Snapshot>).data as Snapshot;
    data.name = "recovered SHEET 1";
    return book;
  });
  const { service, opened } = await here.visit();
  const viewer = await here.collaborate(service, opened.snapshot, true);
  expect(viewer.recoveredSnapshot?.sheets).toMatchObject({
    other: { name: "Recovered sheet 2" },
  });
  const proof = viewer.copiedEdits();
  expect(proof.included(imported)).toBe(true);
  write(viewer, "Added while saving");
  expect(proof.included(imported)).toBe(false);
  await viewer.destroy();
});

it("keeps local cells until the saved copy includes their sheet", async () => {
  const { here, imported } = await strandedSheet();
  const { service, opened } = await here.visit();
  const viewer = await here.collaborate(service, opened.snapshot, true);
  const copy = (snapshot: Snapshot) => service.create({ title: "Saved", snapshot, copy: true });
  expect(viewer.copiedEdits().included()).toBe(false);
  await service.dropUnsent?.(opened.container, copy(opened.snapshot));
  await viewer.destroy();
  const again = await here.collaborate(service, opened.snapshot, true);
  expect(again.unsent).toBe(true);
  expect(JSON.stringify(sheetStates(again.doc).get("other")?.toJSON())).toContain("value");
  const empty = structuredClone(imported);
  const other = (empty.sheets as Record<string, Snapshot>).other as Snapshot;
  other.cellData = {};
  await service.dropUnsent?.(opened.container, copy(empty));
  await again.destroy();
  const complete = await here.collaborate(service, opened.snapshot, true);
  expect(complete.unsent).toBe(true);
  await service.dropUnsent?.(opened.container, copy(imported));
  await complete.destroy();
  const after = await here.collaborate(service, opened.snapshot, true);
  expect(after.unsent).toBe(false);
  await after.destroy();
});

it("says what stayed on the device when the grid could only copy some sheets", async () => {
  const { toast } = await import("@jeswr/suite-ui");
  const { here } = await strandedSheet();
  // This grid serialises only the first sheet.
  const editor = await openEditor(here);
  const message = vi.spyOn(toast, "info");
  try {
    await act(() =>
      vi.waitFor(() => expect(labelled("Keep my changes as a copy")?.disabled).toBe(false)),
    );
    await click(labelled("Keep my changes as a copy") as HTMLButtonElement);
    await act(() =>
      vi.waitFor(() =>
        expect(message).toHaveBeenCalledWith(expect.stringContaining("still on this device")),
      ),
    );
    expect(mocks.push).not.toHaveBeenCalled();
  } finally {
    message.mockRestore();
    await editor.unmount();
  }
});

it("keeps a refused cell out of the shared grid and available in a copy", async () => {
  const here = await shared();
  await strand(here);
  const editor = await openEditor(here);
  try {
    const viewer = mocks.mount.mock.calls[0]?.[1].collaboration as WorkbookCollaboration;
    expect(shown(viewer)).not.toContain("Bob's last words");
    expect(JSON.stringify(viewer.snapshotForCopy((await grid(0)).snapshot()))).toContain(
      "Bob's last words",
    );
    here.access.writes = true;
    const saved = await mocks.service?.latest?.(here.book.container);
    expect(saved?.readOnly).toBe(true);
    expect(viewer.readOnly).toBe(true);
  } finally {
    await editor.unmount();
  }
});

it("lists private versions newest first when the clock reports the same millisecond", async () => {
  const { book } = await shared();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
  try {
    const first = keepVersion(BOB.webId, book.container, "First", book.snapshot);
    const next = keepVersion(BOB.webId, book.container, "Next", book.snapshot);
    expect(await Promise.all([first.saved, next.saved])).toEqual([true, true]);
    expect(next.savedAt).toBeGreaterThan(first.savedAt);
    const versions = await privateVersions(BOB.webId, book.container);
    expect(versions.map(({ key }) => key)).toEqual([next.key, first.key]);
  } finally {
    clock.mockRestore();
  }
});

it("keeps each tab's file separately and clears only the version that was copied", async () => {
  const { book } = await shared();
  const account = BOB.webId;
  const first = keepVersion(account, book.container, "First", book.snapshot);
  await first.saved;
  const next = keepVersion(account, book.container, "Next", {
    ...book.snapshot,
    charts: { version: 3 },
  });
  expect(await next.saved).toBe(true);
  expect(await privateVersions("https://elsewhere.example/#me", book.container)).toEqual([]);
  expect(await privateVersions(account, `${book.container}else/`)).toEqual([]);
  const here = () => privateVersions(account, book.container);
  expect((await here()).map(({ title }) => title)).toEqual(["Next", "First"]);
  expect(await clearSentCopy(account, book.container)).toBe(false);
  await copiedVersion(account, book.container, { ...first, title: "Changed" });
  expect(await here()).toHaveLength(2);
  await copiedVersion(account, book.container, first);
  expect((await here()).map(({ title }) => title)).toEqual(["Next"]);
  const registry = await openLocalMirror(workbookMirrorName(account, book.container), new Doc());
  try {
    await registry.set("privateVersion/1/bad", "{");
    await registry.set("privateVersion/1/bytes", new Uint8Array([4, 5]).buffer);
    await registry.set("privateVersion/1/partial", JSON.stringify({ snapshot: book.snapshot }));
    await registry.set(
      "privateVersion/1/unknown",
      JSON.stringify({ snapshot: book.snapshot, title: "Held" }),
    );
    await registry.set("privateVersion/2/future", "kept");
    await registry.set("activeMirror", "elsewhere");
    expect((await here()).map(({ title }) => title)).toEqual(["Next"]);
    await copiedVersion(account, book.container, next);
    expect(await here()).toEqual([]);
    expect(await registry.get("privateVersion/2/future")).toBe("kept");
    expect(await registry.get("privateVersion/1/bad")).toBe("{");
  } finally {
    await registry.destroy();
  }
});

it("lets a person keep the in-memory file when storage is unavailable", async () => {
  const { book } = await shared();
  vi.stubGlobal("indexedDB", undefined);
  const version = keepVersion(BOB.webId, book.container, "Still here", book.snapshot);
  expect(await version.saved).toBe(false);
  expect(version.snapshot).toEqual(book.snapshot);
  await copiedVersion(BOB.webId, book.container, version);
  expect(await privateVersions(BOB.webId, book.container)).toEqual([]);
});

it.each([
  "store",
  "read",
  "clear",
])("keeps the file when device storage interrupts %s", async (where) => {
  const { book } = await shared();
  const name = workbookMirrorName(BOB.webId, book.container);
  const registry = await openLocalMirror(name, new Doc());
  const kept = keepVersion(BOB.webId, book.container, "First", book.snapshot);
  expect(await kept.saved).toBe(true);
  const prototype = Object.getPrototypeOf(await registry._db) as IDBDatabase;
  const transaction = prototype.transaction;
  const spy = vi.spyOn(prototype, "transaction").mockImplementation(function (
    this: IDBDatabase,
    ...args
  ) {
    const tx = transaction.apply(this, args);
    if (
      this.name === name &&
      args[0] === "custom" &&
      args[1] === (where === "read" ? "readonly" : "readwrite")
    )
      queueMicrotask(() => tx.abort());
    return tx;
  });
  try {
    if (where === "read") expect(await privateVersions(BOB.webId, book.container)).toEqual([]);
    else if (where === "clear")
      await expect(copiedVersion(BOB.webId, book.container, kept)).rejects.toBeNull();
    else
      expect(await keepVersion(BOB.webId, book.container, "Later", book.snapshot).saved).toBe(
        false,
      );
  } finally {
    spy.mockRestore();
    await registry.destroy();
  }
  expect((await privateVersions(BOB.webId, book.container)).map(({ title }) => title)).toEqual([
    "First",
  ]);
});

it.each([
  true,
  false,
])("keeps the layout as edited when the workbook file is refused, including after a reload (%s)", async (reload) => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const local = structuredClone(opened.snapshot);
  const sheet = (local.sheets as Record<string, Snapshot>).data as Snapshot;
  sheet.name = "This tab stayed here";
  local.charts = { version: 2, entries: [{ title: "Held chart" }] };
  const writer = pendingSaves.acquire(service, opened);
  here.access.writes = false;
  writer.schedule(() => local);
  await writer.flush();
  expect(writer.workbook.readOnly).toBe(true);
  if (reload) {
    await writer.keptVersion?.saved;
    pendingSaves.drop(opened.container, service.webId);
    await forgetOthersWorkbooks(BOB);
  }
  const editor = await openEditor(here);
  try {
    expect(mocks.mount.mock.calls[0]?.[1].snapshot.sheets).toMatchObject({
      data: { name: "Data" },
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(labelled("Keep my changes as a copy")?.disabled).toBe(false);
    });
    await click(labelled("Keep my changes as a copy") as HTMLButtonElement);
    await act(() => vi.waitFor(() => expect(mocks.push).toHaveBeenCalledOnce()));
    const address = decodeURIComponent(
      String(mocks.push.mock.calls[0]?.[0]).slice("/sheets/".length),
    );
    const copied = await service.open(address);
    expect(copied.snapshot.sheets).toMatchObject({ data: { name: "This tab stayed here" } });
    expect(copied.snapshot.charts).toEqual(local.charts);
    expect((await here.visit()).opened.snapshot.charts).toBeUndefined();
  } finally {
    await editor.unmount();
    pendingSaves.drop(opened.container, service.webId);
  }
  const next = await openEditor(here);
  expect(labelled("Keep my changes as a copy")).toBeUndefined();
  await next.unmount();
});

it("keeps listening while a second tab holds a copy and never replays changes from that tab", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const open = async () => {
    const { service, opened } = await here.visit();
    const log = await service.collaborate?.(opened.container, opened.snapshot, false, true);
    if (!log) throw new Error("Expected an edit log");
    return log;
  };
  const first = await open();
  const second = await open();
  here.access.writes = false;
  write(first, "Private change");
  await expect(first.flush()).rejects.toMatchObject({ status: 403 });
  await first.destroy().catch(() => {});
  here.access.writes = true;
  here.writes.length = 0;
  // The browser folds the shared database while the other tab is still editable.
  const { mirror } = second as unknown as { mirror: Awaited<ReturnType<typeof openLocalMirror>> };
  await storeState(mirror, true);
  await second.flush();
  expect(shown(second)).not.toContain("Private change");
  expect(here.writes).toEqual([]);
  const watching = await service.collaborate?.(opened.container, opened.snapshot, false, true);
  if (!watching) throw new Error("Expected a viewer");
  expect(watching.unsent).toBe(true);
  const copy = watching.snapshotForCopy(opened.snapshot);
  expect(watching.copiedEdits().included(copy)).toBe(true);
  const saving = service.create({ title: "Private", snapshot: copy, copy: true });
  expect(await service.dropUnsent?.(opened.container, saving)).toBe(false);
  const owner = await here.collaborate(here.alice.service, here.book.snapshot);
  write(owner, "Visible change");
  await owner.flush();
  await watching.sync();
  expect(shown(watching)).toContain("Visible change");
  expect(JSON.stringify(watching.snapshotForCopy(opened.snapshot))).toContain("Private change");
  await owner.destroy();
  await second.destroy();
  await watching.destroy();
});

it("acknowledges a second tab's published edit once it appears beside the private words in a copy", async () => {
  const here = await shared();
  const open = async (readOnly: boolean) => {
    const { service, opened } = await here.visit();
    const log = await service.collaborate?.(opened.container, opened.snapshot, readOnly, true);
    if (!log) throw new Error("Expected an edit log");
    return { service, opened, log };
  };
  const first = await open(false);
  const second = await open(false);
  here.access.writes = false;
  write(first.log, "Private words");
  await expect(first.log.flush()).rejects.toMatchObject({ status: 403 });
  await first.log.destroy().catch(() => {});
  const { service, opened, log } = await open(true);
  try {
    here.access.writes = true;
    write(second.log, "Published words");
    await second.log.flush();
    await second.log.destroy();
    await log.sync();
    expect(shown(log)).toContain("Published words");
    const current = structuredClone(opened.snapshot);
    const cell = (current as unknown as IWorkbookData).sheets.data?.cellData?.[1]?.[0];
    if (!cell) throw new Error("Expected the shared cell");
    cell.v = "Published words";
    const copy = log.snapshotForCopy(current);
    expect(JSON.stringify(copy)).toContain("Private words");
    expect(log.copiedEdits().included(copy)).toBe(true);
    const saving = service.create({ title: "Kept", snapshot: copy, copy: true });
    expect(await service.dropUnsent?.(opened.container, saving)).toBe(true);
  } finally {
    await second.log.destroy();
    await log.destroy();
  }
  const again = await open(true);
  expect(again.log.unsent).toBe(false);
  await again.log.destroy();
});

it.each([
  "reading",
  "editing",
  "both refused",
])("keeps each tab's unsent value at the same address on reopening (%s)", async (when) => {
  const here = await shared();
  const open = async (view = false) => {
    const { service, opened } = await here.visit();
    const log = await service.collaborate?.(opened.container, opened.snapshot, view, true);
    if (!log) throw new Error("Expected an edit log");
    return { service, opened, log };
  };
  const first = await open();
  const other = await open();
  // Put the other tab's entry last in the device's merged cell map.
  first.log.doc.clientID = 10;
  other.log.doc.clientID = 20;
  here.access.writes = false;
  write(first.log, "Private words");
  await expect(first.log.flush()).rejects.toMatchObject({ status: 403 });
  await first.log.destroy().catch(() => {});
  const both = when === "both refused";
  here.access.writes = !both;
  write(other.log, both ? "Other draft" : "Published words");
  if (both) await expect(other.log.flush()).rejects.toMatchObject({ status: 403 });
  else await other.log.flush();
  await other.log.destroy().catch(() => {});
  await forgetOthersWorkbooks(BOB);
  here.access.writes = true;
  here.writes.length = 0;
  const { log, opened, service } = await open(when === "reading");
  try {
    expect(shown(log)).toContain(both ? "Text, quoted" : "Published words");
    expect(shown(log)).not.toContain("Other draft");
    expect(shown(log)).not.toContain("Private words");
    expect(log.unsent).toBe(true);
    const current = structuredClone(opened.snapshot);
    if (!both) {
      const book = current as unknown as IWorkbookData;
      const cell = book.sheets.data?.cellData?.[1]?.[0];
      if (!cell) throw new Error("Expected the shared cell");
      cell.v = "Published words";
    }
    const copy = log.snapshotForCopy(current);
    const [recovered] = copy.sheetOrder as string[];
    const sheet = (copy as unknown as IWorkbookData).sheets[recovered as string];
    expect(sheet?.name).toBe("On this device");
    const rows = Object.values(sheet?.cellData ?? {}).slice(1);
    expect(rows.map((row) => [row?.[0]?.v, row?.[1]?.v, row?.[2]?.v]).sort()).toEqual(
      both
        ? [
            ["Data", "A2", "Other draft"],
            ["Data", "A2", "Private words"],
          ]
        : [["Data", "A2", "Private words"]],
    );
    expect(log.copiedEdits().included(current)).toBe(false);
    const saving = service.create({ title: "Kept", snapshot: copy, copy: true });
    expect(await service.dropUnsent?.(opened.container, saving)).toBe(true);
  } finally {
    await log.destroy();
  }
  const again = await open();
  expect(again.log.unsent).toBe(false);
  expect(again.log.readOnly).toBe(false);
  await again.log.destroy();
  expect(here.writes).toEqual([]);
});

it.each([
  true,
  false,
])("keeps both refused words at one address after a restore with database listing %s", async (enumerate) => {
  const here = await shared();
  const open = async () => {
    const { service, opened } = await here.visit();
    const log = await service.collaborate?.(opened.container, opened.snapshot, false, true);
    if (!log) throw new Error("Expected an edit log");
    return log;
  };
  const first = await open();
  const second = await open();
  here.access.writes = false;
  for (const [writer, value] of [
    [first, "Earlier words"],
    [second, "Later words"],
  ] as const) {
    write(writer, value);
    await expect(writer.flush()).rejects.toMatchObject({ status: 403 });
    await writer.destroy().catch(() => {});
  }
  await here.alice.pod.fetch(here.layout, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...here.book.snapshot, id: crypto.randomUUID() }),
  });
  here.access.writes = true;
  here.writes.length = 0;
  if (!enumerate) vi.stubGlobal("indexedDB", { open: indexedDB.open.bind(indexedDB) });
  const restored = await open();
  try {
    expect(restored.earlierCopy?.text.match(/(?:Earlier|Later) words/g)?.sort()).toEqual([
      "Earlier words",
      "Later words",
    ]);
    expect(restored.earlierCopy?.text).toContain("Data · A2\nEarlier words");
    expect(restored.earlierCopy?.text).toContain("Data · A2\nLater words");
    expect(shown(restored)).not.toContain("words");
    expect(restored.unsent).toBe(false);
  } finally {
    await restored.destroy();
  }
  expect(here.writes.some((path) => path.includes(here.book.snapshot.id as string))).toBe(false);
});

it("keeps a marked refusal separate on every later opening of the same workbook", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await service.collaborate?.(opened.container, opened.snapshot, false, true);
  if (!writer) throw new Error("Expected a writer");
  here.access.writes = false;
  write(writer, "Held value");
  await expect(writer.flush()).rejects.toMatchObject({ status: 403 });
  await writer.destroy().catch(() => {});
  here.access.writes = true;
  here.writes.length = 0;
  for (const view of [true, false]) {
    const next = await here.visit();
    const reader = await here.collaborate(next.service, next.opened.snapshot, view);
    try {
      expect(shown(reader)).not.toContain("Held value");
      expect(reader.readOnly).toBe(true);
      expect(reader.unsent).toBe(true);
      expect(JSON.stringify(reader.snapshotForCopy(opened.snapshot))).toContain("Held value");
    } finally {
      await reader.destroy();
    }
    expect(here.writes).toEqual([]);
  }
});

it("leaves a replaced cell record intact when the private copy finishes", async () => {
  const { book } = await shared();
  const id = book.snapshot.id as string;
  const name = workbookMirrorName(BOB.webId, book.container, id);
  const key = `${CELL_COPY}first`;
  const doc = new Doc();
  const mirror = await openLocalMirror(name, doc);
  const entry = { client: 9, clock: 0, sheet: "data", key: "r|c", row: ["Data", "A1", "First"] };
  await mirror.set(key, JSON.stringify([entry]));
  const { records } = await cellCopies(mirror);
  const later = JSON.stringify([{ ...entry, row: ["Data", "A1", "Later"] }]);
  await mirror.set(key, later);
  await mirror.destroy();
  expect(
    await clearCopiedEdits(BOB.webId, book.container, id, encodeStateAsUpdate(doc), records),
  ).toBe(false);
  const next = await openLocalMirror(name, new Doc());
  try {
    expect(await next.get(key)).toBe(later);
    await next.set(`${CELL_COPY}unreadable`, "[{}]");
    const copy = await cellCopies(next);
    expect(copy.cells.map(({ row }) => row)).toEqual([["Data", "A1", "Later"]]);
    expect(copy.records.size).toBe(1);
  } finally {
    await next.destroy();
  }
});

it("keeps only the last cell value committed while the writer is closing", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await service.collaborate?.(opened.container, opened.snapshot, false, true);
  if (!writer) throw new Error("Expected a writer");
  const { mirror } = writer as unknown as { mirror: Awaited<ReturnType<typeof openLocalMirror>> };
  const save = vi.spyOn(mirror, "set");
  try {
    writer.readOnly = true;
    write(writer, "");
    expect(save).not.toHaveBeenCalled();
    write(writer, "In progress");
    write(writer, "Final words");
    await writer.flush().catch(() => {});
    const held = await cellCopies(mirror);
    expect(held.records.size).toBe(1);
    expect(held.cells.map(({ row }) => row)).toEqual([["Data", "A2", "Final words"]]);
  } finally {
    save.mockRestore();
    await writer.destroy().catch(() => {});
  }
});

it("keeps the private words in memory when a device cannot store a second copy", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await service.collaborate?.(opened.container, opened.snapshot, false, true);
  if (!writer) throw new Error("Expected a writer");
  const { mirror } = writer as unknown as { mirror: Awaited<ReturnType<typeof openLocalMirror>> };
  const store = vi.spyOn(mirror, "set").mockRejectedValue(new Error("Storage is full"));
  try {
    here.access.writes = false;
    write(writer, "Private words");
    await expect(writer.flush()).rejects.toMatchObject({ status: 403 });
    expect(store).toHaveBeenCalledWith(
      expect.stringContaining(CELL_COPY),
      expect.stringContaining("Private words"),
    );
    expect(writer.localMirrorUnavailable).toBe(true);
    const owner = await here.collaborate(here.alice.service, here.book.snapshot);
    owner.doc.clientID = 0xffffffff;
    write(owner, "Shared words");
    await owner.destroy();
    await writer.sync(true);
    expect(JSON.stringify(writer.snapshotForCopy(opened.snapshot))).toContain("Private words");
  } finally {
    store.mockRestore();
    await writer.destroy().catch(() => {});
  }
});

it.each([
  "on opening",
  "while reading",
])("keeps a private copy before resuming shared editing after a fresh grant %s", async (when) => {
  const here = await shared();
  await strand(here);
  here.access.writes = when === "on opening";
  here.writes.length = 0;
  const editor = await openEditor(here);
  const saveCopy = vi.spyOn(mocks.service as WorkbookService, "create");
  try {
    const viewer = mocks.mount.mock.calls[0]?.[1].collaboration as WorkbookCollaboration;
    expect(viewer.readOnly).toBe(true);
    expect(viewer.unsent).toBe(true);
    expect(shown(viewer)).not.toContain("Bob's last words");
    await viewer.sync();
    expect(here.writes).toEqual([]);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("won't be sent");
    if (when === "while reading") {
      here.access.writes = true;
      await click(labelled("Check access") as HTMLButtonElement);
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(labelled("Keep a copy and edit here")).toBeTruthy();
      });
    }
    const mounts = mocks.mount.mock.calls.length;
    const keep = labelled("Keep a copy and edit here") as HTMLButtonElement;
    await act(() => vi.waitFor(() => expect(keep.disabled).toBe(false)));
    await click(keep);
    await vi.waitFor(
      async () => {
        await act(async () => {});
        expect(mocks.mount).toHaveBeenCalledTimes(mounts + 1);
      },
      { timeout: 5000 },
    );
    const copy = await saveCopy.mock.results[0]?.value;
    expect(copy.container.startsWith(BOB.storageUrl)).toBe(true);
    expect(JSON.stringify(copy.snapshot)).toContain("Bob's last words");
    const editorLog = mocks.mount.mock.calls[mounts]?.[1].collaboration as WorkbookCollaboration;
    expect((await grid(mounts)).selectCell).toHaveBeenCalledWith({
      sheetId: "data",
      cell: "C5",
      deleted: false,
    });
    expect(editorLog.readOnly).toBe(false);
    expect(editorLog.unsent).toBe(false);
    expect(shown(editorLog)).not.toContain("Bob's last words");
    expect(mocks.push).not.toHaveBeenCalled();
    expect(here.writes).toEqual([]);
    write(editorLog, "New edit");
    await editorLog.flush();
    expect(here.writes.filter((write) => write.startsWith("PUT collab/"))).toHaveLength(1);
    const owner = await here.collaborate(here.alice.service, here.book.snapshot, true);
    expect(shown(owner)).toContain("New edit");
    await owner.destroy();
  } finally {
    saveCopy.mockRestore();
    await editor.unmount();
  }
});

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

it.each([
  "before opening",
  "while viewing",
  "before the first write is refused",
])("keeps both cell values in a private copy when a concurrent edit wins %s", async (when) => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  await writer.flush();
  here.access.writes = false;
  // Concurrent Y.Map writes to the same key are ordered by client id.
  writer.doc.clientID = 10;
  write(writer, "My local words");
  await writer.destroy().catch(() => {});
  const update = async () => {
    const owner = await here.collaborate(here.alice.service, here.book.snapshot);
    owner.doc.clientID = 20;
    write(owner, "The other version");
    await owner.destroy();
  };
  if (when !== "while viewing") await update();
  if (when === "before the first write is refused") here.access.says = false;
  const writes = here.writes.slice();
  const editor = await openEditor(here);
  try {
    const viewer = mocks.mount.mock.calls[0]?.[1].collaboration as WorkbookCollaboration;
    if (when === "while viewing") {
      await update();
      await viewer.sync();
    }
    expect(shown(viewer)).toContain("The other version");
    const keep = labelled("Keep my changes as a copy") as HTMLButtonElement;
    await act(() => vi.waitFor(() => expect(keep.disabled).toBe(false)));
    const merged = (await grid(0)).snapshot();
    const proof = viewer.copiedEdits();
    if (when === "before opening") {
      const download = await import("../src/apps/sheets/lib/download");
      const excel = vi.spyOn(download, "downloadAsExcel").mockResolvedValue(undefined);
      try {
        await click(labelled("Download") as HTMLButtonElement);
        expect(JSON.stringify(excel.mock.calls[0]?.[1])).toContain("My local words");
      } finally {
        excel.mockRestore();
      }
    }
    await click(keep);
    await act(() => vi.waitFor(() => expect(mocks.push).toHaveBeenCalledTimes(1)));
    const copy = decodeURIComponent(String(mocks.push.mock.calls[0]?.[0]).slice("/sheets/".length));
    const kept = await service.open(copy);
    expect(JSON.stringify(kept.snapshot)).toContain("My local words");
    expect(JSON.stringify(kept.snapshot)).toContain("The other version");
    const [recovered] = kept.snapshot.sheetOrder as string[];
    expect(kept.snapshot.sheets).toMatchObject({
      [recovered as string]: {
        name: "On this device",
        cellData: { 1: { 0: { v: "Data" }, 1: { v: "A2" }, 2: { v: "My local words", t: 1 } } },
      },
    });
    expect(proof.included(merged)).toBe(false);
    expect(proof.included()).toBe(false);
    const partial = structuredClone(kept.snapshot);
    ((partial.sheets as Record<string, Snapshot>)[recovered as string] as Snapshot).cellData = {};
    expect(proof.included(partial)).toBe(false);
    expect(here.writes).toEqual(writes);
  } finally {
    await editor.unmount();
  }
  const after = await here.collaborate(service, opened.snapshot, true);
  expect(after.unsent).toBe(false);
  await after.destroy();
});

it("lists only unsent words when another editor changes previously saved cells", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  const change = (log: WorkbookCollaboration, value: string) => {
    const state = sheetStates(log.doc).get("data");
    if (!state) throw new Error("Expected a sheet");
    const { rowIds, colIds } = axes(state);
    cells(state).set(`${rowIds[0]}|${colIds[0]}`, { v: value, t: 1 });
  };
  writer.doc.clientID = 10;
  change(writer, "Already saved");
  await writer.flush();
  here.access.writes = false;
  write(writer, "Only on this device");
  await expect(writer.flush()).rejects.toMatchObject({ status: 403 });
  const owner = await here.collaborate(here.alice.service, here.book.snapshot);
  owner.doc.clientID = 20;
  change(owner, "Updated");
  write(owner, "Concurrent");
  await owner.destroy();
  await expect(writer.sync()).rejects.toMatchObject({ status: 403 });
  const check = (log: WorkbookCollaboration) => {
    const copy = JSON.stringify(log.snapshotForCopy(opened.snapshot));
    expect(copy).toContain("Only on this device");
    expect(copy).not.toContain("Already saved");
  };
  check(writer);
  await writer.destroy().catch(() => {});
  const viewer = await here.collaborate(service, opened.snapshot, true);
  check(viewer);
  await viewer.destroy();
});

it("leaves space for the recovered words beside their address on a phone", () => {
  const book = recoverySheet("local", [["Data", "A1", "Words kept here"]], snapshot());
  const { local } = book.sheets as unknown as {
    local: { columnData: { 0: { w: number }; 1: { w: number } } };
  };
  // Keep at least 150 px for the text after the row numbers and scrollbar.
  expect(375 - 56 - local.columnData[0].w - local.columnData[1].w).toBeGreaterThanOrEqual(150);
});

it("keeps a removed sheet's private rows only until their own acknowledgement arrives", () => {
  const local = new Doc();
  const current = new Doc();
  try {
    const entry = { client: 14, sheet: "previous", key: "r|c" };
    const records: RefusedCells = [
      { ...entry, clock: 7, row: ["Stock", "A1", "Earlier"] },
      { ...entry, clock: 8, row: ["Stock", "A1", "Later"] },
    ];
    const received = new Map([[14, 8]]);
    expect(deviceRows(local, undefined, undefined, received, records)).toEqual([
      ["Stock", "A1", "Later"],
    ]);
    seedSheets(current, snapshot());
    expect(deviceRows(local, current, snapshot(), received, records)).toEqual([
      ["Stock", "A1", "Later"],
    ]);
    received.set(14, 9);
    expect(deviceRows(local, current, snapshot(), received, records)).toEqual([]);
  } finally {
    local.destroy();
    current.destroy();
  }
});

it("keeps the original references and literal words when a row or column is removed", () => {
  const local = new Doc();
  const merged = new Doc();
  try {
    const book = snapshot("A,B,C\r\nD,E,F\r\n");
    seedSheets(local, book);
    const sheet = sheetStates(local).get("data");
    if (!sheet) throw new Error("Missing device sheet");
    const { rowIds, colIds } = axes(sheet);
    const data = cells(sheet);
    data.set(`${rowIds[0]}|${colIds[0]}`, { f: "=B2" });
    data.set(`${rowIds[1]}|${colIds[1]}`, { p: { body: { dataStream: "My words\r\n" } } } as never);
    data.set(`${rowIds[1]}|${colIds[2]}`, { s: "format only" });
    data.set("gone|gone", { v: "Deleted before saving" });
    data.set(`${rowIds[0]}|gone`, { v: "No longer here" });
    applyUpdate(merged, encodeStateAsUpdate(local));
    const current = sheetStates(merged).get("data");
    if (!current) throw new Error("Missing merged sheet");
    (current.get("rowIds") as import("yjs").Array<string>).delete(1);
    (current.get("colIds") as import("yjs").Array<string>).delete(0);
    const rows = deviceRows(local, merged, book);
    expect(rows).toEqual([
      ["Data", "A1", "=B2"],
      ["Data", "A2", "D"],
      ["Data", "B2", "My words"],
    ]);
    const result = recoverySheet("notes", rows, recoverySheet("earlier", rows, book));
    expect(result.sheets).toMatchObject({
      notes: { name: "On this device 2", cellData: { 1: { 2: { v: "=B2", t: 1 } } } },
    });
  } finally {
    local.destroy();
    merged.destroy();
  }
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

it("keeping one copy retains a later pending edit from a second tab", async () => {
  const here = await shared();
  await strand(here);
  const { service, opened } = await here.visit();
  const first = await here.collaborate(service, opened.snapshot, true);
  expect(first.unsent).toBe(true);
  const id = opened.snapshot.id as string;
  const tab = new Doc();
  const second = await openLocalMirror(workbookMirrorName(BOB.webId, here.book.container, id), tab);
  write({ doc: tab } as WorkbookCollaboration, "Later edit on this device");
  await second.destroy();
  tab.destroy();
  await service.dropUnsent?.(here.book.container);
  const again = await here.collaborate(service, opened.snapshot, true);
  try {
    expect(again.unsent).toBe(true);
    expect(shown(again)).toContain("Later edit on this device");
  } finally {
    await again.destroy();
  }
});

it.each([
  "clean",
  "edited",
  "acknowledged by the old tab",
])("checks the previous workbook at sign-out even after a replacement (%s)", async (state) => {
  const here = await shared();
  const workbook = here.book.container;
  const registry = workbookMirrorName(BOB.webId, workbook);
  const name = workbookMirrorName(BOB.webId, workbook, "previous");
  await prepareLocalMirror(registry, name);
  const doc = new Doc();
  const mirror = await openLocalMirror(name, doc);
  doc.getText().insert(0, "First");
  await mirror.set("confirmed", Uint8Array.from(encodeStateAsUpdate(doc)).buffer);
  await prepareLocalMirror(registry, workbookMirrorName(BOB.webId, workbook, "current"));
  if (state !== "clean") doc.getText().insert(5, " and late");
  if (state === "acknowledged by the old tab")
    await mirror.set("confirmed", Uint8Array.from(encodeStateAsUpdate(doc)).buffer);
  await mirror.destroy();
  doc.destroy();
  const clean = state === "clean";
  expect((await settleCopies([BOB], { remove: false })).spreadsheets).toBe(clean ? 0 : 1);
  expect(await clearSentCopy(BOB.webId, workbook)).toBe(clean);
  expect((await names()).includes(name)).toBe(!clean);
  expect((await names()).includes(registry)).toBe(!clean);
});

it("defers clearing a sent copy while another editor can append to it", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const active = await here.collaborate(service, opened.snapshot);
  try {
    await active.flush();
    expect(await clearSentCopy(BOB.webId, here.book.container)).toBe(false);
    expect(active.localMirrorUnavailable).toBe(false);
  } finally {
    await active.destroy();
  }
  expect(await clearSentCopy(BOB.webId, here.book.container)).toBe(true);
});

it("retains pending edits if a copy fails or access changes before the reply", async () => {
  const here = await shared();
  await strand(here);
  const { service, opened } = await here.visit();
  const viewer = await here.collaborate(service, opened.snapshot, true);
  const id = here.book.container;
  await expect(service.dropUnsent?.(id, Promise.reject(new Error("Failed")))).rejects.toThrow(
    "Failed",
  );
  await viewer.destroy();
  await service.dropUnsent?.(id);
  const still = await here.collaborate(service, opened.snapshot, true);
  expect(still.unsent).toBe(true);
  const pending = service.dropUnsent?.(id, Promise.resolve(opened));
  still.readOnly = false;
  await pending;
  still.readOnly = true;
  await still.destroy();
  const again = await here.collaborate(service, opened.snapshot, true);
  expect(again.unsent).toBe(true);
  await again.destroy();
});

it("keeps a refused save pending even when its listener locks the editor straight away", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const log = await here.collaborate(service, opened.snapshot);
  here.access.writes = false;
  log.onRefused(() => {
    log.readOnly = true;
  });
  write(log, "Save in a separate copy");
  await expect(log.flush()).rejects.toMatchObject({ status: 403 });
  expect(log.readOnly).toBe(true);
  // The owner can make the workbook writable before the editor has rechecked it.
  here.access.writes = true;
  here.writes.length = 0;
  await expect(
    service.save(opened.container, opened.snapshot, opened.version),
  ).rejects.toMatchObject({ status: 403 });
  expect(here.writes).toEqual([]);
  await service.dropUnsent?.(opened.container, Promise.resolve(opened));
  await expect(
    service.save(opened.container, opened.snapshot, opened.version),
  ).rejects.toMatchObject({ status: 403 });
  expect(here.writes).toEqual([]);
  const again = await here.collaborate(service, opened.snapshot, true);
  expect(again.unsent).toBe(false);
  await again.destroy();
});

it.each([
  "abort",
  "newer key",
  "another recovery state",
] as const)("retains edits and metadata when acknowledgement encounters %s", async (event) => {
  const account = BOB.webId;
  const workbook = "https://pod.example/workbook/";
  const id = "instance";
  const name = workbookMirrorName(account, workbook, id);
  const doc = new Doc();
  vi.stubGlobal("indexedDB", new IDBFactory());
  const mirror = await openLocalMirror(name, doc);
  doc.getText("text").insert(0, "My notes");
  await mirror.set("pending", 1);
  const state = encodeStateAsUpdate(doc);
  const database = mirror.db as IDBDatabase;
  const prototype = Object.getPrototypeOf(database) as IDBDatabase;
  const transaction = prototype.transaction;
  const spy = vi.spyOn(prototype, "transaction").mockImplementation(function (
    this: IDBDatabase,
    ...args
  ) {
    if (
      this.name === name &&
      Array.isArray(args[0]) &&
      args[0].includes("custom") &&
      args[1] === "readwrite"
    ) {
      if (event === "abort") {
        const tx = transaction.apply(this, args);
        queueMicrotask(() => tx.abort());
        return tx;
      }
      if (event === "another recovery state")
        transaction.apply(this, args).objectStore("custom").put(state.buffer, "retiredBase");
      else transaction.apply(this, args).objectStore("updates").put(state, "next");
    }
    return transaction.apply(this, args);
  });
  try {
    const result = clearCopiedEdits(account, workbook, id, state);
    if (event === "abort") await expect(result).rejects.toBeNull();
    else expect(await result).toBe(false);
    expect(await mirror.get("pending")).toBe(1);
    expect(
      await new Promise<number>((resolve) => {
        const request = database.transaction("updates").objectStore("updates").count();
        request.onsuccess = () => resolve(request.result);
      }),
    ).toBeGreaterThan(0);
  } finally {
    spy.mockRestore();
    await mirror.destroy();
    doc.destroy();
  }
});

it("keeps the original edits when the folder for a new copy has other readers", async () => {
  const { PrivateContainerError } = await import("../src/lib/private-container-error");
  const { toast } = await import("@jeswr/suite-ui");
  const here = await shared();
  await strand(here);
  const editor = await openEditor(here);
  const access = new PrivateContainerError("Sheets");
  const message = vi.spyOn(toast, "error");
  const create = vi.spyOn(mocks.service as WorkbookService, "create").mockRejectedValueOnce(access);
  try {
    await act(() =>
      vi.waitFor(() => expect(labelled("Keep my changes as a copy")?.disabled).toBe(false)),
    );
    await click(labelled("Keep my changes as a copy") as HTMLButtonElement);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ copy: true }));
    expect(message).toHaveBeenCalledWith(access.message);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(labelled("Keep my changes as a copy")).toBeTruthy();
  } finally {
    message.mockRestore();
    await editor.unmount();
  }
  const { service, opened } = await here.visit();
  const viewer = await here.collaborate(service, opened.snapshot, true);
  try {
    expect(viewer.unsent).toBe(true);
    expect(shown(viewer)).toContain("Bob's last words");
  } finally {
    await viewer.destroy();
  }
});

it("keeps a registered copy belonging to a different account during sign-out", async () => {
  const here = await shared();
  const root = workbookMirrorName(BOB.webId, here.book.container);
  const other = workbookMirrorName("another", here.book.container, "next");
  const doc = new Doc();
  const registry = await openLocalMirror(root, doc);
  await registry.set("activeMirror", other);
  await registry.destroy();
  doc.destroy();
  const next = new Doc();
  const copy = await openLocalMirror(other, next);
  await copy.destroy();
  next.destroy();
  rememberWorkbook(BOB.webId, here.book.container, "Table");
  await forgetOthersWorkbooks(BOB);
  expect(await names()).toContain(other);
  expect(await names()).toContain(root);
  expect(openedWorkbooks(BOB.webId)).toHaveLength(1);
});

it.each([
  true,
  false,
])("preserves unfamiliar device metadata at sign-out (registry %s)", async (registry) => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  await writer.destroy();
  const name = workbookMirrorName(
    BOB.webId,
    here.book.container,
    registry ? undefined : (opened.snapshot.id as string),
  );
  const doc = new Doc();
  const mirror = await openLocalMirror(name, doc);
  await mirror.set("newer-note", "Still here");
  await mirror.destroy();
  doc.destroy();
  expect(await clearSentCopy(BOB.webId, here.book.container)).toBe(false);
  const again = new Doc();
  const reader = await openLocalMirror(name, again);
  expect(await reader.get("newer-note")).toBe("Still here");
  await reader.destroy();
  again.destroy();
});

it("waits for the pending flag before clearing another person's workbook", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  await writer.destroy();
  const name = workbookMirrorName(BOB.webId, here.book.container, opened.snapshot.id as string);
  const doc = new Doc();
  const mirror = await openLocalMirror(name, doc);
  await mirror.set("pending", 1);
  await mirror.destroy();
  doc.destroy();
  expect(await clearSentCopy(BOB.webId, here.book.container)).toBe(false);
  expect(await names()).toContain(name);
});

it("counts earlier confirmed edits when some log entries cannot be read on reopening", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = await here.collaborate(service, opened.snapshot);
  const data = sheetStates(writer.doc).get("data");
  if (!data) throw new Error("Missing sheet");
  const { rowIds, colIds } = axes(data);
  const first = `${rowIds[0]}|${colIds[0]}`;
  cells(data).set(first, { v: "Confirmed", t: 1 });
  await writer.flush();
  here.access.writes = false;
  write(writer, "Kept");
  await expect(writer.flush()).rejects.toMatchObject({ status: 403 });
  await writer.destroy().catch(() => {});

  here.access.log = false;
  const viewer = (await service.collaborate?.(
    opened.container,
    opened.snapshot,
    true,
    true,
  )) as WorkbookCollaboration;
  try {
    expect(viewer.skippedUpdates).toBeGreaterThan(0);
    expect(viewer.unsent).toBe(true);
    const copy = viewer.snapshotForCopy(opened.snapshot);
    expect(JSON.stringify(copy)).toContain("Kept");
    expect(JSON.stringify(copy)).not.toContain("Confirmed");
    expect(viewer.copiedEdits().included(copy)).toBe(false);
  } finally {
    await viewer.destroy();
  }
});

it("keeps an unplaced sheet when the viewer can only read the file and an acknowledgement is damaged", async () => {
  const { here } = await strandedSheet();
  here.access.list = false;
  const { service, opened } = await here.visit();
  const name = workbookMirrorName(BOB.webId, opened.container, opened.snapshot.id as string);
  const mirror = await openLocalMirror(name, new Doc());
  await mirror.set("confirmed", new Uint8Array([255]).buffer);
  await mirror.destroy();
  const viewer = (await service.collaborate?.(
    opened.container,
    opened.snapshot,
    true,
    true,
  )) as WorkbookCollaboration;
  try {
    expect(viewer.unsent).toBe(true);
    expect(viewer.recoveredSnapshot?.sheetOrder).toEqual(["data", "other"]);
  } finally {
    await viewer.destroy();
  }
});

it("lets a reader reload a partially available log without releasing an unsaved version", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const writer = pendingSaves.acquire(service, opened);
  const local = {
    ...opened.snapshot,
    charts: { version: 2, entries: [{ title: "Device chart" }] },
  };
  writer.schedule(() => local);
  here.access.writes = false;
  await writer.flush();
  here.access.list = false;
  const editor = await openEditor(here);
  try {
    await vi.waitFor(() =>
      expect(editor.host.textContent).toContain("This view may be out of date"),
    );
    const reload = labelled("Reload");
    if (!reload) throw new Error("Expected Reload");
    here.access.list = true;
    await click(reload);
    await act(() => vi.waitFor(() => expect(mocks.mount).toHaveBeenCalledTimes(2)));
    expect(editor.host.textContent).not.toContain("This view may be out of date");
    expect(writer.workbook.snapshot).toEqual(local);
    expect(writer.dirty).toBe(true);
    expect(mocks.mount.mock.calls[1]?.[1].snapshot.charts).toBeUndefined();
    expect(labelled("Keep my changes as a copy")).toBeDefined();
  } finally {
    await editor.unmount();
    pendingSaves.drop(opened.container, service.webId);
  }
});

it("offers a reload on a live reader when the right to read the log changes", async () => {
  const here = await shared();
  await strand(here);
  const editor = await openEditor(here);
  try {
    const viewer = mocks.mount.mock.calls[0]?.[1].collaboration as WorkbookCollaboration;
    expect(labelled("Reload")).toBeUndefined();
    here.access.list = false;
    await act(async () => {
      await viewer.sync(true);
    });
    expect(labelled("Reload")).toBeDefined();
    expect(labelled("Keep my changes as a copy")).toBeDefined();
  } finally {
    await editor.unmount();
  }
});

it("saves the only in-memory layout and the refused words together before leaving the reader", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  await strand(here);
  const writer = pendingSaves.acquire(service, opened);
  const local = { ...opened.snapshot, charts: { version: 2, entries: [{ title: "Local chart" }] } };
  writer.schedule(() => local);
  const storage = indexedDB;
  vi.stubGlobal("indexedDB", undefined);
  writer.setReadOnly(true);
  expect(await writer.keptVersion?.saved).toBe(false);
  vi.stubGlobal("indexedDB", storage);
  const editor = await openEditor(here);
  try {
    await vi.waitFor(() => expect(editor.host.textContent).toContain("Only this tab"));
    await vi.waitFor(() => expect(labelled("Keep my changes as a copy")?.disabled).toBe(false));
    await click(labelled("Keep my changes as a copy") as HTMLButtonElement);
    await act(() => vi.waitFor(() => expect(mocks.push).toHaveBeenCalledOnce()));
    const address = decodeURIComponent(
      String(mocks.push.mock.calls[0]?.[0]).slice("/sheets/".length),
    );
    const copy = await service.open(address);
    expect(copy.snapshot.charts).toEqual(local.charts);
    expect(JSON.stringify(copy.snapshot)).toContain("Bob's last words");
    expect((await here.visit()).opened.snapshot.charts).toBeUndefined();
  } finally {
    await editor.unmount();
    pendingSaves.drop(opened.container, service.webId);
  }
});

it("offers words and unsaved layouts in a single notice that explains which copy is which", async () => {
  const here = await shared();
  await strand(here);
  const local = { ...here.book.snapshot, charts: { version: 2, entries: [{ title: "Earlier" }] } };
  const version = keepVersion(BOB.webId, here.book.container, "Private layout", local);
  expect(await version.saved).toBe(true);
  const editor = await openEditor(here);
  try {
    await vi.waitFor(() => expect(labelled("View unsaved versions")).toBeDefined());
    expect(editor.host.querySelectorAll(".sht-access-notice")).toHaveLength(1);
    const notice = editor.host.querySelector('[role="alert"]');
    expect(notice?.textContent).toContain("On this device");
    expect(notice?.textContent).toContain("View unsaved versions");
    await click(labelled("View unsaved versions") as HTMLButtonElement);
    expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe("Unsaved versions");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Private layout");
    await click(labelled("Save as a copy") as HTMLButtonElement);
    await act(() => vi.waitFor(() => expect(mocks.push).toHaveBeenCalledOnce()));
    const address = decodeURIComponent(
      String(mocks.push.mock.calls[0]?.[0]).slice("/sheets/".length),
    );
    const saved = await mocks.service?.open(address);
    expect(saved?.snapshot.charts).toEqual(local.charts);
    expect(await privateVersions(BOB.webId, here.book.container)).toHaveLength(0);
  } finally {
    await editor.unmount();
  }
  const again = await openEditor(here);
  try {
    expect(labelled("View unsaved versions")).toBeUndefined();
    expect(labelled("Keep my changes as a copy")).toBeTruthy();
  } finally {
    await again.unmount();
  }
});

it("explains that earlier layouts stay on the device after a new editable visit", async () => {
  const here = await shared();
  const kept = keepVersion(BOB.webId, here.book.container, "Held layout", here.book.snapshot);
  expect(await kept.saved).toBe(true);
  const editor = await openEditor(here);
  try {
    await vi.waitFor(() => expect(labelled("View unsaved versions")).toBeDefined());
    expect(editor.host.textContent).toContain("Earlier changes stay on this device");
    expect(mocks.mount.mock.calls[0]?.[1].readOnly).toBe(false);
  } finally {
    await editor.unmount();
  }
});

it("releases the matching held file after saving it from the versions dialog", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  await strand(here);
  const writer = pendingSaves.acquire(service, opened);
  const local = { ...opened.snapshot, charts: { version: 2, entries: [{ title: "My chart" }] } };
  writer.schedule(() => local);
  writer.setReadOnly(true);
  expect(await writer.keptVersion?.saved).toBe(true);
  const editor = await openEditor(here);
  try {
    await vi.waitFor(() => expect(labelled("View unsaved versions")).toBeDefined());
    await click(labelled("View unsaved versions") as HTMLButtonElement);
    await click(labelled("Save as a copy") as HTMLButtonElement);
    await act(() => vi.waitFor(() => expect(mocks.push).toHaveBeenCalledOnce()));
    expect(writer.dirty).toBe(false);
    expect(writer.keptVersion).toBeUndefined();
    expect(await privateVersions(BOB.webId, opened.container)).toHaveLength(0);
  } finally {
    await editor.unmount();
    pendingSaves.drop(opened.container, service.webId);
  }
  const again = await openEditor(here);
  try {
    expect(labelled("View unsaved versions")).toBeUndefined();
    expect(labelled("Keep my changes as a copy")).toBeTruthy();
  } finally {
    await again.unmount();
  }
});

it.each([
  "a new revision",
  "a refused file save",
])("keeps a cell still being typed when %s ends write access", async (how) => {
  const here = await shared();
  const editor = await openEditor(here);
  const folder = here.book.container;
  const writer = pendingSaves.get(folder, BOB.webId);
  if (!writer) throw new Error("Expected a writer");
  try {
    const active = await grid(0);
    const log = mocks.mount.mock.calls[0]?.[1].collaboration as WorkbookCollaboration;
    await log.flush();
    here.writes.length = 0;
    const text = "The last few words";
    let sleeping = true;
    active.isEditing = () => sleeping;
    active.commitEdit = vi.fn(() => {
      if (!sleeping) return false;
      sleeping = false;
      // The account can write again just as the editor commits. This value
      // already belongs to the private copy.
      here.access.writes = true;
      write(log, text);
      return true;
    });
    here.access.writes = false;
    await act(async () => {
      if (how === "a new revision") await writer.refresh('"someone-else"');
      else {
        writer.schedule(() => active.snapshot());
        await writer.flush();
      }
    });
    expect(sleeping).toBe(false);
    expect(writer.dirty).toBe(true);
    expect(JSON.stringify(writer.keptVersion?.snapshot)).toContain(text);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(mocks.mount).toHaveBeenCalledTimes(2);
    });
    const viewer = mocks.mount.mock.calls[1]?.[1].collaboration as WorkbookCollaboration;
    expect(viewer.readOnly).toBe(true);
    expect(shown(viewer)).not.toContain(text);
    expect(JSON.stringify(viewer.snapshotForCopy((await grid(1)).snapshot()))).toContain(text);
    expect(here.writes).toEqual([]);
  } finally {
    await editor.unmount();
    pendingSaves.drop(folder, BOB.webId);
  }
});

it("pauses an editor before catching up with the cell log of a view-only file", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const runtime = await service.collaborate?.(opened.container, opened.snapshot, false, true);
  if (!runtime) throw new Error("Expected to edit this workbook");
  let paused = false;
  const pull = vi.spyOn(runtime, "sync").mockImplementationOnce(async () => {
    paused = runtime.readOnly;
    here.access.writes = true;
    write(runtime, "Private");
  });
  try {
    here.access.writes = false;
    here.writes.length = 0;
    expect(await service.latest?.(opened.container)).toMatchObject({ readOnly: true });
    expect(pull).toHaveBeenCalledWith(true);
    expect(paused).toBe(true);
    await runtime.flush().catch(() => {});
    expect(here.writes).toEqual([]);
  } finally {
    await runtime.destroy().catch(() => {});
  }
});

it("keeps private cells available while asking to open with the account again", async () => {
  const here = await shared();
  await strand(here);
  const editor = await openEditor(here);
  const service = mocks.service as WorkbookService;
  const rejoin = vi.spyOn(service, "grantShared");
  try {
    vi.spyOn(service, "openShared").mockRejectedValueOnce(new TypeError("Offline"));
    await click(labelled("Check access") as HTMLButtonElement);
    await vi.waitFor(() =>
      expect(editor.host.textContent).toContain("Open with your account to reload"),
    );
    expect(labelled("Check access")).toBeUndefined();
    expect(labelled("Keep my changes as a copy")?.disabled).toBe(false);
    expect(rejoin).not.toHaveBeenCalled();
    expect(mocks.mount).toHaveBeenCalledOnce();
    await click(labelled("Open with your account") as HTMLButtonElement);
    expect(rejoin).not.toHaveBeenCalled();
    here.access.writes = true;
    here.writes.length = 0;
    await click(
      document.querySelector('[role="dialog"] .open-with-account button') as HTMLButtonElement,
    );
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(labelled("Keep a copy and edit here")).toBeDefined();
    });
    expect(rejoin).toHaveBeenCalledExactlyOnceWith(here.book.container);
    expect(mocks.mount).toHaveBeenCalledTimes(2);
    expect(editor.host.textContent).toContain("On this device");
    expect(editor.host.textContent).not.toContain("Open with your account to reload");
    expect(here.writes).toEqual([]);
  } finally {
    await editor.unmount();
  }
});

it("keeps an offline value when another device changed the same cell before reconnection", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const log = await service.collaborate?.(opened.container, opened.snapshot, false, true);
  if (!log) throw new Error("Expected a writer");
  const owner = await here.collaborate(here.alice.service, opened.snapshot);
  try {
    // Yjs orders concurrent assignments by client id.
    log.doc.clientID = 10;
    owner.doc.clientID = 20;
    here.access.offline = true;
    write(log, "Typed offline");
    await expect(log.flush()).rejects.toThrow();
    write(owner, "Published meanwhile");
    await owner.flush();
    here.access.writes = false;
    here.access.offline = false;
    await expect(log.sync()).rejects.toMatchObject({ status: 403 });
    await log.sync(true);
    expect(shown(log)).toContain("Published meanwhile");
    expect(JSON.stringify(log.snapshotForCopy(opened.snapshot))).toContain("Typed offline");
  } finally {
    await owner.destroy();
    await log.destroy().catch(() => {});
  }
  const again = await service.collaborate?.(opened.container, opened.snapshot, true, true);
  if (!again) throw new Error("Expected a reader");
  try {
    expect(shown(again)).toContain("Published meanwhile");
    expect(shown(again)).not.toContain("Typed offline");
    expect(JSON.stringify(again.snapshotForCopy(opened.snapshot))).toContain("Typed offline");
  } finally {
    await again.destroy();
  }
});

it("keeps the option to resume editing as published layouts arrive after checking access", async () => {
  const here = await shared();
  // The owner already opened the shared workbook and started its cell log.
  const owner = await here.collaborate(here.alice.service, here.book.snapshot);
  await owner.destroy();
  const { service, opened } = await here.visit();
  const writer = pendingSaves.acquire(service, opened);
  const local = { ...opened.snapshot, charts: { version: 2, entries: [{ title: "Local chart" }] } };
  writer.schedule(() => local);
  here.access.writes = false;
  await writer.flush();
  const editor = await openEditor(here);
  const copy = vi.spyOn(mocks.service as WorkbookService, "create");
  try {
    await vi.waitFor(() => expect(labelled("Check access")?.disabled).toBe(false));
    here.access.writes = true;
    here.writes.length = 0;
    await click(labelled("Check access") as HTMLButtonElement);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(labelled("Keep a copy and edit here")?.disabled).toBe(false);
    });
    const latest = {
      ...opened.snapshot,
      charts: { version: 2, entries: [{ title: "Published" }] },
    };
    await here.alice.pod.fetch(here.layout, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(latest),
    });
    await act(() => writer.refresh('"published"'));
    expect(writer.sharedView?.snapshot.charts).toEqual(latest.charts);
    expect(labelled("Keep a copy and edit here")?.disabled).toBe(false);
    await click(labelled("Keep a copy and edit here") as HTMLButtonElement);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(writer.workbook.readOnly).not.toBe(true);
      expect(mocks.mount.mock.calls.at(-1)?.[1].readOnly).toBe(false);
    });
    expect(copy).toHaveBeenCalledOnce();
    expect((await copy.mock.results[0]?.value)?.snapshot.charts).toEqual(local.charts);
    expect(writer.workbook.snapshot.charts).toEqual(latest.charts);
    expect(here.writes).toEqual([]);
    expect(mocks.push).not.toHaveBeenCalled();
  } finally {
    await editor.unmount();
    pendingSaves.drop(opened.container, service.webId);
  }
});

it("resumes with one verified copy when only the cell edits reached device storage", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  await strand(here);
  const writer = pendingSaves.acquire(service, opened);
  const local = {
    ...opened.snapshot,
    charts: { version: 2, entries: [{ title: "Private chart" }] },
  };
  writer.schedule(() => local);
  const storage = indexedDB;
  vi.stubGlobal("indexedDB", undefined);
  writer.setReadOnly(true);
  expect(await writer.keptVersion?.saved).toBe(false);
  vi.stubGlobal("indexedDB", storage);
  here.access.writes = true;
  here.writes.length = 0;
  const editor = await openEditor(here);
  const copy = vi.spyOn(mocks.service as WorkbookService, "create");
  try {
    await vi.waitFor(() => expect(editor.host.textContent).toContain("Only this tab"));
    await click(labelled("Keep a copy and edit here") as HTMLButtonElement);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(mocks.mount.mock.calls.length).toBeGreaterThan(1);
      expect(mocks.mount.mock.calls.at(-1)?.[1].collaboration?.readOnly).toBe(false);
    });
    expect(copy).toHaveBeenCalledOnce();
    const result = await copy.mock.results[0]?.value;
    expect(result?.snapshot.charts).toEqual(local.charts);
    expect(JSON.stringify(result?.snapshot)).toContain("Bob's last words");
    expect(writer.workbook.snapshot.charts).toBeUndefined();
    expect(here.writes).toEqual([]);
    expect(mocks.push).not.toHaveBeenCalled();
  } finally {
    await editor.unmount();
    pendingSaves.drop(opened.container, service.webId);
  }
});

it("follows the replacement cell log while the original unsaved layout stays available", async () => {
  const here = await shared();
  const { service, opened } = await here.visit();
  const original = { ...opened.snapshot, charts: { version: 2, entries: [{ title: "Held" }] } };
  const writer = pendingSaves.acquire(service, opened);
  writer.schedule(() => original);
  here.access.writes = false;
  await writer.flush();
  const editor = await openEditor(here);
  try {
    const previous = mocks.mount.mock.calls[0]?.[1].collaboration;
    const replacement = { ...opened.snapshot, id: crypto.randomUUID() };
    await here.alice.pod.fetch(here.layout, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(replacement),
    });
    const next = await here.collaborate(here.alice.service, replacement);
    write(next, "In the replacement");
    await next.destroy();
    here.writes.length = 0;
    await act(async () => {
      await previous?.sync(true);
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(mocks.mount).toHaveBeenCalledTimes(2);
    });
    const reader = mocks.mount.mock.calls[1]?.[1].collaboration as WorkbookCollaboration;
    expect(shown(reader)).toContain("In the replacement");
    expect((await grid(1)).selectCell).not.toHaveBeenCalled();
    expect(writer.sharedView?.snapshot).toEqual(replacement);
    expect(writer.workbook.snapshot).toEqual(original);
    expect(writer.dirty).toBe(true);
    expect(labelled("Keep my changes as a copy")?.disabled).toBe(false);
    expect(here.writes).toEqual([]);
  } finally {
    await editor.unmount();
    pendingSaves.drop(opened.container, service.webId);
  }
});
