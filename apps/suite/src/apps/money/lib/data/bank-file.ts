// AUTHORED-BY Claude Opus 5.6
/**
 * What a chosen CSV is, so that a person is asked only what the file leaves open. A file whose
 * columns are plainly named is read as it is. Any other goes through the readers that Home's
 * Connect uses, which know the big banks' layouts, lines above the table and other languages.
 * Matching the columns by hand is what is left when neither can read it.
 */
import type { ImportFile } from "@jeswr/pod-connectors";
import { isKnownBankCsv } from "@jeswr/pod-connectors/bank-statements/csv";
import type { Transaction } from "@jeswr/solid-money";
import {
  readStatement,
  type Statement,
  type StatementAnswers,
  type StatementPart,
} from "@/apps/home/lib/connect/statement";
import { alreadyStored } from "@/apps/home/lib/connect/statement-matching";
import {
  AmountFormatError,
  type Column,
  type CsvOptions,
  DateFormatError,
  importCsv,
  parseCsv,
} from "../import";
import { type MoneyClient, readOnce } from "./container";
import {
  cellsOf,
  hasBothWords,
  hasSigns,
  importStatus,
  otherNames,
  type PreviewRow,
  previewImport,
  readImportPlan,
  signsBeside,
  suggestMapping,
} from "./import";

export type { StatementAnswers, StatementPart };

type Suggested = ReturnType<typeof suggestMapping>;
export type Mapping = Omit<Suggested, "options" | "unclear"> & {
  readonly options: CsvOptions;
  readonly unclear?: string | undefined;
};
export type BankFile =
  /** `sure` when nothing about the columns has to be asked. */
  | {
      readonly kind: "columns";
      readonly mapping: Mapping;
      readonly sure: boolean;
      /** The account's first file of the kind, where only signs say which way money went. */
      readonly bySign?: boolean;
    }
  | {
      readonly kind: "bank";
      readonly statement: Statement;
      readonly options: CsvOptions;
      /** A column that may say which way money went, which the bank's reader can't settle. */
      readonly unclear?: string | undefined;
      readonly bySign?: boolean;
    };

/** How the text of a bank's part is read: these are Connect's own lines, whatever the bank wrote. */
export const PART_OPTIONS = {
  columns: { date: 0, description: 1, amount: 2 },
  delimiter: ",",
  dateFormat: "YYYY-MM-DD",
  decimalSeparator: ".",
  hasHeader: true,
} as const satisfies CsvOptions;

/** Whether the columns give a payment on every line, or a date or a point still has to be asked. */
function readable(text: string, options: CsvOptions): "yes" | "asks" | "no" {
  try {
    return importCsv(text, options).length ? "yes" : "no";
  } catch (cause) {
    return cause instanceof DateFormatError || cause instanceof AmountFormatError ? "asks" : "no";
  }
}

/** How many of an account's latest statements are looked at for their columns. */
const RECENT = 3;
/**
 * The columns a person matched for this account's last statements, when this file has the same
 * ones, so they are matched once and not every month. A statement's record already keeps them.
 */
async function matchedBefore(
  client: MoneyClient,
  account: string,
  transactions: readonly Transaction[],
  headers: readonly string[],
): Promise<{ readonly options: CsvOptions; readonly rows: readonly string[][] } | undefined> {
  const latest = new Map<string, string>();
  for (const { account: own, derivedFrom, postingTime } of transactions)
    if (
      own === account &&
      derivedFrom?.endsWith(".csv") &&
      postingTime > (latest.get(derivedFrom) ?? "")
    )
      latest.set(derivedFrom, postingTime);
  const sources = [...latest].sort(([, a], [, b]) => b.localeCompare(a)).slice(0, RECENT);
  const read = async ([source]: readonly [string, string]) => {
    try {
      const key = source.slice(source.lastIndexOf("/") + 1, -".csv".length);
      const { previous } = await readImportPlan(client, key);
      const response = await client.fetch(source, { redirect: "error" });
      if (!response.ok || previous?.format !== "csv" || previous.options.hasHeader === false)
        return undefined;
      const { only: _only, currency: _currency, ...options } = previous.options;
      const rows = parseCsv(await response.text(), options.delimiter);
      const [names = []] = rows;
      const same =
        names.length === headers.length && names.every((name, at) => name === headers[at]);
      return same ? { options, rows } : undefined;
    } catch {
      // What an earlier file says only saves a step.
      return undefined;
    }
  };
  return (await Promise.all(sources.map(read))).find((found) => found);
}

/**
 * Whether an earlier file settled what amounts without a minus are: it was turned round, or came
 * in with as many of them.
 */
function plusSettled({ options, rows }: { options: CsvOptions; rows: readonly string[][] }) {
  if (options.flip || options.unmarked || typeof options.columns.amount !== "number") return true;
  const amounts = cellsOf(rows, options.columns.amount);
  return amounts.filter((amount) => !hasSigns([amount])).length * 2 >= amounts.length;
}
const signsAlone = ({ columns }: CsvOptions) =>
  columns.amount !== undefined && columns.marker === undefined;

/** Says what a CSV is; rejects with a sentence a person can act on when it is no statement. */
export async function readBankFile(
  client: MoneyClient,
  file: ImportFile,
  text: string,
  account: string,
  transactions: readonly Transaction[],
  answers?: StatementAnswers,
): Promise<BankFile> {
  const once = readOnce(client);
  let mapping: Suggested | undefined;
  let named = false;
  try {
    mapping = suggestMapping(text);
    named = mapping.named;
  } catch {
    // Lines above the table, for instance. The bank readers look past them.
  }
  if (mapping) {
    const before = await matchedBefore(once, account, transactions, mapping.headers);
    // The same names can come with dates written another way, as from another bank.
    // Nor is their use settled if a column of debits and credits, or its place beside the signs of
    // the amounts, isn't as it was.
    const { unclear, tells, twoWay, headers } = mapping;
    if (before && readable(text, before.options) === "yes") {
      const { options, rows } = before;
      const at = (column: Column) =>
        typeof column === "string" ? headers.indexOf(column) : column;
      const amount = at(options.columns.amount ?? -1);
      const saved = options.columns.marker;
      const { columns: found }: CsvOptions = mapping.options;
      const beside = saved ?? (tells ? found.marker : undefined);
      // What was said of a file with one word doesn't hold for one that has the other as well.
      const newWord =
        unclear !== undefined && twoWay && !hasBothWords(cellsOf(rows, headers.indexOf(unclear)));
      let settled: boolean;
      if (beside !== undefined && amount >= 0) {
        const signs = (all: readonly string[][]) =>
          signsBeside(cellsOf(all, at(beside)), cellsOf(all, amount));
        const now = signs(mapping.rows);
        const then = signs(rows);
        const same =
          now === then && now !== "mixed" && (now !== "against" || options.flip === true);
        // One word on every row can be the card's kind, which signs settled before and don't now.
        const known = tells || then === "none" || hasBothWords(cellsOf(rows, at(beside)));
        settled =
          saved === undefined
            ? same && now !== "none"
            : now === "none"
              ? known
              : now === "against"
                ? then === "against"
                : now === "with" && (same || !options.flip);
      } else
        settled =
          unclear === undefined ||
          (options.unmarked === true && !newWord) ||
          (!twoWay && amount >= 0 && hasSigns(cellsOf(rows, amount)));
      if (settled)
        return {
          kind: "columns",
          mapping: { ...mapping, unclear: undefined, options },
          sure: true,
          bySign: signsAlone(options) && !plusSettled(before),
        };
      if (saved !== undefined)
        return {
          kind: "columns",
          mapping: { ...mapping, unclear: headers[at(saved)], options },
          sure: false,
        };
    }
    // Nothing in the file says for sure which way its money went, so somebody has to look.
    if (unclear !== undefined && !isKnownBankCsv(text) && readable(text, mapping.options) !== "no")
      return { kind: "columns", mapping, sure: (await importStatus(once, text)) !== "new" };
    // A bank's own file can have these names too, with pending payments and lines without a payee.
    if (named && !isKnownBankCsv(text) && readable(text, mapping.options) !== "no")
      return {
        kind: "columns",
        mapping,
        sure: true,
        bySign: !(before && plusSettled(before)) && signsAlone(mapping.options),
      };
    // One that was started as it is, is also finished, or known as imported, as it is.
    if ((await importStatus(once, text)) !== "new") return { kind: "columns", mapping, sure: true };
  }
  try {
    const statement = await readStatement(file, undefined, answers);
    const [lines = ""] = statement.parts.map((part) => part.text.split("\n", 1)[0]);
    // Money in and out turned round for this account once are turned round again, if the reader goes
    // by the same thing. A month with one kind of payment can hide what the next one shows.
    const by = statement.bySign ? "signs" : "words";
    const last = await matchedBefore(once, account, transactions, lines.split(","));
    const before = last && (last.options.by ?? by) === by ? last : undefined;
    return {
      kind: "bank",
      statement,
      options: { ...PART_OPTIONS, by, ...(before?.options.flip && { flip: true }) },
      ...(!isKnownBankCsv(text) && { unclear: statement.doubt ?? mapping?.doubted }),
      bySign: statement.bySign === true && !(before && plusSettled(before)),
    };
  } catch (cause) {
    // Matching columns can't help a file that has nothing in them.
    if (!mapping || mapping.rows.length < 2) throw cause;
    return { kind: "columns", mapping, sure: false };
  }
}

/**
 * The preview of one account's part of a bank's file. The bank's own ids settle what is there,
 * and what payments look like settles the rest.
 */
export async function previewPart(
  client: MoneyClient,
  account: string,
  currency: string,
  part: StatementPart,
  options: CsvOptions,
  rules: Parameters<typeof previewImport>[6],
): Promise<PreviewRow[]> {
  const rows = await previewImport(client, account, currency, part.text, "csv", options, rules);
  if (!part.references) return rows;
  const stored = await alreadyStored(
    client,
    account,
    currency,
    "csv",
    rows.map(({ row, index }) => ({
      row,
      reference: part.references?.[index],
      earlierDay: part.earlierDays?.[index],
    })),
    await otherNames(client, account),
  );
  return rows.map((row, index) => ({
    ...row,
    duplicate: Boolean(stored[index]),
    include: !stored[index],
  }));
}

/**
 * The part to start with: the one that is called as the account is, or the only one in its
 * currency. Undefined when only the person can tell, or one account's payments could go into
 * another.
 */
export function usualPart(
  parts: readonly StatementPart[],
  account: { readonly label: string; readonly currency: string },
): StatementPart | undefined {
  if (parts.length === 1) return parts[0];
  const label = account.label.trim().toLowerCase();
  const named = parts.filter((part) =>
    [part.account, part.suggestedName].some((name) => name?.trim().toLowerCase() === label),
  );
  // One that the file gives another name is another account, even if it is the only one left.
  const own = (named.length ? named : parts.filter((part) => !part.account)).filter(
    ({ currency }) => !currency || currency === account.currency,
  );
  return own.length === 1 ? own[0] : undefined;
}
