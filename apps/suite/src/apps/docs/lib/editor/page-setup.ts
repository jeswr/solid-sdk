// AUTHORED-BY Claude Opus 5.6
import type { Doc } from "yjs";
import { type Margins, millimetres, NORMAL_MARGIN, paperSize, SIDES, sheetOf } from "./paper";

/** Where page numbers are printed. The text of the header and footer is always on the left. */
export const NUMBER_PLACES = ["bottom-center", "bottom-right", "top-right"] as const;
export type NumberPlace = (typeof NUMBER_PLACES)[number];
/**
 * The paper, and what is printed in the margins of every page. What isn't there isn't printed; a
 * document without paper settings looks and prints as it did before there were any.
 */
export interface PageSetup extends Partial<Margins> {
  header?: string;
  footer?: string;
  numbers?: NumberPlace;
  /** "1 of 9" instead of "1". */
  total?: true;
  /** A name from `PAPERS`, or upright millimetres such as `120x200`. */
  paper?: string;
  landscape?: true;
}
export const MAX_MARGIN_TEXT = 200;

function marginText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/gu, " ").trim().slice(0, MAX_MARGIN_TEXT).trim();
}
export const MAX_MARGIN_MM = 500;
const marginLength = (value: unknown) =>
  typeof value === "number" && value >= 0 && value <= MAX_MARGIN_MM
    ? millimetres(value)
    : NORMAL_MARGIN;
/** Only what Docs understands: the settings may come from a file, or from a later version. */
export function pageSetup(value: unknown): PageSetup {
  const given = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const header = marginText(given.header);
  const footer = marginText(given.footer);
  const numbers = NUMBER_PLACES.find((place) => place === given.numbers);
  const paper = paperSize(given.paper) ? (given.paper as string) : undefined;
  return {
    ...(header ? { header } : {}),
    ...(footer ? { footer } : {}),
    ...(numbers ? { numbers, ...(given.total === true ? { total: true } : {}) } : {}),
    ...(paper
      ? {
          paper,
          ...(given.landscape === true ? { landscape: true } : {}),
          ...Object.fromEntries(
            SIDES.map((side) => [`margin${side}`, marginLength(given[`margin${side}`])]),
          ),
        }
      : {}),
  };
}

const PAPER_KEYS = [
  "paper",
  "landscape",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
] as const;
const KEYS = ["header", "footer", "numbers", "total", ...PAPER_KEYS] as const;
/** What a file says about its pages, over what the document had. Paper goes with its margins. */
export function withFileSetup(setup: PageSetup, file: PageSetup): PageSetup {
  const kept = { ...setup };
  if (file.paper) for (const key of PAPER_KEYS) delete kept[key];
  return { ...kept, ...file };
}
/**
 * The settings live beside the text in the shared document, each on its own so that two people
 * can change different ones. An open tab that doesn't know them keeps them and passes them on.
 */
export const pageMap = (doc: Doc) => doc.getMap("page");
export const readPageSetup = (doc: Doc): PageSetup => pageSetup(pageMap(doc).toJSON());
/** Writes what differs from `before`, so a change somebody else made meanwhile is kept. */
export function writePageSetup(doc: Doc, next: PageSetup, before = readPageSetup(doc)) {
  const to = pageSetup(next);
  const changed = KEYS.filter((key) => to[key] !== before[key]);
  doc.transact(() => {
    for (const key of changed)
      if (to[key] === undefined) pageMap(doc).delete(key);
      else pageMap(doc).set(key, to[key]);
  });
  return changed.length > 0;
}

const EMBEDDED = /<meta name="page-setup" content="([^"]*)">$/;
/** The saved page carries the settings to people who can read the document but not its log. */
export function embedPageSetup(body: string, setup: PageSetup): string {
  const plain = body.replace(EMBEDDED, "");
  if (!Object.keys(setup).length) return plain;
  const content = JSON.stringify(setup)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
  return `${plain}<meta name="page-setup" content="${content}">`;
}
export function embeddedPageSetup(body: string): PageSetup {
  const content = EMBEDDED.exec(body.trimEnd())?.[1];
  if (!content) return {};
  try {
    return pageSetup(
      JSON.parse(
        content.replaceAll("&lt;", "<").replaceAll("&quot;", '"').replaceAll("&amp;", "&"),
      ),
    );
  } catch {
    return {};
  }
}

/** A CSS string, which can't end early, whatever was typed. */
const cssText = (text: string) =>
  `"${text.replace(/[^\p{L}\p{N} .,:;()-]/gu, (char) => `\\${char.codePointAt(0)?.toString(16)} `)}"`;
/** The rules that print the settings, over the paper and margins `docs.css` names. */
export function pageSetupCss(setup: PageSetup): string {
  const { header, footer, numbers, total } = setup;
  const counter = total ? 'counter(page) " of " counter(pages)' : "counter(page)";
  const sheet = sheetOf(setup);
  const boxes = [
    header && `@top-left { content: ${cssText(header)}; }`,
    footer && `@bottom-left { content: ${cssText(footer)}; }`,
    numbers && `@${numbers} { content: ${counter}; }`,
  ].filter(Boolean);
  const rules = [
    setup.paper &&
      `size: ${sheet.width}mm ${sheet.height}mm; margin: ${SIDES.map((side) => `${sheet[`margin${side}`]}mm`).join(" ")};`,
    boxes.length &&
      `font-family: var(--font-ui, sans-serif); font-size: 9pt; color: dimgray; ${boxes.join(" ")}`,
  ].filter(Boolean);
  return rules.length ? `@page suite-docs { ${rules.join(" ")} }` : "";
}
