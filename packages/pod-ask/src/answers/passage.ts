// AUTHORED-BY Claude Opus 5.6
/** The part of a text that answers best, and who wrote it. */
import { onDay } from "../calendar.js";
import { type Corpus, type Entry, fact, isDraft, passages } from "../corpus.js";
import { clean, quote, titleOf } from "../phrases.js";
import { fold, stem, stems, words } from "../words.js";
import { spent } from "./money.js";

export const LIMIT = 300;
const GREETING = /^(?:hi|hello|hey|dear)\b.{0,40}$/iu;

/** The name at the end of a letter: "Bram", "M" or "Dana Finch". */
function signature(line: string, { item }: Entry, author = item.from): boolean {
  const name = words(fold(author ?? ""));
  const signed = words(fold(line));
  return (
    name.length > 0 &&
    signed.length > 0 &&
    signed.length <= name.length &&
    signed.every((word, index) => word === name[index] || word === name[index]?.[0])
  );
}
/** The readable lines of an entry, without the greeting and the signature of a letter. */
export const linesOf = (entry: Entry, author?: string): string[] =>
  passages(entry.item.text ?? "").flatMap((typed) => {
    const line = typed.replace(/^#{1,6}\s+/u, "");
    // A heading that repeats the title says nothing new.
    const again = line !== typed && fold(line).trim() === fold(entry.item.title).trim();
    return again || GREETING.test(line) || signature(line, entry, author) ? [] : [line];
  });

/** How much a set of words has of what was asked, with the words of the title counting less. */
const weigh = (
  found: ReadonlySet<string>,
  terms: readonly string[],
  entry: Entry,
  corpus: Corpus,
) =>
  terms.reduce(
    (sum, term) =>
      sum + (found.has(term) ? corpus.weight(term) * (entry.title.has(term) ? 0.4 : 1) : 0),
    0,
  );

/** Lines as running text, each ended as a sentence. */
export const prose = (lines: readonly string[]): string =>
  lines
    .map((line, at) => (at === lines.length - 1 || /[.!?:;,]$/u.test(line) ? line : `${line}.`))
    .join(" ");

const isRow = (line: string) => /^[^:]{1,80}, [^:,]{1,60}: /u.test(line);
/** "Maya, Paid: 13.5, Left: 245" as "Maya: Paid 13.5, Left 245". */
export const rowOf = (line: string) =>
  line.replace(/, ([^:,]{1,60}): /u, ": $1 ").replace(/, ([^:,]{1,60}): /gu, ", $1 ");
/** One row of a table, with the name of the table that it is in. */
function bestRow(entry: Entry, terms: readonly string[], corpus: Corpus) {
  let heading = "";
  let best: { heading: string; line: string; score: number } | undefined;
  for (const line of linesOf(entry)) {
    if (!isRow(line)) {
      heading = line;
      continue;
    }
    // What the row itself says decides between rows; the table's name helps.
    const score =
      weigh(new Set(stems(line)), terms, entry, corpus) +
      weigh(new Set(stems(heading)), terms, entry, corpus) * 0.9;
    const own = stem(words(fold(line))[0] ?? "");
    // Asked about the table as a whole, its last line says the most.
    const whole = /^total\b/iu.test(line) && terms.every((term) => entry.title.has(term));
    const total = score + (terms.includes(own) ? 0.5 : 0) + (whole ? 5 : 0);
    if (total > (best?.score ?? 0)) best = { heading, line, score: total };
  }
  return best;
}

/** The lines of an entry that answer best: the closest match, with the next lines when it is short. */
export function bestPassage(entry: Entry, terms: readonly string[], corpus: Corpus): string {
  const lines = linesOf(entry, isDraft(entry) ? corpus.owner : undefined);
  if (!lines.length) return "";
  let best = 0;
  let top = 0;
  lines.forEach((line, index) => {
    const found = new Set(stems(line));
    const score = weigh(found, terms, entry, corpus);
    if (score > top) {
      top = score;
      best = index;
    }
  });
  let text = lines[best] as string;
  for (let index = best + 1; index < lines.length; index++) {
    const line = lines[index] as string;
    if ((top > 0 && text.length > 90 && !text.endsWith(":")) || text.length + line.length > LIMIT)
      break;
    text += /[.!?:;,]$/u.test(text) ? ` ${line}` : `. ${line}`;
  }
  return text;
}

/** A sentence that ends in a quotation has a full stop, inside the quotation or after it. */
export const ended = (text: string) => (/[^.!?…]”$/u.test(text) ? `${text}.` : text);

export function excerptOf(entry: Entry, terms: readonly string[], corpus: Corpus): string {
  const { item } = entry;
  const title = `${isDraft(entry) ? "Your draft " : ""}${quote(titleOf(item))}`;
  if (item.kind === "sheet") {
    const row = bestRow(entry, terms, corpus);
    if (row)
      return ended(
        `${title} says${row.heading ? `, under ${quote(row.heading, 80)}` : ""}: ${quote(rowOf(row.line), LIMIT)}`,
      );
  }
  if ((item.kind === "email" || item.kind === "chat") && item.from)
    return wrote(entry, terms, corpus);
  if (item.kind === "transaction" && item.amount) return spent(entry, corpus);
  const line = bestPassage(entry, terms, corpus);
  const by = fact(item, "by")?.value;
  if (!line && by) return `${title} is by ${clean(by, 80)}.`;
  if (!line) return `${title} is the closest match.`;
  if (item.kind === "contact")
    // The owner's own words about someone, never something that person said.
    return ended(`Your note about ${clean(item.title, 100)} says: ${quote(line, LIMIT + 60)}`);
  return ended(`${title} says: ${quote(line, LIMIT + 60)}`);
}

/** "Bob Meadow wrote in Lisbon weekend yesterday: “…”" */
export function wrote(entry: Entry, terms: readonly string[], corpus: Corpus): string {
  const { item } = entry;
  const author = corpus.isOwner(item.from) ? "You" : clean(item.from ?? "Someone", 80);
  const place =
    item.kind === "email"
      ? ` in ${quote(titleOf(item), 100)}`
      : item.group && item.group !== item.from
        ? ` in ${quote(item.group, 80)}`
        : "";
  const when = entry.date ? ` ${onDay(entry.date.day, corpus.calendar.today)}` : "";
  return ended(
    `${author} wrote${place}${when}: ${quote(bestPassage(entry, terms, corpus) || titleOf(item), 320)}`,
  );
}
