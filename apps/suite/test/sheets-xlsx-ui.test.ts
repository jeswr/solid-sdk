// AUTHORED-BY Codex GPT-6.1-Sol
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MountEngine, SheetEngine, WorkbookService } from "../src/apps/sheets/lib/contract";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";
import { harness, snapshot } from "./sheets-workbook-helpers";
import { cellsXml, fixture } from "./sheets-xlsx-fixtures";

const mocks = vi.hoisted(() => ({
  service: null as WorkbookService | null,
  session: null as { fetch: typeof fetch; storageUrl: string; webId: string } | null,
  mount: vi.fn<MountEngine>(),
  push: vi.fn(),
  toast: { error: vi.fn(), info: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({
    children,
    context,
    actions,
    sidebar,
  }: {
    children: ReactNode;
    context: ReactNode;
    actions: ReactNode;
    sidebar: ReactNode;
  }) => h("main", {}, sidebar, context, actions, children),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: mocks.toast,
}));
vi.mock("../src/apps/sheets/state/service", () => ({ useWorkbookService: () => mocks.service }));
vi.mock("../src/apps/sheets/lib/engine", () => ({ loadEngine: async () => mocks.mount }));

import { COMMENTS_WAIT_MS } from "../src/apps/sheets/components/cell-comments";
import { SheetEditor } from "../src/apps/sheets/components/sheet-editor";
import { UploadSpreadsheet } from "../src/apps/sheets/components/upload-spreadsheet";
import { CellCommentStore, type CellThread } from "../src/apps/sheets/lib/comments/store";
import { painted } from "../src/apps/sheets/lib/pause";
import { workbookHref } from "../src/apps/sheets/lib/routes";
import { readXlsx } from "../src/apps/sheets/lib/xlsx";

function button(label: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}
async function choose(file?: File) {
  const input = document.querySelector<HTMLInputElement>(
    'input[aria-label="Spreadsheet file to upload"]',
  );
  if (!input) throw new Error("Missing import input");
  Object.defineProperty(input, "files", { value: file ? [file] : [], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(input.value).toBe("");
}
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("DOMParser", window.DOMParser);
  vi.stubGlobal("matchMedia", window.matchMedia);
  const pod = await harness();
  mocks.service = pod.service;
  mocks.session = { ...pod.options, storageUrl: pod.options.podRoot };
  mocks.mount.mockImplementation(async (_host, options) => {
    let loading = options.commentsLoading ?? false;
    return {
      snapshot: vi.fn(() => options.snapshot),
      load: vi.fn(),
      onChange: vi.fn(() => () => {}),
      setDark: vi.fn(),
      setReadOnly: vi.fn(),
      dispose: vi.fn(),
      exportCsv: vi.fn(() => ""),
      activeSheet: vi.fn(() => ({ id: "sheet1", name: "Data" })),
      setCommentsLoading: vi.fn((value) => {
        loading = value;
      }),
      importCsv: vi.fn<SheetEngine["importCsv"]>(() =>
        loading ? { status: "blocked", reason: "comments-loading" } : { status: "imported" },
      ),
    } satisfies SheetEngine;
  });
});
afterEach(() => vi.restoreAllMocks());

it("disables CSV import during the initial comment load", async () => {
  const comments = deferred<CellThread[]>();
  vi.spyOn(CellCommentStore.prototype, "list").mockReturnValue(comments.promise);
  const service = mocks.service as WorkbookService;
  const book = await service.create({ title: "Loading", snapshot: snapshot() });
  const ui = await mount(h(SheetEditor, { container: book.container }));
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  await key(button("File"), "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (element) => element.textContent === "Import CSV",
  );
  expect(item?.getAttribute("aria-disabled")).toBe("true");
  await act(async () => comments.resolve([]));
  expect(item?.getAttribute("aria-disabled")).toBeNull();
  await ui.unmount();
});

it.each([
  "list",
  "permissions",
] as const)("releases CSV import after a rejected comments %s load", async (method) => {
  const comments = deferred<never>();
  vi.spyOn(CellCommentStore.prototype, method).mockReturnValue(comments.promise);
  const service = mocks.service as WorkbookService;
  const book = await service.create({ title: "Failed comments", snapshot: snapshot() });
  const ui = await mount(h(SheetEditor, { container: book.container }));
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  await key(button("File"), "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (element) => element.textContent === "Import CSV",
  );
  if (!item) throw new Error("Missing CSV import item");
  expect(item.getAttribute("aria-disabled")).toBe("true");
  await act(async () => comments.reject(new Error("Comments unavailable")));
  expect(item.getAttribute("aria-disabled")).toBeNull();
  await click(item);
  expect(document.querySelector("fieldset")?.disabled).toBe(false);
  expect(button("Choose CSV file").disabled).toBe(false);
  await ui.unmount();
});

it("holds typing until comments are placed, but not navigation, and not for ever", async () => {
  vi.spyOn(CellCommentStore.prototype, "list").mockReturnValue(new Promise(() => {}));
  const service = mocks.service as WorkbookService;
  const book = await service.create({ title: "Slow comments", snapshot: snapshot() });
  const timeouts = vi.spyOn(globalThis, "setTimeout");
  const ui = await mount(h(SheetEditor, { container: book.container }));
  await vi.waitFor(() =>
    expect(document.querySelector(".sht-grid-preparing")?.textContent).toContain("ready to edit"),
  );
  const grid = document.querySelector(".sht-univer") as HTMLElement;
  const press = (init: KeyboardEventInit) =>
    grid.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  // Before this, words typed now were lost under an alert about protected ranges.
  expect(press({ key: "a" })).toBe(false);
  expect(press({ key: "v", ctrlKey: true })).toBe(false);
  expect(press({ key: "ArrowDown" })).toBe(true);
  expect(press({ key: "r", ctrlKey: true })).toBe(true);
  const waits = timeouts.mock.calls.filter(([, delay]) => delay === COMMENTS_WAIT_MS);
  expect(waits.length).toBeGreaterThan(0);
  await act(async () => {
    for (const [expire] of waits) (expire as () => void)();
  });
  expect(document.querySelector(".sht-grid-preparing")).toBeNull();
  expect(press({ key: "a" })).toBe(true);
  await ui.unmount();
});

async function chooseCsv(read: Promise<string>) {
  await key(button("File"), "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (element) => element.textContent === "Import CSV",
  );
  if (!item) throw new Error("Missing CSV import item");
  await click(item);
  const input = document.querySelector<HTMLInputElement>('input[aria-label="CSV file to import"]');
  if (!input) throw new Error("Missing CSV input");
  const file = new File(["Label\nChosen"], "chosen.csv", { type: "text/csv" });
  vi.spyOn(file, "text").mockReturnValueOnce(read);
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  Object.defineProperty(input, "value", {
    value: "chosen.csv",
    writable: true,
    configurable: true,
  });
  await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  // The import waits until "Importing…" is on the screen.
  await act(painted);
  return { file, input };
}

it("imports a chosen CSV while a focus refresh reloads comments", async () => {
  // Only the first comments load locks editing; a later refresh rebases late
  // anchors from the workbook revision, so an import may proceed meanwhile.
  const service = mocks.service as WorkbookService;
  const book = await service.create({ title: "Refresh", snapshot: snapshot() });
  const ui = await mount(h(SheetEditor, { container: book.container }));
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  const engine = await mocks.mount.mock.results[0]?.value;
  const read = deferred<string>();
  await chooseCsv(read.promise);
  const comments = deferred<CellThread[]>();
  vi.spyOn(CellCommentStore.prototype, "list").mockReturnValueOnce(comments.promise);
  await act(() => window.dispatchEvent(new Event("focus")));
  await act(async () => read.resolve("Label\nChosen"));
  expect(engine?.importCsv).toHaveBeenLastCalledWith("Label\nChosen", {
    mode: "new-sheet",
    name: "chosen",
  });
  expect(engine?.importCsv).toHaveReturnedWith({ status: "imported" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => comments.resolve([]));
  await ui.unmount();
});

it("preserves a chosen CSV and retries when the engine reports comments loading", async () => {
  const service = mocks.service as WorkbookService;
  const book = await service.create({ title: "Blocked", snapshot: snapshot() });
  const ui = await mount(h(SheetEditor, { container: book.container }));
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  const engine = await mocks.mount.mock.results[0]?.value;
  engine?.importCsv.mockReturnValueOnce({ status: "blocked", reason: "comments-loading" });
  const read = deferred<string>();
  const { file, input } = await chooseCsv(read.promise);
  await act(async () => read.resolve("Label\nChosen"));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Comments are loading. Try importing again when they finish.",
  );
  expect(input.files?.[0]).toBe(file);
  expect(input.value).toBe("chosen.csv");
  expect(button("Retry import").disabled).toBe(false);
  await click(button("Retry import"));
  await act(painted);
  expect(engine?.importCsv).toHaveBeenLastCalledWith("Label\nChosen", {
    mode: "new-sheet",
    name: "chosen",
  });
  expect(engine?.importCsv).toHaveLastReturnedWith({ status: "imported" });
  expect(input.value).toBe("");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await ui.unmount();
});

it.each([
  "report.XLSX",
  "report.bin",
])("imports %s as Excel by extension or MIME and navigates", async (name) => {
  const ui = await mount(h(UploadSpreadsheet));
  const bytes = fixture({ "xl/worksheets/data.xml": cellsXml('<c r="A1"><v>42</v></c>') });
  const service = mocks.service as WorkbookService;
  const create = vi.spyOn(service, "createFromXlsx");
  await click(button("Upload"));
  expect(document.querySelector("input")?.accept).toContain(".xlsx");
  await choose(
    new File([new Uint8Array(bytes)], name, {
      type: name.endsWith("bin")
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "",
    }),
  );
  await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());
  const book = await create.mock.results[0]?.value;
  if (!book) throw new Error("Missing imported workbook");
  expect(create).toHaveBeenCalledWith({
    title: name.replace(/\.xlsx$/i, ""),
    data: bytes,
    leftOut: [],
  });
  expect(mocks.push).toHaveBeenCalledWith(workbookHref(book.container));
  expect(book.metadata.sheets).toEqual([{ number: 1, name: "Data" }]);
  expect(book.snapshot.sheets).toMatchObject({ sheet1: { cellData: { 0: { 0: { v: 42 } } } } });
  await ui.unmount();
});

it.each([
  ["broken.xlsx", "Couldn't read this Excel file. Choose a valid .xlsx file."],
  // These two said nothing about what to do; the old formats opened as a sheet of nonsense.
  [
    "macro.xlsm",
    "Sheets can't open Excel files with macros (.xlsm). Save this file as .xlsx, then upload it again.",
  ],
  [
    "budget.xls",
    "Sheets opens .xlsx and .csv files. Save this file as .xlsx, then upload it again.",
  ],
  ["offline.xlsx", "Couldn't import this Excel file"],
])("shows an Excel failure toast for %s", async (name, message) => {
  if (name === "offline.xlsx")
    vi.spyOn(mocks.service as WorkbookService, "createFromXlsx").mockRejectedValueOnce(
      new Error("offline"),
    );
  const ui = await mount(h(UploadSpreadsheet));
  await choose(new File(["invalid"], name));
  await vi.waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith(message));
  expect(mocks.push).not.toHaveBeenCalled();
  await ui.unmount();
});

it("lists what an Excel upload left out until the person closes it", async () => {
  const ui = await mount(h(UploadSpreadsheet));
  await choose(
    new File([fixture({ "xl/worksheets/data.xml": cellsXml("") }) as BlobPart], "whole.xlsx"),
  );
  await vi.waitFor(() => expect(mocks.push).toHaveBeenCalledOnce());
  expect(mocks.toast.info).not.toHaveBeenCalled();
  const locked = cellsXml("").replace("</sheetData>", '</sheetData><sheetProtection sheet="1"/>');
  await choose(new File([fixture({ "xl/worksheets/data.xml": locked }) as BlobPart], "part.xlsx"));
  await vi.waitFor(() => expect(mocks.push).toHaveBeenCalledTimes(2));
  // The import used to say nothing about what it dropped.
  const [title, options] = mocks.toast.info.mock.calls[0] as [
    string,
    { description: ReactNode; duration: number },
  ];
  expect(title).toBe("Some of this Excel file was left out");
  expect(options.duration).toBe(Number.POSITIVE_INFINITY);
  await ui.unmount();
  const note = await mount(h("div", {}, options.description));
  expect([...document.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
    "Sheet protection: anyone who can edit can change every cell",
  ]);
  await note.unmount();
});

it("keeps CSV import, empty selection and CSV failure behavior", async () => {
  const ui = await mount(h(UploadSpreadsheet));
  await choose();
  expect(mocks.push).not.toHaveBeenCalled();
  await choose(new File(["Label\nvalue"], "original.csv", { type: "text/csv" }));
  await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());
  vi.spyOn(mocks.service as WorkbookService, "createFromCsv").mockRejectedValueOnce(
    new Error("offline"),
  );
  await choose(new File(["a"], "bad.csv"));
  await vi.waitFor(() =>
    expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't import this CSV"),
  );
  await ui.unmount();
});

it("downloads the current engine snapshot as Excel from File", async () => {
  const service = mocks.service as WorkbookService;
  const book = await service.create({
    title: "Export / report",
    snapshot: snapshot("Title\nData", true),
  });
  const ui = await mount(h(SheetEditor, { container: book.container }));
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:excel");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const timers = vi.spyOn(globalThis, "setTimeout");
  let downloaded = "";
  vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloaded = this.download;
  });
  await key(button("File"), "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (element) => element.textContent === "Download as Excel (.xlsx)",
  );
  if (!item) throw new Error("Missing Excel download item");
  await click(item);
  await vi.waitFor(() => expect(createUrl).toHaveBeenCalledOnce());
  expect(downloaded).toBe("Export - report.xlsx");
  const blob = createUrl.mock.calls[0]?.[0] as Blob;
  expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const exported = readXlsx(new Uint8Array(await blob.arrayBuffer()), { title: "Export" });
  expect(exported.sheetOrder).toEqual(["sheet1", "sheet2"]);
  expect(exported.sheets).toMatchObject({ sheet1: { name: "Data" }, sheet2: { name: "Other" } });
  // Kept for as long as a slow browser may need to start saving it, and then let go.
  const letGo = timers.mock.calls.find(([, delay]) => delay === 30_000)?.[0] as () => void;
  letGo();
  expect(revoke).toHaveBeenCalledWith("blob:excel");
  await ui.unmount();
});

// File size is metadata: reject before allocating a file buffer or calling the service.
it.each([
  "too-large.xlsx",
  "too-large.bin",
])("refuses oversized Excel file %s before reading it", async (name) => {
  const ui = await mount(h(UploadSpreadsheet));
  const file = new File(["tiny"], name, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  Object.defineProperty(file, "size", { value: 50 * 1024 * 1024 + 1 });
  const buffer = vi.spyOn(file, "arrayBuffer");
  const create = vi.spyOn(mocks.service as WorkbookService, "createFromXlsx");
  await choose(file);
  await vi.waitFor(() =>
    expect(mocks.toast.error).toHaveBeenCalledWith("Excel files must be 50 MiB or smaller"),
  );
  expect(buffer).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  expect(mocks.push).not.toHaveBeenCalled();
  await ui.unmount();
});

it("exposes the Data and Edit menus on the mounted Sheets editor", async () => {
  const service = mocks.service as WorkbookService;
  const book = await service.create({ title: "Data tools", snapshot: snapshot() });
  const ui = await mount(h(SheetEditor, { container: book.container }));
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  const engine = await mocks.mount.mock.results[0]?.value;
  if (!engine) throw new Error("Missing engine");
  engine.findReplace = vi.fn(async () => {});
  engine.toggleFilter = vi.fn(async () => true);
  await key(button("Data"), "ArrowDown");
  const filter = [...document.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent === "Create a filter",
  );
  if (!filter) throw new Error("Missing filter menu");
  await click(filter);
  expect(engine.toggleFilter).toHaveBeenCalledOnce();
  await key(button("Edit"), "ArrowDown");
  const find = [...document.querySelectorAll('[role="menuitem"]')].find(
    (item) => item.textContent === "Find and replace",
  );
  if (!find) throw new Error("Missing find menu");
  await click(find);
  // It runs once the menu has closed, so the search box keeps the keyboard.
  await vi.waitFor(() => expect(engine.findReplace).toHaveBeenCalledOnce());
  await ui.unmount();
});
