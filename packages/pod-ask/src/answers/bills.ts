// AUTHORED-BY Claude Opus 5.6
/** What will have to be paid, what is left, and whether more goes out than comes in. */
import {
  addDays,
  addMonths,
  daysBetween,
  endOfMonth,
  longDay,
  monthName,
  startOfMonth,
} from "../calendar.js";
import { type Corpus, type Entry, fact } from "../corpus.js";
import type { Period } from "../period.js";
import { capital, clean, dueOf, listed, money, quote, result, titleOf } from "../phrases.js";
import { stem, stems } from "../words.js";
import { type Answerer, asks, during, inPeriod } from "./common.js";
import { isOwn } from "./gaps.js";
import { isTransfer, say, totals, value, written } from "./money.js";

const dayOf = (entry: Entry) => entry.date?.day as string;
const newest = (a: Entry, b: Entry) => dayOf(b).localeCompare(dayOf(a));
const payments = (corpus: Corpus, income: boolean) =>
  corpus.entries.filter(
    (entry) =>
      entry.item.kind === "transaction" &&
      entry.date &&
      entry.item.amount &&
      !isTransfer(entry) &&
      value(entry) > 0 === income,
  );

interface Regular {
  readonly last: Entry;
  /** A month after the last one, which no pod says for sure. */
  readonly expected: string;
}
/** Those who were paid about once a month, three times or more, and are not overdue by a week. */
function monthly(corpus: Corpus): Regular[] {
  const byName = new Map<string, Entry[]>();
  for (const entry of payments(corpus, false).sort(newest)) {
    const name = titleOf(entry.item);
    byName.set(name, [...(byName.get(name) ?? []), entry]);
  }
  return [...byName.values()].flatMap((paid) => {
    const [last, ...before] = paid;
    if (!last || before.length < 2) return [];
    const steady = paid.slice(0, 4).every((entry, at, list) => {
      const earlier = list[at + 1];
      if (!earlier) return true;
      const days = daysBetween(dayOf(earlier), dayOf(entry));
      return days >= 26 && days <= 35;
    });
    const expected = addMonths(dayOf(last), 1);
    return steady && daysBetween(expected, corpus.calendar.today) <= 7 ? [{ last, expected }] : [];
  });
}

const COMING =
  /^(?:what|which|do i have|are there|have i got|(?:show|list) (?:me )?)(?: are)?(?: my| any)? ?(?:next |upcoming |regular )?(?:bills?|payments?|direct debits?|standing orders?|subscriptions?)(?: (?:are|is|do i have))?(?: (?:coming (?:up|out)|to pay|left to pay|due|going out|going to go out|leaving my account|still to pay))+$|^(?:what are my )?(?:upcoming|next|regular) (?:bills|payments|direct debits)$|^what (?:do|will) i (?:still )?(?:have|need) to pay$|^when are my (?:next )?bills due$|^what is (?:going|coming) out of my (?:bank )?account$/u;
/** "What bills are coming up?": no date is saved, but what is paid each month shows. */
export const upcomingBills: Answerer = (context) => {
  const { corpus, reading } = context;
  if (!asks(context, COMING) || reading.past) return undefined;
  const { today } = corpus.calendar;
  const { period } = reading;
  const from = period?.from && period.from > today ? period.from : today;
  const to = period?.to ?? addDays(today, 30);
  if (to < today) return undefined;
  const regular = monthly(corpus)
    .filter(({ expected }) => expected <= to && (expected >= from || from === today))
    .sort((a, b) => a.expected.localeCompare(b.expected));
  const toPay = corpus.entries.filter(
    (entry) =>
      isOwn(entry, corpus) &&
      /^(?:pay|settle|renew)\b/iu.test(entry.item.title) &&
      (!period || inPeriod(entry.due, period)),
  );
  const understood = `Payments made about once a month, and tasks to pay something${during(period)}`;
  // A list of payments in a spreadsheet may know more.
  if (!regular.length && !toPay.length) return undefined;
  const total = totals(regular.map(({ last }) => last));
  return result(
    "list",
    [
      regular.length
        ? `Your pod has no dates for coming payments, but these are paid about once a month, so they are likely ${period?.label ?? "in the next 30 days"}: ${listed(
            regular.map(
              ({ last, expected }) =>
                `${quote(titleOf(last.item), 80)}, ${written(totals([last]))} (around ${longDay(expected < today ? today : expected, today)})`,
            ),
            8,
          )}.${regular.length > 1 ? ` Last time they came to ${written(total)} together.` : ""}`
        : "",
      toPay.length
        ? `${regular.length ? "Your tasks also have" : "Your tasks have"} ${listed(toPay.map((entry) => `${quote(titleOf(entry.item), 80)} (${dueOf(entry, corpus)})`))}.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    [...regular.map(({ last }) => last), ...toPay],
    understood,
  );
};

const accounts = (corpus: Corpus) =>
  corpus.entries.filter(
    ({ item }) => fact(item, "type")?.value === "account" && fact(item, "balance"),
  );

/** "Can I afford £200 for shoes?": the balances are known, and what else is needed is not. */
export const affording: Answerer = (context) => {
  const { corpus } = context;
  if (
    !asks(
      context,
      /^(?:can|could|will) (?:i|we) (?:be able to )?(?:still )?afford\b.*$|^(?:do|will) (?:i|we) have enough(?: money)?(?: left)? (?:for|to)\b.*$/u,
    )
  )
    return undefined;
  const found = accounts(corpus);
  if (!found.length) return undefined;
  const lead = "I can't tell you that, because I don't know what else you need the money for.";
  return result(
    "list",
    `${lead} Your accounts: ${listed(
      found.map(
        ({ item }) =>
          `${quote(titleOf(item), 60)} ${clean(fact(item, "balance")?.value ?? "", 40)}`,
      ),
      6,
    )}.`,
    found,
    "What is in your accounts",
  );
};

/** "How much do I owe on my credit card?" */
export const overdrawn: Answerer = (context) => {
  const { corpus } = context;
  if (
    context.reading.period ||
    !asks(
      context,
      /^(?:am|are) (?:i|we) (?:overdrawn|in the red|in my overdraft|in debt)(?: (?:on|with|in) (?:any|anything|any of my|any of the|my|the)(?: (?:bank )?accounts?| cards?| bank)?)?$|^(?:is|are) (?:any|any of my|my|the|either)(?: of my)? (?:bank )?accounts? (?:overdrawn|in the red|negative|below zero|empty)$|^(?:which|what) (?:of my )?(?:accounts?|cards?) (?:is|are) (?:overdrawn|in the red|negative|below zero)$/u,
    )
  )
    return undefined;
  const all = accounts(corpus).filter(({ item }) => fact(item, "balance"));
  if (!all.length) return undefined;
  const balance = ({ item }: Entry) => clean(fact(item, "balance")?.value ?? "", 40);
  const below = all.filter((entry) => /^[-−]/u.test(balance(entry)));
  const say = (entry: Entry) => `${quote(titleOf(entry.item), 60)} is at ${balance(entry)}`;
  return result(
    "fact",
    below.length
      ? `Yes. ${capital(listed(below.map(say), 6))}.${below.length < all.length ? " The others are not below zero." : ""}`
      : `No. ${capital(listed(all.map(say), 6))}.`,
    below.length ? below : all,
    "Accounts with less than nothing in them",
  );
};
export const cardOwed: Answerer = (context) => {
  const { corpus } = context;
  if (
    !asks(
      context,
      /^(?:how much (?:do (?:i|we) (?:still )?owe|is|have i got|is owed) on|what is(?: the balance (?:on|of))?|what do i owe on) (?:my|our|the) (?:credit |debit |bank )?card(?: balance| bill)?$/u,
    )
  )
    return undefined;
  const cards = accounts(corpus).filter(({ title }) => title.has("card"));
  if (!cards.length) return undefined;
  return result(
    "fact",
    cards
      .map(({ item }) => {
        const balance = clean(fact(item, "balance")?.value ?? "", 40);
        return `The balance of ${quote(titleOf(item), 60)} is ${balance}${/^[-−]/u.test(balance) ? `, so you owe ${balance.slice(1)} on it` : ", so nothing is owed on it"}.`;
      })
      .join(" "),
    cards,
    "The balance of your card",
  );
};

/** "How much have I got left to spend on food?", when the budgets are for parts of it. */
export const groupBudget: Answerer = (context) => {
  const { corpus, reading } = context;
  const match = asks(
    context,
    /^how much (?:money )?(?:have (?:i|we)(?: got)?|do (?:i|we) have|is|can (?:i|we)(?: still)?)(?: left)?(?: to)?(?: spend)?(?: left)? (?:on|for|in)(?: my| our| the)? (.+?)(?: budget)?$/u,
  );
  if (!match) return undefined;
  const { period } = reading;
  const { today } = corpus.calendar;
  if (period && !(period.from === startOfMonth(today))) return undefined;
  const wanted = stems(match[1] ?? "").join(" ");
  const budgets = corpus.entries.filter(({ item }) => fact(item, "type")?.value === "budget");
  const parts = budgets.filter(
    ({ item }) => stems(fact(item, "part of")?.value ?? "").join(" ") === wanted,
  );
  if (
    !parts.length ||
    budgets.some(({ item }) => stems(item.title).join(" ") === `${wanted} ${stem("budget")}`)
  )
    return undefined;
  const left = parts.map(({ item }) => {
    const text = clean(fact(item, "left")?.value ?? "", 40);
    const over = /^[-−]/u.test(text);
    return `${over ? text.slice(1) : text} ${over ? "over" : "left"} for ${clean(item.title.replace(/ budget$/iu, ""), 60).toLowerCase()}`;
  });
  return result(
    "list",
    `This month's budgets for ${clean(match[1] ?? "", 60)}: ${listed(left, 6)}.`,
    parts,
    `What is left of the budgets for ${clean(match[1] ?? "", 60)} this month`,
  );
};

/** "Am I spending more than I earn?" */
export const outAndIn: Answerer = (context) => {
  const { corpus, reading } = context;
  if (
    !asks(
      context,
      /^(?:am i|are we|do i|do we|did i|did we|have i|have we) (?:been )?(?:spend|spending|spent) (more|less) than (?:i|we) (?:earn|earned|make|made|get|got)$|^(?:am i|are we) (?:living (?:within|beyond) my means|in the (?:black|red)|saving(?: any(?:thing| money)?)?|making ends meet)$|^(?:did i|do i|have i) sav(?:e|ed) any(?:thing| money)$/u,
    )
  )
    return undefined;
  const { today } = corpus.calendar;
  const all = [...payments(corpus, false), ...payments(corpus, true)];
  const first = all.map(dayOf).sort()[0];
  if (!first || !payments(corpus, true).length) return undefined;
  const month = startOfMonth(today, -1);
  const period: Period =
    reading.period ??
    (first <= addDays(month, 2)
      ? { from: month, to: endOfMonth(month), label: `in ${monthName(month)}` }
      : { from: startOfMonth(today), to: today, label: "so far this month" });
  const within = (entries: readonly Entry[]) =>
    entries.filter(({ date }) => inPeriod(date, period));
  const [out, income] = [within(payments(corpus, false)), within(payments(corpus, true))];
  const [spent, received] = [totals(out), totals(income)];
  const currencies = new Set([...spent.keys(), ...received.keys()]);
  if (currencies.size !== 1 || !out.length) return undefined;
  const [currency = ""] = currencies;
  const [a, b] = [spent.get(currency) ?? 0, received.get(currency) ?? 0];
  const gap = Math.round(Math.abs(a - b) * 100) / 100;
  const running = (period.to ?? today) >= today;
  return result(
    "total",
    `${capital(say(period).trim())}${running && !/so far/u.test(period.label) ? " so far" : ""} you spent ${money(a, currency)} and received ${money(b, currency)}, so ${
      gap === 0
        ? "it came out even"
        : `${money(gap, currency)} ${a > b ? "more went out than came in" : "more came in than went out"}`
    }. Moves between your own accounts are not counted.`,
    [...income.sort(newest), ...out.sort(newest)],
    `Money received and spent${during(period)}`,
  );
};

/** "Did I get a refund?": money that came back from somebody who was paid. */
export const refund: Answerer = (context) => {
  const { corpus, reading } = context;
  if (
    !asks(
      context,
      /^(?:did (?:i|we) (?:ever )?get|have (?:i|we) (?:had|got|received)|(?:is|was|are|were) there|has|do i have) ?(?:an?y?|my|the)? ?refunds?(?: (?:from|for|of) .+| come through| come in| arrived| yet)*$|^(?:have i been|was i|did i get) refunded(?: (?:for|by|from) .+)?$|^any refunds$/u,
    )
  )
    return undefined;
  const out = payments(corpus, false);
  const paid = new Set(out.map(({ item }) => titleOf(item).toLowerCase()));
  // Money from somebody who was paid is only a refund when it is no more than that, and later.
  const isBack = (entry: Entry) =>
    out.some(
      (one) =>
        titleOf(one.item).toLowerCase() === titleOf(entry.item).toLowerCase() &&
        dayOf(one) <= dayOf(entry) &&
        Math.abs(one.item.amount?.value ?? 0) >= (entry.item.amount?.value ?? 0),
    );
  const drop = new Set(
    ["refund", "get", "receiv", "receive", "arrive", "arriv", "come", "yet", "money"].map(stem),
  );
  const terms = reading.subject.filter((term) => !drop.has(term));
  const { period } = reading;
  // "For the shoes": what was bought says that, and the refund only names the shop.
  const shops = !terms.length
    ? []
    : out.filter((one) => corpus.relevance(one, terms).all).map(({ title }) => [...title]);
  const isFor = ({ title }: Entry) =>
    shops.some((name) => name.length > 0 && name.every((term) => title.has(term)));
  const back = payments(corpus, true)
    .filter(
      (entry) =>
        (isBack(entry) || /\brefund/iu.test(`${entry.item.title} ${entry.item.group ?? ""}`)) &&
        (corpus.relevance(entry, terms).all || isFor(entry)) &&
        (!period || inPeriod(entry.date, period)),
    )
    .sort(newest);
  if (!payments(corpus, true).length && !paid.size) return undefined;
  const { today } = corpus.calendar;
  return back.length
    ? result(
        "list",
        `Yes. ${listed(
          back.map(
            (entry) =>
              `${quote(titleOf(entry.item), 80)} paid you ${written(totals([entry]))} back on ${longDay(dayOf(entry), today)}`,
          ),
        )}.`,
        back,
        `Money back from those you paid${during(period)}`,
      )
    : result(
        "not-found",
        `I found no refund${terms.length ? " for that" : ""}${period ? ` ${period.label}` : ""}.`,
        [],
        `Money back from those you paid${during(period)}`,
      );
};

/** "Who did I pay on Monday?" */
export const paidTo: Answerer = (context) => {
  const { corpus, reading } = context;
  const { period } = reading;
  if (
    !period ||
    !asks(context, /^who (?:did|have) (?:i|we) (?:pay|paid|(?:give|send|sent) money to)$/u)
  )
    return undefined;
  const { today } = corpus.calendar;
  const paid = payments(corpus, false)
    .filter(({ date }) => inPeriod(date, period))
    .sort(newest);
  const understood = `Payments${during(period)}`;
  if (!paid.length)
    return result("not-found", `I found no payments ${period.label}.`, [], understood);
  const single = period.from === period.to;
  return result(
    "list",
    `You paid ${listed(
      paid.map(
        (entry) =>
          `${quote(titleOf(entry.item), 80)} ${written(totals([entry]))}${single ? "" : ` on ${longDay(dayOf(entry), today)}`}`,
      ),
      6,
    )}${say(period)}.`,
    paid,
    understood,
  );
};
