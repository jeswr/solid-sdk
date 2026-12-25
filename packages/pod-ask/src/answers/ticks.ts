// AUTHORED-BY Claude Opus 5.6
/** Lists with boxes to tick in notes and documents: what is left, what is done, and one line. */
import type { Entry } from "../corpus.js";
import type { PodCheck } from "../items.js";
import { amountOf, capital, clean, listed, quote, result, titleOf } from "../phrases.js";
import { stem, stemmed, stems } from "../words.js";
import { type Answerer, during, STILL_TO_DO } from "./common.js";

/** What people do with the things on a list. "To pack" is about a list called "Packing". */
const ACTS =
  "pack book buy bring get do decide agree finish print collect borrow mend fix ask order make plant check sort arrange test choose settle read take";
const ACT = stemmed(ACTS);
const LEFT =
  /\b(?:still|left|remaining|remains?|outstanding|yet|to go|unticked|unchecked|unfinished|incomplete|missing|not (?:yet )?(?:been )?(?:done|ticked|checked|finished|packed|booked|bought|crossed)|(?:have|has|had|need|needs) to|(?:have|has) (?:i|we) (?:still )?got to|need|open)\b/gu;
const DONE =
  /\b(?:ticked(?: off)?|checked off|crossed off|done|already|finished|complete|completed|(?:so far))\b/gu;
const LIST =
  /\b(?:check ?lists?|lists?|to-?dos?|tick(?:ed)?|unticked|boxes|items?|things?|points?|notes?|documents?|docs?)\b/gu;
const LITTLE = stemmed(
  "checklist list todo tick ticked untick unticked box boxes item thing point note document doc cross crossed off left remain remaining outstand outstanding still yet done finish finished complete completed already open need everything unfinished incomplete missing check checked unchecked",
);
const open = (checks: readonly PodCheck[]) => checks.filter(({ done }) => !done);
const lines = (checks: readonly PodCheck[]) =>
  listed(
    checks.map(({ text }) => quote(text, 120)),
    12,
  );
const isArchived = ({ item }: Entry) =>
  !!item.facts?.some(({ label, value }) => label === "status" && value === "archived");

export const ticks: Answerer = ({ corpus, reading, claims }) => {
  const { full, period, subject, mentions } = reading;
  if (reading.kind && !/^(?:note|document|task|trip)$/u.test(reading.kind.one)) return undefined;
  const all = corpus.entries.filter(({ item }) => item.checks?.length);
  if (!all.length || period || /^(?:why|when|where|who|how (?!many|much))\b/u.test(full))
    return undefined;
  const kept = subject.filter((term) => !LITTLE.has(term));
  // "The launch plan" is the name of one, though "plan" alone says little.
  const spoken = ` ${stems(full).join(" ")} `;
  const isCalled = ({ item }: Entry) =>
    stems(item.title).length > 1 && spoken.includes(` ${stems(item.title).join(" ")} `);
  const acts = kept.filter((term) => ACT.has(term));
  const things = kept.filter((term) => !ACT.has(term));
  // Everything a list is about: its name, its text and the folder or trip that it is in.
  const about = (entry: Entry, terms: readonly string[]) =>
    terms.length > 0 && corpus.relevance(entry, terms).all;
  const hasAct = ({ title }: Entry) => Number(acts.some((term) => title.has(term)));
  // "What do I still need to pack?" is about a list whose name has that word in it.
  const lists = all
    .filter(
      (entry) =>
        kept.some((term) => entry.title.has(term)) &&
        (about(entry, kept) ||
          (about(entry, things) && things.some((term) => entry.title.has(term)))),
    )
    .sort(
      (a, b) =>
        Number(isCalled(b)) - Number(isCalled(a)) ||
        hasAct(b) - hasAct(a) ||
        Number(isArchived(a)) - Number(isArchived(b)) ||
        kept.filter((term) => b.title.has(term)).length -
          kept.filter((term) => a.title.has(term)).length ||
        a.title.size - b.title.size,
    );

  // "Have I packed my passport?", "Is the gate mended?": one line of a list.
  if (/^(?:have|has|did|is|are|was|were|do (?:i|we) still)\b/u.test(full) && kept.length) {
    const has = (text: string, terms: readonly string[]) => {
      const words = new Set(stems(text));
      return terms.every((term) => words.has(term));
    };
    const found = all
      .filter((entry) => !isArchived(entry))
      .flatMap((entry) =>
        (entry.item.checks as readonly PodCheck[]).flatMap((check) => {
          // The act can be in the name of the list: "Find passport", in "Packing for Lisbon".
          const inList = acts.filter((term) => entry.title.has(term));
          const terms = kept.filter((term) => !inList.includes(term));
          // "Ask Dana about the ferry", in "Things to book", is ticked when she was asked.
          if (
            inList.length &&
            /^(?:ask|tell|call|ring|email|text|message|check|look|find out|remind|research|compare|think|decide)\b/iu.test(
              check.text,
            )
          )
            return [];
          return things.length > 0 &&
            terms.length > 0 &&
            has(check.text, terms) &&
            (acts.length > 0 ||
              full.search(DONE) >= 0 ||
              // "Have I found my passport?" is about the line "Find passport".
              full.split(" ").some((word) => stem(word) === stems(check.text)[0]))
            ? [{ entry, check }]
            : [];
        }),
      );
    if (found.length && found.length <= 4) {
      const [first] = found as [(typeof found)[number]];
      claims.terms(kept);
      claims.says(LEFT);
      claims.says(DONE);
      const same = found.every(({ check }) => check.done === first.check.done);
      return result(
        "fact",
        `${same ? (STILL_TO_DO.test(full) ? (first.check.done ? "No. " : "Yes. ") : first.check.done ? "Yes. " : "Not yet. ") : ""}${found
          .map(
            ({ entry, check }) =>
              `${quote(check.text, 120)} is ${check.done ? "ticked" : "not ticked"} in ${quote(titleOf(entry.item), 80)}`,
          )
          .join("; ")}.`,
        found.map(({ entry }) => entry),
        "Lines with a box to tick",
      );
    }
  }

  const [list, next] = lists;
  // "Have I packed yet?" is about the act, unless it says which list.
  if (!list || (/^(?:have|has|did|is|are|was|were)\b/u.test(full) && !isCalled(list)))
    return undefined;
  const unticked =
    /\bnot\b.*\b(?:done|ticked|checked|finished|packed|booked|bought|crossed)\b|\bunticked\b/u.test(
      full,
    );
  const wantsLeft =
    unticked || (full.search(LEFT) >= 0 && !/\b(?:ticked|crossed|checked) off\b/u.test(full));
  const wantsDone =
    !wantsLeft &&
    (full.search(DONE) >= 0 ||
      // "What have I packed?" is not all that is on the list.
      /^(?:what|which)(?: \p{L}+)? have (?:i|we) (?:packed|bought|got|booked|collected)\b/u.test(
        full,
      ));
  if (!wantsLeft && !wantsDone) return undefined;
  // The list has to be the one that is meant: named by an act, by the word "list", or in full.
  const named =
    hasAct(list) > 0 ||
    full.search(LIST) >= 0 ||
    isCalled(list) ||
    [...list.title].filter((term) => kept.includes(term)).length > 1;
  if (!named) return undefined;
  if (mentions.length && !mentions.every(({ stems }) => corpus.relevance(list, stems).all))
    return undefined;
  claims.says(LEFT);
  claims.says(DONE);
  claims.says(LIST);
  claims.says(/\bnot\b/gu);
  claims.terms(kept);
  // Two lists that fit as well as each other are both said.
  const fits = (entry: Entry) => kept.filter((term) => entry.title.has(term)).length;
  const chosen =
    next &&
    !isArchived(next) &&
    isCalled(next) === isCalled(list) &&
    hasAct(next) === hasAct(list) &&
    fits(next) === fits(list) &&
    about(next, kept)
      ? [list, next]
      : [list];
  const text = chosen.map((entry) => {
    const checks = entry.item.checks as readonly PodCheck[];
    const left = open(checks);
    const ticked = checks.filter(({ done }) => done);
    const title = quote(titleOf(entry.item), 80);
    if (wantsDone)
      return ticked.length
        ? `Ticked in ${title}: ${lines(ticked)}. ${left.length ? `${capital(amountOf(left.length, "line"))} ${left.length === 1 ? "is" : "are"} left.` : "Nothing is left."}`
        : `Nothing in ${title} is ticked yet.`;
    return left.length
      ? `Not ticked in ${title}: ${lines(left)}.${
          // "What do I need to pack?" asks for all of it, and "what is left?" does not.
          ticked.length && !unticked && !/\b(?:left|still|yet|remain\w*|outstanding)\b/u.test(full)
            ? ` Already ticked: ${lines(ticked)}.`
            : ""
        }`
      : `Everything in ${title} is ticked.`;
  });
  return result(
    chosen.length === 1 && text[0]?.startsWith("Everything") ? "fact" : "list",
    text.join(" "),
    chosen,
    `${wantsDone ? "What is ticked" : "What is not ticked"} in ${clean(titleOf(list.item), 80)}${during(period)}`,
  );
};
