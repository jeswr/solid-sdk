// AUTHORED-BY Claude Opus 5.6
import type { ReadVCard, VCardAddress, VCardField } from "./types";

/** The rows of a table whose columns are separated by commas, semicolons or tabs. */
export function readCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "");
  const header = source.split(/[\r\n]/, 1)[0] as string;
  const separator = [",", ";", "\t"].reduce((best, next) =>
    header.split(next).length > header.split(best).length ? next : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((value) => value.trim())) rows.push(row);
    row = [];
    cell = "";
  };
  for (let index = 0; index < source.length; index++) {
    const char = source.charAt(index);
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source.charAt(index + 1) === '"') cell += source.charAt(index++);
      else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source.charAt(index + 1) === "\n") index++;
      endRow();
    } else cell += char;
  }
  endRow();
  return rows;
}

const NUMBERED_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/;
/**
 * Whether the numbered dates of a file put the day first. One day after the 12th settles it for
 * all; otherwise it is `usual`, and undefined when that isn't known either.
 */
function dayFirst(dates: readonly string[], usual: boolean | undefined): boolean | undefined {
  const parts = dates.flatMap((date) => {
    const [, first, second] = NUMBERED_DATE.exec(date) ?? [];
    return first && second ? [[Number(first), Number(second)] as const] : [];
  });
  if (parts.some(([first]) => first > 12)) return true;
  if (parts.some(([, second]) => second > 12)) return false;
  return usual;
}
/** `2/1/1980` as `1980-01-02`, once it is known which part is the day. */
function isoDate(date: string, first: boolean | undefined): string {
  const [, a = "", b = "", year = ""] = NUMBERED_DATE.exec(date) ?? [];
  if (!year || first === undefined) return date;
  const now = new Date().getFullYear() % 100;
  const century = year.length === 4 ? "" : Number(year) > now ? "19" : "20";
  const [day, month] = first ? [a, b] : [b, a];
  return `${century}${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

const ADDRESS_PARTS: Record<string, keyof VCardAddress> = {
  "po box": "poBox",
  "address po box": "poBox",
  "extended address": "extended",
  street: "street",
  "street 2": "street",
  "street 3": "street",
  city: "locality",
  state: "region",
  region: "region",
  "postal code": "postalCode",
  country: "country",
  "country/region": "country",
};
const PLACES: Record<string, string> = { business: "work", home: "home", mobile: "cell" };
const NAME_PARTS = {
  "first name": "given",
  "given name": "given",
  "middle name": "additional",
  "additional name": "additional",
  "last name": "family",
  "family name": "family",
  "name prefix": "prefixes",
  title: "prefixes",
  "name suffix": "suffixes",
  suffix: "suffixes",
} as const;
/** Columns that repeat another one, or that describe the table and not the person. */
const UNUSED = /^(?:e-?mail(?: \d)? (?:type|display name)|initials|file as|.* - type|.* - label)$/;
/** What Outlook writes for a question that nobody answered. */
const UNANSWERED: Record<string, string> = {
  gender: "unspecified",
  priority: "normal",
  sensitivity: "normal",
  private: "false",
  "directory server": "",
};
const emptyAddress = (): VCardAddress => ({
  poBox: [],
  extended: [],
  street: [],
  locality: [],
  region: [],
  postalCode: [],
  country: [],
});

export interface CsvContacts {
  cards: ReadVCard[];
  /** How the file's numbered dates were read, when it has any and that was a choice. */
  dates?: "day" | "month";
}

/**
 * Contacts from a table exported by Google Contacts or Outlook (English column titles, old and
 * new), or any table with names, emails or phones under plain titles. Every filled column that
 * has no place in a card is kept in `details.other` under its title. `daysFirst` says how dates
 * such as 2/1/1980 are usually written here; without it they are left as they are.
 */
export function readCsvContacts(text: string, daysFirst?: boolean): CsvContacts {
  const [header = [], ...rows] = readCsv(text);
  const titles = header.map((title) => title.trim());
  const columns = titles.map((title) => title.toLowerCase());
  if (
    !columns.some((column) =>
      /^(?:(?:first|given|last|family|full|display) name|name|e-?mail(?: \d)?(?: address| - value)?|(?:mobile |home )?phone(?: 1 - value)?)$/.test(
        column,
      ),
    )
  )
    throw new SyntaxError("This table has no names, emails or phone numbers.");
  const isDate = (column: string) => /^(?:birthday|anniversary|event \d+ - value)$/.test(column);
  const dates = rows.flatMap((row) =>
    row.filter((_, index) => isDate(columns[index] ?? "")).map((value) => value.trim()),
  );
  const first = dayFirst(dates, daysFirst);
  const places = new Map<string, number>();
  for (const [index, column] of columns.entries())
    if (!places.has(column)) places.set(column, index);
  const cards = rows.map((row): ReadVCard => {
    let labels = 0;
    const card: ReadVCard = {
      version: "3.0",
      fn: "",
      emails: [],
      tels: [],
      addresses: [],
      urls: [],
      categories: [],
      details: { labels: {}, other: [] },
    };
    const name = { family: [], given: [], additional: [], prefixes: [], suffixes: [] } as Record<
      (typeof NAME_PARTS)[keyof typeof NAME_PARTS],
      string[]
    >;
    const addresses = new Map<string, VCardField<VCardAddress>>();
    const organization: string[] = [];
    const cellOf = (column: string) => row[places.get(column) ?? -1]?.trim() ?? "";
    /** The type or name that Google keeps in a column of its own: "* Work" is the main one. */
    const labelled = (key: string) =>
      (cellOf(`${key} - label`) || cellOf(`${key} - type`)).replace(/^\* ?/, "");
    const field = <T>(value: T, label: string): VCardField<T> => {
      if (!label) return { value, parameters: {} };
      const group = `column${labels++}`;
      card.details.labels[group] = label;
      return { value, group, parameters: { TYPE: [label.toLowerCase()] } };
    };
    const address = (place: string, part: keyof VCardAddress, value: string) => {
      const known = addresses.get(place) ?? {
        value: emptyAddress(),
        parameters: { TYPE: [PLACES[place] ?? labelled(place).toLowerCase()] },
      };
      known.value[part].push(value);
      addresses.set(place, known);
    };
    columns.forEach((column, index) => {
      const cell = row[index]?.trim() ?? "";
      if (!cell || UNUSED.test(column) || UNANSWERED[column] === cell.toLowerCase()) return;
      // Google puts several values of one type in one cell.
      const values = cell.split(/ ::: /);
      const other = (name: string, value: string, label = "") =>
        card.details.other.push({ name, value, types: [], ...(label ? { label } : {}) });
      // Outlook's "Title" is Dr or Ms; in a table without its other column it is the job.
      const prefix = column !== "title" || columns.includes("job title");
      if (Object.hasOwn(NAME_PARTS, column) && prefix) {
        name[NAME_PARTS[column as keyof typeof NAME_PARTS]].push(cell);
        return;
      }
      const [, key = "", kind = "", part = ""] = /^((.+?) \d+) - (.+)$/.exec(column) ?? [];
      const [, place = "", rest = ""] = /^(business|home|other) (.+)$/.exec(column) ?? [];
      if (/^(?:name|full name|display name)$/.test(column)) card.fn = cell;
      else if (column === "nickname") card.details.nickname = cell;
      else if (/^(?:company|organi[sz]ation(?: name| 1 - name)?)$/.test(column))
        organization.unshift(cell);
      else if (/^(?:department|organization (?:1 - )?department)$/.test(column))
        organization.push(cell);
      else if (/^(?:(?:job )?title|organization (?:1 - )?title)$/.test(column)) card.title = cell;
      else if (/^e-?mail(?: \d+)?(?: address| - value)?$/.test(column))
        for (const value of values) card.emails.push(field(value, key && labelled(key)));
      else if (kind === "phone" && part === "value")
        for (const value of values) card.tels.push(field(value, labelled(key)));
      else if (/(?:^| )(?:phone|fax|pager)(?: \d)?$/.test(column))
        card.tels.push(field(cell, column.replace(/(?:(?:^| )phone)?(?: \d)?$/, "")));
      else if (kind === "address" && part === "formatted") {
        // The same address again, in one piece: used only when its parts are not given.
        if (!cellOf(`${key} - street`) && !cellOf(`${key} - city`))
          address(key, "street", values[0] as string);
      } else if (kind === "address" && ADDRESS_PARTS[part])
        address(key, ADDRESS_PARTS[part], values[0] as string);
      else if (ADDRESS_PARTS[rest]) address(place, ADDRESS_PARTS[rest], cell);
      else if (/^(?:website \d+ - value|(?:personal )?web page|website)$/.test(column))
        for (const value of values) card.urls?.push(field(value, key && labelled(key)));
      // Outlook writes a date nobody gave as 0/0/00.
      else if (isDate(column) && /^[0/.-]+$/.test(cell)) return;
      else if (column === "birthday") card.bday = isoDate(cell, first);
      else if (column === "anniversary") other("ANNIVERSARY", isoDate(cell, first));
      else if (/^notes?$/.test(column)) card.note = cell;
      else if (column === "photo") card.photo = cell;
      else if (/^(?:labels|group membership)$/.test(column)) card.categories.push(...values);
      else if (column === "categories") card.categories.push(...cell.split(/[;,]/));
      else if (kind && part === "value")
        for (const value of values)
          other(
            kind === "event" ? "DATE" : kind === "relation" ? "RELATED" : kind,
            kind === "event" ? isoDate(value, first) : value,
            labelled(key) || cellOf(`${key} - service`),
          );
      else if (!/ - service$/.test(column)) other(titles[index] as string, cell);
    });
    if (Object.values(name).some((parts) => parts.length)) card.n = name;
    if (organization.length) card.org = organization;
    card.addresses = [...addresses.values()];
    return card;
  });
  return {
    cards,
    ...(first !== undefined &&
    dates.some((date) => NUMBERED_DATE.test(date) && !/^[0/.-]+$/.test(date))
      ? { dates: first ? ("day" as const) : ("month" as const) }
      : {}),
  };
}
