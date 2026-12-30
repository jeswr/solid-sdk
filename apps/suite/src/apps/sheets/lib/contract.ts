// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * The Sheets app's two seams (SHT-01), shared by the data layer and the editor UI:
 *
 * - `WorkbookService`: all pod I/O for spreadsheets under `<storage>/sheets/`.
 *   One workbook is a container `<storage>/sheets/<slug>/` holding `index.ttl`
 *   (metadata, `schema:SpreadsheetDigitalDocument` + `schema:Dataset`), the
 *   engine snapshot `workbook.json` (metadata, sheet list and a cell checkpoint),
 *   an append-only Yjs `collab/<instanceId>/` log (authoritative cells and row/column order),
 *   and, per sheet, a derived canonical `sheets/<n>.csv` plus a
 *   `sheets/<n>.jsonld` column descriptor (`n` is the 1-based sheet position,
 *   see `model/rdf.ts` `workbookLayout`). CSVs and descriptors are rewritten
 *   from the snapshot on every save; they are never read back into the engine.
 * - `SheetEngine`: the spreadsheet engine mounted in the browser. Univer is the
 *   only implementation (decided 2026-10-25); it is loaded through a dynamic
 *   import so the engine is a lazy chunk that only the editor route pulls in.
 *
 * Both are interfaces so the UI can be exercised against fakes in unit tests.
 */

import type { WorkbookMetadata } from "@jeswr/solid-sheets";
import type { Unsaved } from "@/shell/lib/unsaved";
import type { SessionResourceGrant } from "@/shell/session/types";
import type { WorkbookCollaboration } from "./collaboration/persistence";
import type { DraftAnchor } from "./comments/anchors";
import type { CellAnchor } from "./comments/selector";
import type { DataTools } from "./data/contract";
import type { CellLook } from "./engine/bar";
import type { SheetAction, SheetChange } from "./engine/commands";
import type { Speech } from "./engine/speaker";
import type { Snapshot } from "./model/snapshot";
import type { ShownSheet } from "./print/source";
import type { StructuralEdit } from "./refs/model";

export type { Snapshot, WorkbookMetadata };

/** The exact snapshot accepted by the authoritative workbook write and its ETag. */
export type SnapshotSaved = (snapshot: Snapshot, revision: string) => void;

/** One row in the Sheets list. */
export interface WorkbookSummary {
  /** The workbook container URL (ends in `/`). Route refs encode this URL. */
  readonly container: string;
  readonly title: string;
  readonly modified: Date;
  readonly created: Date;
  readonly creator: string;
  readonly sheetCount: number;
}

/**
 * Opaque concurrency state returned by `open`/`save`/`rename`. The UI must pass
 * back the latest value it received and never inspect it.
 */
export interface WorkbookVersion {
  readonly snapshotEtag: string;
  readonly indexEtag: string;
  /** Best-effort ETags of derived CSVs/descriptors, keyed by URL; never used to guard writes. */
  readonly derived: Readonly<Record<string, string>>;
  /** Successful authoritative writes whose validators still need content verification. */
  readonly pendingVerification?: {
    readonly snapshot?: Snapshot;
    readonly index?: WorkbookMetadata;
  };
  /** How much of the edit log the last save counted, when the workbook has one. */
  readonly logged?: string;
}

export interface OpenedWorkbook {
  /** Confirmed lack of write access; missing permission hints remain unknown. */
  readonly readOnly?: boolean;
  /** Someone else's workbook, read with this account after the person agreed to send it there. */
  readonly account?: true;
  readonly container: string;
  readonly metadata: WorkbookMetadata;
  readonly snapshot: Snapshot;
  readonly version: WorkbookVersion;
}

export interface SaveResult {
  readonly version: WorkbookVersion;
  readonly metadata: WorkbookMetadata;
}

/**
 * Someone else changed `workbook.json` (or `index.ttl`) since `base` was read.
 * The UI shows the conflict dialog: reload theirs, overwrite with mine
 * (`save(..., { force: true })`), or save mine as a copy.
 */
export class WorkbookConflictError extends Error {
  constructor(readonly container: string) {
    super("This spreadsheet was changed somewhere else");
    this.name = "WorkbookConflictError";
  }
}

/** Repeating this request as it stands will not help. Authentication, quota and
 * connection failures can recover, and conflicts have their own merge path. */
export function permanentWriteRefusal(status: unknown): boolean {
  return [400, 403, 405, 413, 415, 422].some((code) => code === status);
}

/** An authoritative write succeeded; retry using this version, including unverified validators. */
export class WorkbookPartialSaveError extends Error {
  constructor(
    readonly version: WorkbookVersion,
    readonly cause: unknown,
  ) {
    super(`Couldn't finish saving this spreadsheet: ${String(cause)}`, { cause });
    this.name = "WorkbookPartialSaveError";
  }
}

/** The workbook container or its `index.ttl`/`workbook.json` is missing or unreadable. */
export class WorkbookNotFoundError extends Error {
  constructor(
    readonly container: string,
    readonly reason: "missing" | "forbidden" = "missing",
  ) {
    super("This spreadsheet doesn't exist or can't be opened");
    this.name = "WorkbookNotFoundError";
  }
}

/** Unsafe shared link or a shared resource that cannot be opened anonymously. */
export class WorkbookLinkError extends Error {
  constructor(
    message = "This isn't a direct link to a spreadsheet. Ask its owner to copy the link from Share.",
  ) {
    super(message);
    this.name = "WorkbookLinkError";
  }
}

/** A shared workbook its reader can't open: anonymously ("private") or with their account. */
export class PrivateWorkbookError extends WorkbookLinkError {
  constructor(readonly reason: "private" | "denied") {
    super(
      reason === "private"
        ? "This spreadsheet is private. You need access from its owner's pod to open it."
        : "Your account doesn't have access to this spreadsheet. Ask its owner to share it with you.",
    );
    this.name = "PrivateWorkbookError";
  }
}

export interface CreateWorkbookInput {
  readonly title: string;
  /** Check the destination and use a fresh address for a copy of existing content. */
  readonly copy?: boolean;
  /** Engine snapshot; omitted means one empty sheet named "Sheet1". */
  readonly snapshot?: Snapshot;
}

export interface CreateFromCsvInput {
  readonly title: string;
  readonly csv: string;
  readonly sheetName?: string;
  /** Comma, semicolon or tab; omitted means the content decides (pass tab for `.tsv`). */
  readonly delimiter?: "," | ";" | "\t" | undefined;
}

export interface TrashedWorkbook {
  /** False when only some of it moved. */
  whole: boolean;
  /** Put it back, and answer its address; undefined when some of it could not be. */
  restore(): Promise<string | undefined>;
}
export interface WorkbookService {
  /**
   * Told of edits that can't be saved while no screen shows their workbook. May return what takes
   * the message back, called once they are saved some other way.
   */
  onUnsaved?(unsaved: Unsaved): (() => void) | undefined;
  /** Pod-backed JSON snapshots, independent of the workbook RDF model. */
  versions?(container: string): import("./versions").VersionHistory;
  /**
   * Hydrate the append-only cell log before mounting a grid. Undefined for someone else's
   * workbook that has no log of its own yet: its first save gives it one.
   */
  collaborate?(
    container: string,
    snapshot: Snapshot,
    readOnly: boolean,
    /** Keep this account's refused cells separate from the shared grid. */
    separate?: boolean,
  ): Promise<WorkbookCollaboration | undefined>;
  /** Only the edits present at the start of a successful copy. False if edits had to stay here. */
  dropUnsent?(container: string, copied?: Promise<OpenedWorkbook>): Promise<boolean | undefined>;
  /** `<storage>/sheets/` */
  readonly root: string;
  /** The signed-in account, which scopes this browser's offline copies. */
  readonly webId?: string;
  /** Workbooks in `root` (direct child containers with a readable index), newest first. */
  list(): Promise<WorkbookSummary[]>;
  /** Create-only: allocates `<slug>/`, `<slug>-2/`, … and registers the class in the Type Index once. */
  create(input: CreateWorkbookInput): Promise<OpenedWorkbook>;
  /**
   * Imports comma, semicolon or tab separated text into a one-sheet workbook. Canonically
   * written number and boolean columns become typed cells; everything else, including
   * formula-looking fields and leading-zero identifiers, stays text. Formulas are not executed.
   */
  createFromCsv(input: CreateFromCsvInput): Promise<OpenedWorkbook>;
  /** Imports a browser-read Excel workbook, preserving supported formats and formulas. */
  createFromXlsx(input: {
    title: string;
    data: Uint8Array;
    /** Receives what the import had to leave out, in words for the person. */
    leftOut?: string[];
  }): Promise<OpenedWorkbook>;
  open(container: string): Promise<OpenedWorkbook>;
  /** A fresh Write grant authorises the paused log to send retained edits again. */
  resumeWriting?(container: string): void;
  /**
   * Same-origin shared links, with no redirects. Anonymous by default and then view-only; with
   * `account` (the default once `grantShared` was agreed to) the session reads it, and the
   * workbook can be edited unless the server says this account can't write it.
   */
  openShared(container: string, options?: { account?: boolean }): Promise<OpenedWorkbook>;
  /**
   * Present when the account can open workbooks shared from another pod: lets the session use
   * that one workbook's folder until sign-out. Call only from the consent click.
   */
  grantShared?(container: string): Promise<SessionResourceGrant>;
  /**
   * What the pod holds now, read as the workbook was last opened, once this browser's cell log
   * has caught up with it.
   */
  latest?(container: string, viewing?: boolean): Promise<OpenedWorkbook>;
  /**
   * Merge another save of a workbook open here into this screen's snapshot. Undefined when the
   * two can't be merged without losing something.
   */
  merge?(
    container: string,
    base: Snapshot,
    mine: Snapshot,
    theirs: Snapshot,
  ): import("./collaboration/merge").MergedSnapshot | undefined;
  /**
   * Writes `workbook.json` with If-Match `base.snapshotEtag` (a freshly read ETag
   * when `force`); that guarded snapshot write owns the revision. Derived CSVs and
   * descriptors are then PUT unconditionally, repairing missing projections. Finally
   * publishes `index.ttl` (modified date, `title` only for a local rename, sheet list),
   * retrying index-only changes with the latest stored title up to three times
   * while the snapshot revision is still ours. Unknown validators from earlier
   * successful PUTs are verified against their written content before any write.
   * Checks the index version before writing. Stale cleanup requires this publication
   * to still be current and deletes with each resource's freshly read ETag.
   * A WorkbookPartialSaveError carries the retry version after a partial write.
   * Throws WorkbookConflictError for a stale baseline or a rejected snapshot write.
   */
  save(
    container: string,
    snapshot: Snapshot,
    base: WorkbookVersion,
    options?: { force?: boolean; title?: string; snapshotCurrent?: boolean },
  ): Promise<SaveResult>;
  /**
   * Deletes `collab/<instanceId>/` of an own workbook once `workbook.json` names another
   * instance, as it does after a restore: nothing reads a superseded log, which would otherwise
   * keep every earlier cell value readable by the sharing audience (sst-kk7a). Refuses the
   * current instance's log; a missing log is already done.
   */
  discardLog?(container: string, instanceId: string): Promise<void>;
  /** Updates only the title in `index.ttl` (If-Match). */
  rename(container: string, title: string, base: WorkbookVersion): Promise<SaveResult>;
  /** New workbook with the same snapshot, titled `title`. */
  copy(container: string, title: string): Promise<OpenedWorkbook>;
  /** Deletes the workbook container and everything in it. */
  remove(container: string): Promise<void>;
  /** Move a workbook to Drive's Trash. `title` is the name it is listed under there. */
  trash(container: string, title: string): Promise<TrashedWorkbook>;
}

export interface WorkbookServiceOptions {
  readonly subscribe?: (listener: (url: string) => void, log: string) => () => void;
  readonly fetch: typeof globalThis.fetch;
  /** Pristine, credential-free transport for public shared workbooks. Defaults to global fetch. */
  readonly publicFetch?: typeof globalThis.fetch;
  /** Storage root (ends in `/`). */
  readonly podRoot: string;
  readonly webId: string;
  /** Lets `fetch` use the account for one address on another pod (see `grantShared`). */
  readonly grantResource?: (url: string) => Promise<SessionResourceGrant>;
  /** The session checks that a new copy will be readable only by the owner. */
  readonly checkCopy?: () => Promise<void>;
  /** Injectable clock for workbook creation and modification dates. */
  readonly now?: () => Date;
}

/** The sheet the user is looking at. */
export interface ActiveSheet {
  readonly id: string;
  readonly name: string;
}

export type CsvImportResult =
  | { status: "imported" }
  | { status: "blocked"; reason: "comments-loading" | "read-only" };

export type SortResult = { status: "sorted" } | { status: "blocked"; reason: string };

/** The table around the selection, only the selected cells, or everything on the sheet. */
export type SortScope = "table" | "range" | "sheet";
export interface SortNotes {
  /** Rows of totals at the bottom, which stay there. */
  totals: number;
  /** Formulas that read some of the rows that move: their results may change. */
  unsettled: number;
}
/** One column to sort by. */
export interface SortKey {
  /** Counting from 0. */
  column: number;
  ascending: boolean;
}
/** One set of cells that can be sorted, with what sorting it would do. */
export interface SortChoice {
  scope: SortScope;
  /** In A1 notation, header and totals included. */
  range: string;
  /** Cells beside these, in the same rows, would stay where they are. */
  narrow: boolean;
  /** The column of the selected cell, or the first. Columns count from 0. */
  column: number;
  columns: { index: number; letter: string; heading: string }[];
  /** Whether the first row looks like a header. */
  header: boolean;
  withHeader: SortNotes;
  withoutHeader: SortNotes;
}
/** A sort chosen in the engine's own menus; without an order when that is still to be chosen. */
export interface SortRequest {
  ascending?: boolean;
}

/** The visible sheet as it is drawn now. "Sheet pixels" are pixels at 100% zoom from cell A1. */
export interface GridLayout {
  readonly sheetId: string;
  readonly scale: number;
  /** Where each row and column ends, in sheet pixels. */
  readonly rows: ArrayLike<number>;
  readonly columns: ArrayLike<number>;
  /** The cells on screen, without the headings, in pixels from the host's corner. */
  readonly cells: { left: number; top: number; width: number; height: number };
  /** The rows and columns that stay put, in sheet pixels. */
  readonly frozen: { left: number; top: number; width: number; height: number };
  /** How far the other cells are scrolled, in sheet pixels. */
  readonly scroll: { left: number; top: number };
}
/** For drawing over the cells. */
export interface GridView {
  /** Above the cells, and below the cell editor and the engine's menus. */
  readonly host: HTMLElement;
  /** Undefined until the grid is on screen. */
  layout(): GridLayout | undefined;
  /** Told when the person scrolls, zooms, changes sheet, or a row or column changes size. */
  onLayout(listener: () => void): () => void;
  /** Show a sheet, scrolled to a cell. Rows and columns count from 0. */
  show(sheetId: string, cell: { row: number; column: number }): void;
  /** Scroll or zoom the cells as a wheel over them would. */
  wheel(event: WheelEventInit): void;
}

export interface SheetEngine {
  /** Quick inserts, clean-up, pivot tables, statistics and names. */
  data?: DataTools;
  /** Open the native cell link editor (also edits/removes an existing link). */
  editLink?(): Promise<void>;
  /** What there is to sort around the selection, the best choice first; empty when nothing. */
  sortChoices?(): SortChoice[];
  /** The table around the selected cell; undefined where there is none. */
  table?(): { range: string } | undefined;
  /** The engine's own sort menus ask here instead of sorting. */
  onSortRequest?(listener: (request: SortRequest) => void): () => void;
  /** Sorts whole rows of the chosen cells. Totals at the bottom stay there. One undo step. */
  sortRange?(options: {
    scope: SortScope;
    column: number;
    ascending: boolean;
    header: boolean;
    /** Further columns, in order: each one settles the rows that are equal in all before it. */
    thenBy?: SortKey[];
  }): SortResult;
  /** Put the keyboard back in the cells, for example after a menu closes. */
  focus?(): void;
  /** The cells are on the page. The engine moves the keyboard itself just before, dropping keys. */
  drawn?(): Promise<void>;
  /** Run one of the app menus' commands on the selection; false when editing is locked. */
  run?(action: SheetAction): Promise<boolean>;
  /** Change the selection, or the sheet, to a chosen value. False when editing is locked. */
  change?(change: SheetChange): Promise<boolean>;
  /** Show the selected cells' numbers with this pattern; empty for none. */
  setNumberFormat?(pattern: string): Promise<boolean>;
  /** Put today's date or the time now in the selected cell. */
  insertNow?(part: "date" | "time"): Promise<boolean>;
  /** Show the next sheet, or the one before. */
  stepSheet?(step: 1 | -1): void;
  /** Select the whole rows or columns that the selection is in. */
  selectWhole?(part: "rows" | "columns"): Promise<boolean>;
  /** How the selected cells look now, for the toolbar and menus. */
  look?(): CellLook;
  /** Told when that may have changed. */
  onLook?(listener: () => void): () => void;
  /** This person's own zoom, from 0.1 to 4. */
  setZoom?(ratio: number): Promise<boolean>;
  /** Only the display changes. These rows never enter a workbook, export or edit log. */
  filterCells?(sheetId: string): import("./data/filter-views").ViewGrid | undefined;
  filterView?(sheetId: string, hidden: ReadonlySet<number>): void;
  hasFilter?(): boolean;
  toggleFilter?(): Promise<boolean>;
  clearFilter?(): Promise<boolean>;
  findReplace?(): Promise<void>;
  /** Hold editing independently of access permissions while missing anchors load. */
  setCommentsLoading?(loading: boolean): void;
  /** Listed selectors replay only history after their recorded workbook ETag. */
  registerCommentAnchors?(
    anchors: Record<string, CellAnchor>,
    position?: "snapshot" | "current",
    revisions?: Record<string, string | undefined>,
  ): void;
  /** Mark the corner of each cell these comments are on, wherever rows and columns move it. */
  markComments?(ids: readonly string[]): void;
  /** Last saved workbook ETag, recorded on new comment annotations. */
  commentRevision?(): string | undefined;
  /** Acknowledge the exact saved snapshot, even if editing continued during its write. */
  setWorkbookRevision?(revision: string, snapshot: Snapshot): void;
  trackCommentDraft?(anchor: CellAnchor): DraftAnchor;
  selectedCell?(): CellAnchor | undefined;
  selectCell?(anchor: CellAnchor): void;
  onSelection?(listener: (anchor: CellAnchor | undefined) => void): () => void;
  onStructure?(listener: (edit: StructuralEdit) => void): () => void;

  /** App-owned chart metadata is retained beside the engine snapshot. */
  setCharts?(charts: import("./model/snapshot").JsonValue): void;
  /** The live workbook with its charts and comment anchors: read it at once, and never keep or change it. */
  peek?(): Snapshot;
  /** For drawing over the cells. */
  view?(): GridView;
  /** The lasting names of a sheet's rows and columns, which co-editors share. */
  axes?(sheetId: string): import("./collaboration/model").Axes | undefined;
  /** A sheet cell by cell as it shows now, for printing. It follows the live workbook. */
  shown?(sheetId: string): ShownSheet | undefined;
  /** Current rectangular selection, local to the active sheet. */
  selection?(): { sheetId: string; range: string };
  /** Includes background formula results, without scheduling another save. */
  onValuesChange?(listener: () => void): () => void;
  /** Replace the whole workbook (e.g. "reload theirs" after a conflict). Does not fire `onChange`. */
  load(snapshot: Snapshot, workbookRevision?: string): void;
  /** The current workbook as a JSON-safe snapshot (passes `serializeSnapshot`). */
  snapshot(): Snapshot;
  /** The workbook for a download: with the cells that one formula filled written out. */
  exportSnapshot?(): Snapshot;
  /**
   * Fires after every mutation (cell edit, format, sheet add/rename/move/delete…). `elsewhere`
   * means only another person's edits arrived, which they save themselves.
   */
  onChange(listener: (origin?: "here" | "elsewhere") => void): () => void;
  /**
   * CSV of one sheet (default: the active sheet), cached formula results as values. Pass
   * `download` for a file the user downloads (see `workbookToCsv`).
   */
  exportCsv(sheetId?: string, options?: { readonly download?: boolean }): string;
  activeSheet(): ActiveSheet;
  /**
   * Adds the cells of a comma, semicolon or tab separated file (see `readDelimited`), or
   * explicitly reports a loading/access lock so the caller can retry.
   */
  importCsv(
    csv: string,
    options: {
      mode: "new-sheet" | "replace-active";
      name?: string;
      delimiter?: "," | ";" | "\t" | undefined;
    },
  ): CsvImportResult;
  /**
   * Appends every sheet of a parsed workbook (e.g. `readXlsx` output) as new sheets with
   * unique names and activates the first. Like CSV import, it has no native undo step.
   * Formulas that refer to a renamed imported sheet or name are rewritten to its new name; the
   * file's names, rules, filters and charts come with it (`xlsx/combine.ts`). The
   * merged workbook must stay within the Excel import limits (`xlsx/common.ts` `LIMITS`),
   * so a downloaded copy can be imported again.
   */
  importSheets?(workbook: Snapshot):
    | {
        status: "imported";
        sheets: number;
        /** What there was no room for, in words for the person. */
        leftOut?: string[];
      }
    | Extract<CsvImportResult, { status: "blocked" }>
    | { status: "blocked"; reason: "too-many-sheets" | "too-many-cells" };
  setDark(dark: boolean): void;
  /**
   * Locks editing. `collaborationReadOnly` is the workbook's real access (default: `readOnly`);
   * pass it separately for a UI-only lock such as viewing version history.
   */
  setReadOnly(readOnly: boolean, collaborationReadOnly?: boolean): void;
  /** Whether the person is typing in a cell or the formula bar right now. */
  isEditing?(): boolean;
  /**
   * Put what is being typed into the workbook, and tell `onChange` listeners, before returning.
   * True when there was something typed.
   */
  commitEdit?(): boolean;
  /** Told when a cell starts or stops holding text that is not in the workbook yet. */
  onTyping?(listener: (typing: boolean) => void): () => void;
  /**
   * Show a workbook merged with someone else's save, keeping the sheet, selection and scroll
   * position. The cells already match the edit log. Does not fire `onChange`.
   */
  adopt?(snapshot: Snapshot, workbookRevision: string): void;
  dispose(): void;
}

export interface MountEngineOptions {
  readonly collaboration?: WorkbookCollaboration | undefined;
  readonly workbookRevision?: string;
  readonly commentsLoading?: boolean;
  readonly readOnly?: boolean;
  readonly snapshot: Snapshot;
  readonly dark: boolean;
  /** Narrow viewport (< 640 px): the engine leaves out what needs the room. */
  readonly compact: boolean;
  /** A link the user entered was refused: only web and email addresses are accepted. */
  readonly onLinkRefused?: () => void;
  /** Where what a screen reader should say goes. Left out, the grid says nothing. */
  readonly speech?: Speech;
}

export type MountEngine = (
  container: HTMLElement,
  options: MountEngineOptions,
) => Promise<SheetEngine>;
