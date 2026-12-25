// AUTHORED-BY Claude Opus 5.6
/** The newest or oldest thing of a kind, and what was worked on when. */
import { type Moment, onDay } from "../calendar.js";
import { type Corpus, type Entry, fact } from "../corpus.js";
import type { PodItem, PodItemKind } from "../items.js";
import { amountOf, appName, capital, listed, quote, result, titleOf } from "../phrases.js";
import { type Answerer, asks, during, inPeriod } from "./common.js";

const FILES: readonly PodItemKind[] = ["document", "sheet", "slides", "note"];
interface Sort {
  readonly said: RegExp;
  readonly kinds: readonly PodItemKind[];
  readonly noun: string;
  readonly suits?: (item: PodItem) => boolean;
}
const typeOf = (item: PodItem) => fact(item, "type")?.value.toLowerCase();
const SORTS: readonly Sort[] = [
  {
    said: /^(?:photo|picture)s?$/u,
    kinds: ["media"],
    noun: "photo",
    suits: (item) => typeOf(item) === "photo",
  },
  {
    said: /^videos?$/u,
    kinds: ["media"],
    noun: "video",
    suits: (item) => typeOf(item) === "video",
  },
  { said: /^notes?$/u, kinds: ["note"], noun: "note" },
  { said: /^spreadsheets?$/u, kinds: ["sheet"], noun: "spreadsheet" },
  { said: /^(?:presentations?|slides|decks?)$/u, kinds: ["slides"], noun: "presentation" },
  { said: /^(?:documents?|docs?)$/u, kinds: ["document"], noun: "document" },
  { said: /^(?:bookmarks?|links?)$/u, kinds: ["bookmark"], noun: "bookmark" },
  { said: /^(?:journal|diary) entr(?:y|ies)$/u, kinds: ["journal"], noun: "journal entry" },
  { said: /^files?$/u, kinds: FILES, noun: "file" },
];
const NOUN =
  "photos?|pictures?|videos?|notes?|spreadsheets?|presentations?|slides|decks?|documents?|docs?|bookmarks?|links?|journal entr(?:y|ies)|diary entr(?:y|ies)|files?";
const WORKED =
  "(?:edit|edited|change|changed|work|worked|working|update|updated|open|opened|touch|touched|write|wrote|written|make|made|create|created|save|saved|add|added|take|took|taken)";

/** Photos and bookmarks have the day they were taken or saved; a file has the day it changed. */
const changed = (entry: Entry, corpus: Corpus): Moment | undefined =>
  ["media", "bookmark", "journal"].includes(entry.item.kind)
    ? entry.date
    : (corpus.calendar.read(entry.item.modified) ?? entry.date);

const ONE = new RegExp(
  `^(?:(?:what|which) (?:is|was) )?(?:(?:show me|find|open) )?(?:my|the) (latest|newest|most recent|last|oldest|first|earliest) (${NOUN})(?: (?:that )?(?:i|we)(?: have)? ${WORKED}(?: on)?| in my pod| i have)?$|^when did i last ${WORKED}(?: on)? (?:a|my|any) (${NOUN})$`,
  "u",
);
/** "What's my latest photo?" */
export const newestOne: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(context, ONE);
  if (!match || reading.period) return undefined;
  const noun = match[2] ?? match[3] ?? "";
  const sort = SORTS.find(({ said }) => said.test(noun));
  if (!sort) return undefined;
  const oldest = /^(?:oldest|first|earliest)$/u.test(match[1] ?? "");
  const found = corpus.entries
    .flatMap((entry) => {
      const at = changed(entry, corpus);
      return at && sort.kinds.includes(entry.item.kind) && (sort.suits?.(entry.item) ?? true)
        ? [{ entry, at }]
        : [];
    })
    .sort((a, b) => (b.at.at - a.at.at) * (oldest ? -1 : 1));
  const [first] = found;
  if (!first)
    return result(
      "not-found",
      `Your pod has no ${sort.noun} with a date.`,
      [],
      `Your ${sort.noun}s`,
    );
  // Several changed at one moment, such as when a pod was filled: none of them is the latest.
  const same = found.filter(({ at }) => at.at === first.at.at);
  const which = oldest ? "oldest" : "latest";
  const verb = ["media", "bookmark", "journal"].includes(first.entry.item.kind)
    ? first.entry.item.kind === "media"
      ? "taken"
      : first.entry.item.kind === "bookmark"
        ? "saved"
        : "written"
    : "last changed";
  const when = onDay(first.at.day, corpus.calendar.today);
  return result(
    "fact",
    same.length > 1
      ? `${capital(amountOf(same.length, sort.noun, sort.noun.replace(/y$/u, "ie").concat("s")))} share the ${which} time, ${verb} ${when}: ${listed(same.map(({ entry }) => quote(titleOf(entry.item), 80)))}.`
      : `Your ${which} ${sort.noun} is ${quote(titleOf(first.entry.item), 100)}, ${verb} ${when}.`,
    [...same, ...found.filter((one) => !same.includes(one)).slice(0, 5)].map(({ entry }) => entry),
    `The ${which} ${sort.noun}`,
  );
};

const WHAT = new RegExp(
  `^(?:what|which)(?: (${NOUN}))? (?:did|have|was|were|am) (?:i|we) (?:been )?(?:edit|edited|editing|change|changed|changing|work(?:ed|ing)? on|update|updated|updating)$|^(?:what|which) (${NOUN}) (?:has |have |was |were )?(?:been )?(?:changed|edited|updated)$`,
  "u",
);
/** "Which files did I edit today?" */
export const worked: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(context, WHAT);
  if (!match) return undefined;
  const noun = match[1] ?? match[2] ?? "file";
  const sort = SORTS.find(({ said }) => said.test(noun));
  if (!sort) return undefined;
  const { period } = reading;
  // "What am I working on?" is about tasks.
  if (!period && /\bam\b/u.test(reading.full)) return undefined;
  const found = corpus.entries
    .flatMap((entry) => {
      const at = changed(entry, corpus);
      return at &&
        sort.kinds.includes(entry.item.kind) &&
        (sort.suits?.(entry.item) ?? true) &&
        (!period || inPeriod(at, period))
        ? [{ entry, at }]
        : [];
    })
    .sort((a, b) => b.at.at - a.at.at);
  const understood = `${capital(sort.noun)}s by when they last changed${during(period)}`;
  if (!found.length)
    return result(
      "not-found",
      `No ${sort.noun} in your pod was last changed ${period?.label ?? "at a known time"}.`,
      [],
      understood,
    );
  const shown = period ? found : found.slice(0, 5);
  const { today } = corpus.calendar;
  return result(
    "list",
    `${capital(amountOf(shown.length, sort.noun))} ${period ? `last changed ${period.label}` : "changed most recently"}: ${listed(
      shown.map(
        ({ entry, at }) =>
          `${quote(titleOf(entry.item), 80)} in ${appName(entry.item.app)}${
            period && period.from === period.to
              ? ""
              : ` (${onDay(at.day, today)
                  .replace(/^on /u, "")
                  .replace(/^(today|yesterday),.*/u, "$1")})`
          }`,
      ),
      6,
    )}.`,
    shown.map(({ entry }) => entry),
    understood,
  );
};

/** "Where are the launch slides?" is a file, wherever its words are. */
export const whereIs: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    new RegExp(
      `^(?:where (?:is|are|did i (?:put|save|keep))|find|open|show me|do i have|have i got) (?:the |my |our |an? )?(.+) (${NOUN})(?: at)?$`,
      "u",
    ),
  );
  const sort = match && SORTS.find(({ said }) => said.test(match[2] ?? ""));
  if (!match || !sort || reading.period || ["media", "journal"].includes(sort.kinds[0] ?? ""))
    return undefined;
  const terms = corpus.stemsOf(match[1] ?? "").filter((term) => !reading.kindStems.has(term));
  if (!terms.length) return undefined;
  const all = corpus.entries.filter(({ item }) => sort.kinds.includes(item.kind));
  const called = all.filter(({ title }) => terms.every((term) => title.has(term)));
  const found = called.length ? called : all.filter((entry) => corpus.relevance(entry, terms).all);
  if (!found.length) return undefined;
  const parts = found.map(
    ({ item }) =>
      `${quote(titleOf(item), 80)} in ${appName(item.app)}${item.group && item.app === "drive" ? `, in the folder ${quote(item.group, 60)}` : ""}`,
  );
  return result(
    "list",
    called.length
      ? `${found.length === 1 ? "It is" : "I found"} ${listed(parts, 5)}.`
      : `No ${sort.noun} has that name. ${found.length === 1 ? "One mentions" : "These mention"} it: ${listed(parts, 5)}.`,
    found,
    `${capital(sort.noun)}s called ${quote(match[1] ?? "", 80)}`,
  );
};
