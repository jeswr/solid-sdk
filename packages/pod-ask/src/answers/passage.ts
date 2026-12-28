// AUTHORED-BY Claude Opus 5.6
/** The part of a text that answers best, and who wrote it. */
import { onDay } from "../calendar.js";
import { type Corpus, type Entry, fact, isDraft, passages } from "../corpus.js";
import { clean, quote, titleOf } from "../phrases.js";
import type { Reading } from "../reading.js";
import { fold, stem, stems, words } from "../words.js";
import { isOfTime, MOMENT, PRICE } from "./moments.js";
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
const set = (list: string): ReadonlySet<string> => new Set(list.split(/\s+/u));
/** "Best wishes", "Many thanks" and "Yours sincerely" are made of these alone. */
const CLOSING = set(
  "all best cheers faithfully from kind kindest love many our regards sincerely thank thanks truly very warm warmest wishes with you your yours again",
);
const CLOSES = /\b(?:best|cheers|faithfully|love|regards|sincerely|thanks?|truly|wishes)\b/u;
const isClosing = (line: string): boolean => {
  if (line.length > 60) return false;
  const said = words(fold(line));
  return (
    said.length > 0 &&
    said.length <= 4 &&
    !/[?:]$/u.test(line) &&
    said.every((word) => CLOSING.has(word)) &&
    CLOSES.test(said.join(" "))
  );
};
/** What somebody is, or which part of a business wrote. */
const ROLES = set(
  "accounts admin administrator assistant billing bookings care chair coach crew customer customers department deputy desk director doctor fraud head headmaster headmistress headteacher help helpdesk manager nurse office practice principal reception receptionist sales secretary security service services staff support teacher team treasurer",
);
const JOINING = set("a and at for from of on behalf the your x xx");
const HONORIFIC = /^(?:mr|mrs|ms|miss|mx|dr|prof|professor)\b/u;
/** Words with a capital that are not a name: what to do, when, and how things are. */
const TELLS = set(
  `add arrive ask book bring buy call cancelled check click closed come confirm delayed delivered do
  don't email find finished follow free get give go join keep leave left lunch breakfast dinner tea
  meet meeting message moved new no now ok okay open order park pay phone pick please read ready
  remember reply ring see send sold take tell text today tomorrow tonight try use visit wait wear yes
  yesterday monday tuesday wednesday thursday friday saturday sunday january february march april
  june july august september october november december`,
);
/** A short line of names and roles: nothing in it is a sentence, a number or a day. */
function isLabel(line: string): boolean {
  if (line.length > 60) return false;
  const said = words(fold(line));
  return (
    said.length > 0 &&
    said.length <= 6 &&
    !/\d|[?!:;]|^[^\p{L}]/u.test(line) &&
    !said.some((word) => TELLS.has(word)) &&
    line
      .split(/[^\p{L}\p{M}'’-]+/u)
      .every((word) => !word || /^\p{Lu}/u.test(word) || isPlain(fold(word)))
  );
}
const isPlain = (word: string) => ROLES.has(word) || JOINING.has(word);
/** Whether a last line is who wrote the email, when no "Best wishes," comes before it. */
function signsOff(line: string, before: readonly string[], sender: ReadonlySet<string>): boolean {
  const said = words(fold(line));
  const rest = said.filter((word) => !isPlain(word));
  const isRole = said.some((word) => ROLES.has(word));
  const isSender = rest.length > 0 && rest.every((word) => sender.has(word));
  if (isSender && isRole) return true;
  // "What to bring:" and "Who to ask?" are answered by the lines after them.
  const lead = before.findLast((one) => /[.!?:,)]$/u.test(one)) ?? "";
  if (!before.length || /[:?]$/u.test(lead)) return false;
  if (isSender) return true;
  if (!/[.!,)]$/u.test(before.at(-1) ?? "")) return false;
  const [name = "", role = "", more] = line.split(",");
  return (
    // "The raffle was won by the family below. Mrs Patel" is no signature of the school's office.
    (HONORIFIC.test(fold(line)) &&
      said.length <= 4 &&
      !/\b(?:below|follow(?:s|ing)|these|here|by)[.!,)]+$/iu.test(before.at(-1) ?? "")) ||
    (more === undefined &&
      words(role).length > 0 &&
      words(fold(role)).every(isPlain) &&
      words(name).length <= 3)
  );
}
/** The lines of an email without how it ends: "Best wishes," and who sent it. */
function unsigned(lines: readonly string[], author = ""): readonly string[] {
  const sender = new Set(words(fold(author)).filter((word) => !JOINING.has(word)));
  /** 2 for "Best wishes,", that any name may follow, and 1 for a line that is the sender's own. */
  const ends = (line: string, before: readonly string[]): 0 | 1 | 2 => {
    // "Best wishes, Bob" in one line.
    const comma = line.indexOf(",");
    const name = line.slice(comma + 1).trim();
    const isOneLine =
      comma > 0 &&
      isClosing(line.slice(0, comma)) &&
      isLabel(name) &&
      (!/\b(?:thank|cheers)/iu.test(line) || words(fold(name)).some((word) => sender.has(word)));
    if (isOneLine || isClosing(line)) return 2;
    return isLabel(line) && signsOff(line, before, sender) ? 1 : 0;
  };
  // Only labels follow the line that a signature begins with.
  let first = lines.length;
  let strange = false;
  for (let at = lines.length - 1; at >= Math.max(0, lines.length - 5); at--) {
    const line = lines[at] as string;
    const sure = ends(line, lines.slice(0, at));
    if (sure === 2 || (sure && !strange)) first = at;
    else if (!isLabel(line)) break;
    strange ||= !sure && !words(fold(line)).every((word) => isPlain(word) || sender.has(word));
  }
  const kept = lines.slice(0, first);
  // A message that is only thanks says that.
  return kept.length ? kept : lines.filter((line) => /\b(?:thank|cheers)/iu.test(line));
}
const bodyOf = ({ item }: Entry, author = item.from): readonly string[] => {
  const lines = passages(item.text ?? "");
  return item.kind === "email" ? unsigned(lines, author) : lines;
};
/** The readable lines of an entry, without the greeting and the signature of a letter. */
export const linesOf = (entry: Entry, author?: string): string[] =>
  bodyOf(entry, author).flatMap((typed) => {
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

/** What is only offered or guessed is no answer. "You may collect it from 4pm" is a yes, and
 * "in May" is a month. */
const GUESS =
  /\b(?:maybe|perhaps|might|(?<!\b(?:you|we|in|on|by|of|this|next|early|late|\d{1,2}(?:st|nd|rd|th)?) )may(?= \p{L})|not sure|no promises|who knows|hopefully|fingers crossed|only heard)\b/iu;
/** The parts of a sentence that tell something: nothing of a question, and no guess. */
const toldIn = (sentence: string) =>
  /\?["”']?$/u.test(sentence)
    ? ""
    : sentence
        .split(/(?<=[,;])\s+/u)
        .filter((clause) => !GUESS.test(clause))
        .join(" ");
/**
 * Whether what somebody else wrote only comes near to an answer: it asks the same, guesses, or has
 * a price or a time of something else. Quoting that beside the question reads as the answer.
 */
export function isNearMiss(
  entry: Entry,
  { full, period }: Pick<Reading, "full" | "period">,
  terms: readonly string[],
  corpus: Corpus,
): boolean {
  const { item, title, body } = entry;
  if (!["email", "chat"].includes(item.kind) || !item.from || corpus.isOwner(item.from))
    return false;
  const [kind, other] = /^(?:and )?how much (?:is|are|was|were|does|do|did|will|would)\b/u.test(
    full,
  )
    ? [PRICE, MOMENT]
    : /^(?:and )?(?:when|what (?:time|day|date))\b/u.test(full)
      ? [MOMENT, PRICE]
      : [];
  const wanted = terms.filter((term) => body.has(term) || title.has(term));
  const passage = bestPassage(entry, terms, corpus);
  if (period && MOMENT.test(passage) && !isOfTime(entry, passage, period, corpus)) return true;
  const sentences = passage.split(/(?<=[.!?])\s+/u);
  const has = (sentence: string | undefined, term: string) =>
    !!sentence && stems(sentence).includes(term);
  const told = sentences.map(toldIn);
  // What is only asked about is not told.
  if (
    !told.some(Boolean) ||
    wanted.some((term) => !title.has(term) && has(passage, term) && !has(told.join(" "), term))
  )
    return true;
  // It says something of it, in a way that is not known here as a price or a time.
  if (!kind || !(kind.test(passage) || other?.test(passage))) return false;
  const about = told.map((sentence) => wanted.some((term) => has(sentence, term)));
  return !told.some((sentence, at) => {
    if (!kind.test(sentence)) return false;
    // "It is ready. Collect it at 4pm": the sentence before says what this one is about.
    if (about[at] || about[at - 1])
      // "The return is still being arranged" tells of another one than "It leaves at 09:20".
      return wanted.every(
        (term) =>
          title.has(term) ||
          has(sentence, term) ||
          has(told[at - 1], term) ||
          !told.some((one) => has(one, term)),
      );
    return !about.includes(true) && (!wanted.length || wanted.some((term) => title.has(term)));
  });
}
/** Who wrote what comes near, without the words that could be taken for the answer. */
export function nearestOf({ item, date }: Entry, corpus: Corpus): string {
  const place = item.kind === "email" ? ` in ${quote(titleOf(item), 100)}` : "";
  const when = date ? ` ${onDay(date.day, corpus.calendar.today)}` : "";
  return `Nothing in your pod answers that. The closest is what ${clean(item.from ?? "somebody", 80)} wrote${place}${when}.`;
}
