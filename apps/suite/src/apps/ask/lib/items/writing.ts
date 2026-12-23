// AUTHORED-BY Claude Opus 5.6
/** What the owner wrote or saved: notes, documents, sheets, slides, journal, recipes, links. */
import type { PodItem } from "@jeswr/pod-ask";
import { serialize } from "@jeswr/rdf-serialize";
import { parseBookmark } from "@jeswr/solid-bookmark";
import { parseDocument } from "@jeswr/solid-docs/document";
import { entryEntity } from "@jeswr/solid-journal";
import { parseRecipe } from "@jeswr/solid-recipe";
import { readWorkbookDataset } from "@jeswr/solid-sheets";
import { parseDeck } from "@jeswr/solid-slides";
import { noteText } from "@/apps/notes/lib/model/text";
import { parseCsv, sniffDelimiter } from "@/apps/sheets/lib/csv";
import { deckHref } from "@/apps/slides/lib/deck-link";
import { encodeRef } from "@/lib/refs";
import type { ItemReader } from "./plans";
import { driveHref, fact, isoOf, item, type PodDocument, type PodSource } from "./source";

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
      modified: document.modified ?? modified,
    }),
  ];
};

/** Rows read as sentences: "Paid by: Alice, Amount: 408", so that one line answers for itself. */
export function rows(csv: string): string {
  const [header = [], ...lines] = parseCsv(csv, { delimiter: sniffDelimiter(csv) });
  return lines
    .map((cells) =>
      cells
        .map((cell, column) => {
          const label = header[column]?.trim();
          return cell.trim() && (column && label ? `${label}: ${cell.trim()}` : cell.trim());
        })
        .filter(Boolean)
        .join(", "),
    )
    .filter(Boolean)
    .join("\n");
}
const tableText = (body: string) => {
  try {
    return rows(body);
  } catch {
    return body;
  }
};
export const workbook: ItemReader = ({ url, dataset, modified }, source) => {
  const container = new URL("./", url).href;
  const book = readWorkbookDataset(container, dataset);
  const text = book.sheets.map(({ number, name }) => {
    const body = source.documents.find(
      (document) => document.url === `${container}sheets/${number}.csv`,
    )?.body;
    return body ? `${name}\n${tableText(body)}` : "";
  });
  return [
    item({
      url,
      kind: "sheet",
      app: "sheets",
      href: `/sheets/s/${encodeRef(container)}`,
      title: book.title,
      text: text.join("\n"),
      modified: isoOf(new Date(book.modified)) ?? modified,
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
        recipe.ingredients?.length ? `Ingredients: ${recipe.ingredients.join(", ")}` : undefined,
        ...(recipe.instructions ?? []),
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
/** A plain text or CSV file in Drive. A file that belongs to an app's own item is not one. */
export function textFile(document: PodDocument, source: PodSource): PodItem[] {
  const { url, body = "", modified } = document;
  if (!body.trim() || /^sheets\/[^/]+\/sheets\//.test(source.path(url))) return [];
  const name = fileName(url);
  const table = /\.csv$/i.test(name);
  const heading = /^#\s+(.+)$/m.exec(body)?.[1];
  return [
    item({
      url,
      kind: table ? "sheet" : "document",
      app: "drive",
      href: driveHref(url),
      title: heading ?? name.replace(/\.[a-z0-9]{1,5}$/i, ""),
      text: table ? tableText(body) : body,
      modified,
    }),
  ];
}
