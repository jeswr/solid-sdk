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
  readonly customer?: string;
  readonly amount?: number;
  readonly currency: string;
  readonly due?: string;
  readonly paid: boolean;
}
const CURRENCIES = new Map([
  ["£", "GBP"],
  ["$", "USD"],
  ["€", "EUR"],
]);

function invoicesOf(entry: Entry, sheet: Sheet, dayOf: (cell?: string) => string | undefined) {
  const column = (pattern: RegExp, holds?: Column["holds"]) =>
    sheet.columns.find((one) => pattern.test(one.name) && (!holds || one.holds === holds));
  const paid = column(/^(?:paid|settled|payment received|received)\??$/iu);
  const amount = column(/\b(?:amount|total|price|sum|value|fee)\b/iu, "number");
  const customer = column(/\b(?:customer|client|billed to|for|name|company)\b/iu);
  const due = column(/\bdue\b/iu);
  // A table of what the owner has to pay looks alike, so it has to be called what it is.
  const isInvoices =
    [entry.item.title, sheet.name, ...sheet.columns.map(({ name }) => name)].some((name) =>
      /\binvoices?\b/iu.test(name ?? ""),
    ) || /\b(?:customer|client)\b/iu.test(customer?.name ?? "");
  if (!paid || !amount || !isInvoices) return [];
  return sheet.rows.flatMap((row): Invoice[] => {
    const said = row.cells[paid.at]?.trim() ?? "";
    // Only a yes or a no says which it is, or a day on which it was paid.
    const isPaid = /^(?:yes|y|paid|true|x|✓|✔)$/iu.test(said) || !!dayOf(said);
    if (!isPaid && !/^(?:|no|n|not yet|unpaid|false|outstanding|overdue|-|–)$/iu.test(said))
      return [];
    const cell = row.cells[amount.at];
    const [on, sum, whom] = [
      due && dayOf(row.cells[due.at]),
      numberIn(cell),
      customer && row.cells[customer.at]?.trim(),
    ];
    return [
      {
        entry,
        row,
        name: row.label || (row.cells[0] ?? ""),
        paid: isPaid,
        currency: CURRENCIES.get(unitIn(cell)) ?? "",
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
  const all = corpus.entries.flatMap((entry) =>
    sheetsOf(entry.item).flatMap((sheet) =>
      invoicesOf(entry, sheet, (cell) => dayIn(cell, calendar)),
    ),
  );
  if (!all.length) return undefined;
  const match = asks(context, which);
  if (!match) return undefined;
  const { today } = calendar;
  const sumOf = ({ amount, currency }: Invoice) =>
    amount === undefined ? "" : currency ? money(amount, currency) : String(amount);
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
    const open = own.filter(({ paid }) => !paid);
    const settled = own.length - open.length;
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
  const open = all.filter(({ paid, due }) => !paid && (!late || (!!due && due < today)));
  const understood = `Invoices in ${source} that are ${late ? "past their due day and " : ""}not marked as paid`;
  if (!open.length)
    return result(
      "not-found",
      `Every invoice${late ? " that is past its due day" : ""} in ${source} is marked as paid.`,
      sheets(all),
      understood,
    );
  const totals = new Map<string, number>();
  for (const { currency, amount = 0 } of open)
    totals.set(currency, (totals.get(currency) ?? 0) + amount);
  const sum = [...totals].map(([currency, amount]) =>
    currency ? money(amount, currency) : String(Math.round(amount * 100) / 100),
  );
  return result(
    which === OWED ? "total" : "list",
    `${capital(amountOf(open.length, "invoice"))} in ${source} ${open.length === 1 ? "is" : "are"} ${late ? "overdue" : "not marked as paid"}${open.length > 1 ? `, ${listed(sum)} in all` : ""}: ${listed(open.map(described), 8)}.`,
    sheets(open),
    understood,
  );
};
