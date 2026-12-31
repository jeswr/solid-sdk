// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { ICellData, IRange, IWorkbookData, IWorksheetData } from "@univerjs/core";
import type { Snapshot } from "../contract";
import { type Axes, styleValue } from "./model";

/**
 * Two people save one workbook.json. Cells and row/column order merge through the edit log;
 * this merges the rest of the snapshot (sheets, sizes, merged cells, rules, charts, comment
 * places) three ways, so neither person is asked to choose between whole workbooks.
 */
export interface SnapshotMerge {
  /** The snapshot both sides last agreed on. */
  readonly base: Snapshot;
  /** This screen's snapshot. */
  readonly mine: Snapshot;
  /** What the pod holds now. */
  readonly theirs: Snapshot;
  /** Row and column identities a snapshot's coordinates stand for. */
  readonly axesOf: (snapshot: Snapshot, sheetId: string) => Axes | undefined;
  /**
   * Whether `mine` already holds every cell the log had when `theirs` was read. A closed
   * editor can't read the log any more, so its cells merge here as well.
   */
  readonly live: boolean;
}

export interface MergedSnapshot {
  readonly snapshot: Snapshot;
  /** Whether the result holds something of theirs that this screen does not show yet. */
  readonly adopted: boolean;
}

type Plain = Record<string, unknown>;
/** Base, mine and theirs. */
type AxesOf = [Axes | undefined, Axes | undefined, Axes | undefined];
const plain = (value: unknown): value is Plain =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The rows, columns or cells of a sheet, which are keyed by number. */
const numbered = (value: unknown) =>
  Object.entries(plain(value) ? value : {}).filter(([key]) => /^\d+$/.test(key));

/** A sparse grid treats a null cell as absent. In a resource or a setting
 * from another version, null can itself be the saved value. */
function canonical(value: unknown, keepNull = false): string {
  return (
    JSON.stringify(value, (_key, item) =>
      plain(item)
        ? Object.fromEntries(
            Object.keys(item)
              .filter((key) => keepNull || item[key] !== null)
              .sort()
              .map((key) => [key, item[key]]),
          )
        : item,
    ) ?? ""
  );
}
const same = (a: unknown, b: unknown) =>
  a === b || canonical(a ?? undefined) === canonical(b ?? undefined);
const sameField = (a: unknown, b: unknown) => a === b || canonical(a, true) === canonical(b, true);

/** The field that identifies the entries of a list such as rules or charts, if they have one. */
function identityKey(...lists: unknown[][]): string | undefined {
  return ["id", "uid", "cfId"].find((key) =>
    lists.every((list) => {
      const ids = list.map((entry) => (plain(entry) ? entry[key] : undefined));
      return ids.every((id) => typeof id === "string") && new Set(ids).size === ids.length;
    }),
  );
}

/** Each person's own view of a sheet, never pushed onto the other. */
const VIEW_FIELDS = new Set(["scrollTop", "scrollLeft", "zoomRatio", "selections"]);
/** Row heights the engine works out for itself. */
const MEASURED_FIELDS = new Set(["ah", "ia"]);
const FILTERS = "SHEET_FILTER_PLUGIN";

class Merge {
  adopted = false;
  /** Sheets taken whole from their side: their rows and columns are named as they saved them. */
  private readonly taken: string[] = [];
  private readonly styles: { mine: IWorkbookData["styles"]; theirs: IWorkbookData["styles"] };

  constructor(private readonly input: SnapshotMerge) {
    this.styles = {
      mine: (input.mine as unknown as IWorkbookData).styles ?? {},
      theirs: (input.theirs as unknown as IWorkbookData).styles ?? {},
    };
  }

  private adopt<T>(value: T): T {
    this.adopted = true;
    return value;
  }

  /** Whoever changed a value wins; when both did, this screen's value stays. */
  private three(base: unknown, mine: unknown, theirs: unknown): unknown {
    if (sameField(mine, theirs) || sameField(theirs, base)) return mine;
    if (sameField(mine, base)) return this.adopt(theirs);
    if (plain(mine) && plain(theirs)) return this.fields(plain(base) ? base : {}, mine, theirs);
    if (Array.isArray(mine) && Array.isArray(theirs)) {
      const before = Array.isArray(base) ? base : [];
      const key = identityKey(before, mine, theirs);
      if (key) return this.entries(key, before, mine, theirs);
    }
    return mine;
  }

  private fields(base: Plain, mine: Plain, theirs: Plain): Plain {
    const result: Plain = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const value = this.three(base[key], mine[key], theirs[key]);
      if (value !== undefined) result[key] = value;
    }
    return result;
  }

  private entries(key: string, base: unknown[], mine: unknown[], theirs: unknown[]): unknown[] {
    const index = (list: unknown[]) =>
      new Map(list.map((entry) => [(entry as Plain)[key] as string, entry]));
    const [before, ours, others] = [index(base), index(mine), index(theirs)];
    return this.order([...before.keys()], [...ours.keys()], [...others.keys()]).flatMap((id) => {
      const value = this.three(before.get(id), ours.get(id), others.get(id));
      return value === undefined ? [] : [value];
    });
  }

  /** This screen's order, with their additions beside the neighbour they were placed after. */
  private order(base: string[], mine: string[], theirs: string[]): string[] {
    // Unmoved here: follow their order.
    const settled = same(
      mine.filter((id) => theirs.includes(id) && base.includes(id)),
      base.filter((id) => mine.includes(id) && theirs.includes(id)),
    );
    const result = settled ? [...theirs] : [...mine];
    const rest = settled ? mine : theirs;
    rest.forEach((id, index) => {
      if (result.includes(id)) return;
      const before = rest.slice(0, index).findLast((other) => result.includes(other));
      result.splice(before === undefined ? 0 : result.indexOf(before) + 1, 0, id);
    });
    return result;
  }

  /** Resources are named JSON strings: rules, validation, links, tables, defined names. */
  private resources(base: unknown, mine: unknown, theirs: unknown): unknown {
    const index = (list: unknown) =>
      new Map(
        (Array.isArray(list) ? list : [])
          .filter(plain)
          .map(({ name, data, ...extra }) => [String(name), { data, extra }]),
      );
    const [before, ours, others] = [index(base), index(mine), index(theirs)];
    if (!ours.size && !others.size) return mine ?? theirs;
    const parse = (data: unknown) => {
      if (typeof data !== "string" || !data) return data;
      try {
        return JSON.parse(data) as unknown;
      } catch {
        return data;
      }
    };
    return [...new Set([...ours.keys(), ...others.keys()])].flatMap((name) => {
      const seen = this.adopted;
      const old = before.get(name);
      const local = ours.get(name);
      const remote = others.get(name);
      const value = this.three(parse(old?.data), parse(local?.data), parse(remote?.data));
      const extra = this.three(old?.extra, local?.extra, remote?.extra) as Plain;
      // Each person chooses their own hidden rows: theirs are kept in the file, not shown here.
      if (name === FILTERS) this.adopted = seen;
      if (value === undefined) return [];
      // A scalar always comes from one side intact. Only a new object or
      // list needs encoding. Preserve the original spelling of anything else.
      const untouched = [local, remote].find((entry) => sameField(value, parse(entry?.data)))?.data;
      return [{ ...extra, name, data: untouched ?? JSON.stringify(value) }];
    });
  }

  /** Row or column settings, matched by the row or column they belong to. */
  private axis(ids: (string[] | undefined)[], data: [unknown, unknown, unknown]): unknown {
    const [base, mine, theirs] = data.map((rows, side) => {
      const names = ids[side];
      return Object.fromEntries(
        numbered(rows).flatMap(([index, value]) => {
          const id = names ? names[Number(index)] : index;
          return id === undefined ? [] : [[id, value]];
        }),
      );
    }) as [Plain, Plain, Plain];
    const place = ids[1] && new Map(ids[1].map((id, index) => [id, index]));
    const result: Plain = {};
    for (const id of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const index = place ? place.get(id) : id;
      if (index === undefined) continue;
      const fields = [base[id], mine[id], theirs[id]].map((value) => (plain(value) ? value : {}));
      const [before, ours, others] = fields as [Plain, Plain, Plain];
      const value: Plain = {};
      for (const key of new Set([...Object.keys(ours), ...Object.keys(others)])) {
        const merged = MEASURED_FIELDS.has(key)
          ? (ours[key] ?? others[key])
          : this.three(before[key], ours[key], others[key]);
        if (merged !== undefined) value[key] = merged;
      }
      if (Object.keys(value).length) result[index] = value;
    }
    return result;
  }

  private merges(axes: AxesOf, data: [unknown, unknown, unknown]): unknown {
    const corners = ({ startRow, endRow, startColumn, endColumn }: IRange, at?: Axes) =>
      at
        ? [
            at.rowIds[startRow],
            at.rowIds[endRow],
            at.colIds[startColumn],
            at.colIds[endColumn],
          ].join("|")
        : [startRow, endRow, startColumn, endColumn].join("|");
    const [base, mine, theirs] = data.map(
      (ranges, side) =>
        new Map(
          (Array.isArray(ranges) ? (ranges as IRange[]) : []).map((range) => [
            corners(range, axes[side]),
            range,
          ]),
        ),
    ) as [Map<string, IRange>, Map<string, IRange>, Map<string, IRange>];
    const result: IRange[] = [];
    for (const [key, range] of mine) {
      if (theirs.has(key) || !base.has(key)) result.push(range);
      else this.adopt(range); // They unmerged it.
    }
    for (const [key, range] of theirs) {
      if (mine.has(key) || base.has(key)) continue;
      let placed = range;
      if (axes[1] && axes[2]) {
        const [top, bottom, left, right] = key.split("|") as [string, string, string, string];
        const { rowIds, colIds } = axes[1];
        placed = {
          ...range,
          startRow: rowIds.indexOf(top),
          endRow: rowIds.indexOf(bottom),
          startColumn: colIds.indexOf(left),
          endColumn: colIds.indexOf(right),
        };
        if (placed.startRow < 0 || placed.startColumn < 0) continue;
        if (placed.endRow < placed.startRow || placed.endColumn < placed.startColumn) continue;
      }
      // Overlapping merged ranges can't be drawn: this screen's stays.
      const overlaps = result.some(
        (other) =>
          other.startRow <= placed.endRow &&
          placed.startRow <= other.endRow &&
          other.startColumn <= placed.endColumn &&
          placed.startColumn <= other.endColumn,
      );
      if (!overlaps) result.push(this.adopt(placed));
    }
    return result;
  }

  /** A closed editor's cells, merged by the row and column each belongs to. */
  private cells(axes: AxesOf, data: [unknown, unknown, unknown]): unknown {
    const [base, mine, theirs] = data.map((rows, side) => {
      const at = axes[side];
      const cells = new Map<string, unknown>();
      for (const [r, row] of numbered(rows))
        for (const [c, cell] of numbered(row))
          cells.set(at ? `${at.rowIds[Number(r)]}|${at.colIds[Number(c)]}` : `${r}|${c}`, cell);
      return cells;
    }) as [Map<string, unknown>, Map<string, unknown>, Map<string, unknown>];
    const rows = axes[1] && new Map(axes[1].rowIds.map((id, index) => [id, index]));
    const cols = axes[1] && new Map(axes[1].colIds.map((id, index) => [id, index]));
    const result: Record<string, Plain> = {};
    for (const key of new Set([...mine.keys(), ...theirs.keys()])) {
      const [before, ours, others] = [base.get(key), mine.get(key), theirs.get(key)];
      const cell = same(ours, before) ? others : ours;
      const [rowId, colId] = key.split("|") as [string, string];
      const row = rows ? rows.get(rowId) : rowId;
      const col = cols ? cols.get(colId) : colId;
      if (cell === undefined || row === undefined || col === undefined) continue;
      result[row] ??= {};
      result[row][col] = cell;
    }
    return result;
  }

  private sheet(id: string, base: Plain, mine: Plain, theirs: Plain): Plain {
    const { input } = this;
    const at = (snapshot: Snapshot) => input.axesOf(snapshot, id);
    // Without all three identities, coordinates are the only common ground.
    const known: AxesOf = [at(input.base), at(input.mine), at(input.theirs)];
    const axes: AxesOf = known.every(Boolean) ? known : [undefined, undefined, undefined];
    const result: Plain = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const data: [unknown, unknown, unknown] = [base[key], mine[key], theirs[key]];
      if (key === "cellData") result[key] = input.live ? mine[key] : this.cells(axes, data);
      else if (key === "rowCount" || key === "columnCount" || VIEW_FIELDS.has(key))
        result[key] = mine[key] ?? theirs[key];
      else if (key === "rowData")
        result[key] = this.axis([axes[0]?.rowIds, axes[1]?.rowIds, axes[2]?.rowIds], data);
      else if (key === "columnData")
        result[key] = this.axis([axes[0]?.colIds, axes[1]?.colIds, axes[2]?.colIds], data);
      else if (key === "mergeData") result[key] = this.merges(axes, data);
      else {
        const value = this.three(...data);
        if (value !== undefined) result[key] = value;
      }
    }
    return result;
  }

  private comparableCell(cell: ICellData | null | undefined, styles: IWorkbookData["styles"]) {
    if (!cell) return undefined;
    const value: Plain = { ...cell, s: styleValue(styles, cell.s) };
    // Every client computes a formula's result for itself.
    if (cell.f) for (const key of ["v", "t", "si"]) delete value[key];
    return value;
  }

  /** Whether someone removed a sheet that the other person had not touched since. */
  private untouched(base: Plain, now: Plain) {
    const settled = (sheet: Plain) => {
      const { rowData: _rows, ...rest } = sheet;
      for (const key of VIEW_FIELDS) delete rest[key];
      return rest;
    };
    return same(settled(base), settled(now));
  }

  /**
   * Whether their file holds a cell that never went through the edit log (written by another
   * program). The log would undo it, so the person has to choose.
   */
  bypassesLog(): boolean {
    const [base, mine, theirs] = [this.input.base, this.input.mine, this.input.theirs].map(
      (snapshot) => snapshot as unknown as IWorkbookData,
    ) as [IWorkbookData, IWorkbookData, IWorkbookData];
    return Object.entries(theirs.sheets).some(([id, sheet]) => {
      const before = base.sheets[id]?.cellData;
      const ours = mine.sheets[id]?.cellData;
      if (!before || !ours) return false;
      const cells = (sheet.cellData ?? {}) as NonNullable<IWorksheetData["cellData"]>;
      return [...new Set([...Object.keys(before), ...Object.keys(cells)])].some((r) => {
        const row = Number(r);
        const [old, current] = [before[row] ?? {}, cells[row] ?? {}];
        return [...new Set([...Object.keys(old), ...Object.keys(current)])].some((c) => {
          const col = Number(c);
          const changed = this.comparableCell(current[col], this.styles.theirs);
          const was = this.comparableCell(old[col], base.styles ?? {});
          return (
            !same(changed, was) &&
            !same(changed, this.comparableCell(ours[row]?.[col], this.styles.mine))
          );
        });
      });
    });
  }

  run(): MergedSnapshot {
    const { base, mine, theirs } = this.input as unknown as Record<
      "base" | "mine" | "theirs",
      Plain
    >;
    const sheets = (snapshot: Plain) => (plain(snapshot.sheets) ? snapshot.sheets : {});
    const [before, ours, others] = [sheets(base), sheets(mine), sheets(theirs)];
    const merged: Plain = {};
    for (const id of new Set([...Object.keys(ours), ...Object.keys(others)])) {
      const [was, own, other] = [before[id], ours[id], others[id]].map((sheet) =>
        plain(sheet) ? sheet : undefined,
      );
      if (own && other) merged[id] = this.sheet(id, was ?? {}, own, other);
      // Removed there, or added here; a sheet that changed after its removal is kept.
      else if (own) {
        if (was && this.untouched(was, own)) this.adopted = true;
        else merged[id] = own;
      } else if (other && !(was && this.untouched(was, other))) {
        merged[id] = this.adopt(other);
        this.taken.push(id);
      }
    }
    const names = (snapshot: Plain) =>
      Array.isArray(snapshot.sheetOrder) ? (snapshot.sheetOrder as string[]) : [];
    const sheetOrder = this.order(names(base), names(mine), names(theirs)).filter(
      (id) => merged[id],
    );
    if (!same(sheetOrder, names(mine))) this.adopted = true;
    const result: Plain = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      if (key === "sheets") result[key] = merged;
      else if (key === "sheetOrder") result[key] = sheetOrder;
      else if (key === "styles") result[key] = { ...this.styles.theirs, ...this.styles.mine };
      else if (key === "resources") result[key] = this.resources(base[key], mine[key], theirs[key]);
      // The index names the workbook; the rest describes this screen's copy of the log.
      else if (["id", "name", "appVersion", "locale", "collaboration"].includes(key))
        result[key] = mine[key] ?? theirs[key];
      else {
        const value = this.three(base[key], mine[key], theirs[key]);
        if (value !== undefined) result[key] = value;
      }
    }
    const named = (snapshot: Plain) =>
      plain(snapshot.collaboration) && plain(snapshot.collaboration.sheets)
        ? snapshot.collaboration.sheets
        : undefined;
    const [kept, theirNames] = [named(result), named(theirs)];
    if (kept && theirNames)
      result.collaboration = {
        ...(result.collaboration as Plain),
        sheets: {
          ...kept,
          ...Object.fromEntries(
            this.taken.flatMap((id) => (theirNames[id] ? [[id, theirNames[id]]] : [])),
          ),
        },
      };
    return { snapshot: JSON.parse(JSON.stringify(result)) as Snapshot, adopted: this.adopted };
  }
}

/** Undefined when the two can't be merged without losing something. */
export function mergeSnapshots(
  input: SnapshotMerge,
  /** Whether their snapshot records no more of the log than the common base did. */
  logUnchanged: boolean,
): MergedSnapshot | undefined {
  if (input.mine.id !== input.theirs.id || input.base.id !== input.mine.id) return undefined;
  const merge = new Merge(input);
  if (input.live && logUnchanged && merge.bypassesLog()) return undefined;
  return merge.run();
}
