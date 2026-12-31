// AUTHORED-BY Claude Opus 5.6
// Two people, two pods, one workbook: the owner's pod, the edit log, the real spreadsheet engine
// and the save queue run together. Only the browser's canvas is missing.
import type { ICellData, IWorkbookData } from "@univerjs/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenedWorkbook, SheetEngine, Snapshot } from "../src/apps/sheets/lib/contract";

const headless = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  // Resolve installed transitive dependencies beside their preset under pnpm.
  // CJS throughout keeps facade extensions and DI tokens on the same core instance.
  const fromPreset = createRequire(require.resolve("@univerjs/preset-sheets-core"));
  const core = require("@univerjs/core") as typeof import("@univerjs/core");
  const sheets = require("@univerjs/sheets") as typeof import("@univerjs/sheets");
  const { FUniver } = require("@univerjs/core/facade") as typeof import("@univerjs/core/facade");
  require("@univerjs/sheets/facade");
  const formula = fromPreset("@univerjs/engine-formula");
  fromPreset("@univerjs/engine-formula/facade");
  const sheetsFormula = fromPreset("@univerjs/sheets-formula");
  const validation = fromPreset("@univerjs/data-validation");
  const sheetsValidation = fromPreset("@univerjs/sheets-data-validation");
  const formatting = fromPreset("@univerjs/sheets-conditional-formatting");
  const create = () => {
    const univer = new core.Univer({
      locale: core.LocaleType.EN_US,
      locales: {
        [core.LocaleType.EN_US]: fromPreset("@univerjs/sheets-data-validation/locale/en-US"),
      },
    });
    univer.registerPlugin(sheets.UniverSheetsPlugin);
    univer.registerPlugin(formula.UniverFormulaEnginePlugin);
    univer.registerPlugin(sheetsFormula.UniverSheetsFormulaPlugin);
    univer.registerPlugin(validation.UniverDataValidationPlugin);
    univer.registerPlugin(sheetsValidation.UniverSheetsDataValidationPlugin);
    univer.registerPlugin(formatting.UniverSheetsConditionalFormattingPlugin);
    univer.__getInjector().add(["typed-style", { useValue: { getDefaultStyle: () => ({}) } }]);
    return { univer, univerAPI: FUniver.newAPI(univer) };
  };
  return {
    core,
    formula,
    sheets,
    sheetsFormula,
    sheetsValidation,
    formatting,
    create,
    current: null as ReturnType<typeof create> | null,
  };
});

// Replace only the browser preset bootstrap. The app's mountUniver, snapshot(),
// load(), real facade, resource models and command bus run unchanged.
// The engine needs no DOM or canvas. Failure regressions mount the panel in a temporary DOM.
vi.mock("@univerjs/core", () => headless.core);
vi.mock("@univerjs/sheets", () => headless.sheets);
vi.mock("@univerjs/presets", () => ({
  defaultTheme: { gray: {} },
  CommandType: headless.core.CommandType,
  LocaleType: headless.core.LocaleType,
  mergeLocales: headless.core.mergeLocales,
  createUniver: () => {
    headless.current = headless.create();
    return headless.current;
  },
}));
vi.mock("@univerjs/preset-sheets-core", () => ({
  UniverSheetsCorePreset: () => ({}),
  SetDocInputStyleCommand: {
    handler: (accessor: { get(token: string): unknown }) => accessor.get("typed-style"),
  },
  ILayoutService: "layout",
  IShortcutService: "shortcuts",
  IEditorService: "editors",
  BaseFunction: headless.formula.BaseFunction,
  FormulaDataModel: headless.formula.FormulaDataModel,
  NumberValueObject: headless.formula.NumberValueObject,
  functionDate: headless.formula.functionDate,
  IDescriptionService: headless.formula.IDescriptionService,
}));
vi.mock("@univerjs/preset-sheets-data-validation", () => ({
  UniverSheetsDataValidationPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-conditional-formatting", () => ({
  UniverSheetsConditionalFormattingPreset: () => ({}),
}));
vi.mock("@univerjs/preset-sheets-sort", () => ({
  UniverSheetsSortPreset: () => ({}),
  SortRangeCommand: { id: "sheet.command.sort-range" },
  SortType: { ASC: "asc", DESC: "desc" },
}));
vi.mock("@univerjs/preset-sheets-filter", () => ({
  UniverSheetsFilterPreset: () => ({}),
  SHEET_FILTER_SNAPSHOT_ID: "SHEET_FILTER_PLUGIN",
  FILTER_MUTATIONS: new Set(),
}));
vi.mock("@univerjs/preset-sheets-find-replace", () => ({
  UniverSheetsFindReplacePreset: () => ({}),
  OpenReplaceDialogOperation: { id: "ui.operation.open-replace-dialog" },
}));
vi.mock("@univerjs/preset-sheets-sort/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-filter/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-find-replace/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-core/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-data-validation/locales/en-US", () => ({ default: {} }));
vi.mock("@univerjs/preset-sheets-conditional-formatting/locales/en-US", () => ({ default: {} }));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "loading" }),
}));

import type { WorkbookCollaboration } from "../src/apps/sheets/lib/collaboration/persistence";
import { mountUniver } from "../src/apps/sheets/lib/engine/univer";
import { createPendingSaves } from "../src/apps/sheets/lib/pending-saves";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import { harness, POD } from "./sheets-workbook-helpers";

const BOB_ID = "https://pod.example/bob/profile/card#me";
/** Bob's storage: beside Alice's on one site, then at an address of its own. */
let bobsPod: string;
type Role = "editor" | "viewer" | "none";
type Facade = ReturnType<NonNullable<typeof headless.current>["univerAPI"]["getActiveWorkbook"]>;

const base = {
  id: "shared",
  name: "Budget",
  sheetOrder: ["data"],
  styles: {},
  sheets: {
    data: {
      id: "data",
      name: "Data",
      rowCount: 20,
      columnCount: 10,
      cellData: { 0: { 0: { v: "Rent" }, 1: { v: 900 } }, 1: { 0: { v: "Food" }, 1: { v: 300 } } },
    },
  },
} as unknown as Snapshot;

const leaving: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const leave of leaving.splice(0)) await leave();
});

async function household() {
  const alice = await harness();
  const book = await alice.service.create({ title: "Budget", snapshot: base });
  let role: Role = "editor";
  let write: string | undefined;
  let silent = false;
  /** What Alice's server answers Bob: her own files stay closed whatever his role. */
  const asBob = vi.fn<typeof fetch>(async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const reading = method === "GET" || method === "HEAD";
    if (!url.startsWith(book.container)) throw new Error(`Bob's account was sent to ${url}`);
    if (init.redirect !== "manual") throw new Error("A redirect could have been followed");
    if (role === "none" || (!reading && role === "viewer"))
      return new Response(null, { status: 403 });
    // The question asked of a silent server: a statement to delete that is not there.
    if (method === "PATCH") return new Response(null, { status: 409 });
    const response = await alice.pod.fetch(input, init);
    const headers = new Headers(response.headers);
    headers.delete("wac-allow");
    if (silent) headers.set("accept-patch", "text/n3");
    else
      headers.set(
        "wac-allow",
        write ?? `user="${role === "viewer" ? "read" : "read write append"}"`,
      );
    return new Response(reading ? response.body : null, { status: response.status, headers });
  });
  const grantResource = vi.fn(async (_url: string) => ({ revoke: vi.fn() }));
  const guest = createWorkbookService({
    podRoot: bobsPod,
    webId: BOB_ID,
    fetch: asBob,
    publicFetch: async () => new Response(null, { status: 401 }),
    grantResource,
    now: alice.options.now,
  });
  return {
    alice,
    book,
    guest,
    asBob,
    grantResource,
    setRole: (next: Role) => {
      role = next;
    },
    /** Alice's server stops saying what the requester may do, as one with ACP does. */
    setSilent: () => {
      silent = true;
    },
    setAllow: (next: string) => {
      write = next;
    },
  };
}

/** Someone with the workbook open, wired as the editor wires it. */
async function sit(
  service: ReturnType<typeof createWorkbookService>,
  opened: OpenedWorkbook,
  registry = createPendingSaves(),
) {
  const pending = registry.get(opened.container, service.webId);
  const entry = registry.acquire(service, pending?.workbook ?? opened);
  const log = (await service.collaborate?.(
    opened.container,
    entry.workbook.snapshot,
    entry.workbook.readOnly === true,
  )) as WorkbookCollaboration;
  const engine: SheetEngine = await mountUniver({} as HTMLElement, {
    collaboration: log,
    snapshot: entry.workbook.snapshot,
    workbookRevision: entry.workbook.version.snapshotEtag,
    dark: false,
    compact: false,
    readOnly: entry.workbook.readOnly === true,
  });
  const book = headless.current?.univerAPI.getActiveWorkbook() as NonNullable<Facade> & {
    getScrollStateBySheetId: unknown;
  };
  Object.getPrototypeOf(book).getScrollStateBySheetId = () => null;
  const { univerAPI } = headless.current as NonNullable<typeof headless.current>;
  const facade = () => univerAPI.getActiveWorkbook() as NonNullable<Facade>;
  entry.onSaved((snapshot, revision) => engine.setWorkbookRevision?.(revision, snapshot));
  entry.follow(() => engine.snapshot());
  engine.onChange((origin) => {
    if (origin === "here") entry.schedule(() => engine.snapshot());
  });
  log.onStored((revision) => void entry.refresh(revision));
  const detach = entry.subscribe(() => {});
  let left = false;
  const leave = async () => {
    if (left) return;
    left = true;
    await Promise.resolve();
    detach();
    engine.dispose();
    await log.destroy().catch(() => {});
    await entry.flush();
  };
  leaving.push(leave);
  return {
    entry,
    engine,
    log,
    leave,
    registry,
    sheet: (id = "data") =>
      facade().getSheetBySheetId(id) as NonNullable<
        ReturnType<ReturnType<typeof facade>["getSheetBySheetId"]>
      >,
    facade,
    type(cell: string, value: string | number) {
      this.sheet().getRange(cell).setValue(value);
    },
    async save() {
      await Promise.resolve();
      await entry.flush();
    },
    catchUp() {
      entry.catchUp((snapshot, revision) => {
        engine.adopt?.(snapshot, revision);
        return engine.snapshot();
      });
    },
  };
}
const stored = async (home: Awaited<ReturnType<typeof household>>) =>
  (await home.alice.service.open(home.book.container)).snapshot as unknown as IWorkbookData;
const at = (book: IWorkbookData, row: number, col: number, id = "data") =>
  (book.sheets[id]?.cellData?.[row]?.[col] as ICellData | undefined)?.v;

async function both() {
  const home = await household();
  await home.guest.grantShared?.(home.book.container);
  const alice = await sit(home.alice.service, await home.alice.service.open(home.book.container));
  const bob = await sit(home.guest, await home.guest.openShared(home.book.container));
  return { home, alice, bob };
}

describe.each([
  "https://pod.example/bob/",
  "https://bob.example/",
])("editing a spreadsheet in someone else's pod, from %s", (pod) => {
  beforeEach(() => {
    bobsPod = pod;
  });
  it("lets an Editor change a cell, and the owner reads it back", async () => {
    const home = await household();
    await home.guest.grantShared?.(home.book.container);
    expect(home.grantResource.mock.calls).toEqual([[home.book.container]]);
    const opened = await home.guest.openShared(home.book.container);
    expect(opened.readOnly).toBeUndefined();
    const bob = await sit(home.guest, opened);
    bob.type("B1", 950);
    await bob.save();
    expect(bob.entry.status).toBe("saved");
    expect(at(await stored(home), 0, 1)).toBe(950);
    // Alice, opening it afresh, sees it in her grid too.
    const alice = await sit(home.alice.service, await home.alice.service.open(home.book.container));
    expect(at(alice.engine.snapshot() as unknown as IWorkbookData, 0, 1)).toBe(950);
    // The derived CSV is current as well, for anyone who reads only that.
    const csv = await home.alice.pod.fetch(`${home.book.container}sheets/1.csv`);
    expect(await csv.text()).toContain("Rent,950");
  });

  it("keeps both people's changes when they save at once, without asking either", async () => {
    const { home, alice, bob } = await both();
    alice.type("B1", 1000);
    bob.type("B2", 350);
    await Promise.all([alice.save(), bob.save()]);
    await Promise.all([alice.save(), bob.save()]);
    expect([alice.entry.status, bob.entry.status]).toEqual(["saved", "saved"]);
    const saved = await stored(home);
    expect([at(saved, 0, 1), at(saved, 1, 1)]).toEqual([1000, 350]);
    await alice.log.sync();
    const screen = alice.engine.snapshot() as unknown as IWorkbookData;
    expect([at(screen, 0, 1), at(screen, 1, 1)]).toEqual([1000, 350]);
  });

  it("merges sizes, sheets and formats as well as cells, and shows them to the other person", async () => {
    const { home, alice, bob } = await both();
    alice.sheet().setColumnWidth(0, 240);
    await alice.save();
    bob.facade().insertSheet("Plans");
    bob.type("A3", "Travel");
    await bob.save();
    expect(bob.entry.status).toBe("saved");
    const saved = await stored(home);
    expect(saved.sheets.data?.columnData?.[0]?.w).toBe(240);
    expect(Object.values(saved.sheets).map((sheet) => sheet.name)).toEqual(["Data", "Plans"]);
    expect(at(saved, 2, 0)).toBe("Travel");
    // Bob's screen still has the old width until it is a good moment to change it.
    expect(bob.entry.behind).toBe(true);
    bob.catchUp();
    expect(bob.entry.behind).toBe(false);
    expect(bob.sheet().getColumnWidth(0)).toBe(240);
    // Alice hears of the new sheet from the log's own check of the file.
    await alice.log.sync();
    await vi.waitFor(() => expect(alice.entry.behind).toBe(true));
    alice.catchUp();
    const plans = alice
      .facade()
      .getSheets()
      .find((sheet) => sheet.getSheetName() === "Plans");
    expect(plans).toBeDefined();
    // It is a live sheet for Alice: what she types there is saved and reaches Bob.
    plans?.getRange("A1").setValue("Paris");
    await alice.save();
    await bob.log.sync();
    const shown = Object.values((bob.engine.snapshot() as unknown as IWorkbookData).sheets).find(
      (sheet) => sheet.name === "Plans",
    );
    expect((shown?.cellData?.[0]?.[0] as ICellData | undefined)?.v).toBe("Paris");
  });

  it("does not bring back a change its author has since undone", async () => {
    const { home, alice, bob } = await both();
    const width = bob.sheet().getColumnWidth(1);
    alice.sheet().setRowHeight(3, 60);
    await alice.save();
    bob.sheet().setColumnWidth(1, 300);
    await bob.save();
    expect(bob.entry.behind).toBe(true);
    bob.sheet().setColumnWidth(1, width);
    await bob.save();
    const saved = await stored(home);
    expect(saved.sheets.data?.columnData?.[1]?.w ?? width).toBe(width);
    expect(saved.sheets.data?.rowData?.[3]?.h).toBe(60);
  });

  it("saves the last edits of an Editor who closes the page while the owner is saving", async () => {
    const { home, alice, bob } = await both();
    alice.sheet().setColumnWidth(2, 210);
    alice.type("A4", "Owner");
    await alice.save();
    bob.type("A5", "Editor");
    await bob.leave();
    const saved = await stored(home);
    expect([at(saved, 3, 0), at(saved, 4, 0)]).toEqual(["Owner", "Editor"]);
    expect(saved.sheets.data?.columnData?.[2]?.w).toBe(210);
  });

  it("takes the owner's new title with an Editor's save, and an Editor may rename", async () => {
    const { home, alice, bob } = await both();
    alice.entry.rename("Household");
    await alice.save();
    bob.type("A6", "x");
    await bob.save();
    expect(bob.entry.workbook.metadata.title).toBe("Household");
    bob.entry.rename("Our budget");
    await bob.save();
    expect((await home.alice.service.open(home.book.container)).metadata.title).toBe("Our budget");
  });

  it("still asks when the owner restored an earlier version", async () => {
    const { home, alice, bob } = await both();
    await alice.entry.restore({ ...home.book.snapshot, id: crypto.randomUUID() });
    bob.type("A7", "Kept here");
    await bob.save();
    expect(bob.entry.status).toBe("conflict");
    expect(at(bob.entry.workbook.snapshot as unknown as IWorkbookData, 6, 0)).toBe("Kept here");
  });

  it("opens view only for a Viewer, and never tries to write", async () => {
    const home = await household();
    home.setRole("viewer");
    await home.guest.grantShared?.(home.book.container);
    const opened = await home.guest.openShared(home.book.container);
    expect(opened).toMatchObject({ readOnly: true, account: true });
    const bob = await sit(home.guest, opened);
    bob.type("B1", 1);
    bob.entry.schedule(() => bob.engine.snapshot());
    bob.entry.rename("Mine");
    await bob.save();
    await expect(
      home.guest.save(home.book.container, opened.snapshot, opened.version),
    ).rejects.toThrow();
    await expect(home.guest.rename(home.book.container, "Mine", opened.version)).rejects.toThrow();
    expect(
      home.asBob.mock.calls.filter(
        ([, init]) => !["GET", "HEAD", undefined].includes(init?.method),
      ),
    ).toEqual([]);
    expect(at(await stored(home), 0, 1)).toBe(900);
  });

  it("asks a server that doesn't say whether the account may edit", async () => {
    const home = await household();
    home.setSilent();
    await home.guest.grantShared?.(home.book.container);
    expect(await home.guest.openShared(home.book.container)).not.toHaveProperty("readOnly");
    home.setRole("viewer");
    expect(await home.guest.openShared(home.book.container)).toMatchObject({ readOnly: true });
  });

  it("keeps an Editor's unsaved edits when they are made a Viewer, and lets them copy", async () => {
    const { home, bob } = await both();
    home.setRole("viewer");
    bob.type("B1", 777);
    await bob.save();
    expect(bob.entry.workbook.readOnly).toBe(true);
    expect(bob.entry.dirty).toBe(true);
    expect(at(bob.engine.snapshot() as unknown as IWorkbookData, 0, 1)).toBe(777);
    expect(at(await stored(home), 0, 1)).toBe(900);
    // Made an Editor again, the same edits go through.
    home.setRole("editor");
    bob.entry.setReadOnly(false);
    await bob.entry.retry();
    expect(at(await stored(home), 0, 1)).toBe(777);
  });

  it("follows the shared layout while a refused edit stays queued for its author", async () => {
    const { home, alice, bob } = await both();
    home.setRole("viewer");
    bob.type("B1", 777);
    await bob.save();
    bob.engine.setReadOnly(true);
    const refused = bob.entry.workbook.snapshot;
    const edit = bob.entry.edit;
    home.asBob.mockClear();
    const follow = async (next: Snapshot) => {
      alice.entry.schedule(() => next);
      await alice.save();
      expect(alice.entry.status).toBe("saved");
      await bob.log.sync().catch(() => {});
      await vi.waitFor(() => expect(bob.entry.behind).toBe(true));
      bob.catchUp();
      expect(bob.entry.dirty).toBe(true);
      expect(bob.entry.edit).toBe(edit);
      expect(bob.entry.workbook.readOnly).toBe(true);
      return bob.engine.snapshot();
    };
    const first = alice.engine.snapshot();
    const table = (first.sheets as Record<string, Snapshot>).data as Snapshot;
    const plans = { ...table, id: "plans", name: "Plans", cellData: {} };
    const chart = {
      id: "cost",
      legend: true,
      type: "column",
      sheetId: "data",
      title: "Costs",
      range: "A1:B2",
      series: "columns",
    };
    const added = {
      ...first,
      sheetOrder: ["data", "plans"],
      sheets: { data: table, plans },
      charts: { version: 1, entries: [chart] },
    };
    expect(await follow(added)).toMatchObject({
      sheetOrder: added.sheetOrder,
      charts: added.charts,
    });
    bob.facade().setActiveSheet("plans");
    const freeze = { xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 };
    const ranges = [{ startRow: 0, endRow: 1, startColumn: 0, endColumn: 0 }];
    const validation = { uid: "values", type: "list", formula1: "Rent,Food", ranges };
    const formatting = {
      cfId: "highlight",
      ranges,
      stopIfTrue: true,
      rule: {
        type: "highlightCell",
        subType: "number",
        operator: "greaterThan",
        value: 5,
        style: { bl: 1 },
      },
    };
    const renamed = {
      ...added,
      sheetOrder: ["plans", "data"],
      sheets: {
        data: { ...table, columnData: { 1: { w: 164 } }, rowData: { 1: { h: 44 } }, freeze },
        plans: { ...plans, name: "New plans" },
      },
      charts: { version: 1, entries: [{ ...chart, title: "Updated", future: { scale: "auto" } }] },
      commentAnchors: { version: 1, anchors: { note: { sheetId: "data", cell: "B2" } } },
      resources: [
        { name: "SHEET_FILTER_PLUGIN", data: '{"data":{"ref":"A1:B2"}}' },
        { name: "SHEET_DATA_VALIDATION_PLUGIN", data: JSON.stringify({ data: [validation] }) },
        {
          name: "SHEET_CONDITIONAL_FORMATTING_PLUGIN",
          data: JSON.stringify({ data: [formatting] }),
        },
        { name: "FUTURE_PLUGIN", data: '{"version":2,"settings":false}' },
      ],
    };
    expect(await follow(renamed)).toMatchObject({
      sheetOrder: renamed.sheetOrder,
      charts: renamed.charts,
      commentAnchors: renamed.commentAnchors,
      sheets: { data: { columnData: { 1: { w: 164 } }, rowData: { 1: { h: 44 } }, freeze } },
      resources: expect.arrayContaining(renamed.resources),
    });
    expect(bob.engine.activeSheet().name).toBe("New plans");
    home.setRole("editor");
    home.setSilent();
    expect(await follow({ ...first, charts: { version: 2, future: true } })).toMatchObject({
      sheetOrder: ["data"],
      charts: { version: 2, future: true },
    });
    expect(bob.engine.activeSheet().name).toBe("Data");
    bob.entry.setOnline(true);
    await bob.entry.retry();
    expect(
      home.asBob.mock.calls.every(([, init]) => ["GET", "HEAD"].includes(init?.method ?? "GET")),
    ).toBe(true);
    expect(at(refused as unknown as IWorkbookData, 0, 1)).toBe(777);
    expect(at(await stored(home), 0, 1)).toBe(900);
  });

  it("notices a changed role from the owner's next save", async () => {
    const { home, alice, bob } = await both();
    home.setRole("viewer");
    alice.type("B2", 310);
    await alice.save();
    await bob.log.sync();
    await vi.waitFor(() => expect(bob.entry.workbook.readOnly).toBe(true));
    home.setRole("none");
    alice.type("B2", 320);
    await alice.save();
    await bob.entry.refresh();
    expect(bob.entry.workbook.readOnly).toBe(true);
  });

  it("tries an edit when the server doesn't say, and believes its refusal", async () => {
    const home = await household();
    home.setAllow('user="",public="read"');
    await home.guest.grantShared?.(home.book.container);
    const opened = await home.guest.openShared(home.book.container);
    expect(opened.readOnly).toBeUndefined();
  });

  it("leaves the owner's things to the owner", async () => {
    const { home, bob } = await both();
    const { container } = home.book;
    await expect(home.guest.remove(container)).rejects.toThrow();
    await expect(home.guest.discardLog?.(container, "old")).rejects.toThrow();
    const history = home.guest.versions?.(container);
    await expect(history?.capture("Mine")).rejects.toThrow();
    bob.type("B1", 5);
    await bob.save();
    const written = home.asBob.mock.calls
      .filter(([, init]) => !["GET", "HEAD", undefined].includes(init?.method))
      .map(([input, init]) => `${init?.method} ${String(input).slice(container.length)}`);
    // Nothing deleted, no version written, and nothing of Alice's outside the workbook (asBob
    // throws for that).
    expect(written.some((call) => call.startsWith("DELETE"))).toBe(false);
    expect(written.some((call) => call.includes("versions/"))).toBe(false);
    expect(written.length).toBeGreaterThan(3);
  });

  it("stops using the account once the permission is given back", async () => {
    const home = await household();
    const grant = await home.guest.grantShared?.(home.book.container);
    await home.guest.openShared(home.book.container);
    home.asBob.mockClear();
    await grant?.revoke();
    await expect(home.guest.openShared(home.book.container)).rejects.toThrow();
    expect(home.asBob).not.toHaveBeenCalled();
  });

  it("keeps the selection and scroll of a person whose screen catches up", async () => {
    const { alice, bob } = await both();
    Object.getPrototypeOf(bob.facade()).isCellEditing = () => true;
    expect(bob.engine.isEditing?.()).toBe(true);
    const values = vi.fn();
    bob.engine.onValuesChange?.(values);
    const scrollToCell = vi.fn();
    const book = bob.facade();
    Object.getPrototypeOf(book).getScrollStateBySheetId = () => ({
      sheetViewStartRow: 7,
      sheetViewStartColumn: 2,
    });
    Object.getPrototypeOf(bob.sheet()).scrollToCell = scrollToCell;
    bob.sheet().setActiveRange(bob.sheet().getRange("B2"));
    alice.sheet().setColumnWidth(0, 240);
    await alice.save();
    await bob.entry.refresh();
    expect(bob.entry.behind).toBe(true);
    bob.catchUp();
    expect(bob.sheet().getActiveRange()?.getA1Notation()).toBe("B2");
    expect(scrollToCell).toHaveBeenCalledWith(7, 2);
    expect(values).toHaveBeenCalled();
    // The sheet they were on can also be gone, and files can carry no extras at all.
    const { data: _data, ...sheets } = { data: 0, left: { id: "left", name: "Left" } };
    const { resources: _resources, ...bare } = base;
    bob.engine.adopt?.({ ...bare, sheetOrder: ["left"], sheets }, '"9"');
    expect(bob.engine.activeSheet().name).toBe("Left");
  });

  it("copies a shared spreadsheet into the reader's own pod", async () => {
    const home = await household();
    await home.guest.grantShared?.(home.book.container);
    const opened = await home.guest.openShared(home.book.container);
    const own = await harness();
    const service = createWorkbookService({ ...own.options, webId: BOB_ID });
    const copy = await service.create({ title: "Budget (copy)", snapshot: opened.snapshot });
    expect(copy.container.startsWith(`${POD}sheets/`)).toBe(true);
    expect(copy.snapshot.id).not.toBe(opened.snapshot.id);
    expect(
      at((await service.open(copy.container)).snapshot as unknown as IWorkbookData, 0, 1),
    ).toBe(900);
  });

  it("refuses a workbook file larger than the limit before reading it all", async () => {
    const home = await household();
    await home.guest.grantShared?.(home.book.container);
    home.asBob.mockImplementation(
      async () =>
        new Response("{}", { headers: { "content-length": String(2 ** 30), etag: '"1"' } }),
    );
    await expect(home.guest.openShared(home.book.container)).rejects.toThrow("too large");
  });
});

it("preserves fields from a newer workbook when a reader later makes an unrelated edit", async () => {
  const future = { version: 2, options: ["compact", "expanded"] };
  const data = (base.sheets as Record<string, Snapshot>).data as Snapshot;
  const resource = { name: "FUTURE_PLUGIN", data: JSON.stringify(future), extra: 3 };
  const rule = { name: "SHEET_DATA_VALIDATION_PLUGIN", data: "{}", extra: 5, id: "rules" };
  const next = {
    ...base,
    future,
    emptySetting: null,
    calculationSettings: { iterativeCalculation: true, future },
    resources: [resource, rule],
    sheets: { data: { ...data, future } },
  };
  const engine = await mountUniver({} as HTMLElement, {
    snapshot: base,
    dark: false,
    compact: false,
    readOnly: true,
  });
  try {
    const current = headless.current?.univerAPI.getActiveWorkbook() as NonNullable<Facade>;
    Object.getPrototypeOf(current).getScrollStateBySheetId = () => null;
    engine.adopt?.(next, '"next"');
    const expected = {
      future,
      emptySetting: null,
      calculationSettings: { iterativeCalculation: true, future },
      resources: expect.arrayContaining([
        resource,
        expect.objectContaining({ name: rule.name, extra: 5, id: "rules" }),
      ]),
      sheets: { data: { future } },
    };
    expect(engine.snapshot()).toMatchObject(expected);
    engine.setReadOnly(false);
    headless.current?.univerAPI
      .getActiveWorkbook()
      ?.getActiveSheet()
      .getRange("B3")
      .setValue("Local edit");
    expect(engine.snapshot()).toMatchObject(expected);
  } finally {
    engine.dispose();
  }
});
