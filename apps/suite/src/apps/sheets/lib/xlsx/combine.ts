// AUTHORED-BY Claude Opus 5.6
/** Bringing one workbook's names, rules, filters and charts into another with its sheets. */
import type { IWorkbookData } from "@univerjs/core";
import { MAX_CHARTS, readCharts, withCharts } from "../charts/spec";
import type { Snapshot } from "../model/snapshot";
import { type DefinedName, FILTERS, NAMES } from "./extras";
import { CONDITIONAL_FORMATS, VALIDATIONS } from "./rules";
import { renameSheetReferences } from "./sheet-refs";

type Book = IWorkbookData & { charts?: Snapshot["charts"] };
type Resources = { name: string; data: string }[];
/** What an incoming sheet's id and name became in the workbook it is added to. */
export interface PlacedSheets {
  /** New sheet ids by the ids of the incoming workbook. */
  readonly ids: ReadonlyMap<string, string>;
  /** New sheet names by the old ones in lower case, for those that had to change. */
  readonly renames: ReadonlyMap<string, string>;
}

const read = <T>(resources: Resources, name: string): Record<string, T> => {
  try {
    const value = JSON.parse(resources.find((item) => item.name === name)?.data ?? "");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
};

/** A word in formula code that could be a name: not a function, a sheet or part of a longer one. */
const WORD = /(?<![\p{L}\p{N}_.\\!'$\]])[\p{L}_\\][\p{L}\p{N}_.\\?]*(?![\p{L}\p{N}_.\\?(!'[])/gu;

/** Rename the defined names a formula uses. Strings and quoted sheet names stay as they are. */
export function renameNames(formula: string, renames: ReadonlyMap<string, string>): string {
  if (renames.size === 0) return formula;
  return formula
    .split(/("(?:[^"]|"")*"|'(?:[^']|'')*')/)
    .map((part, i) =>
      i % 2 === 1 ? part : part.replace(WORD, (word) => renames.get(word.toLowerCase()) ?? word),
    )
    .join("");
}

/** Every formula in a rule, wherever the rule keeps it. */
function mapFormulas(value: unknown, change: (formula: string) => string): unknown {
  if (typeof value === "string") return value.startsWith("=") ? change(value) : value;
  if (Array.isArray(value)) return value.map((item) => mapFormulas(item, change));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, mapFormulas(item, change)]),
  );
}

/**
 * Add the names, conditional formats, data validation, filters and charts of `incoming` to
 * `data`, for sheets that are added to it. A name that already means something else in the open
 * workbook gets a number, and the returned function gives the added sheets' formulas that name.
 */
export function combineExtras(
  data: Book,
  incoming: Book,
  { ids, renames }: PlacedSheets,
): { formula: (text: string) => string; leftOut: string[] } {
  data.resources ??= [];
  const own = data.resources as Resources;
  const added = (incoming.resources ?? []) as Resources;
  const put = (name: string, value: object) => {
    if (Object.keys(value).length === 0) return;
    const text = JSON.stringify(value);
    const existing = own.find((item) => item.name === name);
    if (existing) existing.data = text;
    else own.push({ name, data: text });
  };

  const names = read<DefinedName>(own, NAMES);
  const taken = new Map(
    Object.values(names).map((item) => [item.name.toLowerCase(), item.formulaOrRefString]),
  );
  const incomingNames = Object.values(read<DefinedName>(added, NAMES));
  const inside = new Set(incomingNames.map((item) => item.name.toLowerCase()));
  const nameRenames = new Map<string, string>();
  for (const item of incomingNames) {
    const key = item.name.toLowerCase();
    if (!taken.has(key) || nameRenames.has(key)) continue;
    if (taken.get(key) === renameSheetReferences(item.formulaOrRefString, renames)) continue;
    let name = item.name;
    for (let n = 2; taken.has(name.toLowerCase()) || inside.has(name.toLowerCase()); n++)
      name = `${item.name}_${n}`;
    nameRenames.set(key, name);
    inside.add(name.toLowerCase());
  }
  const formula = (text: string) => renameNames(renameSheetReferences(text, renames), nameRenames);
  for (const item of incomingNames) {
    const key = item.name.toLowerCase();
    // The open workbook already has this very name.
    if (taken.has(key) && !nameRenames.has(key)) continue;
    const id = crypto.randomUUID();
    const sheet = item.localSheetId && ids.get(item.localSheetId);
    names[id] = {
      ...item,
      id,
      name: nameRenames.get(key) ?? item.name,
      formulaOrRefString: formula(item.formulaOrRefString),
      ...(sheet ? { localSheetId: sheet } : {}),
    };
  }
  put(NAMES, names);

  for (const name of [CONDITIONAL_FORMATS, VALIDATIONS, FILTERS]) {
    const all = read<unknown>(own, name);
    for (const [id, rules] of Object.entries(read<unknown>(added, name))) {
      const sheet = ids.get(id);
      if (sheet) all[sheet] = mapFormulas(rules, formula);
    }
    put(name, all);
  }

  const leftOut: string[] = [];
  const found = readCharts(incoming as unknown as Snapshot).charts;
  if (found.length > 0) {
    const charts = readCharts(data as unknown as Snapshot).charts;
    const room = MAX_CHARTS - charts.length;
    for (const chart of found.slice(0, room)) {
      const sheetId = ids.get(chart.sheetId);
      if (sheetId) charts.push({ ...chart, id: crypto.randomUUID(), sheetId });
    }
    data.charts = withCharts({}, charts).charts;
    if (found.length > room)
      leftOut.push(`Charts past the ${MAX_CHARTS} a spreadsheet can hold (${found.length - room})`);
  }
  return { formula, leftOut };
}
