// AUTHORED-BY Claude Opus 5.6
/** What customers still have to pay, from a table of invoices that says which are paid. */
import { longDay } from "../calendar.js";
import type { Entry } from "../corpus.js";
import { amountOf, capital, clean, listed, money, quote, result, titleOf } from "../phrases.js";
import { type Column, dayIn, numberIn, type Row, type Sheet, sheetsOf, unitIn } from "../tables.js";
import { fold, words } from "../words.js";
import { type Answerer, asks } from "./common.js";

const WHICH =
  /^(?:(?:which|what)(?: of (?:my|the))? (?:my )?invoices (?:are|have|is)(?: (?:still|been))? |(?:do (?:i|we) have|have (?:i|we) got|are there|show me|list|what are)? ?(?:my |any |the )*)(?:(not (?:yet )?(?:been |be )?(?:yet )?paid(?: yet)?|unpaid|outstanding|open|still to be paid|due)|(overdue|late))(?: invoices)?$/u;
const OWED =
  /^how much (?:money )?(?:am i|are we) (?:still )?owed(?: (?:in total|altogether|in all|by (?:my )?(?:customers|clients|people|everyone)))?$|^who (?:still )?owes (?:me|us)(?: (?:any |some )?money)?$|^who (?:has|have) not (?:yet )?paid(?: (?:me|us|yet|their (?:invoices?|bills?)))*$|^(?:what|how much) (?:do|does) (?:my )?(?:customers|clients|people|everyone) (?:still )?owe (?:me|us)$/u;
const PAID =
  /^(?:has|have|did) (.{2,40}?) (?:paid|pay|settled?)(?: (?:me|us|yet|up|their|his|her|the|invoices?|bills?))*$/u;

interface Invoice {
  readonly entry: Entry;
  readonly row: Row;
  readonly name: string;
  /** Whether that is the number of the invoice, which no other one has. */
  readonly numbered: boolean;
  readonly customer?: string;
  readonly amount?: number;
  readonly currency: string;
  readonly due?: string;
  readonly paid: boolean;
  /** What the table says when that is neither a yes nor a no, such as "Part". */
  readonly unclear?: string;
}
const CURRENCIES = new Map([
  ["£", "GBP"],
  ["$", "USD"],
  ["€", "EUR"],
  ["pounds", "GBP"],
  ["dollars", "USD"],
  ["euro", "EUR"],
  ["euros", "EUR"],
]);
const currencyOf = (said: string) =>
  CURRENCIES.get(said.toLowerCase()) ?? (/^[a-z]{3}$/iu.test(said) ? said.toUpperCase() : said);

const inMoney = (amount: number, currency: string) =>
  /^[A-Z]{3}$/u.test(currency)
    ? money(amount, currency)
    : `${Math.round(amount * 100) / 100} ${currency}`.trim();

/** Words of a table of what the owner has to pay to others. */
const PAYABLE = /\b(?:suppliers?|vendors?|to pay|payable|bills?|received from|from)\b/iu;
const CUSTOMER = /\b(?:customers?|clients?|billed to|bill to)\b/iu;

function invoicesOf(
  entry: Entry,
  sheet: Sheet,
  dayOf: (cell?: string) => string | undefined,
  today: string,
  owedToOwner: boolean,
): Invoice[] {
  const column = (pattern: RegExp, holds?: Column["holds"]) =>
    sheet.columns.find((one) => pattern.test(one.name) && (!holds || one.holds === holds));
  const paid = column(/^(?:paid|settled|payment received|received)\??$/iu);
  const numbers = sheet.columns.filter(
    ({ name, holds }) => holds === "number" && !/\b(?:paid|vat|tax|net|discount)\b/iu.test(name),
  );
  const amount = [
    /\b(?:due|outstanding|balance|owed|left)\b/iu,
    /\btotal\b/iu,
    /\b(?:amount|price|sum|value|fee)\b/iu,
  ]
    .map((pattern) => numbers.find(({ name }) => pattern.test(name)))
    .find(Boolean);
  const customer = column(/\b(?:customer|client|billed to|for|name|company)\b/iu);
  const due = column(/\bdue\b/iu);
  const paidOn = column(/^(?:paid (?:date|on)|date paid|payment date)$/iu);
  const part = /\b(?:outstanding|balance|owed|left)\b/iu.test(amount?.name ?? "")
    ? undefined
    : column(/^(?:amount|sum|total) paid$|^paid (?:so far|amount)$/iu, "number");
  const numbered = /\b(?:invoices?|number|no|ref|reference|id)\b|#/iu.test(
    sheet.columns[sheet.label[0] ?? 0]?.name ?? "",
  );
  // A day that is still to come is when it should be paid.
  const wasPaidOn = (cell?: string) => {
    const day = dayOf(cell);
    return !!day && day <= today;
  };
  const unit = column(/\bcurrency\b/iu);
  // A table of what the owner has to pay looks alike, so it has to be called what it is.
  const names = [entry.item.title, sheet.name ?? "", ...sheet.columns.map(({ name }) => name)];
  const toOwner = names.some((name) => CUSTOMER.test(name));
  const isInvoices = toOwner || names.some((name) => /\binvoices?\b/iu.test(name));
  if (!paid || !amount || !isInvoices) return [];
  if (owedToOwner && (!toOwner || names.some((name) => PAYABLE.test(name)))) return [];
  return sheet.rows.flatMap((row): Invoice[] => {
    const said = row.cells[paid.at]?.trim() ?? "";
    // Only a yes or a no says which it is, or a day on which it was paid.
    const isPaid =
      /^(?:yes|y|paid|true|x|✓|✔)$/iu.test(said) ||
      wasPaidOn(said) ||
      (!said && !!paidOn && wasPaidOn(row.cells[paidOn.at]));
    const isOpen = /^(?:|no|n|not yet|unpaid|false|outstanding|overdue|-|–|✗|✘)$/iu.test(said);
    const name = row.label || (row.cells[0] ?? "");
    // The last row of many tables adds up the others.
    if (row.cells.some((cell) => /^(?:sub-?|grand )?(?:totals?|sum|balance)\b/iu.test(cell.trim())))
      return [];
    // "CHF 100" has its currency in the same cell.
    const [, code, digits] = /^([A-Z]{3}) ?([\d.,]+)$/u.exec(row.cells[amount.at] ?? "") ?? [];
    const cell = digits ?? row.cells[amount.at];
    const money = code ?? (unit ? (row.cells[unit.at]?.trim() ?? "") : "");
    // A part of it was paid.
    const some = part && numberIn(row.cells[part.at]) ? row.cells[part.at]?.trim() : undefined;
    const [on, sum, whom] = [
      due && dayOf(row.cells[due.at]),
      numberIn(cell),
      customer && row.cells[customer.at]?.trim(),
    ];
    return [
      {
        entry,
        row,
        name,
        // "1 hour lesson" is a description, and "INV-12" a number.
        numbered:
          numbered && name !== whom && /^(?:invoice |no\.? ?|#)?\S{0,20}\d\S{0,20}$/iu.test(name),
        paid: isPaid,
        ...(isPaid || (isOpen && !some) ? {} : { unclear: some ? `${some} paid` : said }),
        currency: CURRENCIES.get(unitIn(cell)) ?? currencyOf(clean(money, 20)),
        ...(whom ? { customer: whom } : {}),
        ...(sum === undefined ? {} : { amount: sum }),
        ...(on ? { due: on } : {}),
      },
    ];
  });
}

export const invoices: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.period) return undefined;
  const which = [WHICH, OWED, PAID].find((pattern) =>
    pattern.test(reading.text.trim().replace(/[\s?.!,]+$/u, "")),
  );
  if (!which) return undefined;
  const { calendar } = corpus;
  const madeAt = ({ entry: { item, date } }: Invoice) => item.modified ?? date?.day ?? "";
  // A copy of the table has the same invoices, and the newest copy says which are paid.
  const kept = new Map<string, Invoice>();
  for (const entry of corpus.entries)
    for (const sheet of sheetsOf(entry.item)) {
      const times = new Map<string, number>();
      for (const one of invoicesOf(
        entry,
        sheet,
        (cell) => dayIn(cell, calendar),
        calendar.today,
        which !== WHICH,
      )) {
        // A copy has the same days. Without days, "Invoices 2" is no copy of "Invoices 1".
        // A number is for one invoice, unless the numbers start again each year.
        const figures =
          titleOf(entry.item)
            .replace(
              /\(\d\)|\bcopy \d\b|\bv\d+\b|\d{4}-\d\d-\d\d|\b\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\p{L}*/giu,
              "",
            )
            .match(/\d+/gu) ?? [];
        const from = one.numbered
          ? (one.due?.slice(0, 4) ?? figures.find((figure) => figure.length === 4))
          : (one.due ?? figures.join(" "));
        const base = [one.name, one.customer, one.amount, one.currency, from].join("\u0000");
        // The same line twice in one table is two invoices, unless both have one number.
        const time = one.numbered ? 1 : (times.get(base) ?? 0) + 1;
        times.set(base, time);
        const key = `${base}\u0000${time}`;
        const before = kept.get(key);
        const differs =
          before && (before.paid !== one.paid || before.unclear !== one.unclear) && before;
        if (!before || madeAt(one) > madeAt(before)) kept.set(key, one);
        else if (differs && madeAt(one) === madeAt(before))
          kept.set(key, { ...before, paid: false, unclear: "Yes and No" });
      }
    }
  const all = [...kept.values()];
  if (!all.length) return undefined;
  const match = asks(context, which);
  if (!match) return undefined;
  const { today } = calendar;
  const sumOf = ({ amount, currency }: Invoice) =>
    amount === undefined ? "" : inMoney(amount, currency);
  const described = (one: Invoice) =>
    [
      clean(one.name, 40),
      one.customer && one.customer !== one.name ? `for ${clean(one.customer, 60)}` : "",
    ]
      .filter(Boolean)
      .join(" ") +
    (sumOf(one) ? `, ${sumOf(one)}` : "") +
    (one.due && !one.paid
      ? ` (${one.due < today ? "was due" : "due"} ${longDay(one.due, today)})`
      : "");
  const sheets = (from: readonly Invoice[]) => [...new Set(from.map(({ entry }) => entry))];
  const source = listed(sheets(all).map(({ item }) => quote(titleOf(item), 80)));

  if (which === PAID) {
    const said = words(fold(match[1] ?? "")).filter(
      (word) => !/^(?:mr|mrs|ms|miss|dr|the|my)$/u.test(word),
    );
    const own = all.filter(({ customer, name }) => {
      const parts = words(fold(`${customer ?? ""} ${name}`));
      return said.length > 0 && said.every((word) => parts.includes(word));
    });
    if (!own.length || new Set(own.map(({ customer }) => customer)).size > 1) return undefined;
    const open = own.filter(({ paid, unclear }) => !paid && unclear === undefined);
    const settled = own.filter(({ paid }) => paid).length;
    const unsure = own.filter(({ unclear }) => unclear !== undefined);
    if (unsure.length)
      return result(
        "fact",
        `I can't tell. ${source} has ${listed(own.map((one) => `${described(one)}, marked ${quote(one.unclear ?? (one.paid ? "Yes" : "No"), 30)}`))}.`,
        sheets(own),
        `Whether ${quote(match[1] ?? "", 60)} has paid`,
      );
    return result(
      "fact",
      open.length
        ? `${settled ? "Not all of it" : "No"}. ${source} has ${listed(open.map(described))}, not marked as paid.`
        : `Yes. ${source} has ${listed(own.map(described))}, marked as paid.`,
      sheets(own),
      `Whether ${quote(match[1] ?? "", 60)} has paid`,
    );
  }

  const late = which === WHICH && match[2] !== undefined;
  const unpaid = all.filter(({ paid, unclear }) => !paid && unclear === undefined);
  const open = unpaid.filter(({ due }) => !late || (!!due && due < today));
  const unsure = all.filter(({ unclear }) => unclear !== undefined);
  const undated = late ? unpaid.filter(({ due }) => !due) : [];
  const notes = [
    unsure.length
      ? `I can't tell about ${listed(unsure.map((one) => `${described(one)}, which is marked ${quote(one.unclear ?? "", 30)}`))}.`
      : "",
    undated.length
      ? `No due day is given for ${listed(undated.map(described))}, not marked as paid.`
      : "",
  ].filter(Boolean);
  const understood = `Invoices in ${source} that are ${late ? "past their due day and " : ""}not marked as paid`;
  if (!open.length)
    return result(
      "not-found",
      notes.length
        ? [`No other invoice in ${source} is ${late ? "overdue" : "unpaid"}.`, ...notes]
            .reverse()
            .join(" ")
        : `Every invoice${late ? " that is past its due day" : ""} in ${source} is marked as paid.`,
      sheets(all),
      understood,
    );
  const totals = new Map<string, number>();
  for (const { currency, amount } of open)
    if (amount !== undefined) totals.set(currency, (totals.get(currency) ?? 0) + amount);
  const sum = [...totals].map(([currency, amount]) => inMoney(amount, currency));
  return result(
    which === OWED ? "total" : "list",
    `${capital(amountOf(open.length, "invoice"))} in ${source} ${open.length === 1 ? "is" : "are"} ${late ? "overdue" : "not marked as paid"}${open.length > 1 && open.every(({ amount }) => amount !== undefined) ? `, ${listed(sum)} in all` : ""}: ${listed(open.map(described), 8)}.${notes.map((note) => ` ${note}`).join("")}`,
    sheets([...open, ...unsure]),
    understood,
  );
};
