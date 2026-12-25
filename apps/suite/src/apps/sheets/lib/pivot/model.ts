// AUTHORED-BY Claude Opus 5.6
// What a pivot table is made of, as the panel shows it and the formula keeps it.

/** How dates in a field are put together. */
export type DateGroup = "month" | "quarter" | "year";
export interface PivotField {
  /** Counted from 0, on the sheet that the data is on. */
  column: number;
  group?: DateGroup | undefined;
}
export type Summary = "sum" | "count" | "distinct" | "average" | "min" | "max";
export interface PivotValue {
  column: number;
  summary: Summary;
}
/** Only rows whose cell in this column holds one of these values, compared as text without case. */
export interface PivotFilter {
  column: number;
  values: string[];
  /** Every row but those, so that values added to the data later count too. */
  except?: true | undefined;
}
/** What stands for every error in a filter. */
export const ANY_ERROR = "#ERROR!";
export interface PivotOrder {
  /** By the names of the groups, or by one of the values, counted from 0. */
  by: "label" | number;
  descending: boolean;
}
export type PivotTotals = "none" | "grand" | "all";

export interface PivotSource {
  /** The name of the sheet. */
  sheet: string;
  /** Rows and columns count from 0. */
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}
export interface PivotSettings {
  source: PivotSource;
  /** The first row of the source names its columns. */
  header: boolean;
  rows: PivotField[];
  columns: PivotField[];
  values: PivotValue[];
  filters: PivotFilter[];
  totals: PivotTotals;
  rowOrder: PivotOrder;
  columnOrder: PivotOrder;
}

export const BY_NAME: PivotOrder = { by: "label", descending: false };

/** Each summary, by the name the panel shows. */
export const SUMMARIES: Record<Summary, string> = {
  sum: "Sum",
  count: "Count",
  distinct: "Count of distinct values",
  average: "Average",
  min: "Smallest",
  max: "Largest",
};

/** What a value is called in the result. */
export function summaryLabel(summary: Summary, name: string): string {
  const of = name && ` of ${name}`;
  switch (summary) {
    case "sum":
      return `Sum${of}`;
    case "count":
      return `Count${of}`;
    case "distinct":
      return `Distinct count${of}`;
    case "average":
      return `Average${of}`;
    case "min":
      return `Smallest${name && ` ${name}`}`;
    default:
      return `Largest${name && ` ${name}`}`;
  }
}
