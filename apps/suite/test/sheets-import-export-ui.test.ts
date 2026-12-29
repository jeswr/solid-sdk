// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { strFromU8, unzipSync } from "fflate";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MountEngine, SheetEngine, WorkbookService } from "../src/apps/sheets/lib/contract";
import { archiveNames, csvArchive } from "../src/apps/sheets/lib/csv/archive";
import { CSV_TOO_LARGE } from "../src/apps/sheets/lib/csv/import";
import { CsvLimitError } from "../src/apps/sheets/lib/univer-spike/csv";
import { act, click, h, key, mount } from "./drive-ui-dom";
import { harness, snapshot } from "./sheets-workbook-helpers";
import { cellsXml, fixture } from "./sheets-xlsx-fixtures";

const mocks = vi.hoisted(() => ({
  service: null as WorkbookService | null,
  session: null as { fetch: typeof fetch; storageUrl: string; webId: string } | null,
  mount: vi.fn<MountEngine>(),
  push: vi.fn(),
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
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

import { SheetEditor } from "../src/apps/sheets/components/sheet-editor";
import { UploadSpreadsheet } from "../src/apps/sheets/components/upload-spreadsheet";

type Engine = SheetEngine & {
  importCsv: ReturnType<typeof vi.fn<SheetEngine["importCsv"]>>;
  importSheets: ReturnType<typeof vi.fn<NonNullable<SheetEngine["importSheets"]>>>;
};

function button(label: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}
async function menuItem(label: string) {
  await key(button("File"), "ArrowDown");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (element) => element.textContent === label,
  );
  if (!item) throw new Error(`Missing menu item ${label}`);
  return item;
}
async function choose(label: string, file: File) {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`Missing input ${label}`);
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return input;
}
async function editor(book = snapshot()) {
  const service = mocks.service as WorkbookService;
  const opened = await service.create({ title: "Budget / 2026", snapshot: book });
  const ui = await mount(h(SheetEditor, { container: opened.container }));
  await vi.waitFor(() => expect(mocks.mount).toHaveBeenCalled());
  const engine = (await mocks.mount.mock.results[0]?.value) as Engine;
  await vi.waitFor(() => expect(button("File").disabled).toBe(false));
  return { ui, engine };
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("DOMParser", window.DOMParser);
  vi.stubGlobal("matchMedia", window.matchMedia);
  const pod = await harness();
  mocks.service = pod.service;
  mocks.session = { ...pod.options, storageUrl: pod.options.podRoot };
  mocks.mount.mockImplementation(async (_host, options) => ({
    snapshot: vi.fn(() => options.snapshot),
    load: vi.fn(),
    onChange: vi.fn(() => () => {}),
    setDark: vi.fn(),
    setReadOnly: vi.fn(),
    dispose: vi.fn(),
    exportCsv: vi.fn((id?: string) => `csv of ${id}\r\n`),
    activeSheet: vi.fn(() => ({ id: "sheet1", name: "Data" })),
    setCommentsLoading: vi.fn(),
    importCsv: vi.fn<SheetEngine["importCsv"]>(() => ({ status: "imported" })),
    importSheets: vi.fn<NonNullable<SheetEngine["importSheets"]>>((book) => ({
      status: "imported",
      sheets: (book.sheetOrder as string[]).length,
    })),
  }));
});
afterEach(() => vi.restoreAllMocks());

describe("delimited import in the editor and sidebar", () => {
  it("imports a tab separated file with a tab delimiter and a clean sheet name", async () => {
    const { ui, engine } = await editor();
    await click(await menuItem("Import CSV"));
    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="CSV file to import"]',
    );
    expect(input?.accept).toBe(".csv,.tsv,.tab,text/csv,text/tab-separated-values");
    await choose("CSV file to import", new File(["a\tb\n1\t2"], "Report.TSV"));
    await vi.waitFor(() =>
      expect(engine.importCsv).toHaveBeenLastCalledWith("a\tb\n1\t2", {
        mode: "new-sheet",
        name: "Report",
        delimiter: "\t",
      }),
    );
    await ui.unmount();
  });

  // A large file stopped the page for seconds, with nothing on it to say why.
  it("says a CSV is being imported before it starts, and starts only once", async () => {
    const { ui, engine } = await editor();
    await click(await menuItem("Import CSV"));
    const status = () =>
      [...document.querySelectorAll('[role="dialog"] [role="status"]')].map((el) => el.textContent);
    const during: unknown[] = [];
    engine.importCsv.mockImplementation(() => {
      during.push(status());
      throw new Error("engine failure");
    });
    expect(status()).toEqual([""]);
    const file = new File(["a,b"], "big.csv", { type: "text/csv" });
    await choose("CSV file to import", file);
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    expect(during).toEqual([["Importing big.csv…"]]);
    expect(status()).toEqual([""]);
    await act(() => {
      button("Retry import").click();
    });
    await click(button("Retry import"));
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
    expect(during).toHaveLength(2);
    await ui.unmount();
  });

  it("says a spreadsheet is being opened until it is, and takes one file at a time", async () => {
    const ui = await mount(h(UploadSpreadsheet));
    const create = vi.spyOn(mocks.service as WorkbookService, "createFromCsv");
    mocks.toast.loading.mockReturnValue("progress");
    create.mockImplementationOnce(async () => {
      expect(mocks.toast.loading).toHaveBeenCalledWith("Opening big.csv…");
      expect(mocks.toast.dismiss).not.toHaveBeenCalled();
      throw new Error("offline");
    });
    const label = "Spreadsheet file to upload";
    const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    const opened = vi.spyOn(input as HTMLInputElement, "click").mockImplementation(() => {});
    const file = new File(["a,b"], "big.csv", { type: "text/csv" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => {
      input?.dispatchEvent(new Event("change", { bubbles: true }));
      button("Upload").click();
      input?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(opened).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mocks.toast.dismiss).toHaveBeenCalledWith("progress"));
    expect(create).toHaveBeenCalledOnce();
    expect(mocks.toast.error).toHaveBeenCalledWith("Couldn't import this CSV");
    button("Upload").click();
    expect(opened).toHaveBeenCalledOnce();
    await ui.unmount();
  });

  it("explains an import that is over the cell limit and keeps other failures generic", async () => {
    const { ui, engine } = await editor();
    engine.importCsv.mockImplementationOnce(() => {
      throw new CsvLimitError(CSV_TOO_LARGE);
    });
    await click(await menuItem("Import CSV"));
    await choose("CSV file to import", new File(["a,b"], "big.csv", { type: "text/csv" }));
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toBe(CSV_TOO_LARGE),
    );
    engine.importCsv.mockImplementationOnce(() => {
      throw new Error("engine failure");
    });
    button("Retry import").focus();
    await click(button("Retry import"));
    // The button stays, and keeps the focus, while the file is read again.
    expect(document.activeElement).toBe(button("Retry import"));
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toBe(
        "Couldn't import this CSV. Try again.",
      ),
    );
    await ui.unmount();
  });

  it("creates a workbook from a .tsv file and reports the cell limit in the sidebar", async () => {
    const ui = await mount(h(UploadSpreadsheet));
    const create = vi.spyOn(mocks.service as WorkbookService, "createFromCsv");
    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="Spreadsheet file to upload"]',
    );
    expect(input?.accept).toContain(".tsv");
    await choose("Spreadsheet file to upload", new File(["a,b\tc\n"], "Contacts.tsv"));
    await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());
    expect(create).toHaveBeenLastCalledWith({
      title: "Contacts",
      csv: "a,b\tc\n",
      delimiter: "\t",
    });
    const book = await create.mock.results[0]?.value;
    expect(book?.snapshot.sheets).toMatchObject({
      sheet1: { cellData: { 0: { 0: { v: "a,b" }, 1: { v: "c" } } } },
    });
    const many = `${"x,".repeat(999)}x\n`.repeat(2001);
    await choose("Spreadsheet file to upload", new File([many], "many.csv", { type: "text/csv" }));
    await vi.waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith(CSV_TOO_LARGE));
    await ui.unmount();
  });
});

describe("Excel import into an open workbook", () => {
  const excel = (name = "Quarter.xlsx") =>
    new File(
      [new Uint8Array(fixture({ "xl/worksheets/data.xml": cellsXml('<c r="A1"><v>42</v></c>') }))],
      name,
    );

  it("adds the file's sheets through the engine and reports how many", async () => {
    const { ui, engine } = await editor();
    const item = await menuItem("Import Excel sheets (.xlsx)");
    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="Excel file to import as new sheets"]',
    );
    if (!input) throw new Error("Missing Excel input");
    const opened = vi.spyOn(input, "click").mockImplementation(() => {});
    await click(item);
    expect(opened).toHaveBeenCalledOnce();
    expect(input.accept).toContain(".xlsx");
    mocks.toast.loading.mockReturnValue("progress");
    await choose("Excel file to import as new sheets", excel());
    expect(mocks.toast.loading).toHaveBeenCalledWith("Importing Quarter.xlsx…");
    await vi.waitFor(() => expect(engine.importSheets).toHaveBeenCalledOnce());
    expect(mocks.toast.dismiss).toHaveBeenCalledWith("progress");
    expect(engine.importSheets.mock.calls[0]?.[0]).toMatchObject({
      sheetOrder: ["sheet1"],
      sheets: { sheet1: { name: "Data", cellData: { 0: { 0: { v: 42, t: 2 } } } } },
    });
    expect(mocks.toast.success).toHaveBeenCalledWith("Imported 1 sheet");
    expect(mocks.toast.info).not.toHaveBeenCalled();
    engine.importSheets.mockReturnValueOnce({ status: "imported", sheets: 3 });
    await choose("Excel file to import as new sheets", excel());
    await vi.waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Imported 3 sheets"));
    expect(button("File").disabled).toBe(false);
    await ui.unmount();
  });

  // Nothing used to say what the file held that isn't in the spreadsheet.
  it("says what it left out, from the file and from adding it", async () => {
    const { ui, engine } = await editor();
    const body = cellsXml('<c r="A1"><v>42</v></c>').replace(
      "</worksheet>",
      '<sheetProtection sheet="1"/></worksheet>',
    );
    const file = new File([new Uint8Array(fixture({ "xl/worksheets/data.xml": body }))], "a.xlsx");
    engine.importSheets.mockReturnValueOnce({ status: "imported", sheets: 1, leftOut: ["Charts"] });
    await choose("Excel file to import as new sheets", file);
    await vi.waitFor(() => expect(mocks.toast.info).toHaveBeenCalledOnce());
    const [message, options] = mocks.toast.info.mock.lastCall as [
      string,
      { description: ReactNode },
    ];
    expect(message).toBe("Some of this Excel file was left out");
    const list = await mount(h("div", {}, options.description));
    expect([...document.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
      "Sheet protection: anyone who can edit can change every cell",
      "Charts",
    ]);
    await list.unmount();
    await ui.unmount();
  });

  it("reads a CSV in the encoding Excel saved it in", async () => {
    const { ui, engine } = await editor();
    await click(await menuItem("Import CSV"));
    await choose("CSV file to import", new File([new Uint8Array([0x63, 0xe9])], "a.csv"));
    expect(engine.importCsv.mock.lastCall?.[0]).toBe("cé");
    await ui.unmount();
  });

  it("reports locks, unsupported files and engines without sheet import", async () => {
    const { ui, engine } = await editor();
    const label = "Excel file to import as new sheets";
    engine.importSheets.mockReturnValueOnce({ status: "blocked", reason: "read-only" });
    await choose(label, excel());
    await vi.waitFor(() =>
      expect(mocks.toast.error).toHaveBeenLastCalledWith(
        "You need Write access to import an Excel file.",
      ),
    );
    engine.importSheets.mockReturnValueOnce({ status: "blocked", reason: "comments-loading" });
    await choose(label, excel());
    await vi.waitFor(() =>
      expect(mocks.toast.error).toHaveBeenLastCalledWith(
        "Comments are loading. Try importing again when they finish.",
      ),
    );
    await choose(label, excel("macros.xlsm"));
    await vi.waitFor(() =>
      expect(mocks.toast.error).toHaveBeenLastCalledWith(
        "Macro-enabled Excel files are not supported",
      ),
    );
    const large = excel();
    Object.defineProperty(large, "size", { value: 50 * 1024 * 1024 + 1 });
    const buffer = vi.spyOn(large, "arrayBuffer");
    await choose(label, large);
    await vi.waitFor(() =>
      expect(mocks.toast.error).toHaveBeenLastCalledWith("Excel files must be 50 MiB or smaller"),
    );
    expect(buffer).not.toHaveBeenCalled();
    await choose(label, new File(["not a zip"], "broken.xlsx"));
    await vi.waitFor(() =>
      expect(mocks.toast.error).toHaveBeenLastCalledWith(
        "Couldn't read this Excel file. Choose a valid .xlsx file.",
      ),
    );
    const failing = excel();
    vi.spyOn(failing, "arrayBuffer").mockRejectedValueOnce(new Error("unreadable"));
    await choose(label, failing);
    await vi.waitFor(() =>
      expect(mocks.toast.error).toHaveBeenLastCalledWith("Couldn't import this Excel file"),
    );
    expect(engine.importSheets).toHaveBeenCalledTimes(2);
    (engine as { importSheets?: unknown }).importSheets = undefined;
    await choose(label, excel());
    await vi.waitFor(() => expect(mocks.toast.error).toHaveBeenCalledTimes(7));
    expect(mocks.toast.error).toHaveBeenLastCalledWith("Couldn't import this Excel file");
    expect(mocks.toast.success).not.toHaveBeenCalled();
    await ui.unmount();
  });
});

describe("downloading every sheet as CSV", () => {
  it("names archive files safely and uniquely", () => {
    expect(
      archiveNames([
        "Data",
        "data",
        "Q1/Q2: plan?",
        "  ..hidden.  ",
        "",
        "CON",
        "com1",
        "a\u0000b",
        "x".repeat(150),
        "Data",
      ]),
    ).toEqual([
      "Data.csv",
      "data (2).csv",
      "Q1-Q2- plan-.csv",
      "hidden.csv",
      "Sheet.csv",
      "_CON.csv",
      "_com1.csv",
      "a-b.csv",
      `${"x".repeat(100)}.csv`,
      "Data (3).csv",
    ]);
    expect(archiveNames(["Notes"], ".txt")).toEqual(["Notes.txt"]);
    const wide = "週".repeat(160);
    const names = archiveNames([wide, wide, "NUL.txt", "a\u202eb"]);
    expect(names[2]).toBe("_NUL.txt.csv");
    expect(names[3]).toBe("a-b.csv");
    expect(new Set(names).size).toBe(4);
    for (const value of names)
      expect(new TextEncoder().encode(value).length).toBeLessThanOrEqual(255);
    const files = unzipSync(
      csvArchive([
        { name: "A", csv: "1\r\n" },
        { name: "a", csv: "é\r\n" },
      ]),
    );
    expect(Object.keys(files)).toEqual(["A.csv", "a (2).csv"]);
    expect(strFromU8(files["a (2).csv"] as Uint8Array)).toBe("é\r\n");
  });

  it("downloads a zip with one CSV per sheet from File", async () => {
    const { ui, engine } = await editor(snapshot("Title\nData", true));
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:zip");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const timers = vi.spyOn(globalThis, "setTimeout");
    let downloaded = "";
    vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloaded = this.download;
    });
    await click(await menuItem("Download all sheets as CSV (.zip)"));
    await vi.waitFor(() => expect(createUrl).toHaveBeenCalledOnce());
    expect(downloaded).toBe("Budget - 2026.zip");
    const blob = createUrl.mock.calls[0]?.[0] as Blob;
    expect(blob.type).toBe("application/zip");
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const order = engine.snapshot().sheetOrder as string[];
    expect(order).toHaveLength(2);
    expect(Object.keys(files)).toEqual(["Data.csv", "Other.csv"]);
    expect(strFromU8(files["Data.csv"] as Uint8Array)).toBe(`csv of ${order[0]}\r\n`);
    expect(strFromU8(files["Other.csv"] as Uint8Array)).toBe(`csv of ${order[1]}\r\n`);
    // Kept for as long as a slow browser may need to start saving it, and then let go.
    const letGo = timers.mock.calls.find(([, delay]) => delay === 30_000)?.[0] as () => void;
    letGo();
    expect(revoke).toHaveBeenCalledWith("blob:zip");
    createUrl.mockClear();
    await click(await menuItem("Download current sheet as CSV"));
    expect(downloaded).toBe("Budget - 2026 - Data.csv");
    const csv = createUrl.mock.calls[0]?.[0] as Blob;
    expect(csv.type).toBe("text/csv;charset=utf-8");
    await ui.unmount();
  });
});
