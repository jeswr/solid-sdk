// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2 (OFX year bound)
/**
 * Generic CSV and OFX/QFX keep the original shared Finance Invoice document. Known-bank CSV
 * exports write Suite Money's generated model per account and month (money-documents.ts).
 */
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, Store } from "n3";
import {
  type FileImportAdapter,
  type FileImportContext,
  type ImportFile,
  MAX_FILE_BYTES,
  MAX_ROWS,
} from "../core/file-import.js";
import { csvRecords, fileText } from "../core/file-stream.js";
import { recordFragment } from "../core/slug.js";
import type { IntegrationMetadata } from "../core/types.js";
import { CLASSES, Invoice } from "../core/vocab.js";
import {
  BankCsvParser,
  type BankStatementOptions,
  type Transaction,
  transactionKey,
  UnrecognisedBankCsvError,
  validateBankOptions,
} from "./csv.js";
import { BankMoneyPlan } from "./money-documents.js";
import { ofxTransactions } from "./ofx-stream.js";
import { amountKey, normaliseAmount } from "./values.js";
import { vocabMap } from "./vocab-map.js";

export {
  BANK_CSV_FORMATS,
  type BankCsvFormat,
  type BankStatementOptions,
  MAX_BANK_ACCOUNT_LABEL_CHARS,
  parseBankCsv,
  type Transaction,
  validateBankOptions,
} from "./csv.js";
export {
  BANK_DOCUMENT_BUDGET,
  type BankDocumentBudget,
  BankDocumentBudgetError,
} from "./money-documents.js";
export { normaliseAmount } from "./values.js";

/** Reported when a host gave an `accountLabel` but the file was OFX/QFX or generic CSV. */
const ACCOUNT_LABEL_UNUSED =
  "The account label was not used: labels apply only to Revolut, HSBC UK, Monzo and Starling CSV exports. OFX/QFX and generic CSV files replace the one shared bank transactions document.";
const ID = "bank-statements";
const SLUG = "finance/bank-transactions.ttl";
const metadata: IntegrationMetadata = {
  id: ID,
  name: "Bank statements",
  tier: "C",
  authKind: "export-file",
  scopes: [],
  categories: ["finance"],
  whatYouGet: "Revolut, HSBC UK, Monzo and Starling CSV or OFX/QFX transactions in Finance.",
  requirements: [],
};

/** HSBC exports contain no bank/account identity; hosts must select it explicitly. */
export function createBankStatementsFileAdapter(
  options: BankStatementOptions = {},
): FileImportAdapter {
  validateBankOptions(options);
  const config = { ...options };
  return {
    vocabMap,
    metadata,
    accept: ".csv,.ofx,.qfx,text/csv,application/x-ofx",
    fileHint:
      "Revolut: account → More → Statement → CSV. HSBC UK: online banking → account → transactions → Download → CSV (requires explicit HSBC UK selection and an account label). Monzo: account → statement/export → CSV. Starling: account menu → Statements → custom dates → CSV. OFX/QFX exports are also accepted. Export one account at a time; bank CSV formats are identified by their contents.",
    async importFile(file: ImportFile, ctx: FileImportContext) {
      ctx.signal?.throwIfAborted();
      if (!Number.isSafeInteger(ctx.maxRows) || ctx.maxRows < 0)
        throw new RangeError("Bank row limit must be a nonnegative safe integer");
      if (file.size > MAX_FILE_BYTES) throw new Error("Export exceeds the 64 MiB import limit");
      ctx.progress({ label: "Reading your statement…", done: 0, total: 1 });
      const stores = new Map<string, Store>();
      const plan = new BankMoneyPlan();
      let skipped = 0;
      let records = 0;
      let shared = false;
      let recognised = false;
      const warnings: string[] = [];
      const incoming = new Set<string>();
      const skip = () => {
        skipped++;
      };
      try {
        for await (const txn of streamBankTransactions(
          file,
          config,
          ctx,
          skip,
          () => {
            shared = true;
          },
          () =>
            warnings.push(
              `Generic bank CSV truncated to the first ${Math.min(ctx.maxRows, MAX_ROWS)} source rows.`,
            ),
          (txn, legacy) => {
            recognised = true;
            for (const row of [txn, legacy]) {
              const key = row && comparisonKey(row.description, row.amount, row.date);
              if (key) incoming.add(key);
            }
          },
        )) {
          ctx.signal?.throwIfAborted();
          // The scanner counts malformed/pending rows too; this also bounds OFX records.
          if (++records > Math.min(ctx.maxRows, MAX_ROWS))
            throw new Error("Bank statement row cap exceeded; split the export");
          if (txn.bank) {
            // The parser guarantees these for every known-bank row.
            const { accountKey = "", accountLabel = "", postingTime = "", currency = "" } = txn;
            plan.add({
              accountSlug: `${txn.bank}-${await digest(accountKey)}`,
              accountLabel,
              identity: await digest(transactionKey(txn)),
              postingTime,
              // solid-money has no fee field: a nonzero Revolut fee stays visible in the text.
              description:
                txn.fee !== undefined && amountKey(txn.fee) !== "0"
                  ? `${txn.description} (fee ${txn.fee} ${currency})`
                  : txn.description,
              amount: txn.amount,
              currency,
            });
            continue;
          }
          const doc = ctx.resolve(SLUG);
          let store = stores.get(SLUG);
          if (!store) {
            store = new Store();
            stores.set(SLUG, store);
          }
          const key = `${records - 1}|${txn.date?.toISOString() ?? ""}|${txn.amount}|${txn.description}`;
          const inv = new Invoice(
            `${doc}#txn-${recordFragment(txn.description || "transaction", key)}`,
            store,
            DataFactory,
          ).mark();
          inv.name = txn.description || "Transaction";
          inv.totalPaymentDue = txn.amount;
          if (txn.currency) inv.priceCurrency = txn.currency;
          if (txn.date) inv.dateCreated = txn.date;
        }
      } catch (error) {
        if (error instanceof UnrecognisedBankCsvError)
          return { unsupported: [error.message], skipped };
        throw error;
      }
      // Only the four bank CSV layouts have per-account documents; never echo the label.
      if (shared && config.accountLabel !== undefined) warnings.push(ACCOUNT_LABEL_UNUSED);
      if (recognised) warnings.push(...(await legacyWarnings(ctx, incoming)));
      // Generic CSV and OFX retain the original shared replacement snapshot,
      // including an empty snapshot. Bank imports only read it for upgrade warnings.
      if (shared && !stores.has(SLUG)) stores.set(SLUG, new Store());
      for (const [slug, dataset] of stores) {
        ctx.signal?.throwIfAborted();
        ctx.progress({ label: "Saving to your pod…", done: 1, total: 1 });
        await ctx.write({
          slug,
          category: "finance",
          forClass: CLASSES.Invoice,
          dataset,
          writeMode: "replace",
          requirePrecondition: true,
        });
      }
      // Reads, plans and budget-checks every account/month document before the first write.
      await plan.write(ctx);
      // Return skipped even for pending-only statements (no fabricated empty snapshot).
      return { skipped, unsupported: warnings.length ? warnings : undefined };
    },
  };
}
export const bankStatementsFileAdapter = createBankStatementsFileAdapter();

/** Collision-resistant, filename/row-order-independent source identities. */
async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function* streamBankTransactions(
  file: ImportFile,
  options: BankStatementOptions,
  ctx: FileImportContext,
  skip: () => void,
  onGeneric: () => void,
  onTruncated: () => void,
  onBank: (txn?: Transaction, legacy?: Transaction) => void,
): AsyncGenerator<Transaction> {
  const source = fileText(file);
  let prefix = "";
  try {
    while (prefix.length < 256) {
      ctx.signal?.throwIfAborted();
      const next = await source.next();
      ctx.signal?.throwIfAborted();
      if (next.done) break;
      prefix += next.value;
    }
    async function* chunks(): AsyncGenerator<string> {
      yield prefix;
      for await (const chunk of source) {
        ctx.signal?.throwIfAborted();
        yield chunk;
      }
    }
    // Contents win over extension: a renamed CSV must not enter the OFX scanner.
    if (!/^\s*(?:OFXHEADER|<OFX|<\?xml|<STMTTRN>)/i.test(prefix)) {
      const parser = new BankCsvParser(options, ctx.maxRows, skip, false, onBank);
      for await (const record of csvRecords(chunks(), () => parser.skippedRecord())) {
        ctx.signal?.throwIfAborted();
        const txn = parser.record(record);
        if (parser.isGeneric) onGeneric();
        else onBank();
        if (parser.isTruncated) {
          onTruncated();
          return;
        }
        if (txn) yield txn;
      }
      if (parser.isTruncated) onTruncated();
      return;
    }
    onGeneric();
    let rows = 0;
    for await (const { block, currency } of ofxTransactions(chunks(), skip)) {
      ctx.signal?.throwIfAborted();
      for (const txn of parseOfx(block)) {
        if (rows++ >= ctx.maxRows) return;
        yield { ...txn, currency };
      }
    }
  } finally {
    await source.return(undefined);
  }
}

/** Compare values, never source IDs: previous releases used generic row-index IDs. */
function comparisonKey(
  description: string | undefined,
  amount: string | undefined,
  date?: Date,
): string | undefined {
  const decimal = amount === undefined ? undefined : normaliseAmount(amount);
  if (!description || decimal === undefined || (date && Number.isNaN(date.getTime())))
    return undefined;
  return JSON.stringify([description, amountKey(decimal), date?.toISOString().slice(0, 10) ?? ""]);
}

async function legacyWarnings(
  ctx: FileImportContext,
  incoming: ReadonlySet<string>,
): Promise<string[]> {
  ctx.signal?.throwIfAborted();
  let stored: Awaited<ReturnType<FileImportContext["read"]>>;
  try {
    stored = await ctx.read(SLUG);
  } catch (error) {
    // The comparison is advisory: only cancellation may fail the import.
    if (ctx.signal?.aborted) throw error;
    return [
      "Could not check the older shared bank document for duplicate transactions; check it manually.",
    ];
  }
  ctx.signal?.throwIfAborted();
  if (!stored || !incoming.size) return [];
  const capped = [
    "The older shared bank document exceeds the comparison limit; check it manually for duplicate transactions.",
  ];
  // Bound custom reader ports too, before retaining subjects or constructing keys.
  if (stored.size > MAX_ROWS * 16) return capped;
  let chars = 0;
  for (const quad of stored) {
    chars +=
      quad.subject.value.length +
      quad.predicate.value.length +
      quad.object.value.length +
      quad.graph.value.length;
    if (chars > MAX_FILE_BYTES) return capped;
  }
  const seen = new Set<string>();
  let matches = 0;
  for (const { subject } of stored.match(
    null,
    DataFactory.namedNode(`${NS.RDF}type`),
    DataFactory.namedNode(CLASSES.Invoice),
  )) {
    if (seen.has(subject.value)) continue;
    if (seen.size >= MAX_ROWS) return capped;
    seen.add(subject.value);
    const invoice = new Invoice(subject, stored, DataFactory);
    const key = comparisonKey(invoice.name, invoice.totalPaymentDue, invoice.dateCreated);
    if (key && incoming.has(key)) matches++;
  }
  return matches
    ? [
        `${matches} transactions from this statement also exist in the older shared bank document; remove them there or re-import that document with a generic/OFX file to avoid double counts.`,
      ]
    : [];
}

/** Parse the OFX/QFX `<STMTTRN>` blocks. */
export function parseOfx(text: string, limit = Number.POSITIVE_INFINITY): Transaction[] {
  const out: Transaction[] = [];
  const blocks = text.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi) ?? [];
  const currency = tag(text, "CURDEF");
  for (const block of blocks) {
    if (out.length >= limit) break;
    const amount = tag(block, "TRNAMT");
    if (!amount) continue;
    const name = tag(block, "NAME") ?? tag(block, "MEMO") ?? "Transaction";
    out.push({
      date: parseOfxDate(tag(block, "DTPOSTED")),
      description: name,
      amount: amount.trim(),
      currency,
    });
  }
  return out;
}

/** Read an OFX tag value (`<TAG>value` up to the next `<` or newline). */
function tag(block: string, name: string): string | undefined {
  const m = block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, "i"));
  return m ? (m[1] ?? "").trim() || undefined : undefined;
}

/** OFX dates are `YYYYMMDD` (optionally followed by HHMMSS / tz). */
export function parseOfxDate(raw: string | undefined): Date | undefined {
  if (!raw) return undefined;
  const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return undefined;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  // The lenient rollover is kept (compatibility policy), except past year 9999: that has no
  // xsd:dateTime lexical form, so it is no date.
  if (d.getUTCFullYear() > 9999) return undefined;
  /* v8 ignore next -- @preserve: Date.UTC of a 4-digit year and 2-digit month and day is always finite */
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Parse ISO, `D/M/Y` or `M/D/Y` dates leniently. */
export function parseFlexibleDate(raw: string | undefined): Date | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const d = new Date(`${iso[1]}-${iso[2]}-${iso[3]}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  const parts = trimmed.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/);
  if (parts) {
    let year = Number(parts[3]);
    if (year < 100) year += 2000;
    // Default D/M (most non-US banks); swap when only the second can be a month.
    let day = Number(parts[1]);
    let month = Number(parts[2]);
    if (month > 12 && day <= 12) [day, month] = [month, day];
    if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
    const d = new Date(Date.UTC(year, month - 1, day));
    /* v8 ignore next -- @preserve: year, month and day were range-checked above, so Date.UTC is finite */
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  return undefined;
}
