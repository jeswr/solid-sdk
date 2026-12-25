// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
  CommandType,
  type ICellData,
  type ICommandService,
  type IStyleData,
  type IUndoRedoItem,
  type IUndoRedoService,
  type IWorkbookData,
  type IWorksheetData,
  Tools,
} from "@univerjs/core";
import * as Y from "yjs";
import type { Snapshot } from "../contract";
import { sanitizeCellLinks } from "../hyperlinks";
import { decodeCell, encodeCell, type StoredCell } from "./formulas";
import {
  type Axes,
  axes,
  axisIndex,
  cells,
  jsonCopy,
  LOCAL_ORIGIN,
  newAxisIds,
  reconcileAxis,
  SEED_ORIGIN,
  type SheetState,
  seedSheets,
  sheetStates,
  snapshotAxes,
  spliceAxis,
  styleValue,
} from "./model";

/** Most cells hold a few plain fields: settle those without writing either cell out as text. */
function plainlySame(grid: ICellData, log: ICellData, formula: boolean) {
  const differs = (key: string) =>
    !(formula && (key === "v" || key === "t")) &&
    (grid[key as keyof ICellData] ?? null) !== (log[key as keyof ICellData] ?? null);
  for (const key in log) if (differs(key)) return false;
  for (const key in grid) if (differs(key)) return false;
  return true;
}

/**
 * Grid and log cells match. A field cleared with null (a flattened link's `p`) is absent in
 * the grid, and a sanitised cell may list its top-level fields in another order. A formula's
 * result is this grid's own to work out: the log may hold an older one, or none.
 */
function sameCell(grid: ICellData | null | undefined, log: ICellData | null | undefined) {
  const formula = Boolean(log?.f || log?.si);
  if (grid && log && plainlySame(grid, log, formula)) return true;
  const present = (cell: ICellData | null | undefined) =>
    cell &&
    JSON.stringify(
      Object.entries(cell)
        .filter(([key, value]) => value !== null && !(formula && (key === "v" || key === "t")))
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return present(grid) === present(log);
}

const historyMutation = "sheets.mutation.collaborative-history";
// Cut/paste, drag-move and insert/delete-cells-with-shift emit move-range (Univer 1.2).
const MOVE_RANGE = "sheet.mutation.move-range";
// Number formats have mutations of their own, although each is stored in its cell's style.
const SET_FORMAT = "sheet.mutation.set.numfmt";
const REMOVE_FORMAT = "sheet.mutation.remove.numfmt";
const INSERT_SHEET = "sheet.mutation.insert-sheet";
const structure =
  /^sheet\.mutation\.(insert-row|insert-col|remove-rows|remove-col|move-rows|move-columns)$/;
// Univer 1.2 sort writes reorder-range; single/bulk replace writes set-range-values.
// Filter range/criteria/recalculation mutations only affect snapshot metadata and
// local visibility. Keep them out of Yjs and, especially, the stable-axis splice path.
const collaborative = (id: string) =>
  structure.test(id) ||
  id === "sheet.mutation.set-range-values" ||
  id === "sheet.mutation.reorder-range" ||
  id === SET_FORMAT ||
  id === REMOVE_FORMAT ||
  id === MOVE_RANGE;
type StackItem = Y.UndoManager["undoStack"][number];
type HistoryToken = { undo: StackItem | undefined; redo: StackItem | undefined };

interface Changed {
  styles: Set<string>;
  /** The keys of the changed cells, by sheet. */
  cells: Map<string, Set<string>>;
}

interface MutationParams {
  trigger?: string;
  unitId: string;
  subUnitId: string;
  range: { startRow: number; endRow: number; startColumn: number; endColumn: number };
  sourceRange: MutationParams["range"];
  targetRange: MutationParams["range"];
  cellValue: Record<string, Record<string, ICellData | null>>;
  /** The cells a number format is set on, by format. */
  values: Record<string, { ranges: MutationParams["range"][] }>;
  /** The cells a number format is removed from. */
  ranges: MutationParams["range"][];
  from?: { subUnitId: string; value: Record<string, Record<string, unknown>> };
  to?: { subUnitId: string; value: Record<string, Record<string, unknown>> };
}

interface InsertedSheet {
  sheet: { id: string };
}

/** Translate native mutations at stable row/column identities, once per user command. */
export class CollaborationBridge {
  private readonly undo: Y.UndoManager;
  private applying = false;
  /** The latest undo step before each command, and its length: grouped commands share one step. */
  private readonly previousHistory = new WeakMap<
    object,
    { item: IUndoRedoItem | undefined; length: number | undefined }
  >();
  private pending: (() => void)[] = [];
  /** The command that made the pending changes, which commits them when it ends. */
  private owner: string | undefined;
  private leftover: ReturnType<typeof setTimeout> | undefined;
  /** The rows and columns of each sheet when the grid last held it. */
  private positions = new Map<string, Axes>();
  /** The rows and columns of each copy of a sheet that an undo or redo step puts back. */
  private readonly copies = new WeakMap<object, Axes>();
  /** Sheets a step has put back as they were, which the log may have changed since. */
  private readonly returned = new Map<string, Axes | undefined>();
  private unitId: Snapshot[string] | undefined;
  /** The grid showed all of the log after the last reconcile; if not, the next compares it all. */
  private settled = false;
  /** Whether a sheet may have been added that the log has not seen. */
  private unchecked = true;
  private readonly cleanup: (() => void)[] = [];

  constructor(
    readonly doc: Y.Doc,
    private readonly commands: ICommandService,
    private readonly history: IUndoRedoService,
    /** The live workbook, not a copy: read it at once, and copy whatever is kept. */
    private readonly live: () => IWorkbookData,
    private readonly editable: () => boolean,
    initial: Snapshot,
    private readonly installStyles: (styles: Map<string, IStyleData>) => void,
    private readonly metadata: (phase: "before" | "after", positions: Map<string, Axes>) => void,
  ) {
    this.undo = new Y.UndoManager([sheetStates(doc)], {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      captureTimeout: 0,
    });
    const replay = commands.registerCommand({
      id: historyMutation,
      type: CommandType.MUTATION,
      handler: (_accessor, params: { direction: "undo" | "redo"; token: HistoryToken }) => {
        if (!this.editable()) return false;
        const { direction, token } = params;
        const key = direction === "undo" ? "undoStack" : "redoStack";
        const inverse = direction === "undo" ? "redo" : "undo";
        const target = token[direction];
        if (!target) return true;
        const stack = this.undo[key];
        const index = stack.indexOf(target);
        if (index < 0) return true;
        stack.splice(index, 1);
        // Yjs normally skips overwritten items and continues into older edits.
        // A native history entry must replay exactly its own command instead.
        this.undo[key] = [target];
        try {
          const applied = this.undo[direction]();
          token[inverse] = applied
            ? this.undo[inverse === "undo" ? "undoStack" : "redoStack"].at(-1)
            : undefined;
          token[direction] = undefined;
        } finally {
          this.undo[key] = stack;
        }
        return true;
      },
    });
    // Keep the native history's order and structural metadata checkpoints.
    // Replace only coordinate-based collaborative patches with stable-ID undo.
    this.cleanup.push(() => replay.dispose());
    const before = commands.beforeCommandExecuted((command, options) => {
      if (this.applying || options?.fromCollab || !this.editable()) return;
      if (command.type === CommandType.COMMAND)
        this.previousHistory.set(command, this.latestStep());
    });
    const after = commands.onCommandExecuted((command, options) => {
      if (this.applying || options?.fromCollab || !this.editable()) return;
      if (command.type === CommandType.MUTATION && !options?.fromFormula) {
        const params = command.params as MutationParams;
        const before = this.pending.length;
        if (params?.unitId === this.unitId) {
          if (command.id === INSERT_SHEET) this.returning(params as unknown as InsertedSheet);
          this.capture(command.id, params);
          this.unchecked ||= !collaborative(command.id);
        }
        if (this.pending.length > before) this.owner = params.trigger;
      }
      if (command.type === CommandType.COMMAND) {
        // A paste is one command of several mutations, and other commands (the formula bar's own)
        // end between them. Only the paste's end commits, or its undo would cover half of it.
        if (this.owner !== undefined && this.owner !== command.id) return this.later();
        const { item, length } = this.latestStep();
        const previous = this.previousHistory.get(command);
        const step = item !== previous?.item || length !== previous?.length ? item : undefined;
        this.commit(step);
        this.remember(step);
        // Before the next command, which would take the rows of the old copy for the log's.
        if (this.returned.size) this.reconcile();
      } else if (command.type === CommandType.MUTATION) {
        if ((command.params as MutationParams | undefined)?.trigger) return;
        if (this.owner === undefined) this.commit();
        else this.later();
      }
    });
    this.cleanup.push(
      () => before.dispose(),
      () => after.dispose(),
      () => clearTimeout(this.leftover),
    );
    const changed = (transaction: Y.Transaction) => {
      if (transaction.origin !== LOCAL_ORIGIN) this.reconcile(this.changedCells(transaction));
    };
    doc.on("afterTransaction", changed);
    this.cleanup.push(() => doc.off("afterTransaction", changed));
    this.reset(initial);
  }

  reset(snapshot: Snapshot) {
    this.unitId = snapshot.id;
    this.unchecked = true;
    this.undo.clear();
    this.positions.clear();
    this.returned.clear();
    for (const [id, state] of sheetStates(this.doc)) {
      this.positions.set(id, snapshotAxes(snapshot, id, state));
    }
    this.reconcile();
  }

  /** CSV import replaces one sheet in the existing editor and has no native undo. */
  importSheet(snapshot: Snapshot, id: string) {
    const workbook = snapshot as unknown as IWorkbookData;
    const sheet = workbook.sheets[id] as IWorksheetData;
    this.doc.transact(() => {
      seedSheets(this.doc, snapshot);
      const state = sheetStates(this.doc).get(id) as SheetState;
      const position = axes(state);
      for (const [key, length] of [
        ["rowIds", sheet.rowCount],
        ["colIds", sheet.columnCount],
      ] as const) {
        const array = state.get(key) as Y.Array<string>;
        const size = length as number;
        if (size > position[key].length)
          spliceAxis(array, position[key].length, 0, newAxisIds(size - position[key].length));
      }
      const positions = new Map([...sheetStates(this.doc)].map(([id, state]) => [id, axes(state)]));
      const next = positions.get(id) as Axes;
      const stored = cells(state);
      stored.clear();
      for (const [r, row] of Object.entries(
        sheet.cellData as NonNullable<IWorksheetData["cellData"]>,
      )) {
        for (const [c, cell] of Object.entries(row)) {
          stored.set(
            `${next.rowIds[Number(r)]}|${next.colIds[Number(c)]}`,
            encodeCell(jsonCopy(cell as ICellData), id, workbook, positions),
          );
        }
      }
    }, LOCAL_ORIGIN);
    this.undo.clear();
    this.positions.set(id, axes(sheetStates(this.doc).get(id) as SheetState));
  }

  private captureCell(snapshot: IWorkbookData, subUnitId: string, r: number, c: number) {
    const state = sheetStates(this.doc).get(subUnitId);
    // Added sheets are snapshot-managed; their initial cells are seeded at commit.
    if (!state) {
      this.unchecked = true;
      return;
    }
    const position = this.positions.get(subUnitId) as Axes;
    const sheet = snapshot.sheets[subUnitId];
    const rowId = position.rowIds[r];
    const colId = position.colIds[c];
    if (rowId === undefined || colId === undefined) return;
    const key = `${rowId}|${colId}`;
    const cell = sheet?.cellData?.[r]?.[c];
    const value = cell
      ? encodeCell(jsonCopy(cell), subUnitId, snapshot, this.positions)
      : undefined;
    const style = typeof value?.s === "string" ? snapshot.styles[value.s] : undefined;
    this.pending.push(() => {
      const comparable = (stored: StoredCell | undefined) => {
        if (!stored) return undefined;
        const cell = decodeCell(stored, snapshot, this.positions);
        if (cell.f) {
          delete cell.v;
          delete cell.t;
          delete cell.si;
        }
        cell.s = styleValue(snapshot.styles, cell.s);
        return cell;
      };
      // Structural formula interceptors can resend unchanged cells. Treat
      // shifted formula text, cached results and equivalent style IDs as the
      // same value, or a peer's insertion would overwrite the sort's undo.
      if (Tools.diffValue(comparable(cells(state).get(key)), comparable(value))) return;
      if (style && typeof value?.s === "string")
        this.doc.getMap<IStyleData>("styles").set(value.s, jsonCopy(style));
      if (value) cells(state).set(key, value);
      else cells(state).delete(key);
    });
  }

  private capture(id: string, params: MutationParams) {
    if (!collaborative(id)) return;
    if (id === MOVE_RANGE) {
      // Both matrices list every coordinate the move wrote or cleared, possibly on two sheets.
      const snapshot = this.live();
      for (const side of [params.from, params.to] as NonNullable<MutationParams["from"]>[]) {
        for (const [r, row] of Object.entries(side.value))
          for (const c of Object.keys(row))
            this.captureCell(snapshot, side.subUnitId, Number(r), Number(c));
      }
      return;
    }
    const state = sheetStates(this.doc).get(params.subUnitId);
    const position = this.positions.get(params.subUnitId) as Axes;
    if (!state) {
      this.unchecked = true;
      return;
    }
    if (id === SET_FORMAT || id === REMOVE_FORMAT) {
      const snapshot = this.live();
      const ranges =
        id === SET_FORMAT
          ? Object.values(params.values).flatMap((value) => value.ranges)
          : params.ranges;
      for (const { startRow, endRow, startColumn, endColumn } of ranges)
        for (let r = startRow; r <= endRow; r++)
          for (let c = startColumn; c <= endColumn; c++)
            this.captureCell(snapshot, params.subUnitId, r, c);
      return;
    }
    if (id === "sheet.mutation.set-range-values" || id === "sheet.mutation.reorder-range") {
      const snapshot = this.live();
      const captureCell = (r: number, c: number) =>
        this.captureCell(snapshot, params.subUnitId, r, c);
      if (id === "sheet.mutation.reorder-range") {
        // Sorting moves content between existing row IDs, not the IDs themselves.
        // Capture the complete rectangle after reordering, including emptied cells;
        // commit() groups this and formula adjustments into one stable-ID undo item.
        const { startRow, endRow, startColumn, endColumn } = params.range;
        for (let r = startRow; r <= endRow; r++)
          for (let c = startColumn; c <= endColumn; c++) captureCell(r, c);
        return;
      }
      for (const [r, row] of Object.entries(params.cellValue ?? {})) {
        for (const c of Object.keys(row)) captureCell(Number(r), Number(c));
      }
      return;
    }
    const row = id.endsWith("row") || id.endsWith("rows");
    const key = row ? "rowIds" : "colIds";
    const start = row ? "startRow" : "startColumn";
    const end = row ? "endRow" : "endColumn";
    const array = state.get(key) as Y.Array<string>;
    const ids = [...position[key]];
    position[key] = ids;
    if (id.includes(".move-")) {
      const from = params.sourceRange[start];
      const count = params.sourceRange[end] - from + 1;
      const target = params.targetRange[start];
      const destination = target > from ? target - count : target;
      const moved = ids.splice(from, count);
      ids.splice(destination, 0, ...moved);
      this.pending.push(() => {
        spliceAxis(array, from, count, []);
        spliceAxis(array, destination, 0, moved);
      });
    } else {
      const index = params.range[start];
      const count = params.range[end] - index + 1;
      const insert = id.includes("insert") ? newAxisIds(count) : [];
      const remove = insert.length ? 0 : count;
      ids.splice(index, remove, ...insert);
      this.pending.push(() => spliceAxis(array, index, remove, insert));
    }
  }

  private latestStep() {
    const item = this.history.pitchTopUndoElement() || undefined;
    return { item, length: item?.undoMutations.length };
  }

  /** Undoing a deletion, or redoing an addition, puts back the sheet as it was at that command. */
  private remember(item?: IUndoRedoItem) {
    for (const { id, params } of item ? [...item.undoMutations, ...item.redoMutations] : []) {
      if (id !== INSERT_SHEET) continue;
      const { sheet } = params as InsertedSheet;
      const position = this.positions.get(sheet.id);
      if (position && !this.copies.has(sheet)) this.copies.set(sheet, { ...position });
    }
  }

  private returning({ sheet }: InsertedSheet) {
    if (sheetStates(this.doc).has(sheet.id)) this.returned.set(sheet.id, this.copies.get(sheet));
  }

  /** Commit all the same if the command that made the changes failed and never says it ended. */
  private later() {
    clearTimeout(this.leftover);
    this.leftover = setTimeout(() => this.commit(), 0);
  }

  private commit(item?: IUndoRedoItem | null) {
    const pending = this.pending;
    this.pending = [];
    this.owner = undefined;
    clearTimeout(this.leftover);
    const added =
      this.unchecked && this.live().sheetOrder.some((id) => !sheetStates(this.doc).has(id));
    this.unchecked = false;
    if (!pending.length && !added) return;
    const previousUndo = this.undo.undoStack.at(-1);
    // Local edits go to Y before any seed: the seed's transaction reconciles the grid with
    // Y, and before them Y still holds cells this command cleared, such as a cross-sheet
    // move's source cell, which it would write back into the grid (sst-8s31). Pending
    // operations only touch already-seeded sheets, so they never need the seed first.
    if (pending.length)
      this.doc.transact(() => {
        for (const operation of pending) operation();
      }, LOCAL_ORIGIN);
    const latestUndo = this.undo.undoStack.at(-1);
    if (added)
      this.doc.transact(
        () => seedSheets(this.doc, this.live() as unknown as Snapshot),
        SEED_ORIGIN,
      );
    if (pending.length) {
      if (item && item.unitID === this.unitId) {
        const token: HistoryToken = {
          undo: latestUndo !== previousUndo ? latestUndo : undefined,
          redo: undefined,
        };
        for (const direction of ["undo", "redo"] as const) {
          const key = direction === "undo" ? "undoMutations" : "redoMutations";
          let replaced = false;
          item[key] = item[key].flatMap((mutation) => {
            if (!collaborative(mutation.id)) return [mutation];
            if (replaced) return [];
            replaced = true;
            return [{ id: historyMutation, params: { direction, token } }];
          });
        }
      }
    }
    const { sheets } = this.live();
    for (const [id, state] of sheetStates(this.doc))
      if (Object.hasOwn(sheets, id)) this.positions.set(id, axes(state));
  }

  private execute(id: string, params: object) {
    if (!this.commands.syncExecuteCommand(id, params, { fromCollab: true }))
      throw new Error(`Couldn't apply spreadsheet update: ${id}`);
  }

  /**
   * The cells and styles another editor's update or an undo changed, or undefined when rows,
   * columns or sheets did, which can move any cell and rewrite any formula.
   */
  private changedCells(transaction: Y.Transaction): Changed | undefined {
    const styles = this.doc.getMap<IStyleData>("styles");
    const owners = new Map([...sheetStates(this.doc)].map(([id, state]) => [cells(state), id]));
    const changed: Changed = { styles: new Set(), cells: new Map() };
    for (const [type, keys] of transaction.changed as unknown as Map<unknown, Set<string>>) {
      const owner = owners.get(type as ReturnType<typeof cells>);
      if (type === styles) changed.styles = keys;
      else if (owner !== undefined) changed.cells.set(owner, keys);
      else return undefined;
    }
    return changed;
  }

  private changedStyles(ids: Iterable<string>) {
    const styles = this.doc.getMap<IStyleData>("styles");
    const found = new Map<string, IStyleData>();
    for (const id of ids) {
      const style = styles.get(id);
      if (style) found.set(id, style);
    }
    this.installStyles(found);
  }

  /** Bring a sheet's grid to the log's rows and columns. */
  private reconcileAxes(id: string, previous: Axes, next: Axes) {
    const { id: unitId } = this.live();
    for (const axis of ["rowIds", "colIds"] as const) {
      const row = axis === "rowIds";
      reconcileAxis(previous[axis], next[axis], (edit) => {
        const range = {
          startRow: row ? edit.index : 0,
          endRow: row ? edit.index + edit.count - 1 : previous.rowIds.length - 1,
          startColumn: row ? 0 : edit.index,
          endColumn: row ? previous.colIds.length - 1 : edit.index + edit.count - 1,
        };
        const kind = edit.kind === "delete" ? "remove" : edit.kind;
        const suffix = row ? (kind === "remove" ? "rows" : "row") : "col";
        const params = { unitId, subUnitId: id, range };
        if (edit.kind === "move") {
          const destination = edit.destination as number;
          this.execute(`sheet.mutation.move-${row ? "rows" : "columns"}`, {
            ...params,
            sourceRange: range,
            targetRange: {
              ...range,
              ...(row
                ? { startRow: destination, endRow: destination + edit.count - 1 }
                : { startColumn: destination, endColumn: destination + edit.count - 1 }),
            },
          });
        } else this.execute(`sheet.mutation.${kind}-${suffix}`, params);
      });
      previous[axis] = next[axis];
    }
    this.positions.set(id, next);
  }

  /** Write the log's cells into the grid: all of a sheet's, or the ones that changed. */
  private reconcileCells(id: string, merged: Map<string, Axes>, keys?: Iterable<string>) {
    const workbook = this.live();
    const { rowIds, colIds } = merged.get(id) as Axes;
    const rows = axisIndex(rowIds);
    const cols = axisIndex(colIds);
    const state = cells(sheetStates(this.doc).get(id) as SheetState);
    const before = (workbook.sheets[id] as IWorksheetData).cellData as NonNullable<
      IWorksheetData["cellData"]
    >;
    // Clear removed fields too: Univer's set-values mutation otherwise merges
    // old formulas/styles into the incoming complete cell JSON.
    const cleared: MutationParams["cellValue"] = {};
    const values: MutationParams["cellValue"] = {};
    const compare = (row: number, col: number, stored: StoredCell | undefined) => {
      // The engine strips a peer's unsafe link on apply: compare with that grid cell,
      // or the cell is rewritten on every reconcile (pr540 M2).
      const cell = stored && sanitizeCellLinks(decodeCell(stored, workbook, merged));
      if (sameCell(before[row]?.[col], cell)) return;
      const clearedRow = cleared[row] ?? {};
      clearedRow[col] = null;
      cleared[row] = clearedRow;
      const valuesRow = values[row] ?? {};
      valuesRow[col] = cell ? jsonCopy(cell) : null;
      values[row] = valuesRow;
    };
    for (const key of keys ?? state.keys()) {
      const [r, c] = key.split("|");
      const row = rows.get(r as string);
      const col = cols.get(c as string);
      if (row !== undefined && col !== undefined) compare(row, col, state.get(key));
    }
    // What the grid holds and the log does not.
    if (!keys)
      for (const [r, row] of Object.entries(before))
        for (const c of Object.keys(row))
          if (!state.has(`${rowIds[Number(r)]}|${colIds[Number(c)]}`))
            compare(Number(r), Number(c), undefined);
    if (!Object.keys(values).length) return;
    const params = { unitId: workbook.id, subUnitId: id };
    this.execute("sheet.mutation.set-range-values", { ...params, cellValue: cleared });
    this.execute("sheet.mutation.set-range-values", {
      ...params,
      cellValue: values,
      isOverrideStyle: true,
    });
  }

  /**
   * Show what the log holds. With `changes`, only those cells: comparing a long sheet whole for
   * each of somebody else's key presses, or each undo, stopped the page for seconds.
   */
  private reconcile(changes?: Changed) {
    const changed = this.settled && !this.returned.size ? changes : undefined;
    if (changed && !changed.cells.size && !changed.styles.size) return;
    this.settled = false;
    this.applying = true;
    try {
      this.metadata("before", this.positions);
      const merged = new Map([...sheetStates(this.doc)].map(([id, state]) => [id, axes(state)]));
      this.changedStyles(changed ? changed.styles : this.doc.getMap("styles").keys());
      for (const [id, next] of merged) {
        // The sheet list remains snapshot-managed.
        if (!Object.hasOwn(this.live().sheets, id)) continue;
        if (!changed) {
          const shown = this.returned.get(id) ?? this.positions.get(id) ?? next;
          this.reconcileAxes(id, { ...shown }, next);
        }
        if (!changed || changed.cells.has(id))
          this.reconcileCells(id, merged, changed?.cells.get(id));
      }
      this.metadata("after", this.positions);
      this.settled = true;
      this.returned.clear();
    } finally {
      this.applying = false;
    }
  }

  dispose() {
    for (const cleanup of this.cleanup) cleanup();
    this.undo.destroy();
  }
}
