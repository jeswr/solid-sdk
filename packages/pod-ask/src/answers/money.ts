// AUTHORED-BY Claude Opus 5.6
/** Totals of what was paid and received. Currencies are never added together. */
import { endOfMonth, longDay, onDay, startOfMonth } from "../calendar.js";
import { type Corpus, type Entry, fact, passages } from "../corpus.js";
import { amountIn, type Measure, measured } from "../measures.js";
import type { Period } from "../period.js";
import {
  amountOf,
  bookingType,
  capital,
  clean,
  join,
  listed,
  money,
  quote,
  result,
  titleOf,
} from "../phrases.js";
import { fold, isStop, normalise, stem, stemmed, stems, words } from "../words.js";
import { type Answerer, about, type Context, during, having, inPeriod, typed } from "./common.js";
import { rowOf } from "./passage.js";

export const isTransfer = ({ item }: Entry) => /^transfers?$/iu.test(item.group ?? "");
export const value = ({ item }: Entry) => item.amount?.value ?? 0;

/** A sum in a single currency, to compare with another one. */
function sumOf(entries: readonly Entry[], exact: boolean): Measure | undefined {
  const [[currency, amount] = [], other] = totals(entries);
  return currency && amount !== undefined && !other ? { amount, currency, exact } : undefined;
}

/**
 * The payments that these are, or are parts of. Of one that is split between categories, the parts
 * that are here are added up.
 */
export function payments(entries: readonly Entry[]): Entry[] {
  const all = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = entry.item.part?.payment ?? entry.item.url;
    all.set(key, [...(all.get(key) ?? []), entry]);
  }
  return [...all.values()].map((parts) => {
    const [first] = parts as [Entry];
    const { part, amount } = first.item;
    if (!part || !amount) return first;
    const sum = parts.reduce((sum, entry) => sum + Math.round(value(entry) * 10_000), 0) / 10_000;
    return { ...first, item: { ...first.item, amount: { ...amount, value: sum } } };
  });
}
/** The whole payment that this is a part of, or else itself. */
export function wholeOf(entry: Entry, corpus: Corpus): Entry {
  const { part } = entry.item;
  if (!part) return entry;
  const all = corpus.entries.filter(({ item }) => item.part?.payment === part.payment);
  return payments(all)[0] ?? entry;
}
/** Whether money came in. The discount in a bill that is split between categories did not. */
export const cameIn = (entry: Entry, corpus: Corpus): boolean =>
  value(entry) > 0 && value(wholeOf(entry, corpus)) > 0;
/** Sums per currency, in ten-thousandths so that pennies add up exactly. */
export function totals(entries: readonly Entry[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const entry of entries) {
    const currency = entry.item.amount?.currency ?? "";
    sums.set(currency, (sums.get(currency) ?? 0) + Math.round(Math.abs(value(entry)) * 10_000));
  }
  return new Map([...sums].map(([currency, sum]) => [currency, sum / 10_000]));
}
export const written = (sums: Map<string, number>) =>
  join([...sums].map(([currency, sum]) => money(sum, currency)));

export function spent(found: Entry, corpus: Corpus): string {
  // Somebody who finds one part of a split payment asked about the payment.
  const entry = wholeOf(found, corpus);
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
    "owe owed budget balance bank money account left amount total current remain spend still net worth altogether overall over exceed overspent",
  );
  const kept = reading.subject.filter((term) => !drop.has(term));
  const { period } = reading;
  const { today } = corpus.calendar;
  const budget =
    /\bbudgets?\b|\boverspent\b/u.test(full) ||
    (remaining &&
      kept.length > 0 &&
      corpus.entries.some(
        ({ item, title }) => fact(item, "budget") && kept.every((term) => title.has(term)),
      ));
  const balance =
    /\bbalances?\b|\bnet worth\b|\bhow much (?:money )?(?:do i have|have i got|is there|is) (?:in|left in|saved)\b|\bhow much (?:money )?(?:do i have|have i got)\b(?! (?:to|spent|paid))|\b(?:what|how much) (?:is|are) (?:in )?my .*\b(?:savings|account)\b|\bhow much (?:do i|have i got to|is) (?:still )?owed? on (?:my|the)\b/u.test(
      full,
    );
  if (period?.to && period.to < today) return undefined;
  if (!budget && !balance) return undefined;
  // A budget is for this month, and for no other time.
  if (budget && period?.from === startOfMonth(today) && period.to === endOfMonth(period.from))
    claims.period();
  claims.says(
    /\b(?:owed?|right now|remaining|spend|budgets?|balances?|bank|money|accounts?|left|amounts?|total|over|now|currently|current|saved|still)\b/gu,
  );
  const label = budget ? "budget" : "balance";
  const all = corpus.entries.filter(({ item }) => fact(item, label));
  // "Current account" is a name as well as a common word.
  const named = all.filter(({ title }) => /\bcurrent\b/u.test(full) && title.has(stem("current")));
  const found = (named.length && !kept.length ? named : all).filter(({ title }) =>
    kept.every((term) => title.has(term)),
  );
  if (!found.length) return undefined;
  // "Am I over budget on anything?" names only those that are.
  const under = budget && claims.says(/\b(?:not (?:i |we )?over|under|within)\b/gu);
  if (
    under ||
    (budget &&
      claims.says(
        /\bover (?:my |the )?budget\b|\bbudgets?\b.*\bover\b|\boverspent\b|\bexceeded\b/gu,
      ))
  ) {
    claims.says(/\b(?:any|anything|anywhere|which|am|have)\b/gu);
    const over = found.filter(({ item }) => fact(item, "left")?.value.startsWith("-"));
    if (under && !kept.length) {
      const fine = found.filter((entry) => !over.includes(entry));
      return result(
        fine.length ? "list" : "not-found",
        fine.length
          ? `${capital(amountOf(fine.length, "budget"))} ${fine.length === 1 ? "is" : "are"} not overspent: ${listed(
              fine.map(({ item }) => quote(titleOf(item))),
              14,
            )}.`
          : "All of your budgets are overspent.",
        fine,
        "Budgets that are not overspent",
      );
    }
    return result(
      over.length || kept.length ? "fact" : "not-found",
      over.length
        ? `${kept.length ? "Yes. " : ""}${listed(
            over.map(
              ({ item }) =>
                `${quote(titleOf(item))} is ${clean(fact(item, "left")?.value ?? "", 40).slice(1)} over the ${clean(fact(item, "budget")?.value ?? "", 40)} planned`,
            ),
            8,
          )}.`
        : kept.length
          ? `No. ${listed(found.map(({ item }) => `${quote(titleOf(item))} has ${clean(fact(item, "left")?.value ?? "", 40)} left`))}.`
          : "None of your budgets is overspent.",
      over.length ? over : kept.length ? found : [],
      `Budgets that are overspent${about(reading, kept)}`,
    );
  }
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
  const inAll =
    others.length > 0 && /\b(?:total|altogether|in all|overall|net worth|worth)\b/u.test(full);
  if (inAll) {
    claims.says(/\b(?:altogether|in all|overall|net|worth)\b/gu);
    const sums = found.map(({ item }) => signed(fact(item, budget ? "left" : "balance")?.value));
    const currency = sums[0]?.currency;
    if (currency && sums.every((sum) => sum?.currency === currency)) {
      const all = sums.reduce((sum, each) => sum + Math.round((each?.amount ?? 0) * 100), 0) / 100;
      return measured(
        {
          ...answer,
          text: `${money(all, currency)}${budget ? " is left" : ""} in all. ${answer.text}`,
        },
        { amount: all, currency, exact: true },
      );
    }
  }
  const stated = fact(only.item, budget ? "left" : "balance")?.value ?? "";
  const sum = amountIn(stated);
  const amount = (sum?.amount ?? 0) * (stated.startsWith("-") ? -1 : 1);
  return measured(answer, sum && !others.length ? { ...sum, amount, exact: true } : undefined);
};

/** "-£615.20" as a number below zero. */
function signed(text = ""): { amount: number; currency: string } | undefined {
  const sum = amountIn(text);
  return sum && { ...sum, amount: text.startsWith("-") ? -sum.amount : sum.amount };
}

const WITHOUT =
  /\b(?:except(?: for)?|excluding|besides|other than|apart from|without|(?:not|anything|everything|all) (?:including|counting|but)|leaving out|ignoring)\b/gu;
/** The part of the question that says what to leave out. */
function excluded(full: string): string | undefined {
  const match = [...full.matchAll(WITHOUT)][0];
  return match && full.slice(match.index + match[0].length);
}
export const MONEY_WORDS = new Set(
  "first small smallest lowest least less more usual typic spend pay buy cost pric money total amount earn incom receiv cash pound euro dollar zloty swiss franc yen expens cheap biggest larg largest high highest top averag purchas payment transaction out altogether overall sum bill each per category sort type refund".split(
    " ",
  ),
);

interface Picked {
  readonly matches: readonly Entry[];
  /** The same, with each category's part of a split payment by itself. */
  readonly parts: readonly Entry[];
  /** What the payments have in common, for "on groceries" or "on “bakery”". */
  readonly filedAs: string;
  /** Set when a category of the pod decided. */
  readonly category?: string;
}
/** The payments that these words mean. */
export function pick(
  { corpus, reading, claims }: Context,
  terms: readonly string[],
  pool: readonly Entry[],
): Picked {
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
  let matches: readonly Entry[] = !terms.length
    ? pool
    : pool.filter((entry) =>
        category.size ? category.has(entry) : corpus.relevance(entry, terms).all,
      );
  // "Groceries and rent" are two things, and no payment is both.
  let several = "";
  if (!matches.length && terms.length > 1 && claims.says(/\b(?:and|or)\b/gu)) {
    // "Council tax" is one of them, when that is what a category is called.
    const names = new Map<string, readonly string[]>();
    for (const { item } of pool)
      for (const name of [item.group, fact(item, "part of")?.value]) {
        const parts = stems(name ?? "").filter((word) => !isStop(word));
        if (name && parts.length > 1 && parts.every((part) => terms.includes(part)))
          names.set(clean(name, 60).toLowerCase(), parts);
      }
    const inName = new Set([...names.values()].flat());
    const single = terms.filter((term) => !inName.has(term));
    const each = [...single.map((term) => [term]), ...names.values()].map((parts) => {
      const own = pool.filter(({ item }) =>
        [item.group, fact(item, "part of")?.value].some((name) =>
          parts.every((part) => stems(name ?? "").includes(part)),
        ),
      );
      return own.length ? own : pool.filter((entry) => corpus.relevance(entry, parts).all);
    });
    if (each.every((own) => own.length)) {
      matches = [...new Set(each.flat())];
      several = join([...single.map((term) => typed(reading, [term])), ...names.keys()]);
      claims.terms(terms);
    }
  }
  if (!matches.length && !category.size && terms.length) {
    // "The hotel in Ghent" is a booking, and its payment carries the name of the booking.
    // A room is not a train because the trip is called "Ghent by train".
    const types = terms.filter((term) => ["train", "flight", "stay"].includes(term));
    const bookings = having(corpus, terms, ["booking"]).filter(({ entry: { item } }) =>
      types.every((type) => bookingType(item) === type),
    );
    const names = bookings.map(({ entry }) => stems(entry.item.title.replace(/\([^)]*\)/gu, "")));
    matches = pool.filter(({ title }) =>
      names.some((name) => name.length > 1 && name.every((term) => title.has(term))),
    );
    // The train to Ghent was paid to a railway: "Example Rail · Ghent return".
    const things = terms.filter((term) => !types.includes(term));
    if (!matches.length && types.length && things.length)
      matches = pool.filter(({ title }) =>
        bookings.some(({ entry }) => {
          const seller = stems(fact(entry.item, "booked with")?.value ?? "");
          return seller.length > 0 && [...seller, ...things].every((term) => title.has(term));
        }),
      );
    if (matches.length) claims.terms(terms);
  }
  const categoryName = inCategory[0]
    ? filed(inCategory[0], inCategory[0].item.group)
      ? inCategory[0].item.group
      : fact(inCategory[0].item, "part of")?.value
    : undefined;
  return {
    matches: payments(matches),
    parts: matches,
    filedAs:
      several ||
      (categoryName ? clean(categoryName, 60).toLowerCase() : quote(typed(reading, terms), 120)),
    ...(categoryName ? { category: clean(categoryName, 60) } : {}),
  };
}

const payeeOf = ({ item }: Entry) =>
  item.title
    .split(/ [·|–-] /u)[0]
    ?.trim()
    .toLowerCase() ?? "";
const purse = (entry: Entry) => `${payeeOf(entry)}\u0000${entry.item.amount?.currency}`;
/** Whether money is from somebody who was paid, no more than that, and later or on the same day. */
export function cameBack(paid: readonly Entry[]): (entry: Entry) => boolean {
  const byPayee = new Map<string, Entry[]>();
  for (const entry of paid) {
    const own = byPayee.get(purse(entry));
    if (own) own.push(entry);
    else byPayee.set(purse(entry), [entry]);
  }
  return (entry) =>
    value(entry) > 0 &&
    !!byPayee
      .get(purse(entry))
      ?.some(
        (one) => (one.date?.day ?? "") <= (entry.date?.day ?? "") && -value(one) >= value(entry),
      );
}
const allOut = (corpus: Corpus) =>
  corpus.entries.filter((entry) => entry.item.kind === "transaction" && value(entry) < 0);
const says = (entry: Entry, what: RegExp) =>
  what.test(`${entry.item.title} ${entry.item.group ?? ""}`);

export const spending: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, period } = reading;
  // "How many emails have I received?" is not about money.
  if (reading.kind?.kinds.some((kind) => kind === "email" || kind === "chat")) return undefined;
  const cost = /\bcosts?\b|\bprice\b/u.test(full);
  const income =
    /\b(?:earn\w*|income|receive\w*|get paid|got paid|been paid|refunds?|refunded|salary|wages|(?:pay|pays|paid) me|(?:came|come|coming) in)\b/u.test(
      full,
    );
  const spend =
    /\b(?:spen[dt]|spending|pay|paid|buy|bought|purchases?|payments?|transactions?|expenses?|outgoings|(?:biggest|largest|highest) bills?)\b/u.test(
      full,
    );
  const price = /\bhow much (?:is|are|was|were) (?:my|our|the)\b/u.test(full);
  // "How much do I pay for broadband?" is about one bill, and not all of them together.
  const bill = !period && /\bhow much do (?:i|we) pay (?:for|in) (?!total\b)/u.test(full);
  if ((!cost && !income && !spend && !price) || /\bshould\b/u.test(full)) return undefined;
  // "What do I need to buy?" is about what is still to come.
  if (/\bwhat\b.*\b(?:need|have|got|left) to (?:buy|pay)\b/u.test(full)) return undefined;
  // "What does Bob still need to pay?" is about his money, not the owner's.
  if (
    !/\bpa(?:y|ys|id) me\b/u.test(full) &&
    reading.mentions.some(({ said }) =>
      new RegExp(
        `\\b(?:do|does|did|has|have|can|will|should|is) ${normalise(said).replace(/[^a-z0-9 ]/gu, ".")}\\b`,
        "u",
      ).test(full),
    )
  )
    return undefined;
  const least =
    /\b(?:smallest|lowest|cheapest) (?:payments?|purchases?|bills?|transactions?)\b/u.test(full);
  const most = least || /\b(?:most|biggest|largest|highest|top)\b/u.test(full);
  const amounts =
    /\bhow much\b|\bhow many\b|\bwhat (?:did|have|do|is|was|were|are)\b|\btotal\b|\bmy (?:spending|income|expenses)\b|\bshow\b|\blist\b|\bwhich\b/u.test(
      full,
    ) ||
    most ||
    (spend && !/\bwhen\b|\bwho\b|\bwhere\b/u.test(full) && !/^(?:have|has|did|do)\b/u.test(full));
  if (!amounts) return undefined;
  claims.says(
    /\b(?:spen[dt]|spending|pay|paid|buy|bought|costs?|pric\w*|money|total|amounts?|earn\w*|income|incoming|receive\w*|purchases?|payments?|transactions?|expenses?|outgoings|out|altogether|overall|in all|sum|bills?|salary|wages|cash|refunds?|refunded|came in|come in|me|made|make|need|bought)\b/gu,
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
  // "On the holiday" is a kind of thing in a calendar, and here it can be a category.
  const holiday = [...reading.kindStems].filter(
    (term) =>
      reading.kind?.kinds.includes("trip") &&
      !terms.length &&
      corpus.entries.some(
        ({ item }) => item.kind === "transaction" && stems(item.group ?? "").includes(term),
      ),
  );
  if (holiday.length) {
    terms.push(...holiday);
    claims.says(/\b(?:holidays?|trips?|travel|travell?ing)\b/gu);
  }
  const outsideOf =
    without === undefined ? [] : terms.filter((term) => stems(without).includes(term));
  if (without !== undefined && !outsideOf.length) return undefined;
  // "In euros" is about the payments in that currency, and not a sum that has none.
  const [, currency = ""] =
    /\bin (euros?|pounds?|dollars?|zlot(?:y|ys|ies)|(?:swiss )?francs?|yen|kron(?:a|or|e|er))\b/u.exec(
      full,
    ) ?? [];
  const wanted = { e: "EUR", p: "GBP", d: "USD", z: "PLN", f: "CHF", s: "CHF", y: "JPY" }[
    currency[0] ?? ""
  ];
  if (wanted) {
    claims.says(/\bin (?:euros?|pounds?|dollars?|zlot(?:y|ys|ies)|(?:swiss )?francs?|yen)\b/gu);
  }
  const pool = corpus.entries.filter(
    (entry) =>
      entry.item.kind === "transaction" &&
      entry.item.amount &&
      !isTransfer(entry) &&
      (!wanted || entry.item.amount.currency === wanted) &&
      (!period || inPeriod(entry.date, period)),
  );
  if (!corpus.entries.some(({ item }) => item.kind === "transaction"))
    return cost ? priceInText(context) : undefined;
  const kept = terms.filter((term) => !outsideOf.includes(term));
  // "Groceries, except at the grocer": the first words choose, and the others leave out of that.
  const both = outsideOf.length > 0 && kept.length > 0;
  const picked = pick(context, both ? kept : terms, pool);
  let { parts } = picked;
  // "Anything but groceries": all of it without what these words found.
  const unwanted = both ? pick(context, outsideOf, parts) : picked;
  if (both && !unwanted.matches.length) return undefined;
  const outside = without !== undefined && unwanted.matches.length > 0;
  if (outside) {
    claims.says(WITHOUT);
    claims.terms(terms);
    const left = new Set(unwanted.parts);
    parts = (both ? parts : pool).filter((entry) => !left.has(entry));
  }
  const matches = payments(parts);
  const out = matches.filter((entry) => value(entry) < 0);
  const back = matches.filter((entry) => (income ? cameIn(entry, corpus) : value(entry) > 0));
  // "My wages" are filed as pay, and are not a refund or a gift.
  const wages = income && !terms.length && /\b(?:salary|wages)\b/u.test(full);
  const pay = wages
    ? back.filter(({ item }) => /\b(?:salary|wages?|pay)\b/iu.test(item.group ?? ""))
    : [];
  // What is earned is not a present, and not what a shop gave back.
  const earning = income && /\bearn/u.test(full);
  const refunded = income && /\brefund/u.test(full);
  const isBack = earning || refunded ? cameBack(allOut(corpus)) : () => false;
  const unearned = new Set(
    earning
      ? back.filter((entry) => says(entry, /\b(?:gifts?|presents?|refunds?)\b/iu) || isBack(entry))
      : [],
  );
  const earned = refunded
    ? back.filter((entry) => says(entry, /\brefund/iu) || isBack(entry))
    : back.filter((entry) => !unearned.has(entry));
  const chosen = pay.length ? pay : income ? earned : out;
  const leftOut = income && chosen === earned ? [...unearned] : [];
  const byDate = [...chosen].sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  const { today } = corpus.calendar;
  const topic = typed(reading, terms);
  const { filedAs, category: categoryName } = picked;
  const on = !topic
    ? ""
    : outside
      ? `${both ? ` on ${filedAs}` : ""}, leaving out ${unwanted.filedAs},`
      : ` on ${filedAs}`;
  const understood = `${refunded ? "Refunds" : income ? "Money received" : "Spending"}${topic ? (outside ? `${both ? ` on ${filedAs}` : ""} that is not ${unwanted.filedAs}` : categoryName ? ` in ${categoryName}` : ` that mentions “${topic}”`) : ""}${during(period)}`;
  if (!chosen.length && leftOut.length)
    return result(
      "not-found",
      `Nothing came in${say(period)} that looks like earnings. ${written(totals(leftOut))} came in that looks like gifts or refunds: ${listed(leftOut.map(({ item }) => quote(titleOf(item), 80)))}.`,
      leftOut,
      understood,
    );
  if (!chosen.length && refunded && !terms.length)
    return result("not-found", `I found no refund${say(period)}.`, [], understood);
  if (!chosen.length) {
    // A word that is nowhere has its own answer.
    if (terms.length > 1 && !terms.every((term) => corpus.knows(term))) return undefined;
    if (price && !cost && !spend) return undefined;
    if (!categoryName && terms.length) {
      const price = priceInText(context);
      if (price) return price;
      if (cost || !pool.length) return undefined;
    }
    // Nothing in October is a sum too, when there are such payments at another time.
    const ever = outside
      ? []
      : pick(
          context,
          terms,
          corpus.entries.filter(
            (entry) =>
              entry.item.kind === "transaction" &&
              !!entry.item.amount &&
              value(entry) > 0 === income,
          ),
        ).matches;
    const none = result(
      "not-found",
      !income && topic && !categoryName && !outside
        ? `I found no payment that mentions “${topic}”${say(period)}.`
        : `Your pod shows ${income ? "no money received" : `no spending${on}${wanted ? ` in ${currency}` : ""}`}${say(period)}.`,
      [],
      understood,
    );
    const [one] = ever;
    return measured(
      none,
      one && { amount: 0, currency: one.item.amount?.currency ?? "", exact: true },
    );
  }
  // "My last council tax payment", and "my salary": the latest payment alone.
  const latest =
    /\b(?:last|latest|most recent)\b/u.test(reading.text) &&
    !reading.kind?.kinds.includes("trip") &&
    !/\bhow many\b/u.test(full);
  const regular = income && /\bmy (?:\w+ )?(?:salary|wages?|pay|income)\b/u.test(full) && !period;
  // "Groceries and power" have no one last payment.
  const several = terms.length > 1 && /\band\b/u.test(full) && !latest;
  if (
    !outside &&
    !several &&
    (latest || regular || bill || (price && !cost && !spend && !income))
  ) {
    claims.terms(terms);
    claims.says(/\b(?:last|latest|most recent|time)\b/gu);
    // Among all that came in, the salary is what "my pay" means.
    const wages = byDate.filter(({ item }) => /\b(?:salary|wages?|pay)\b/iu.test(item.group ?? ""));
    const paid = income && wages.length ? wages : byDate;
    const [last] = paid as [Entry];
    const { amount } = last.item;
    const sum = money(Math.abs(value(last)), amount?.currency ?? "");
    const day = last.date ? ` ${onDay(last.date.day, today)}` : "";
    // "The electricity bill" can be found under another word, so say what it was paid to.
    const literal = new Set(words(fold(last.item.title)));
    const known = reading.said.some(({ word }) => literal.has(fold(word)));
    const filed = [last.item.group, fact(last.item, "part of")?.value].some((name) =>
      terms.every((term) => stems(name ?? "").includes(term)),
    );
    const name = quote(titleOf(last.item), 80);
    return measured(
      result(
        "fact",
        income
          ? `You last received ${sum}${day}: ${name}.`
          : !topic
            ? `Your last payment was ${sum}${day}, to ${name}.`
            : `Your last payment for ${quote(topic, 60)} was ${sum}${day}${known || filed ? "" : `, to ${name}`}.`,
        paid,
        income
          ? "The last money received"
          : `The last payment${topic ? ` for ${quote(topic, 60)}` : ""}`,
      ),
      sumOf([last], false),
    );
  }
  if (most && !income) {
    claims.says(
      /\b(?:most|biggest|largest|highest|top|expensive|each|category|smallest|lowest|cheapest)\b/gu,
    );
    if (/\bon\b/u.test(full) && /\bmost\b/u.test(full) && !/\bmost expensive\b/u.test(full)) {
      const groups = new Map<string, Entry[]>();
      for (const entry of parts.filter((part) => value(part) < 0)) {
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
          .sort((a, b) => (least ? value(b) - value(a) : value(a) - value(b)))[0] as Entry,
    );
    return result(
      "fact",
      `Your ${least ? "smallest" : "biggest"} payment${on}${say(period)} was ${join(largest.map((entry) => `${money(Math.abs(value(entry)), entry.item.amount?.currency ?? "")} for ${quote(titleOf(entry.item))}${entry.date ? ` on ${longDay(entry.date.day, today)}` : ""}`))}.`,
      largest,
      `${least ? "Smallest" : "Biggest"} payment${on}${during(period)}`,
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
    `You ${income ? "received" : "spent"} ${`${written(totals(chosen))}${on}${range}`.replace(/,$/u, "")}${chosen.length > 1 ? `, in ${amountOf(chosen.length, "payment")}` : `: ${quote(titleOf(chosen[0]?.item ?? ({ title: "" } as Entry["item"])))}`}.`,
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
  // Without a subject, what came in is a refund only when it is from somebody who was paid.
  const payees = new Set(chosen.map(({ item }) => item.title));
  const isReturn = income ? () => false : cameBack(chosen);
  const refunds = terms.length ? back : back.filter(({ item }) => payees.has(item.title));
  // "Peak & Pine · Refund" is money back for the shoes from Peak & Pine.
  const alsoBack = income
    ? []
    : pool.filter((entry) => !refunds.includes(entry) && isReturn(entry));
  if (!income && !outside && refunds.length)
    text.push(`You also got ${written(totals(refunds))} back.`);
  if (!income && !outside && alsoBack.length)
    text.push(
      `${listed(alsoBack.map((entry) => quote(titleOf(entry.item), 80)))} paid ${written(totals(alsoBack))} back.`,
    );
  if (leftOut.length)
    text.push(
      `That leaves out ${written(totals(leftOut))} that looks like gifts or refunds: ${listed(leftOut.map((entry) => quote(titleOf(entry.item), 80)))}.`,
    );
  return measured(result("total", text.join(" "), byDate, understood), sumOf(chosen, !cost));
};
export function say(period: Period | undefined): string {
  if (!period) return "";
  return /^[A-Z]/u.test(period.label) ? ` from ${period.label}` : ` ${period.label}`;
}

const AMOUNT =
  /(?:[£$€¥]\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:GBP|EUR|USD|pounds|euros|dollars)\b)/u;
/** A price written in an email, note or sheet, quoted from it. */
const priceInText: Answerer = ({ corpus, reading }) => {
  // A text says nothing of when it was paid.
  if (reading.period) return undefined;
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
