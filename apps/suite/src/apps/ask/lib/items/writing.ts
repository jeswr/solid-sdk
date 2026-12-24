// AUTHORED-BY Claude Opus 5.6
/** What the owner wrote or saved: notes, documents, sheets, slides, journal, recipes, links. */
import type { PodCheck, PodItem, PodTable } from "@jeswr/pod-ask";
import { serialize } from "@jeswr/rdf-serialize";
import { parseBookmark } from "@jeswr/solid-bookmark";
import { parseDocument } from "@jeswr/solid-docs/document";
import { entryEntity } from "@jeswr/solid-journal";
import { parseMealPlan, parseRecipe } from "@jeswr/solid-recipe";
import { readWorkbookDataset } from "@jeswr/solid-sheets";
import { parseDeck } from "@jeswr/solid-slides";
import { noteText } from "@/apps/notes/lib/model/text";
import { checklistItems } from "@/apps/notes/lib/ui/checklist";
import { parseCsv, sniffDelimiter } from "@/apps/sheets/lib/csv";
import { deckHref } from "@/apps/slides/lib/deck-link";
import { encodeRef } from "@/lib/refs";
import type { ItemReader } from "./plans";
import {
  documentOf,
  driveHref,
  fact,
  isoOf,
  item,
  type PodDocument,
  type PodSource,
} from "./source";

/** Notes and Docs share one format; the folder says which app a document belongs to. */
export const writing: ItemReader = ({ url, dataset, modified }, source) => {
  const document = parseDocument(url, dataset);
  if (!document) return [];
  const note = /\/(?:notes|pod-notes)\//.test(url);
  return [
    item({
      url: `${url}#it`,
      kind: note ? "note" : "document",
      app: note ? "notes" : "docs",
      href: note ? `/notes/n/${encodeRef(url)}` : `/docs/d/${encodeRef(url)}`,
      title: document.title,
      text: document.format === "text/html" ? noteText(document.body) : document.body,
      date: document.created,
      from: document.creator === source.owner.webId ? undefined : source.person(document.creator),
      facts: /\/archive\//.test(source.path(url)) ? fact("status", "archived") : [],
      checks: checks(document.body, document.format === "text/html"),
      modified: document.modified ?? modified,
    }),
  ];
};

/** The boxes to tick in a text, from Notes and Docs or from a Markdown file. */
export function checks(body: string, html: boolean): PodCheck[] {
  if (html)
    return checklistItems(body)
      .filter(({ text }) => text)
      .map(({ text, checked }) => ({ text, done: checked }));
  return [...body.matchAll(/^[ \t]*[-*+] \[([ xX])\][ \t]+(\S.*)$/gmu)].map(
    ([, mark, text = ""]) => ({
      text: text.trim(),
      done: mark !== " ",
    }),
  );
}

function table(csv: string, name?: string): PodTable {
  const [header = [], ...lines] = parseCsv(csv, { delimiter: sniffDelimiter(csv) });
  const trimmed = (cells: readonly string[]) => cells.map((cell) => cell.trim());
  return {
    ...(name ? { name } : {}),
    columns: trimmed(header),
    rows: lines.map(trimmed).filter((cells) => cells.some(Boolean)),
  };
}
/** Rows read as sentences: "Paid by: Alice, Amount: 408", so that one line answers for itself. */
const sentences = ({ columns, rows }: PodTable) =>
  rows
    .map((cells) =>
      cells
        .map((cell, column) => {
          const label = columns[column];
          return cell && column && label ? `${label}: ${cell}` : cell;
        })
        .filter(Boolean)
        .join(", "),
    )
    .join("\n");
/** The cells of a sheet with the same as text. One that can't be read as a table is only text. */
function sheet(body: string, name?: string): { text: string; tables: PodTable[] } {
  try {
    const cells = table(body, name);
    return { text: sentences(cells), tables: [cells] };
  } catch {
    return { text: body, tables: [] };
  }
}
export const workbook: ItemReader = ({ url, dataset }, source) => {
  const container = new URL("./", url).href;
  const book = readWorkbookDataset(container, dataset);
  const sheets = book.sheets.flatMap(({ number, name }) => {
    const body = source.documents.find(
      (document) => document.url === `${container}sheets/${number}.csv`,
    )?.body;
    return body ? [{ name, ...sheet(body, name) }] : [];
  });
  return [
    item({
      url,
      kind: "sheet",
      app: "sheets",
      href: `/sheets/s/${encodeRef(container)}`,
      title: book.title,
      text: sheets.map(({ name, text }) => `${name}\n${text}`).join("\n"),
      tables: sheets.flatMap(({ tables }) => tables),
      modified: isoOf(book.modified),
    }),
  ];
};

export const deck: ItemReader = ({ url, dataset, modified }) => {
  const deck = parseDeck(url, dataset);
  if (!deck) return [];
  const text = deck.slides.flatMap((slide) => [
    slide.title,
    slide.body,
    slide.secondBody,
    slide.notes,
  ]);
  return [
    item({
      url: `${url}#it`,
      kind: "slides",
      app: "slides",
      href: deckHref(url),
      title: deck.name,
      text: [deck.description, ...text].filter(Boolean).join("\n"),
      modified,
    }),
  ];
};

export const journal: ItemReader = ({ url, dataset, modified }) => {
  const entry = entryEntity.parse(url, dataset);
  if (!entry) return [];
  return [
    item({
      url: `${url}#it`,
      kind: "journal",
      app: "journal",
      href: "/journal",
      title: entry.title || entry.text.split(/(?<=[.!?])\s|\n/, 1)[0],
      text: entry.text,
      date: isoOf(entry.created),
      location: entry.location,
      facts: [
        ...fact("mood", entry.mood),
        ...fact("weather", entry.weather),
        ...fact("tags", entry.tags?.join(", ")),
      ],
      modified: isoOf(entry.modified) ?? modified,
    }),
  ];
};

/** "PT1H30M" as "1 hour 30 minutes". */
export function duration(value: string | undefined): string | undefined {
  const [, hours, minutes] = /^PT(?:(\d+)H)?(?:(\d+)M)?/.exec(value ?? "") ?? [];
  const part = (count: string | undefined, unit: string) =>
    Number(count) ? `${Number(count)} ${unit}${Number(count) === 1 ? "" : "s"}` : "";
  return [part(hours, "hour"), part(minutes, "minute")].filter(Boolean).join(" ") || undefined;
}
export const recipe: ItemReader = async ({ url, dataset, modified }) => {
  const recipe = await parseRecipe(url, await serialize([...dataset]));
  if (!recipe) return [];
  return [
    item({
      url: `${url}#it`,
      kind: "recipe",
      app: "recipes",
      href: "/recipes",
      title: recipe.name,
      text: [
        recipe.description,
        recipe.ingredients.length ? `Ingredients: ${recipe.ingredients.join("; ")}` : undefined,
        ...recipe.instructions,
      ]
        .filter(Boolean)
        .join("\n"),
      group: recipe.category,
      facts: [
        ...fact("servings", recipe.recipeYield),
        ...fact("preparation time", duration(recipe.prepTime)),
        ...fact("cooking time", duration(recipe.cookTime)),
        ...fact("total time", duration(recipe.totalTime)),
        ...fact("cuisine", recipe.cuisine),
      ],
      modified: isoOf(recipe.modified) ?? modified,
    }),
  ];
};

const WEEK = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
/** One item for each day that has a recipe. Recipes calls a week by the date of its Monday. */
export const mealPlan: ItemReader = async ({ url, dataset, modified }, source) => {
  const plan = await parseMealPlan(url, await serialize([...dataset]));
  // The day that the week starts on; plans of before that was kept have it as their name.
  const monday = plan?.startDate?.getTime() ?? Date.parse(plan?.name ?? "");
  if (!plan || Number.isNaN(monday)) return [];
  const planned: PodItem[] = [];
  for (const [index, day] of WEEK.entries()) {
    const recipe = plan[day];
    if (!recipe) continue;
    const file = documentOf(recipe);
    const kept = source.dataset(recipe);
    const name = kept && (await parseRecipe(file, await serialize([...kept])))?.name;
    planned.push(
      item({
        url: `${url}#${day}`,
        kind: "other",
        app: "recipes",
        href: "/recipes",
        title: name ?? "A recipe that isn't in your pod",
        date: new Date(monday + index * 86_400_000).toISOString().slice(0, 10),
        facts: fact("type", "planned meal"),
        modified,
      }),
    );
  }
  return planned;
};

export const bookmark: ItemReader = ({ url, dataset, modified }) => {
  const saved = parseBookmark(url, dataset);
  if (!saved) return [];
  return [
    item({
      url: `${url}#it`,
      kind: "bookmark",
      app: "bookmarks",
      href: "/bookmarks",
      title: saved.title || new URL(saved.url).hostname,
      text: [saved.description, saved.notes].filter(Boolean).join("\n"),
      date: isoOf(saved.created),
      facts: [...fact("web address", saved.url), ...fact("tags", saved.tags?.join(", "))],
      modified: isoOf(saved.modified) ?? modified,
    }),
  ];
};

const fileName = (url: string) => {
  const name = url.split("/").at(-1) as string;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};
/** The folder that somebody put a file in, below the one that holds all of Drive. */
const folderName = (path: string) => {
  const folders = path.split("/").slice(1, -1);
  return folders.length ? fileName(folders.at(-1) as string) : undefined;
};
/** A plain text or CSV file in Drive. A file that belongs to an app's own item is not one. */
export function textFile(document: PodDocument, source: PodSource): PodItem[] {
  const { url, body = "", modified } = document;
  if (!body.trim() || /^sheets\/[^/]+\/sheets\//.test(source.path(url))) return [];
  const name = fileName(url);
  const cells = /\.csv$/i.test(name) ? sheet(body) : undefined;
  const heading = /^#\s+(.+)$/m.exec(body)?.[1];
  return [
    item({
      url,
      kind: cells ? "sheet" : "document",
      app: "drive",
      href: driveHref(url),
      title: heading ?? name.replace(/\.[a-z0-9]{1,5}$/i, ""),
      group: folderName(source.path(url)),
      text: cells?.text ?? body,
      tables: cells?.tables,
      checks: cells ? [] : checks(body, false),
      modified,
    }),
  ];
}
