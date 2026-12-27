// AUTHORED-BY GPT-6.3 Astra
import { z } from "zod";
import { indexToColumn, parseA1 } from "../refs/notation";

/** Only this person's grid asks about these rows. No filter resource or mutation is made. */
export interface ViewGrid {
  rows: number;
  columns: number;
  /** Visibility without the personal view, including manually hidden rows. */
  visible?(row: number): boolean;
  cell(row: number, column: number): string | number;
}
export const CONDITIONS = {
  is: "Is equal to",
  isNot: "Is not equal to",
  contains: "Contains",
  excludes: "Does not contain",
  greater: "Is greater than",
  less: "Is less than",
  empty: "Is empty",
  filled: "Is not empty",
} as const;
export const MAX_RULES = 8;
const saved = z.strictObject({
  name: z.string().trim().min(1).max(80),
  range: z.string().trim().min(1).max(60),
  header: z.boolean(),
  rules: z
    .array(
      z.strictObject({
        column: z.number().int().nonnegative(),
        test: z.enum(Object.keys(CONDITIONS) as [keyof typeof CONDITIONS]),
        value: z.string().max(256),
      }),
    )
    .min(1)
    .max(MAX_RULES),
});
export type FilterView = z.infer<typeof saved>;
export type ViewRule = FilterView["rules"][number];
export function needsValue(test: ViewRule["test"]) {
  return test !== "empty" && test !== "filled";
}

/** The first row of an area can be a heading. All row and column numbers here start at zero. */
export function viewArea(grid: ViewGrid, { range, header }: FilterView) {
  const error = "Enter a range on this sheet, such as A1:C20.";
  let area: ReturnType<typeof parseA1>;
  try {
    area = parseA1(range.trim());
  } catch {
    return { error };
  }
  const { rows, columns } = area;
  if (
    area.sheet !== undefined ||
    !rows ||
    !columns ||
    rows.reversed ||
    columns.reversed ||
    rows.end.index > grid.rows ||
    columns.end.index > grid.columns
  )
    return { error };
  const first = rows.start.index - 1 + Number(header);
  const last = rows.end.index - 1;
  if (last < first) return { error: "Include at least one row below the headings." };
  const width = columns.end.index - columns.start.index + 1;
  if (width > 512 || last - first >= 200_000)
    return { error: "Choose up to 512 columns and 200,000 rows." };
  const left = columns.start.index - 1;
  return {
    first,
    last,
    columns: Array.from({ length: width }, (_, i) => {
      const index = left + i;
      const letter = indexToColumn(index + 1);
      const heading = header
        ? String(grid.cell(first - 1, index))
            .trim()
            .slice(0, 80)
        : "";
      return { index, label: heading ? `${heading} (${letter})` : `Column ${letter}` };
    }),
  };
}

const clean = (value: string | number) => String(value).trim().toLowerCase();
const numeric = (text: string) =>
  /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : Number.NaN;
function condition({ test, value, column }: ViewRule, grid: ViewGrid) {
  const wanted = clean(value);
  if (!wanted && needsValue(test)) return "Enter a value or choose an empty cell condition.";
  const limit = numeric(wanted);
  if ((test === "greater" || test === "less") && !Number.isFinite(limit))
    return "Enter a number to compare.";
  return (row: number) => {
    const cell = clean(grid.cell(row, column));
    switch (test) {
      case "is":
        return cell === wanted;
      case "isNot":
        return cell !== wanted;
      case "contains":
        return cell.includes(wanted);
      case "excludes":
        return !cell.includes(wanted);
      case "empty":
        return !cell;
      case "filled":
        return !!cell;
      case "greater":
      case "less": {
        const number = numeric(cell);
        return Number.isFinite(number) && (test === "greater" ? number > limit : number < limit);
      }
    }
  };
}

export function matchRows(grid: ViewGrid, view: FilterView) {
  const area = viewArea(grid, view);
  if (area.error !== undefined) return { error: area.error };
  const checks: ((row: number) => boolean)[] = [];
  for (const [at, rule] of view.rules.entries()) {
    if (!area.columns.some(({ index }) => index === rule.column))
      return { error: "Choose a column in the range.", at, field: "column" };
    const check = condition(rule, grid);
    if (typeof check === "string") return { error: check, at, field: "value" };
    checks.push(check);
  }
  const hidden = new Set<number>();
  const visible = (row: number) => grid.visible?.(row) ?? true;
  let shown = 0;
  let target = view.header && visible(area.first - 1) ? area.first - 1 : undefined;
  for (let row = area.first; row <= area.last; row++) {
    if (!checks.every((check) => check(row))) hidden.add(row);
    else if (visible(row)) {
      target ??= row;
      shown++;
    }
  }
  // A selection can never be left on a hidden row. Prefer the heading, then
  // a visible match, then a visible row just outside the range.
  for (let row = area.last + 1; target === undefined && row < grid.rows; row++)
    if (visible(row)) target = row;
  for (let row = area.first - 1; target === undefined && row >= 0; row--)
    if (visible(row)) target = row;
  if (target === undefined)
    return { error: "This view would hide every row. Change the range or conditions." };
  return { hidden, shown, target, total: area.last - area.first + 1 };
}

export interface ViewScope {
  account: string;
  book: string;
  instance?: string;
  sheet: string;
}
export interface SavedView {
  id: string;
  view: FilterView;
  original: string;
}
const fields = ({ account, book, instance, sheet }: ViewScope) => [
  account,
  book,
  instance ?? "",
  sheet,
];
const VIEW_KEY = "suite.sheets.view.v1:";
const prefix = (scope: ViewScope) => `${VIEW_KEY + JSON.stringify(fields(scope)).slice(0, -1)},`;

/** An immutable key per named view, so two tabs creating views never replace one another. */
export function viewList(scope: ViewScope) {
  const start = prefix(scope);
  const list: SavedView[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const id = localStorage.key(i);
    if (!id?.startsWith(start)) continue;
    const original = localStorage.getItem(id);
    if (!original || original.length > 20000) continue;
    try {
      const result = saved.safeParse(JSON.parse(original));
      if (result.success) list.push({ id, view: result.data, original });
    } catch {
      // A single unreadable entry must not hide the others.
    }
  }
  return list.sort((a, b) => a.view.name.localeCompare(b.view.name));
}
export function saveView(scope: ViewScope, view: FilterView) {
  if (!scope.account) throw new Error("Choose an account first.");
  const id = VIEW_KEY + JSON.stringify([...fields(scope), crypto.randomUUID()]);
  const original = JSON.stringify(saved.parse(view));
  localStorage.setItem(id, original);
  return { id, view, original };
}
export function deleteView(scope: ViewScope, stored: SavedView) {
  if (!stored.id.startsWith(prefix(scope)) || localStorage.getItem(stored.id) !== stored.original)
    throw new Error("The view has changed.");
  localStorage.removeItem(stored.id);
}
