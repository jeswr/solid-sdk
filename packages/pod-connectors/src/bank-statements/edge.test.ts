// AUTHORED-BY Claude Fable 5.2
/**
 * Bank statement edges: value and date parsers at their bounds, CSV syntax caps, near-miss
 * bank headers, OFX scanner bounds, row caps, the advisory legacy comparison and stored
 * document budgets. Synthetic statements only.
 */
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { MAX_CSV_COLUMNS } from "../core/csv.js";
import type { FileImportAdapter, FileImportContext } from "../core/file-import.js";
import { MAX_FILE_BYTES } from "../core/file-import.js";
import { MAX_CSV_RECORD_BYTES } from "../core/file-stream.js";
import { createMemoryPod, fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, Invoice } from "../core/vocab.js";
import { bankCsvCells, transactionKey, UnrecognisedBankCsvError } from "./csv.js";
import {
  BANK_DOCUMENT_BUDGET,
  type BankDocumentBudget,
  bankStatementsFileAdapter,
  parseBankCsv,
  parseFlexibleDate,
  parseOfx,
  parseOfxDate,
} from "./file-adapter.js";
import { MONZO, OFX, REVOLUT_HEADER, REVOLUT_ROWS, STARLING } from "./fixtures.js";
import { genericAmount, parseGenericDate } from "./generic-csv.js";
import { BankMoneyPlan, type BankMoneyRecord } from "./money-documents.js";
import { ofxTransactions } from "./ofx-stream.js";
import { normaliseAmount, subtractAmount } from "./values.js";

const LEGACY_DOC = `${TEST_POD_ROOT}integrations/bank-statements/finance/bank-transactions.ttl`;
const day = (date: Date | undefined) => date?.toISOString().slice(0, 10);
const withContext = (wrap: (ctx: FileImportContext) => FileImportContext): FileImportAdapter => ({
  ...bankStatementsFileAdapter,
  importFile: (file, ctx) => bankStatementsFileAdapter.importFile(file, wrap(ctx)),
});
function invoices(ds: Store): Invoice[] {
  return ds
    .getSubjects(null, CLASSES.Invoice, null)
    .map((subject) => new Invoice(subject, ds, DataFactory));
}
async function* chunked(...parts: string[]): AsyncGenerator<string> {
  yield* parts;
}

describe("bank value parsers at their bounds", () => {
  it("refuses an amount longer than 128 characters before parsing it", () => {
    expect(normaliseAmount(`${" ".repeat(127)}12`)).toBeUndefined();
    expect(normaliseAmount(`${" ".repeat(126)}12`)).toBe("12");
  });

  it("subtracts fees exactly at the greater scale, including integers and negatives", () => {
    expect(subtractAmount("10.50", "1")).toBe("9.50");
    expect(subtractAmount("10", "0.25")).toBe("9.75");
    expect(subtractAmount("5", "7")).toBe("-2");
    expect(subtractAmount("0.10", "0.25")).toBe("-0.15");
  });

  it("parses lenient dates as ISO, D/M/Y or M/D/Y and refuses impossible ones", () => {
    for (const parse of [parseFlexibleDate, parseGenericDate]) {
      expect(day(parse("2026-07-20T10:00:00"))).toBe("2026-07-20");
      expect(parse("2026-13-45")).toBeUndefined();
      expect(day(parse("20/07/2026"))).toBe("2026-07-20");
      expect(day(parse("07.20.26"))).toBe("2026-07-20");
      expect(day(parse(" 1/2/2026 "))).toBe("2026-02-01");
      expect(parse("13/13/2026")).toBeUndefined();
      expect(parse("0/07/2026")).toBeUndefined();
      expect(parse("32/07/2026")).toBeUndefined();
      expect(parse("05/00/2026")).toBeUndefined();
      expect(parse("July 20")).toBeUndefined();
      expect(parse("")).toBeUndefined();
      expect(parse(undefined)).toBeUndefined();
    }
  });

  it("keeps a generic amount only when it is one finite number", () => {
    expect(genericAmount("£1,234.50")).toBe("1234.50");
    expect(genericAmount("(12.50)")).toBe("-12.50");
    expect(genericAmount("1.2.3")).toBeUndefined();
    expect(genericAmount("12-34")).toBeUndefined();
    expect(genericAmount("n/a")).toBeUndefined();
  });

  it("drops a generic debit or credit cell that is not one finite number", () => {
    const rows = parseBankCsv(
      "Date,Description,Debit,Credit\n2026-07-01,Bad,1-2,\n2026-07-02,Good,,5",
    );
    expect(rows.map((row) => [row.description, row.amount])).toEqual([["Good", "5"]]);
  });

  it("reads OFX tags leniently: MEMO or a placeholder for the name, no row without an amount", () => {
    const block = (body: string) => `<STMTTRN>${body}</STMTTRN>`;
    const text = [
      block("<TRNAMT>-1<MEMO>From memo"),
      block("<TRNAMT>-2<NAME>\n<MEMO> "),
      block("<NAME>No amount"),
      block("<TRNAMT> \n<NAME>Blank amount"),
      block("<TRNAMT>-3<NAME>Third<DTPOSTED>tomorrow"),
    ].join("\n");
    expect(parseOfx(text).map((t) => [t.description, t.amount, t.date])).toEqual([
      ["From memo", "-1", undefined],
      ["Transaction", "-2", undefined],
      ["Third", "-3", undefined],
    ]);
    expect(parseOfx(text, 1).map((t) => t.description)).toEqual(["From memo"]);
    expect(parseOfx("OFXHEADER:100 with no transactions")).toEqual([]);
    expect(parseOfxDate("2026")).toBeUndefined();
  });

  it("derives a transaction identity from the date when no posting time or currency is known", () => {
    const base = { accountKey: "a", description: "Shop", amount: "1.50" };
    const dated = transactionKey({ ...base, date: new Date("2026-07-01T00:00:00Z") });
    expect(JSON.parse(dated)).toEqual(["a", ["2026-07-01T00:00:00.000Z", "Shop", "1.5", "", ""]]);
    expect(transactionKey({ ...base, date: new Date("2026-07-02T00:00:00Z") })).not.toBe(dated);
    expect(transactionKey({ ...base, postingTime: "2026-07-01", currency: "GBP" })).not.toBe(dated);
  });
});

describe("bank CSV syntax caps", () => {
  it("bounds columns and refuses unterminated quotes before allocating cells", () => {
    expect(bankCsvCells(",".repeat(MAX_CSV_COLUMNS - 1))).toHaveLength(MAX_CSV_COLUMNS);
    expect(() => bankCsvCells(",".repeat(MAX_CSV_COLUMNS))).toThrow(/column cap/);
    expect(() => bankCsvCells('a,"unterminated')).toThrow(/Unterminated quoted bank CSV field/);
    expect(bankCsvCells("")).toEqual([]);
    expect(bankCsvCells(' a ,"b, ""c"""')).toEqual(["a", 'b, "c"']);
  });

  it("tells a host that keeps its own ledger how many rows were left out", () => {
    const onSkip = vi.fn();
    const rows = parseBankCsv(
      "Transaction ID,Date,Time,Type,Name,Amount,Currency\na,01/07/2026,12:00:00,Card,Shop,-1.00,GBP\nb,01/07/2026,12:00:00,,,-2.00,GBP\nc,not a date,,Card,Shop,-3.00,GBP\n",
      10,
      {},
      onSkip,
    );
    expect(rows.map(({ amount }) => amount)).toEqual(["-1.00"]);
    expect(onSkip).toHaveBeenCalledTimes(2);
  });

  it("refuses an oversized header, record or export in the synchronous parser", () => {
    expect(() => parseBankCsv(`${REVOLUT_HEADER},${"x".repeat(64 * 1024)}\n`)).toThrow(
      /header exceeds the 64 KiB/,
    );
    expect(() => parseBankCsv(`Date,Amount\n${"x".repeat(MAX_CSV_RECORD_BYTES + 1)}`)).toThrow(
      /record cap exceeded/,
    );
    expect(() => parseBankCsv('Date,Amount\n2026-07-01,"1')).toThrow(/Unterminated quoted CSV/);
  });

  it("refuses a synchronous export over 64 MiB without scanning it", () => {
    expect(() => parseBankCsv("x".repeat(MAX_FILE_BYTES + 1))).toThrow(/64 MiB import limit/);
  }, 30_000);

  it.each([
    ["Revolut", "Type,Product,Started Date,State,Amount"],
    ["Monzo", "Transaction ID,Emoji,Date,Amount"],
    ["Starling", "Date,Counter Party,Amount (GBP)"],
  ])("names %s when a header is a near miss of its layout", (bank, header) => {
    const attempt = () => parseBankCsv(`${header}\n1,2,3,4,5`);
    expect(attempt).toThrow(UnrecognisedBankCsvError);
    expect(attempt).toThrow(`looks like ${bank} but the columns differ`);
  });

  it("says when the echoed header list was truncated", () => {
    const wide = `Type,Product,Started Date,State,${Array.from({ length: 30 }, (_, i) => `c${i}`)}`;
    expect(() => parseBankCsv(`${wide}\n1`)).toThrow(/"c27"\] \(header list truncated\)/);
    const long = `Type,Product,Started Date,State,${"h".repeat(129)}`;
    expect(() => parseBankCsv(`${long}\n1`)).toThrow(/\(header list truncated\)/);
    expect(() => parseBankCsv("Type,Product,Started Date,State\n1")).not.toThrow(/truncated/);
  });

  it("propagates a header the CSV reader refuses instead of skipping it as a row", () => {
    expect(() => parseBankCsv(`${",".repeat(MAX_CSV_COLUMNS)}\n1`)).toThrow();
  });

  it("reads cells missing from a short generic row as empty", () => {
    expect(parseBankCsv("Date,Description,Debit\n2026-07-01,Short")).toEqual([]);
    expect(
      parseBankCsv("Amount,Description,Date\n5").map((row) => [
        row.description,
        row.amount,
        row.date,
      ]),
    ).toEqual([["Transaction", "5", undefined]]);
  });

  it("accepts a Starling date in ISO form as well as the UK form", () => {
    const iso = parseBankCsv(STARLING.replace("01/07/2026", "2026-07-01"));
    expect(iso.map((row) => row.postingTime)).toEqual(["2026-07-01"]);
    expect(parseBankCsv(STARLING.replace("01/07/2026", "1 July")).length).toBe(0);
  });
});

describe("incremental OFX scanner bounds", () => {
  const Txn = "<STMTTRN><TRNAMT>-1<NAME>Synthetic</STMTTRN>";

  it("drops an oversized or empty currency and empty account ids", async () => {
    const skip = vi.fn();
    const long = await Array.fromAsync(
      ofxTransactions(chunked(`<CURDEF>${"G".repeat(65)}\n${Txn}`), skip),
    );
    expect(long).toEqual([{ block: Txn, currency: undefined }]);
    const empty = await Array.fromAsync(
      ofxTransactions(
        chunked(`<CURDEF> \n<BANKACCTFROM><BANKID> \n<ACCTID>\n</BANKACCTFROM>${Txn}`),
        skip,
      ),
    );
    expect(empty).toEqual([{ block: Txn, currency: undefined }]);
    expect(skip).not.toHaveBeenCalled();
  });

  it("ignores an account block nested inside a transaction", async () => {
    const nested =
      "<STMTTRN><TRNAMT>-1<BANKACCTFROM><ACCTID>inner</BANKACCTFROM><ACCTID>after</STMTTRN>";
    const result = await Array.fromAsync(ofxTransactions(chunked(nested, Txn), vi.fn()));
    expect(result).toEqual([
      { block: nested, currency: undefined },
      { block: Txn, currency: undefined },
    ]);
  });

  it("never splits a surrogate pair across the retained chunk overlap", async () => {
    // The overlap boundary (14 code units from the end) falls inside the emoji.
    const head = `<STMTTRN><TRNAMT>-1<NAME>A\u{1F600}${"b".repeat(13)}`;
    const skip = vi.fn();
    const result = await Array.fromAsync(ofxTransactions(chunked(head, "</STMTTRN>"), skip));
    expect(result).toEqual([{ block: `${head}</STMTTRN>`, currency: undefined }]);
    expect(skip).not.toHaveBeenCalled();
  });
});

describe("bank statement row limits and advisory comparison", () => {
  it.each([
    -1,
    1.5,
    Number.NaN,
  ])("refuses row limit %s before reading the file", async (maxRows) => {
    const file = { ...memoryFile("a.ofx", OFX), text: vi.fn(async () => OFX) };
    await expect(
      fileImport(
        withContext((ctx) => ({ ...ctx, maxRows })),
        file,
      ),
    ).rejects.toThrow(RangeError);
    expect(file.text).not.toHaveBeenCalled();
  });

  it("stops an OFX import at the row limit", async () => {
    const two = OFX.replace(
      "</OFX>",
      "<STMTTRN><DTPOSTED>20260121<TRNAMT>-3<NAME>Second</STMTTRN></OFX>",
    );
    const { pod } = await fileImport(
      withContext((ctx) => ({ ...ctx, maxRows: 1 })),
      memoryFile("a.ofx", two),
    );
    expect(invoices(pod.dataset(LEGACY_DOC)).map((i) => i.name)).toEqual(["Synthetic groceries"]);
  });

  it("fails a known-bank statement longer than the row limit, writing nothing", async () => {
    const pod = createMemoryPod();
    await expect(
      fileImport(
        withContext((ctx) => ({ ...ctx, maxRows: 1 })),
        memoryFile("revolut.csv", `${REVOLUT_HEADER}\n${REVOLUT_ROWS[0]}\n${REVOLUT_ROWS[3]}`),
        { pod },
      ),
    ).rejects.toThrow(/row cap exceeded; split the export/);
    expect(pod.urls().filter((url) => url.includes("/finance/"))).toEqual([]);
  });

  it("truncates a generic CSV at the row limit with a warning", async () => {
    const { pod, report } = await fileImport(
      withContext((ctx) => ({ ...ctx, maxRows: 1 })),
      memoryFile("generic.csv", "Date,Description,Amount\n2026-07-01,First,1\n2026-07-02,Second,2"),
    );
    expect(invoices(pod.dataset(LEGACY_DOC)).map((i) => i.name)).toEqual(["First"]);
    expect(report.unsupported).toEqual(["Generic bank CSV truncated to the first 1 source rows."]);
  });

  it("reports truncation when the row past the limit is an oversized final record", async () => {
    const { pod, report } = await fileImport(
      withContext((ctx) => ({ ...ctx, maxRows: 1 })),
      memoryFile(
        "generic.csv",
        `Date,Description,Amount\n2026-07-01,First,1\n${"x".repeat(MAX_CSV_RECORD_BYTES + 1)}\n`,
      ),
    );
    expect(invoices(pod.dataset(LEGACY_DOC)).map((i) => i.name)).toEqual(["First"]);
    expect(report.unsupported).toEqual(["Generic bank CSV truncated to the first 1 source rows."]);
  }, 30_000);

  it("names a generic row without a description by a placeholder", async () => {
    const { pod } = await fileImport(
      bankStatementsFileAdapter,
      memoryFile("generic.csv", "Date,Description,Amount\n2026-07-01,,4.50"),
    );
    const [only] = invoices(pod.dataset(LEGACY_DOC));
    expect(only?.name).toBe("Transaction");
    expect(only?.totalPaymentDue).toBe("4.50");
  });

  it("propagates a failed legacy comparison read once the run is cancelled", async () => {
    const controller = new AbortController();
    const failure = new Error("read interrupted");
    const read = vi.fn(async (slug: string) => {
      if (!slug.endsWith("bank-transactions.ttl")) return undefined;
      controller.abort(new Error("cancelled"));
      throw failure;
    });
    await expect(
      fileImport(
        withContext((ctx) => ({ ...ctx, signal: controller.signal, read })),
        memoryFile("monzo.csv", MONZO),
      ),
    ).rejects.toBe(failure);
  });

  it("counts a legacy invoice once when a custom reader returns it in several graphs", async () => {
    const [row] = parseBankCsv(MONZO);
    const stored = new Store();
    for (const graph of ["urn:test:g1", "urn:test:g2"]) {
      const invoice = new Invoice(`${LEGACY_DOC}#txn-1`, new Store(), DataFactory).mark();
      invoice.name = row?.description;
      invoice.totalPaymentDue = row?.amount;
      invoice.dateCreated = row?.date;
      for (const quad of invoice.dataset)
        stored.addQuad(quad.subject, quad.predicate, quad.object, DataFactory.namedNode(graph));
    }
    const { report } = await fileImport(
      withContext((ctx) => ({
        ...ctx,
        read: async (slug, ...rest) =>
          slug.endsWith("bank-transactions.ttl") ? stored : ctx.read(slug, ...rest),
      })),
      memoryFile("monzo.csv", MONZO),
    );
    expect(report.unsupported).toEqual([
      expect.stringMatching(/^1 transactions from this statement also exist/),
    ]);
  });
});

describe("stored bank document budgets", () => {
  const record = (i: number, description = `Synthetic purchase ${i}`): BankMoneyRecord => ({
    accountSlug: `monzo-${"a".repeat(64)}`,
    accountLabel: "Synthetic Monzo GBP",
    identity: i.toString(16).padStart(64, "0"),
    postingTime: `2026-07-${String(i).padStart(2, "0")}`,
    description,
    amount: `-${i}.25`,
    currency: "GBP",
  });
  const planned = (records: BankMoneyRecord[], limits: Partial<BankDocumentBudget>) =>
    ({
      ...bankStatementsFileAdapter,
      async importFile(_file, ctx) {
        const plan = new BankMoneyPlan({ ...BANK_DOCUMENT_BUDGET, ...limits });
        for (const row of records) plan.add(row);
        await plan.write(ctx);
      },
    }) satisfies FileImportAdapter;
  const File = memoryFile("unused.csv", "");
  const documents = (pod: ReturnType<typeof createMemoryPod>) =>
    pod
      .urls()
      .filter((url) => url.includes("/finance/bank/"))
      .sort()
      .map((url) => [url, pod.get(url)]);

  it("refuses to read a stored document already over the byte budget, leaving it unchanged", async () => {
    const pod = createMemoryPod();
    await fileImport(planned([record(1, "x".repeat(8_000))], {}), File, { pod });
    const before = documents(pod);
    await expect(fileImport(planned([record(2)], { bytes: 6_000 }), File, { pod })).rejects.toThrow(
      /2026-07\.ttl exceeds 6000 bytes/,
    );
    expect(documents(pod)).toEqual(before);
  });

  it("refuses a month already stored in more parts than the budget allows", async () => {
    const pod = createMemoryPod();
    await fileImport(planned([record(1), record(2), record(3)], { transactions: 1 }), File, {
      pod,
    });
    const before = documents(pod);
    expect(before.filter(([url]) => url?.includes("2026-07"))).toHaveLength(3);
    await expect(
      fileImport(planned([record(4)], { transactions: 1, parts: 2 }), File, { pod }),
    ).rejects.toThrow(/2026-07 has more than 2 parts/);
    expect(documents(pod)).toEqual(before);
  });
});
