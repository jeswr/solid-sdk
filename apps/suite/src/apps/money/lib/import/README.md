<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

# Money statement import (MON-L1)

Pure TypeScript, synchronous and dependency-free. Import from `./index`. All functions accept text or plain objects; none performs I/O, uses React or writes RDF. Parsing fails atomically on invalid input. Error messages never embed statement contents. CSV parsing/sniffing/import and OFX import accept at most 10 MiB (10,485,760 UTF-8 bytes of decoded text), inclusive; larger inputs throw the exported `BankImportError` before parsing.

```ts
import { importCsv, importOfx, detectDuplicates, categoriseTransactions } from "./index";

const parsed = importCsv(csvText, {
  columns: { date: "Date", description: "Payee", amount: "Amount" },
  dateFormat: "DD/MM/YYYY", // omit only when dates are unambiguous
  currency: "GBP",        // optional; no invented currency default
});
const { unique, duplicates } = detectDuplicates(parsed, existingTransactions);
const categorised = categoriseTransactions(unique, [
  { category: "Groceries", description: { match: "contains", value: "Example Market" },
    amount: { min: "-100", max: "0" } },
]);
const fromOfxOrQfx = importOfx(ofxText);
```

`ImportedTransaction` has `date` (`YYYY-MM-DD`), `amount` (signed canonical decimal string) and `description`. Optional fields are `currency`, `accountId`, `externalId`, `memo` and `category`. Decimal strings preserve all supplied precision: `-12.500` becomes `-12.5`, negative zero becomes `0`. `compareAmounts` compares signed decimals exactly.

CSV supports comma, semicolon, tab and pipe delimiters, BOM, quoted delimiters/newlines/escaped quotes, LF/CRLF/CR and blank physical lines. `sniffDelimiter` requires a unique consistent multi-column interpretation; specify `delimiter` for ties, single-column or empty files. Map columns by exact header name or zero-based index; duplicate named headers are rejected. Use `hasHeader: false` with numeric mappings for headerless files. Map either signed `amount` or unsigned `debit`/`credit` columns (one nonempty direction per row). Without `decimalSeparator` the amounts decide between a point and a comma, and `AmountFormatError` asks when they fit both ("1.250"); `","` is European decimal notation; thousands grouping is validated. Dates support year-first, day-first and month-first formats, four-digit years and slash/dash/dot separators. `sniffDateFormat` returns `null` for ambiguity, mixed formats or invalid dates. Every row must have a valid date, description and amount; malformed or all-empty multi-column rows fail.

OFX/QFX supports 1.x SGML headers with implicit scalar closing tags and 2.x XML, bank and credit-card statements, multiple statements, attributes, comments, CDATA and predefined/numeric character references. References are decoded once with a linear scanner; malformed or unterminated references (including bare ampersands) fail closed with `BankImportError`. Description precedence is direct `NAME`, `PAYEE/NAME`, `EXTDNAME`, then `MEMO`; all supplied description fields are validated before fallback; memo and `FITID` are preserved separately. Statement currency and account ID stay scoped to their statement. The posting date retains the bank's calendar day; an OFX time/offset suffix does not shift it. Input must already be decoded to a JavaScript string; file charset conversion is the caller's responsibility. DTDs/custom entities, malformed nesting, nested/duplicate scalar fields and incomplete records are rejected. This is an OFX subset reader, not a general XML parser or a bank connection.

OFX amounts accept a decimal point or comma (`-12,500` becomes `-12.5`), including trailing separators (`550.`, `550,` and `550` all become `550`), and reject thousands grouping and CSV accounting notation. QFX institution extension tags such as `INTU.BID` are accepted. Transaction `CURRENCY` overrides and records containing either `CORRECTFITID` or `CORRECTACTION` are unsupported and reject the entire import, including empty correction markers; callers never receive partial transactions. `ORIGCURRENCY` describes the currency before conversion, so the imported amount retains the statement's `CURDEF` currency.

`transactionHash` hashes the date, exact normalised amount and description (NFKC, trimmed/collapsed whitespace, lowercase) with non-cryptographic FNV-1a. `detectDuplicates` counts: each existing record accounts for one incoming row with the same tuple, so two equal purchases on one day both survive and importing them again adds none. An existing record's optional `title` is a second description it may match by. Its optional `original` is a third: what the bank called it before a person renamed it. It returns ordered `unique` and `duplicates` arrays with the original objects. Scope each call to **one account and currency**. Matches are candidates for review. No transaction is automatically persisted or deleted.

Rules use literal `contains`, `equals`, `startsWith` or `endsWith` description matching (case-insensitive by default; optional `caseSensitive: true`) and optional inclusive signed amount bounds. Both predicates must match; the first matching rule wins. Existing categories are preserved, every result is a new object, and invalid/empty rules fail even for empty input. Scope amount rules to one currency. Matcher text is never interpreted as a regular expression.

Synthetic fixtures and unit tests live under `apps/suite/test/`. The app's ordinary Vitest run enforces 100% statements, branches, functions and lines for every source file in this directory, including the barrel. No coverage exclusions or ignore markers are used.

`columns.marker` names a column that says "debit" or "credit" (or `DR`, `CR`, `out`, `in`) beside each amount; the amount takes its sign from it. `unmarked` records that a person said there is no such column. `flip` turns every amount round, for card statements that count spending as positive. Both are kept in the import's plan, so a resumed import reads the file the same way.

## Checking money in and out

The preview in `lib/data/bank-file.ts` uses completed statements from the same account.
It looks at the latest three, checks that the original text still matches the saved
statement ID and requires matching columns. If the earlier file covered several accounts,
only the rows for the chosen account contribute evidence. A normalised bank
statement records whether signs or direction words were used (`by`), the distinct combinations
of signs and recognised words (`pairs`), and the person's reversal (`flip`). Older records can
supply signs without words. If a file has no negative amounts and every row is labelled
debit or credit, the preview uses those labels when both occur. It asks for confirmation
if this conflicts with past imports. When earlier choices leave an ambiguous reading,
the preview asks the person to check it or turn it round. The totals show exactly what the selected
rows add up to, including any duplicates the person chose to include. Only the
accepted preview is committed.
