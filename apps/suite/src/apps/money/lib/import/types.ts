// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { PlainCsvPair } from "@jeswr/pod-connectors/bank-statements/plain-csv";
import type { DateFormat } from "@jeswr/solid-money";

/** Inert import data. Amounts are signed, canonical decimals; dates are YYYY-MM-DD. */
export interface ImportedTransaction {
  readonly date: string;
  readonly amount: string;
  readonly description: string;
  readonly currency?: string;
  readonly accountId?: string;
  readonly externalId?: string;
  readonly memo?: string;
  readonly category?: string;
  /** The category is a guess from its name, for a person to check. */
  readonly suggested?: boolean;
}

export type { DateFormat };
export type Delimiter = "," | ";" | "\t" | "|";
export type Column = string | number;
export interface CsvMapping {
  readonly date: Column;
  readonly description: Column;
  readonly amount?: Column;
  readonly debit?: Column;
  readonly credit?: Column;
  readonly currency?: Column;
  /** Says for each amount whether it is a debit or a credit, in a word or a letter. */
  readonly marker?: Column;
}
export interface CsvOptions {
  readonly columns: CsvMapping;
  readonly delimiter?: Delimiter;
  readonly dateFormat?: DateFormat;
  readonly hasHeader?: boolean;
  readonly decimalSeparator?: "." | ",";
  readonly currency?: string;
  /** Money in and out are the other way round, as on many card statements. */
  readonly flip?: boolean;
  /** A person said that no column tells debits from credits, whatever one seems to say. */
  readonly unmarked?: boolean;
  /** What a bank's reader went by. A flip for the one says nothing about the other. */
  readonly by?: "signs" | "words";
  /** The signs of the amounts with the words beside them, as they were in a bank's file. */
  readonly pairs?: readonly PlainCsvPair[];
  /** Takes only the rows with this value in this column, from a file of several accounts. */
  readonly only?: { readonly column: number; readonly value: string };
}

export interface CategoryRule {
  readonly category: string;
  /** What this files is only a suggestion. */
  readonly guess?: boolean;
  /** Literal matching, never a user-supplied regular expression. */
  readonly description?: {
    readonly match: "contains" | "word" | "equals" | "startsWith" | "endsWith";
    readonly value: string;
    readonly caseSensitive?: boolean;
  };
  /** Inclusive signed bounds, in the transaction's currency. */
  readonly amount?: { readonly min?: string; readonly max?: string };
}
