// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
export interface Money {
  readonly amount: string;
  readonly currency: string;
}
export interface Account {
  readonly id: string;
  readonly label: string;
  /** Set by reads, only when the account is closed. `closeAccount` and `reopenAccount` write it. */
  readonly closed?: true;
  /** The day it closed (`YYYY-MM-DD`), when one readable date is stored. */
  readonly closedOn?: string;
}
export interface Balance extends Money {
  readonly id: string;
  readonly account: string;
  readonly asOf?: string;
}
/** One part of a payment for several things. It has the payment's currency. */
export interface TransactionPart {
  readonly amount: string;
  readonly category?: string;
}
/** The optional links of a transaction; each holds at most one IRI. */
export type TransactionLink =
  | "category"
  | "payee"
  | "derivedFrom"
  | "debitAccount"
  | "creditAccount";
export interface Transaction extends Money {
  readonly id: string;
  readonly account: string;
  readonly postingTime: string;
  readonly description: string;
  readonly category?: string;
  readonly payee?: string;
  readonly derivedFrom?: string;
  readonly debitAccount?: string;
  readonly creditAccount?: string;
  /**
   * The parts of a payment for several things, largest first. There are at least two, none
   * is zero, they have the payment's sign and add up to its amount, and the payment itself
   * has no category. `amount` stays the whole payment, so a total never adds the parts to it.
   */
  readonly parts?: readonly TransactionPart[];
  /**
   * Set by reads, only when parts are stored that can't be used: they don't add up, one of
   * them can't be read, or the payment has a category as well. Holds the readable ones, to
   * show. Count such a payment by its own amount, never by these. Writers leave the stored
   * parts alone while this is set; give `parts`, or neither, to replace or remove them.
   */
  readonly brokenParts?: readonly TransactionPart[];
  /**
   * Set by reads, only when non-empty: optional links the stored record holds but that
   * did not project (a literal, an unsafe IRI or several values). The record lists
   * without them and cannot be saved, moved or categorised until they are repaired.
   * Writers ignore this field; a snapshot that carries it is refused.
   */
  readonly unreadableLinks?: readonly TransactionLink[];
}
/** A transaction subject that `listTransactions()` could not read and left out. */
export interface SkippedTransaction {
  /**
   * The subject's IRI, or its label when it is a blank node. Untrusted and unvalidated,
   * unlike the IDs of listed records: it may be an unsafe IRI, so never use it as a link.
   */
  readonly id: string;
  /** Why the read failed, for example "Incomplete money RDF record". */
  readonly reason: string;
}
/** The result of `listTransactions()`; `transactions()` throws where this skips. */
export interface TransactionListing {
  readonly items: Transaction[];
  /** Subjects typed as a transaction that could not be read; they stay in the dataset. */
  readonly skipped: SkippedTransaction[];
}
export interface Category {
  readonly id: string;
  readonly label: string;
  readonly parent?: string;
  /**
   * Whether money filed here is income, when the file says so. Absent when it doesn't:
   * such a category counts as its parent does.
   */
  readonly income?: boolean;
}
/** Inclusive UTC instants; a date-only bound denotes midnight UTC. */
export interface Range {
  readonly start: string;
  readonly end: string;
}
