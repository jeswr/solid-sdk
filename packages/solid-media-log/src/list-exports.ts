// AUTHORED-BY Claude Opus 5.6
/**
 * Lists as a CSV file. The columns that Letterboxd has for a list have its names, so its own files
 * are read here as well and it can read this one; the others say what it has no place for.
 */
import { boundedRows, cell, MAX_HISTORY_ROWS, number } from "./csv.js";
import { MAX_IMPORT_CHARS } from "./imports.js";
import { MAX_LIST_ITEMS } from "./lists.js";
import type { MediaKind } from "./model.js";
import { mediaUrl } from "./model.js";

/** What a file says of a title on a list. Without a kind, all that is known is its name. */
export interface MediaListRow {
  title: string;
  kind?: MediaKind | undefined;
  year?: number | undefined;
  creator?: string | undefined;
  /** Its page at the service it came from. */
  origin?: string | undefined;
  note?: string | undefined;
}
export interface MediaListFile {
  title: string;
  description?: string | undefined;
  /** In order. */
  items: MediaListRow[];
}
const HEADERS = [
  "List",
  "List description",
  "Position",
  "Name",
  "Year",
  "URL",
  "Description",
  "Kind",
  "Creator",
];
/** Every list, in a file that `parseMediaListsCsv` reads back unchanged. */
export function serializeMediaListsCsv(lists: readonly MediaListFile[]): string {
  const line = (cells: (string | number | undefined)[]) => cells.map(cell).join(",");
  // The name is all that tells lists apart in the file, so a second one of that name says so.
  const names = new Set<string>();
  const own = (title: string) => {
    let name = title;
    for (let count = 2; names.has(name); count++) name = `${title} (${count})`;
    names.add(name);
    return name;
  };
  return `${[
    line(HEADERS),
    ...lists
      .map((list) => ({ ...list, title: own(list.title) }))
      .flatMap(({ title, description, items }) =>
        items.length
          ? items.map((item, at) =>
              line([
                title,
                // Once is enough, and keeps the file short.
                at ? undefined : description,
                at + 1,
                item.title,
                item.year,
                item.origin,
                item.note,
                item.kind,
                item.creator,
              ]),
            )
          : [line([title, description])],
      ),
  ].join("\r\n")}\r\n`;
}

const KINDS: ReadonlySet<string> = new Set<MediaKind>(["film", "tv", "episode", "book", "game"]);
const year = (raw: string | undefined) => {
  try {
    return number(raw);
  } catch {
    return undefined;
  }
};
/** Undefined when the file holds no lists. Throws when it does, and can't be read. */
export function parseMediaListsCsv(text: string): MediaListFile[] | undefined {
  const letterboxd = /^\uFEFF?"?Letterboxd list export/i.test(text);
  if (text.length > MAX_IMPORT_CHARS) return undefined;
  const rows = boundedRows(text, MAX_HISTORY_ROWS);
  const next = () => rows.next().value?.map((value) => value.trim());
  const read = (names: readonly string[], cells: readonly string[]) => (name: string) =>
    cells[names.indexOf(name)]?.replace(/^'/, "") || undefined;
  const lists = new Map<string, MediaListFile>();
  let headers = (letterboxd ? next() && next() : next()) ?? [];
  if (letterboxd) {
    // About the list first, then what is on it, each under a line of names.
    const about = read(headers, next() ?? []);
    const title = about("Name") ?? "Untitled list";
    lists.set(title, { title, description: about("Description"), items: [] });
    headers = next() ?? [];
  } else if (!["List", "Position", "Name"].every((name) => headers.includes(name)))
    return undefined;
  const [only] = lists.keys();
  const positions = new Map<MediaListRow, number>();
  for (const cells of rows) {
    const value = read(
      headers,
      cells.map((text) => text.trim()),
    );
    const name = only ?? value("List");
    if (!name) continue;
    const list = lists.get(name) ?? { title: name, items: [] };
    lists.set(name, list);
    list.description ??= value("List description");
    const title = value("Name");
    if (!title) continue;
    const kind = letterboxd ? "film" : value("Kind");
    const origin = value("URL");
    const item: MediaListRow = {
      title,
      year: year(value("Year")),
      creator: value("Creator"),
      note: value("Description"),
      ...(kind && KINDS.has(kind) ? { kind: kind as MediaKind } : {}),
      ...(origin && mediaUrl(origin) ? { origin } : {}),
    };
    positions.set(item, year(value("Position")) ?? Number.POSITIVE_INFINITY);
    list.items.push(item);
  }
  // A spreadsheet may have sorted the rows another way.
  const place = (item: MediaListRow) => positions.get(item) as number;
  for (const list of lists.values()) {
    list.items.sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
    if (list.items.length > MAX_LIST_ITEMS)
      throw new TypeError(
        `A list holds up to ${MAX_LIST_ITEMS.toLocaleString("en-GB")} titles, and '${list.title.slice(0, 80)}' has more`,
      );
  }
  return [...lists.values()];
}
