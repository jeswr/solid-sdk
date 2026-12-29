// AUTHORED-BY Codex GPT-6.1-Sol
/** A statement cannot be safely imported. Messages never include statement contents. */
export class BankImportError extends Error {
  override readonly name = "BankImportError";
}

/** A date that can be read two ways, with what each would mean (YYYY-MM-DD). */
export interface UnclearDate {
  readonly written: string;
  readonly dayFirst: string;
  readonly monthFirst: string;
}
/** The dates need a person to say how they are written. The message names none of them. */
export class DateFormatError extends Error {
  override readonly name = "DateFormatError";
  /** Absent when the dates can't be read at all. */
  readonly unclear: UnclearDate | undefined;
  constructor(unclear: UnclearDate | undefined) {
    super("Choose a CSV date format");
    this.unclear = unclear;
  }
}

/** The amounts can be read two ways: with a point or a comma before the decimals. */
export class AmountFormatError extends Error {
  override readonly name = "AmountFormatError";
  readonly unclear: { readonly written: string; readonly point: string; readonly comma: string };
  constructor(unclear: AmountFormatError["unclear"]) {
    super("Choose the decimal separator");
    this.unclear = unclear;
  }
}

/** Bound input before parsing, counting the UTF-8 bytes of the decoded text. */
export function assertImportSize(text: string): void {
  const limit = 10 * 1024 * 1024;
  if (text.length > limit || new TextEncoder().encode(text).byteLength > limit)
    throw new BankImportError("Statement exceeds the 10 MiB import limit");
}
