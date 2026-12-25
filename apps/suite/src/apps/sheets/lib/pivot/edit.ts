// AUTHORED-BY Claude Opus 5.6
// Changes to a pivot table's settings, as the panel makes them.

import type { PivotSource } from "./model";
import {
  BY_NAME,
  type PivotField,
  type PivotFilter,
  type PivotOrder,
  type PivotSettings,
  type PivotValue,
  summaryLabel,
} from "./model";
import { type ColumnProfile, suggestPivot } from "./suggest";

export const columnName = (columns: readonly ColumnProfile[], index: number) => {
  const column = columns.find((each) => each.index === index);
  return column?.heading || `Column ${column?.letter ?? "?"}`;
};

/** Why there is no table to make of these; undefined when there is. */
export function pivotProblem({ rows, columns, values }: PivotSettings): string | undefined {
  if (!rows.length && !columns.length) return "Add a field to the rows or the columns.";
  return values.length ? undefined : "Add a value to work out.";
}

/** A value for a column just added: amounts are added up, and anything else is counted. */
export const valueFor = (columns: readonly ColumnProfile[], column: number): PivotValue => ({
  column,
  summary: columns.find(({ index }) => index === column)?.kind === "number" ? "sum" : "count",
});
/** Dates are put together by month, or there would be a row for each day. */
export const fieldFor = (columns: readonly ColumnProfile[], column: number): PivotField =>
  columns.find(({ index }) => index === column)?.kind === "date"
    ? { column, group: "month" }
    : { column };

/** Orders by a value that is there no longer go back to names. */
const settled = (settings: PivotSettings): PivotSettings => {
  const order = (each: PivotOrder) =>
    each.by !== "label" && each.by >= settings.values.length ? BY_NAME : each;
  return {
    ...settings,
    totals: settings.totals === "all" && settings.rows.length < 2 ? "grand" : settings.totals,
    rowOrder: order(settings.rowOrder),
    columnOrder: order(settings.columnOrder),
  };
};
type Part = "rows" | "columns" | "values";
export function withPart<K extends Part>(
  settings: PivotSettings,
  part: K,
  list: PivotSettings[K],
): PivotSettings {
  const next = { ...settings, [part]: list };
  if (part !== "values") return settled(next);
  // An order follows its value when another one goes.
  const kept = list as PivotValue[];
  const follow = (order: PivotOrder): PivotOrder => {
    if (order.by === "label") return order;
    const by = kept.indexOf(settings.values[order.by] as PivotValue);
    if (by >= 0) return { ...order, by };
    return kept.length < settings.values.length ? BY_NAME : order;
  };
  return settled({
    ...next,
    rowOrder: follow(settings.rowOrder),
    columnOrder: follow(settings.columnOrder),
  });
}

/** The same table made of another range, or a new idea where nothing of it is left. */
export function withSource(
  settings: PivotSettings | undefined,
  source: PivotSource,
  header: boolean,
  columns: readonly ColumnProfile[],
): PivotSettings {
  const there = ({ column }: { column: number }) => columns.some(({ index }) => index === column);
  const same = settings?.source.sheet === source.sheet;
  const next = same &&
    settings && {
      ...settings,
      source,
      header,
      rows: settings.rows.filter(there),
      columns: settings.columns.filter(there),
      values: settings.values.filter(there),
      filters: settings.filters.filter(there),
    };
  return next && !pivotProblem(next) ? settled(next) : suggestPivot(source, header, columns);
}

const folded = (value: string) => value.toLowerCase();
/** Whether a filter lets a value through. Everything passes where there is none. */
export function passing(filter: PivotFilter | undefined): (value: string) => boolean {
  const named = new Set(filter?.values.map(folded));
  return (value) => !filter || named.has(folded(value)) !== !!filter.except;
}

/**
 * The filter after ticking or unticking values. Unticking from everything keeps "all but these":
 * a list of the others would leave out what is added to the data later.
 */
export function ticked(filter: PivotFilter, values: readonly string[], on: boolean): PivotFilter {
  const changed = new Set(values.map(folded));
  const kept = filter.values.filter((value) => !changed.has(folded(value)));
  return { ...filter, values: on === !filter.except ? [...kept, ...values] : kept };
}

/** A filter that lets all of the column's values through is none. */
export function withFilter(
  settings: PivotSettings,
  filter: PivotFilter,
  all: readonly string[],
): PivotSettings {
  const rest = settings.filters.filter(({ column }) => column !== filter.column);
  return { ...settings, filters: all.every(passing(filter)) ? rest : [...rest, filter] };
}

export interface OrderChoice {
  name: string;
  order: PivotOrder;
}
export const orderKey = ({ by, descending }: PivotOrder) => `${by}${descending ? "-" : "+"}`;
/** The orders to choose from: by name, and by each value. */
export function orderChoices(
  settings: PivotSettings,
  columns: readonly ColumnProfile[],
): OrderChoice[] {
  return [
    { name: "By name, A to Z", order: BY_NAME },
    { name: "By name, Z to A", order: { by: "label", descending: true } },
    ...settings.values.flatMap(({ column, summary }, by) => {
      const name = summaryLabel(summary, columnName(columns, column));
      return [
        { name: `${name}, largest first`, order: { by, descending: true } },
        { name: `${name}, smallest first`, order: { by, descending: false } },
      ];
    }),
  ];
}
