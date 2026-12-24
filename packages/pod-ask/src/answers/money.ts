// AUTHORED-BY Claude Opus 5.6
/** Totals of what was paid and received. Currencies are never added together. */
import { endOfMonth, longDay, onDay, startOfMonth } from "../calendar.js";
import { type Corpus, type Entry, fact, passages } from "../corpus.js";
import { amountIn, type Measure, measured } from "../measures.js";
import type { Period } from "../period.js";
import { amountOf, clean, join, listed, money, quote, result, titleOf } from "../phrases.js";
import { fold, isStop, normalise, stem, stemmed, stems, words } from "../words.js";
import { type Answerer, about, during, having, inPeriod, typed } from "./common.js";
import { rowOf } from "./passage.js";

const isTransfer = ({ item }: Entry) => /^transfers?$/iu.test(item.group ?? "");
const value = ({ item }: Entry) => item.amount?.value ?? 0;

/** A sum in a single currency, to compare with another one. */
function sumOf(entries: readonly Entry[], exact: boolean): Measure | undefined {
  const [[currency, amount] = [], other] = totals(entries);
  return currency && amount !== undefined && !other ? { amount, currency, exact } : undefined;
}

/** Sums per currency, in ten-thousandths so that pennies add up exactly. */
function totals(entries: readonly Entry[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const entry of entries) {
    const currency = entry.item.amount?.currency ?? "";
    sums.set(currency, (sums.get(currency) ?? 0) + Math.round(Math.abs(value(entry)) * 10_000));
  }
  return new Map([...sums].map(([currency, sum]) => [currency, sum / 10_000]));
}
const written = (sums: Map<string, number>) =>
  join([...sums].map(([currency, sum]) => money(sum, currency)));

export function spent(entry: Entry, corpus: Corpus): string {
  const { amount } = entry.item;
  const day = entry.date ? ` ${onDay(entry.date.day, corpus.calendar.today)}` : "";
  if (!amount) return `${quote(titleOf(entry.item))}${day}.`;
  return `You ${amount.value < 0 ? "paid" : "received"} ${money(Math.abs(amount.value), amount.currency)}${day}: ${quote(titleOf(entry.item))}.`;
}

/** "How much is left in my groceries budget?" and "What is my bank balance?" */
export const balances: Answerer = ({ corpus, reading, claims }) => {
  const { full } = reading;
  // "How much have I got left for eating out?" is about a budget, when there is one of that name.
  const remaining =
    /\bhow much\b.*\b(?:left|remaining)\b|\bhow much (?:more )?can (?:i|we) (?:still )?spend\b/u.test(
      full,
    );
  const drop = stemmed(
    "budget balance bank money account left amount total current remain spend still",
  );
  const kept = reading.subject.filter((term) => !drop.has(term));
  const { period } = reading;
  const { today } = corpus.calendar;
  const budget =
    /\bbudgets?\b/u.test(full) ||
    (remaining &&
      kept.length > 0 &&
      corpus.entries.some(
        ({ item, title }) => fact(item, "budget") && kept.every((term) => title.has(term)),
      ));
  const balance =
    /\bbalances?\b|\bhow much (?:money )?(?:do i have|have i got|is there|is) (?:in|left in|saved)\b|\bhow much (?:money )?(?:do i have|have i got)\b(?! (?:to|spent|paid))|\b(?:what|how much) (?:is|are) (?:in )?my .*\b(?:savings|account)\b/u.test(
      full,
    );
  if (period?.to && period.to < today) return undefined;
  if (!budget && !balance) return undefined;
  // A budget is for this month, and for no other time.
  if (budget && period?.from === startOfMonth(today) && period.to === endOfMonth(period.from))
    claims.period();
  claims.says(
    /\b(?:remaining|spend|budgets?|balances?|bank|money|accounts?|left|amounts?|total|over|now|currently|current|saved|still)\b/gu,
  );
  const label = budget ? "budget" : "balance";
  const all = corpus.entries.filter(({ item }) => fact(item, label));
  // "Current account" is a name as well as a common word.
  const named = all.filter(({ title }) => /\bcurrent\b/u.test(full) && title.has(stem("current")));
  const found = (named.length && !kept.length ? named : all).filter(({ title }) =>
    kept.every((term) => title.has(term)),
  );
  if (!found.length) return undefined;
  const text = found.map(({ item }) => {
    const title = quote(titleOf(item));
    const planned = clean(fact(item, "budget")?.value ?? "", 40);
    const left = clean(fact(item, "left")?.value ?? "", 40);
    if (!budget) return `${title} has ${clean(fact(item, "balance")?.value ?? "", 40)}`;
    if (!left) return `${title} is ${planned}`;
    return left.startsWith("-")
      ? `${title} is ${left.slice(1)} over the ${planned} planned`
      : `${title} has ${left} left of ${planned}`;
  });
  const answer = result(
    found.length > 1 ? "list" : "fact",
    `${listed(text, 8)}.`,
    found,
    `${budget ? "Budgets" : "Account balances"}${about(reading, kept)}`,
  );
  const [only, ...others] = found as [Entry];
  const stated = fact(only.item, budget ? "left" : "balance")?.value ?? "";
  const sum = amountIn(stated);
  const amount = (sum?.amount ?? 0) * (stated.startsWith("-") ? -1 : 1);
  return measured(answer, sum && !others.length ? { ...sum, amount, exact: true } : undefined);
};

const WITHOUT =
  /\b(?:except(?: for)?|excluding|besides|other than|apart from|without|(?:not|anything|everything|all) (?:including|counting|but)|leaving out|ignoring)\b/gu;
/** The part of the question that says what to leave out. */
function excluded(full: string): string | undefined {
  const match = [...full.matchAll(WITHOUT)][0];
  return match && full.slice(match.index + match[0].length);
}
const MONEY_WORDS = new Set(
  "first small smallest lowest least less more usual typic spend pay buy cost pric money total amount earn incom receiv cash pound euro dollar expens cheap biggest larg largest high highest top averag purchas payment transaction out altogether overall sum bill each per category sort type".split(
    " ",
  ),
);

export const spending: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  // "How many emails have I received?" is not about money.
  if (reading.kind?.kinds.some((kind) => kind === "email" || kind === "chat")) return undefined;
  const cost = /\bcosts?\b|\bprice\b/u.test(full);
  const income = /\b(?:earn\w*|income|receive\w*|get paid|got paid|been paid|salary|wages)\b/u.test(
    full,
  );
  const spend =
    /\b(?:spen[dt]|spending|pay|paid|buy|bought|purchases?|payments?|transactions?|expenses?|outgoings|(?:biggest|largest|highest) bills?)\b/u.test(
      full,
    );
  const price = /\bhow much (?:is|are|was|were) (?:my|our|the)\b/u.test(full);
  if ((!cost && !income && !spend && !price) || /\bshould\b/u.test(full)) return undefined;
  // "What does Bob still need to pay?" is about his money, not the owner's.
  if (
    reading.mentions.some(({ said }) =>
      new RegExp(
        `\\b(?:do|does|did|has|have|can|will|should|is) ${normalise(said).replace(/[^a-z0-9 ]/gu, ".")}\\b`,
        "u",
      ).test(full),
    )
  )
    return undefined;
  const most = /\b(?:most|biggest|largest|highest|top)\b/u.test(full);
  const amounts =
    /\bhow much\b|\bhow many\b|\bwhat (?:did|have|do|is|was|were|are)\b|\btotal\b|\bmy (?:spending|income|expenses)\b|\bshow\b|\blist\b|\bwhich\b/u.test(
      full,
    ) ||
    most ||
    (spend && !/\bwhen\b|\bwho\b|\bwhere\b/u.test(full) && !/^(?:have|has|did|do)\b/u.test(full));
  if (!amounts) return undefined;
  claims.says(
    /\b(?:spen[dt]|spending|pay|paid|buy|bought|costs?|pric\w*|money|total|amounts?|earn\w*|income|incoming|receive\w*|purchases?|payments?|transactions?|expenses?|outgoings|out|altogether|overall|in all|sum|bills?|salary|wages|cash|made|make|need|bought)\b/gu,
  );
  claims.period();
  const without = excluded(full);
  // "Bills" says no more than "payments", unless the owner has a category of that name.
  const bills = corpus.entries.some(({ item }) =>
    [item.group, fact(item, "part of")?.value].some((name) => /^bills$/iu.test(name ?? "")),
  );
  const leaving = new Set(without === undefined ? [] : stemmed("apart leaving ignoring counting"));
  const terms = reading.subject.filter(
    (term) =>
      !leaving.has(term) &&
      (!MONEY_WORDS.has(term) || (bills && term === "bill")) &&
      !(income && ["salary", "wage"].includes(term)),
  );
  // Only all spending can leave something out: "trains, but not to Ghent" is not worked out.
  if (
    without !== undefined &&
    !(terms.length && terms.every((term) => stems(without).includes(term)))
  )
    return undefined;
  const pool = corpus.entries.filter(
    (entry) =>
      entry.item.kind === "transaction" &&
      entry.item.amount &&
      !isTransfer(entry) &&
      (!period || inPeriod(entry.date, period)),
  );
  if (!corpus.entries.some(({ item }) => item.kind === "transaction"))
    return cost ? priceInText(context) : undefined;
  // A category that has the same name as the subject decides alone; else any payment that matches.
  const filed = (entry: Entry, label: string | undefined) => {
    const parts = new Set(
      words(normalise(label ?? ""))
        .filter((word) => !isStop(word))
        .map(stem),
    );
    return (
      parts.size > 0 &&
      terms.length === parts.size &&
      terms.every((term) => parts.has(term)) &&
      !!entry
    );
  };
  const inCategory = terms.length
    ? corpus.entries.filter(
        (entry) =>
          entry.item.kind === "transaction" &&
          (filed(entry, entry.item.group) || filed(entry, fact(entry.item, "part of")?.value)),
      )
    : [];
  const category = new Set(inCategory);
  let matches = !terms.length
    ? pool
    : pool.filter((entry) =>
        category.size ? category.has(entry) : corpus.relevance(entry, terms).all,
      );
  // "Groceries and rent" are two things, and no payment is both.
  let several = "";
  if (!matches.length && terms.length > 1 && claims.says(/\b(?:and|or)\b/gu)) {
    const each = terms.map((term) => {
      const own = pool.filter(({ item }) =>
        [item.group, fact(item, "part of")?.value].some((name) => stems(name ?? "").includes(term)),
      );
      return own.length ? own : pool.filter((entry) => corpus.relevance(entry, [term]).all);
    });
    if (each.every((own) => own.length)) {
      matches = [...new Set(each.flat())];
      several = join(terms.map((term) => typed(reading, [term])));
      claims.terms(terms);
    }
  }
  if (!matches.length && !category.size && terms.length) {
    // "The hotel in Ghent" is a booking, and its payment carries the name of the booking.
    const names = having(corpus, terms, ["booking"]).map(({ entry }) =>
      stems(entry.item.title.replace(/\([^)]*\)/gu, "")),
    );
    matches = pool.filter(({ title }) =>
      names.some((name) => name.length > 1 && name.every((term) => title.has(term))),
    );
  }
  // "Anything but groceries": all of it without what these words found.
  const outside = without !== undefined && matches.length > 0;
  if (outside) {
    claims.says(WITHOUT);
    claims.terms(terms);
    const left = new Set(matches);
    matches = pool.filter((entry) => !left.has(entry));
  }
  const out = matches.filter((entry) => value(entry) < 0);
  const back = matches.filter((entry) => value(entry) > 0);
  const chosen = income ? back : out;
  const byDate = [...chosen].sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  const { today } = corpus.calendar;
  const topic = typed(reading, terms);
  const categoryName = inCategory[0]
    ? filed(inCategory[0], inCategory[0].item.group)
      ? inCategory[0].item.group
      : fact(inCategory[0].item, "part of")?.value
    : undefined;
  const filedAs = several || (categoryName ? clean(categoryName, 60).toLowerCase() : `“${topic}”`);
  const on = !topic ? "" : outside ? `, leaving out ${filedAs},` : ` on ${filedAs}`;
  const understood = `${income ? "Money received" : "Spending"}${topic ? (outside ? ` that is not ${filedAs}` : categoryName ? ` in ${clean(categoryName, 60)}` : ` that mentions “${topic}”`) : ""}${during(period)}`;
  if (!chosen.length) {
    // A word that is nowhere has its own answer.
    if (terms.length > 1 && !terms.every((term) => corpus.knows(term))) return undefined;
    if (price && !cost && !spend) return undefined;
    if (!category.size && terms.length) {
      const price = priceInText(context);
      if (price) return price;
      if (cost || !pool.length) return undefined;
    }
    return result(
      "not-found",
      !income && topic && !category.size && !outside
        ? `I found no payment that mentions “${topic}”${say(period)}.`
        : `Your pod shows ${income ? "no money received" : `no spending${on}`}${say(period)}.`,
      [],
      understood,
    );
  }
  if (price && !cost && !spend && !income && !outside) {
    claims.terms(terms);
    const [last] = byDate as [Entry];
    const { amount } = last.item;
    // "The electricity bill" can be found under another word, so say what it was paid to.
    const literal = new Set(words(fold(last.item.title)));
    const known = reading.said.some(({ word }) => literal.has(fold(word)));
    const filed = [last.item.group, fact(last.item, "part of")?.value].some((name) =>
      terms.every((term) => stems(name ?? "").includes(term)),
    );
    return measured(
      result(
        "fact",
        `Your last payment for ${quote(topic, 60)} was ${money(Math.abs(value(last)), amount?.currency ?? "")}${last.date ? ` ${onDay(last.date.day, today)}` : ""}${known || filed ? "" : `, to ${quote(titleOf(last.item), 80)}`}.`,
        byDate,
        `The last payment for ${quote(topic, 60)}`,
      ),
      sumOf([last], false),
    );
  }
  if (most && !income) {
    claims.says(/\b(?:most|biggest|largest|highest|top|expensive|each|category)\b/gu);
    if (/\bon\b/u.test(full) && /\bmost\b/u.test(full) && !/\bmost expensive\b/u.test(full)) {
      const groups = new Map<string, Entry[]>();
      for (const entry of chosen) {
        const name = `${entry.item.group ?? "No category"}\u0000${entry.item.amount?.currency}`;
        groups.set(name, [...(groups.get(name) ?? []), entry]);
      }
      const ranked = [...groups]
        .map(([name, entries]) => ({
          name: name.split("\u0000")[0] as string,
          entries,
          sums: totals(entries),
        }))
        .sort((a, b) => ([...b.sums.values()][0] ?? 0) - ([...a.sums.values()][0] ?? 0));
      const currencies = new Set(chosen.map(({ item }) => item.amount?.currency));
      if (currencies.size === 1)
        return result(
          "total",
          `You spent the most on ${clean(ranked[0]?.name ?? "", 60).toLowerCase()}${say(period)}: ${written(ranked[0]?.sums ?? new Map())}.${
            ranked[1]
              ? ` Next: ${listed(
                  ranked
                    .slice(1, 4)
                    .map(({ name, sums }) => `${clean(name, 60).toLowerCase()}, ${written(sums)}`),
                  3,
                )}.`
              : ""
          }`,
          ranked[0]?.entries ?? [],
          `Spending by category${during(period)}`,
        );
    }
    const largest = [...new Set(chosen.map(({ item }) => item.amount?.currency))].map(
      (currency) =>
        chosen
          .filter(({ item }) => item.amount?.currency === currency)
          .sort((a, b) => value(a) - value(b))[0] as Entry,
    );
    return result(
      "fact",
      `Your biggest payment${on}${say(period)} was ${join(largest.map((entry) => `${money(Math.abs(value(entry)), entry.item.amount?.currency ?? "")} for ${quote(titleOf(entry.item))}${entry.date ? ` on ${longDay(entry.date.day, today)}` : ""}`))}.`,
      largest,
      `Biggest payment${on}${during(period)}`,
    );
  }
  const first = byDate.at(-1)?.date?.day;
  const range = period
    ? say(period)
    : first && chosen.length > 1
      ? ` since ${longDay(first, today)}`
      : first
        ? ` ${onDay(first, today)}`
        : "";
  if (/\bhow many\b/u.test(full))
    return measured(
      result(
        "total",
        `You ${income ? "received" : "made"} ${amountOf(chosen.length, "payment")}${on}${range}, ${written(totals(chosen))} in all.`,
        byDate,
        understood,
      ),
      { amount: chosen.length, exact: true },
    );
  const text = [
    `You ${income ? "received" : "spent"} ${written(totals(chosen))}${on}${range}${chosen.length > 1 ? `, in ${amountOf(chosen.length, "payment")}` : `: ${quote(titleOf(chosen[0]?.item ?? ({ title: "" } as Entry["item"])))}`}.`,
  ];
  if (
    !income &&
    chosen.length > 1 &&
    /\bwhich\b|\blist\b|\bshow\b|\bwhat did (?:i|we) (?:buy|pay)\b/u.test(full)
  )
    text.push(
      `The biggest: ${listed(
        [...chosen]
          .sort((a, b) => value(a) - value(b))
          .slice(0, 4)
          .map((entry) => `${quote(titleOf(entry.item), 80)}, ${written(totals([entry]))}`),
      )}.`,
    );
  if (!income && !outside && terms.length && back.length)
    text.push(`You also got ${written(totals(back))} back.`);
  return measured(result("total", text.join(" "), byDate, understood), sumOf(chosen, !cost));
};
function say(period: Period | undefined): string {
  if (!period) return "";
  return /^[A-Z]/u.test(period.label) ? ` from ${period.label}` : ` ${period.label}`;
}

const AMOUNT =
  /(?:[£$€¥]\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:GBP|EUR|USD|pounds|euros|dollars)\b)/u;
/** A price written in an email, note or sheet, quoted from it. */
const priceInText: Answerer = ({ corpus, reading }) => {
  const terms = reading.subject.filter((term) => !MONEY_WORDS.has(term));
  if (!terms.length) return undefined;
  const people = reading.mentions.flatMap(({ stems }) => stems);
  const found = having(corpus, terms)
    .flatMap(({ entry, score }) => {
      const lines = passages(entry.item.text ?? "").filter((line) => AMOUNT.test(line));
      const best =
        lines.find((line) => {
          const parts = new Set(stems(line));
          return terms.every((term) => parts.has(term));
        }) ??
        lines.find((line) => /\btotal|\bpaid|\bprice|\bcost/iu.test(line)) ??
        (lines.length === 1 ? lines[0] : undefined);
      const parts = new Set(stems(best ?? ""));
      return best && people.every((name) => parts.has(name) || entry.title.has(name))
        ? [{ entry, line: best, score }]
        : [];
    })
    .sort((a, b) => b.score - a.score || (b.entry.date?.at ?? 0) - (a.entry.date?.at ?? 0));
  const [first] = found;
  if (!first) return undefined;
  const sum = amountIn(first.line);
  return measured(
    result(
      "excerpt",
      `${quote(titleOf(first.entry.item))} says ${quote(first.line)}`,
      found.slice(0, 5).map(({ entry }) => entry),
      `What something cost${about(reading, terms)}`,
    ),
    sum && { ...sum, exact: false },
  );
};

/** "Who paid for the flights?" is in a table that has a column for it. */
export const payer: Answerer = ({ corpus, reading }) => {
  if (!/\bwho (?:has |have )?(?:paid|pays?|bought)\b/u.test(reading.full)) return undefined;
  const terms = reading.subject.filter((term) => !["pay", "buy"].includes(term));
  if (!terms.length || reading.period) return undefined;
  const found = corpus.entries
    .filter(({ item }) => item.kind === "sheet")
    .flatMap((entry) => {
      const line = passages(entry.item.text ?? "").find((row) => {
        const [thing = "", ...cells] = row.split(", ");
        const name = new Set(stems(thing));
        return (
          terms.every((term) => name.has(term)) &&
          cells.some((cell) => /^(?:who )?paid\b[^:]*: \D/iu.test(cell))
        );
      });
      return line ? [{ entry, line }] : [];
    });
  const [first] = found;
  if (!first) return undefined;
  return result(
    "excerpt",
    `${quote(titleOf(first.entry.item))} says: ${quote(rowOf(first.line))}.`,
    found.map(({ entry }) => entry),
    `Who paid${about(reading, terms).replace(/^ about/u, " for")}`,
  );
};
