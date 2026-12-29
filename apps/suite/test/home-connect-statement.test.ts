// AUTHORED-BY Claude Opus 5.6
import { closeAccount as markClosed } from "@jeswr/solid-money";
import { describe, expect, it } from "vitest";
import {
  filedPart,
  importStatementParts,
  joinTargets,
  MAX_STATEMENT_BYTES,
  newAccountProblem,
  readStatement,
  type StatementAnswers,
  type StatementPart,
  type StatementTarget,
  statementAccounts,
  statementFiling,
  statementHolder,
  undoStatements,
} from "../src/apps/home/lib/connect/statement";
import { alreadyStored } from "../src/apps/home/lib/connect/statement-matching";
import { closeAccount, createAccount, listAccounts } from "../src/apps/money/lib/data/accounts";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { storeOf } from "../src/apps/money/lib/data/container";
import { commitImport, previewImport } from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import { saveRules } from "../src/apps/money/lib/data/rules";
import type { Transaction } from "../src/apps/money/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

// Synthetic statements in the banks' own layouts.
const MONZO =
  "Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency\nsynthetic-1,01/07/2026,12:00:00,Card payment,Synthetic shop,,Shopping,-5.25,GBP,-6.00,EUR\nsynthetic-2,03/07/2026,12:00:00,Faster payment,Pay,,Income,1200.00,GBP,1200.00,GBP\n";
const REVOLUT = `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
CARD_PAYMENT,Current,2026-07-01 10:00:00,2026-07-01 10:00:00,Café,-12.50,0.20,GBP,COMPLETED,987.30
TOPUP,Current,2026-07-02 09:00:00,2026-07-02 09:00:00,Top up,40.00,0.00,EUR,COMPLETED,40.00
`;
const HSBC =
  '01/07/2026,"Synthetic shop, ""main"" branch","-1,234.56"\r\n02/07/2026,Credit,2500.00\r\n';
const GENERIC = "Date,Description,Amount\n2026-01-02,Tea,-3.2000\n2026-01-03,,10.00\n,Undated,-1\n";
const ofxAccount = (id: string, currency: string, rows = true) =>
  `<STMTRS><CURDEF>${currency}<BANKACCTFROM><BANKID>1<ACCTID>${id}<ACCTTYPE>CHECKING</BANKACCTFROM><BANKTRANLIST>${
    rows
      ? `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260120<TRNAMT>-12.50<FITID>${id}-1<NAME>Synthetic groceries</STMTTRN>`
      : ""
  }</BANKTRANLIST></STMTRS>`;
const ofx = (...accounts: string[]) =>
  `OFXHEADER:100
DATA:OFXSGML

<OFX><BANKMSGSRSV1>${accounts.join("")}</BANKMSGSRSV1></OFX>`;
const OFX = ofx(ofxAccount("current", "GBP"));
const TODAY = "2026-12-01";
const never = new AbortController().signal;

function client() {
  const pod = createDemoPod({ root: "https://statement.example/", latency: 0 });
  return {
    fetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    mode: "demo" as const,
  };
}
const file = (text: string | Uint8Array) => new File([text as BlobPart], "statement");
const newAccount = (part: StatementPart, change: Partial<{ currency: string; key: string }> = {}) =>
  ({
    part,
    currency: change.currency ?? part.currency ?? "GBP",
    account: {
      kind: "new",
      key: change.key ?? "first",
      name: part.suggestedName,
      openingBalance: "",
    },
  }) satisfies StatementTarget;
const only = <T>(items: readonly T[]): T => {
  expect(items).toHaveLength(1);
  return items[0] as T;
};

describe("reading a bank statement", () => {
  it("finds the account, currency and dates in a bank's own file", async () => {
    const { parts, skipped } = await readStatement(file(MONZO));
    expect(skipped).toBe(0);
    expect(only(parts)).toMatchObject({
      suggestedName: "Monzo",
      currency: "GBP",
      rows: 2,
      from: "2026-07-01",
      to: "2026-07-03",
      format: "csv",
    });
  });
  it("splits a file that covers several accounts", async () => {
    const { parts } = await readStatement(file(REVOLUT));
    expect(
      parts.map(({ suggestedName, currency, rows }) => [suggestedName, currency, rows]),
    ).toEqual([
      ["Revolut Current GBP", "GBP", 1],
      ["Revolut Current EUR", "EUR", 1],
    ]);
    // The fee is part of what left the account.
    expect(parts[0]?.text).toContain("-12.7\n");
  });
  it("counts the rows it leaves out", async () => {
    const { parts, skipped } = await readStatement(
      file(REVOLUT.replace("COMPLETED,40.00", "PENDING,40.00")),
    );
    expect(only(parts).rows).toBe(1);
    expect(skipped).toBe(1);
  });
  it("refuses more rows than it reads, rather than leaving some out", async () => {
    const rows = "2026-01-02,Tea,-3.20\n".repeat(100_001);
    await expect(readStatement(file(`Date,Description,Amount\n${rows}`))).rejects.toThrow(
      "too many transactions",
    );
  });
  it("reads HSBC UK only when told, because its file does not say so", async () => {
    await expect(readStatement(file(HSBC))).rejects.toThrow("Choose your bank");
    const part = only((await readStatement(file(HSBC), "hsbc-uk")).parts);
    expect(part).toMatchObject({ suggestedName: "HSBC UK", currency: "GBP", rows: 2 });
    expect(part.text).toContain('2026-07-01,"Synthetic shop, ""main"" branch",-1234.56');
  });
  it("says when a known bank has changed its columns", async () => {
    const changed = REVOLUT.replace("Balance", "Closing balance");
    await expect(readStatement(file(changed))).rejects.toThrow("couldn't be read");
  });
  it("asks for the currency of a plain file, and counts rows with no date", async () => {
    const { parts, skipped } = await readStatement(file(GENERIC));
    expect(skipped).toBe(1);
    const part = only(parts);
    expect(part.currency).toBeUndefined();
    expect(part.suggestedName).toBe("Current account");
    expect(part.text).toBe(
      'Date,Description,Amount\n2026-01-02,"Tea",-3.2\n2026-01-03,"Transaction",10\n',
    );
  });
  it("reads OFX", async () => {
    expect(only((await readStatement(file(OFX))).parts)).toMatchObject({
      currency: "GBP",
      rows: 1,
      from: "2026-01-20",
      to: "2026-01-20",
      format: "ofx",
      text: OFX,
    });
  });
  it.each([
    ["damaged", "<OFX><STMTTRN>", "damaged or incomplete"],
    ["empty OFX", ofx(ofxAccount("a", "GBP", false)), "no transactions"],
    ["two-account", ofx(ofxAccount("a", "GBP"), ofxAccount("b", "GBP")), "one account at a time"],
    ["two-currency", ofx(ofxAccount("a", "GBP"), ofxAccount("a", "EUR")), "one account at a time"],
    ["empty CSV", "Date,Description,Amount\n", "no transactions"],
  ])("explains a %s statement", async (_name, text, message) => {
    await expect(readStatement(file(text))).rejects.toThrow(message);
  });
  it("refuses a file larger than Money keeps, without reading it", async () => {
    await expect(
      readStatement({
        name: "statement.csv",
        type: "text/csv",
        size: MAX_STATEMENT_BYTES + 1,
        text: () => Promise.reject(new Error("read")),
      }),
    ).rejects.toThrow("larger than 10 MB");
  });
  it("keeps the accents of a file that is not in UTF-8", async () => {
    // These were read as UTF-8, so every accent was lost and "Währung" was not found.
    const text =
      "Datum;Verwendungszweck;Betrag;Währung\n13.01.2026;Café Müller;-3,20;EUR\n14.01.2026;Miete;-5,00;EUR\n";
    const latin = Uint8Array.from(text, (char) => char.charCodeAt(0));
    const wide = new Uint8Array(2 + text.length * 2);
    const view = new DataView(wide.buffer);
    view.setUint16(0, 0xfeff, true);
    for (let at = 0; at < text.length; at++) view.setUint16(2 + at * 2, text.charCodeAt(at), true);
    for (const bytes of [latin, wide]) {
      const part = only((await readStatement(file(bytes))).parts);
      expect(part.currency).toBe("EUR");
      expect(part.text).toContain("Café Müller");
    }
    const bank = ofx(ofxAccount("current", "GBP")).replace("groceries", "café");
    const encoded = Uint8Array.from(
      bank.replace("DATA:OFXSGML", "DATA:OFXSGML\nENCODING:USASCII\nCHARSET:1252"),
      (char) => char.charCodeAt(0),
    );
    expect(only((await readStatement(file(encoded))).parts).text).toContain("Synthetic café");
  });
});

describe("a new account's details", () => {
  it.each([
    [" ", "", "GBP", "Give the account a name."],
    ["Everyday", "", "", "Choose a currency."],
    ["Everyday", "lots", "GBP", "such as 120.50"],
    ["Everyday", "1.5", "JPY", "whole number"],
    ["Everyday", " ", "GBP", undefined],
    ["Everyday", "-20.5", "GBP", undefined],
  ])("%j with %j in %j", (name, balance, currency, problem) => {
    const found = newAccountProblem(name, balance, currency);
    if (problem) expect(found).toContain(problem);
    else expect(found).toBeUndefined();
  });
});

describe("adding a statement to Money", () => {
  it("makes the account, and Money's own ledger shows the transactions", async () => {
    const money = client();
    const { parts } = await readStatement(file(REVOLUT));
    const progress: number[][] = [];
    const targets = parts.map((part, index) => newAccount(part, { key: `account-${index}` }));
    expect(
      await importStatementParts(money, targets, never, (...step) => progress.push(step)),
    ).toMatchObject({ added: 2, already: 0 });
    expect(progress).toEqual([
      [0, 2],
      [1, 2],
    ]);
    const accounts = await statementAccounts(money, TODAY);
    expect(accounts.map(({ label, currency }) => [label, currency]).sort()).toEqual([
      ["Revolut Current EUR", "EUR"],
      ["Revolut Current GBP", "GBP"],
    ]);
    const rows = await allTransactions(money);
    expect(
      rows.map(({ description, amount, currency }) => [description, amount, currency]).sort(),
    ).toEqual([
      ["Café", "-12.7", "GBP"],
      ["Top up", "40", "EUR"],
    ]);
  });

  it("adds only what is new from a later statement of the same account", async () => {
    const money = client();
    const first = only((await readStatement(file(MONZO))).parts);
    await importStatementParts(money, [newAccount(first)], never, () => {});
    const existing = only(await statementAccounts(money, TODAY));
    const target = (part: StatementPart): StatementTarget => ({
      part,
      currency: "GBP",
      account: { kind: "existing", id: existing.id },
    });
    // The very same statement, then one that overlaps it.
    expect(await importStatementParts(money, [target(first)], never, () => {})).toMatchObject({
      added: 0,
      already: 2,
    });
    const later = only(
      (
        await readStatement(
          file(
            `${MONZO}synthetic-3,04/07/2026,12:00:00,Card payment,Bakery,,Food,-3.40,GBP,-3.40,GBP\n`,
          ),
        )
      ).parts,
    );
    expect(await importStatementParts(money, [target(later)], never, () => {})).toMatchObject({
      added: 1,
      already: 2,
    });
    expect(await allTransactions(money)).toHaveLength(3);
  });

  it("files transactions by the person's own categories", async () => {
    const money = client();
    const part = only((await readStatement(file(MONZO))).parts);
    await createAccount(money, "seed", {
      name: "Seed",
      type: "current",
      currency: "GBP",
      openingBalance: "0",
      date: "2026-01-01",
    });
    const shop = `${money.storageUrl}money/categories.ttl#shop`;
    await saveCategories(money, () => [{ id: shop, label: "Shop" }]);
    await importStatementParts(money, [newAccount(part)], never, () => {});
    const rows = await allTransactions(money);
    expect(rows.find(({ description }) => description === "Synthetic shop")?.category).toBe(shop);
  });

  it("tells the categories beforehand, and which of them are only guesses", async () => {
    const money = client();
    const shop = `${money.storageUrl}money/categories.ttl#shop`;
    const income = `${money.storageUrl}money/categories.ttl#income`;
    await saveCategories(money, () => [
      { id: shop, label: "Shop" },
      { id: income, label: "Income" },
    ]);
    await saveRules(money, () => [{ id: "r", match: "equals", value: "Pay", category: income }]);
    const filing = await statementFiling(money);
    expect(filedPart(only((await readStatement(file(MONZO))).parts), filing)).toEqual({
      sample: [
        { category: "Shop", suggested: true },
        { category: "Income", suggested: false },
      ],
      suggested: 1,
    });
    expect(filedPart(only((await readStatement(file(OFX))).parts), filing)).toEqual({
      sample: [{ category: "", suggested: false }],
      suggested: 0,
    });
  });

  it("still adds the transactions when the filing rules cannot be read", async () => {
    const money = client();
    const part = only((await readStatement(file(MONZO))).parts);
    const broken = {
      ...money,
      fetch: (async (input, init) =>
        String(input).endsWith("rules.json")
          ? new Response(null, { status: 500 })
          : money.fetch(input, init)) as typeof fetch,
    };
    expect((await importStatementParts(broken, [newAccount(part)], never, () => {})).added).toBe(2);
  });

  it("checks the currency before it makes an account", async () => {
    const money = client();
    const part = only((await readStatement(file(GENERIC))).parts);
    await expect(
      importStatementParts(money, [newAccount(part, { currency: "JPY" })], never, () => {}),
    ).rejects.toThrow("don't match the chosen currency");
    expect(await statementAccounts(money, TODAY)).toEqual([]);
  });

  it("does not hide a pod failure behind that explanation", async () => {
    const money = client();
    const part = only((await readStatement(file(MONZO))).parts);
    const down = {
      ...money,
      fetch: (async (input, init) =>
        String(input).includes("/transactions/")
          ? new Response(null, { status: 500 })
          : money.fetch(input, init)) as typeof fetch,
    };
    await expect(
      importStatementParts(down, [newAccount(part)], never, () => {}),
    ).rejects.not.toThrow("currency");
    await expect(importStatementParts(down, [newAccount(part)], never, () => {})).rejects.toThrow(
      "500",
    );
  });

  it("finishes an interrupted statement, but only in the account it was started in", async () => {
    const money = client();
    const part = only((await readStatement(file(MONZO))).parts);
    const account = await createAccount(money, "monzo", {
      name: "Monzo",
      type: "current",
      currency: "GBP",
      openingBalance: "0",
      date: part.from,
    });
    const options = {
      columns: { date: 0, description: 1, amount: 2 },
      delimiter: ",",
      dateFormat: "YYYY-MM-DD",
      hasHeader: true,
    } as const;
    const failing = {
      ...money,
      fetch: (async (input, init) =>
        init?.method === "PUT" && String(input).includes("/transactions/2026")
          ? new Response(null, { status: 500 })
          : money.fetch(input, init)) as typeof fetch,
    };
    const rows = await previewImport(money, account.id, "GBP", part.text, "csv", options);
    await expect(
      commitImport(failing, account.id, "GBP", part.text, "csv", options, rows, () => {}),
    ).rejects.toThrow();
    await expect(
      importStatementParts(money, [newAccount(part, { key: "other" })], never, () => {}),
    ).rejects.toThrow("started in another account");
    expect(await statementAccounts(money, TODAY)).toHaveLength(1);
    expect(
      await importStatementParts(
        money,
        [{ part, currency: "GBP", account: { kind: "existing", id: account.id } }],
        never,
        () => {},
      ),
    ).toMatchObject({ added: 2, already: 0 });
    expect(await allTransactions(money)).toHaveLength(2);
  });

  // Rows added to a closed account are in no current total, and nothing said so.
  it("offers no closed account, except one that an unfinished import belongs to", async () => {
    const money = client();
    const make = (key: string) =>
      createAccount(money, key, {
        name: key,
        type: "current",
        currency: "GBP",
        openingBalance: "0",
        date: "2026-07-01",
      });
    const [open, gone, half] = [await make("Open"), await make("Gone"), await make("Half")];
    await closeAccount(money, gone.id, TODAY, TODAY);
    const labels = async () => (await statementAccounts(money, TODAY)).map(({ label }) => label);
    expect(await labels()).toEqual(expect.arrayContaining(["Open", "Half"]));
    expect(await labels()).toHaveLength(2);
    // It closes on another device while an import into it has stopped part-way.
    const part = only((await readStatement(file(MONZO))).parts);
    const target = (id: string): StatementTarget => ({
      part,
      currency: "GBP",
      account: { kind: "existing", id },
    });
    const failing = {
      ...money,
      fetch: (async (input, init) =>
        init?.method === "PUT" && String(input).includes("/transactions/2026")
          ? new Response(null, { status: 500 })
          : money.fetch(input, init)) as typeof fetch,
    };
    await expect(
      importStatementParts(failing, [target(half.id)], never, () => {}),
    ).rejects.toThrow();
    const url = half.id.slice(0, half.id.indexOf("#"));
    const loaded = await storeOf(money).read(url);
    markClosed(loaded.document, half.id, TODAY);
    await storeOf(money).write(url, loaded.document, loaded.condition);
    expect(await labels()).toEqual(expect.arrayContaining(["Open", "Half (closed)"]));
    expect(await labels()).toHaveLength(2);
    // Choosing it finishes that import; then it is offered no more.
    expect(await importStatementParts(money, [target(half.id)], never, () => {})).toMatchObject({
      added: 2,
    });
    expect(await labels()).toEqual(["Open"]);
    expect(open.label).toBe("Open");
  });

  it("adds the statement afresh when its unfinished record is gone by the time it is read", async () => {
    const part = only((await readStatement(file(MONZO))).parts);
    for (const unfinished of [1, 2]) {
      const money = client();
      let reads = 0;
      const racing = {
        ...money,
        fetch: (async (input, init) =>
          String(input).endsWith(".import.json") && !init?.method && reads++ < unfinished
            ? Response.json({ status: "pending" })
            : money.fetch(input, init)) as typeof fetch,
      };
      expect((await importStatementParts(racing, [newAccount(part)], never, () => {})).added).toBe(
        2,
      );
      expect(await allTransactions(money)).toHaveLength(2);
    }
  });

  it("stops between accounts when cancelled", async () => {
    const abort = new AbortController();
    abort.abort(new Error("stop"));
    const part = only((await readStatement(file(MONZO))).parts);
    await expect(
      importStatementParts(client(), [newAccount(part)], abort.signal, () => {}),
    ).rejects.toThrow("stop");
  });
});

describe("a statement from a bank whose columns are not known", () => {
  const rowsOf = async (text: string, answers?: StatementAnswers) =>
    (await readStatement(file(text), undefined, answers)).parts.map(
      ({ suggestedName, currency, sample }) => [
        suggestedName,
        currency,
        ...sample.map(({ date, amount }) => `${date} ${amount}`),
      ],
    );
  // Each of these was saved wrongly: as 3 April, -1250, 1.23, +12.50 and in the wrong currency.
  it("is saved with the dates, amounts and currencies the bank meant", async () => {
    expect(
      await rowsOf("Date,Description,Amount\n03/04/2026,A,-1.00\n03/25/2026,B,-2.00\n"),
    ).toEqual([["Current account", undefined, "2026-03-04 -1", "2026-03-25 -2"]]);
    expect(
      await rowsOf("Date;Description;Amount\n13/03/2026;A;-12,50\n14/03/2026;B;1.234,56\n"),
    ).toEqual([["Current account", undefined, "2026-03-13 -12.5", "2026-03-14 1234.56"]]);
    expect(await rowsOf("Date,Description,Amount\n04 Mar 2026,A,12.50 DR\n")).toEqual([
      ["Current account", undefined, "2026-03-04 -12.5"],
    ]);
    expect(
      await rowsOf(
        "Date,Description,Amount,Currency\n2026-03-04,A,-1.00,EUR\n2026-03-05,B,-2.00,GBP\n",
      ),
    ).toEqual([
      ["Current account EUR", "EUR", "2026-03-04 -1"],
      ["Current account GBP", "GBP", "2026-03-05 -2"],
    ]);
    expect(
      await rowsOf(
        "Date,Description,Amount,Account Number\n2026-03-04,A,1,111122\n2026-03-05,B,2,333344\n",
      ),
    ).toEqual([
      ["Account 1122", undefined, "2026-03-04 1"],
      ["Account 3344", undefined, "2026-03-05 2"],
    ]);
  });
  it("names the column that leaves it unclear which way money went", async () => {
    const text =
      "Date,Description,Amount (GBP),Type\n2026-07-01,Shop,5.00,Direct Debit\n2026-07-02,Pay,100.00,Direct Credit\n";
    expect(await readStatement(file(text))).toMatchObject({ parts: [{ rows: 2 }], doubt: "Type" });
  });
  it("asks before anything is saved when the dates could be read two ways", async () => {
    const text = "Date,Description,Amount\n03/04/2026,A,-1.00\n31/02/2026,B,-1.00\n";
    const ambiguous = text.replace("31/02", "05/04");
    const open = await readStatement(file(ambiguous));
    expect(open).toMatchObject({ parts: [], unanswered: true });
    expect(open.questions?.dateOrder?.[0]?.readings).toEqual({
      "day-first": "2026-04-03",
      "month-first": "2026-03-04",
    });
    expect(await rowsOf(ambiguous, { dateOrder: "month-first" })).toEqual([
      ["Current account", undefined, "2026-03-04 -1", "2026-05-04 -1"],
    ]);
    // 31 February is not 3 March.
    expect(await readStatement(file(text))).toMatchObject({ skipped: 1, parts: [{ rows: 1 }] });
  });
  it.each([
    ["no dates", "Name,Colour\nA,red\n", "couldn't find the dates and amounts"],
    ["two date orders", "Date,Amount\n13/01/2026,1\n01/13/2026,1\n", "the day first and others"],
    ["two decimal marks", 'Date,Amount\n2026-01-01,1.50\n2026-01-01,"1,50"\n', "a comma for pence"],
    ["nothing readable", "Date,Amount\nsoon,1\n", "None of the transactions"],
  ])("refuses a file with %s", async (_name, text, message) => {
    await expect(readStatement(file(text))).rejects.toThrow(message);
  });
});

describe("transactions Money already has", () => {
  const generic = (...rows: string[]) => `Date,Description,Amount\n${rows.join("\n")}\n`;
  const ids = (...rows: string[]) => `Date,Description,Amount,Transaction ID\n${rows.join("\n")}\n`;
  const ofxRows = (...rows: [string, string, string][]) => ofxFrom("1", ...rows);
  const ofxFrom = (bankAccount: string, ...rows: [string, string, string, string?][]) =>
    ofx(
      `<STMTRS><CURDEF>GBP<BANKACCTFROM><BANKID>1<ACCTID>${bankAccount}<ACCTTYPE>CHECKING</BANKACCTFROM><BANKTRANLIST>${rows
        .map(
          ([date, id, name, amount = "-2.50"]) =>
            `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${date}<TRNAMT>${amount}<FITID>${id}<NAME>${name}</STMTTRN>`,
        )
        .join("")}</BANKTRANLIST></STMTRS>`,
    );
  /** Add files to one account in turn, and say what each added and what was there. */
  async function adding(
    ...files: readonly (
      | string
      | { text: string; before: (m: ReturnType<typeof client>) => Promise<void> }
    )[]
  ) {
    const money = client();
    const counts: number[][] = [];
    for (const one of files) {
      const { text, before } = typeof one === "string" ? { text: one, before: undefined } : one;
      await before?.(money);
      const part = only((await readStatement(file(text))).parts);
      const [existing] = await statementAccounts(money, TODAY);
      const target: StatementTarget = existing
        ? { part, currency: "GBP", account: { kind: "existing", id: existing.id } }
        : newAccount(part, { currency: "GBP" });
      const { added, already } = await importStatementParts(money, [target], never, () => {});
      counts.push([added, already]);
    }
    return { money, counts };
  }

  it("never include another row of the same file", async () => {
    // Two coffees at one price on one day are two payments.
    const { money, counts } = await adding(
      generic("2026-03-04,Coffee,-2.50", "2026-03-04,Coffee,-2.50"),
      generic("2026-03-04,Coffee,-2.50", "2026-03-04,Coffee,-2.50", "2026-03-04,coffee ,-2.5"),
    );
    expect(counts).toEqual([
      [2, 0],
      [1, 2],
    ]);
    expect(await allTransactions(money)).toHaveLength(3);
  });

  it("are known by the bank's id where there is one", async () => {
    const { counts } = await adding(
      ids("2026-03-04,Coffee,-2.50,a"),
      // Settled a day later under another name; a second coffee; and an id reused much later.
      ids("2026-03-05,COFFEE LTD,-2.50,a", "2026-03-04,Coffee,-2.50,b"),
      ids("2026-05-04,Coffee,-2.50,a", "2026-03-04,Coffee,-9.00,b"),
      // An "id" that repeats in a file is not one, so looks decide.
      ids("2026-03-04,Coffee,-2.50,x", "2026-05-04,Coffee,-2.50,x", "2026-03-06,Tea,-2.50,"),
    );
    expect(counts).toEqual([
      [1, 0],
      [1, 1],
      [2, 0],
      [1, 2],
    ]);
  });

  it("never include an OFX payment that only shares a renumbered id", async () => {
    // Date and amount near enough, but a different shop: this new payment used to be dropped.
    const { money, counts } = await adding(
      ofxRows(["20260304", "1", "Coffee"]),
      ofxRows(["20260305", "1", "Bakery"]),
      ids("2026-03-05,Florist,-2.50,1"),
    );
    expect(counts).toEqual([
      [1, 0],
      [1, 0],
      [1, 0],
    ]);
    expect(await allTransactions(money)).toHaveLength(3);
  });

  it("are recognised across CSV and OFX, and when a bank numbers its rows afresh", async () => {
    const { counts } = await adding(
      ids("2026-03-04,Coffee,-2.50,a"),
      ofxRows(["20260304", "1", "Coffee"], ["20260305", "2", "Coffee"]),
      ofxRows(
        ["20260304", "8", "Coffee"],
        ["20260305", "9", "Coffee"],
        ["20260305", "7", "Coffee"],
      ),
      ofxRows(["20260306", "7", "Coffee Ltd"]),
    );
    expect(counts).toEqual([
      [1, 0],
      [1, 1],
      [1, 2],
      // Another name, so it may be another payment: adding it twice is easier to put right.
      [1, 0],
    ]);
  });

  it.each([
    [
      "CSV",
      ids("2026-03-04,Coffee,-2.50,a", "2026-03-05,Tea,-3.00,"),
      ids("2026-03-04,Coffee Ltd,-2.50,a", "2026-03-05,Tea,-3.00,"),
    ],
    [
      "OFX",
      ofxRows(["20260304", "a", "Coffee"], ["20260305", "", "Tea"]),
      ofxRows(["20260304", "a", "Coffee Ltd"], ["20260305", "", "Tea"]),
    ],
  ])("are found again when a stored %s leaves some of them without an id", async (_, first, then) => {
    const { counts } = await adding(first, then);
    expect(counts).toEqual([
      [2, 0],
      [0, 2],
    ]);
  });

  // A bank tidies "CARD 1234 COFFEE" into "Coffee" between two downloads: it used to count twice.
  it("include an OFX payment that the bank has renamed since", async () => {
    const { money, counts } = await adding(
      ofxRows(["20260304", "a1", "CARD 1234 COFFEE"], ["20260305", "a2", "Bakery"]),
      ofxRows(["20260304", "a1", "Coffee"], ["20260305", "a2", "Bakery"]),
      // Again under a third name and settled a day later, beside a new payment at the same price.
      ofxRows(["20260304", "a3", "Florist"], ["20260305", "a1", "Coffee Ltd"]),
    );
    expect(counts).toEqual([
      [2, 0],
      [0, 2],
      [1, 1],
    ]);
    expect((await allTransactions(money)).map(({ description }) => description).sort()).toEqual([
      "Bakery",
      "CARD 1234 COFFEE",
      "Florist",
    ]);
  });

  it.each<[string, string, string]>([
    [
      "the file lists the stored payment as well",
      ofxRows(["20260304", "1", "Coffee"]),
      ofxRows(["20260304", "1", "Bakery"], ["20260304", "2", "Coffee"]),
    ],
    [
      "the new name has no word in it, and another payment could be the stored one",
      ofxRows(["20260304", "1", "Coffee"]),
      ofxRows(["20260304", "1", "--"], ["20260304", "2", "Florist"]),
    ],
    [
      "the file starts after the stored payment",
      ofxRows(["20260304", "1", "Coffee"]),
      ofxRows(["20260305", "1", "Bakery"]),
    ],
    [
      "the file ends before the stored payment",
      ofxRows(["20260305", "1", "Coffee"]),
      ofxRows(["20260304", "1", "Bakery"]),
    ],
    [
      "the bank numbers its rows afresh",
      ofxRows(["20260303", "1", "Tea"], ["20260304", "2", "Coffee"]),
      ofxRows(["20260303", "7", "Tea"], ["20260304", "2", "Rolls"]),
    ],
    [
      // It took the bakery for the coffee, and left it out.
      "the file has the stored payment under another name and id",
      ofxRows(["20260304", "1", "Coffee"]),
      ofxRows(["20260304", "1", "Bakery"], ["20260304", "2", "COFFEE LTD"]),
    ],
    [
      "two new names both look like the stored one",
      ofxRows(["20260304", "1", "CARD 1234 COFFEE"]),
      ofxRows(["20260304", "1", "CARD 1234 BAKERY"], ["20260305", "2", "Coffee"]),
    ],
    [
      "only a number is the same",
      ofxRows(["20260304", "1", "1234 COFFEE"]),
      ofxRows(["20260304", "1", "1234 BAKERY"], ["20260305", "2", "KIOSK"]),
    ],
    [
      "the statements are of two bank accounts",
      ofxFrom("1", ["20260304", "1", "Coffee"]),
      ofxFrom("2", ["20260304", "1", "Bakery"]),
    ],
    [
      "the bank does not say which account it is",
      ofxFrom("", ["20260304", "1", "Coffee"]),
      ofxFrom("", ["20260304", "1", "Bakery"]),
    ],
    [
      "the amount is another one",
      ofxRows(["20260304", "1", "Coffee"]),
      ofxFrom("1", ["20260304", "1", "Bakery", "-2.60"]),
    ],
    [
      "the days are far apart",
      ofxRows(["20260304", "1", "Coffee"]),
      ofxRows(["20260303", "8", "Tea"], ["20260308", "1", "Bakery"]),
    ],
    [
      "the id is used twice in the file",
      ofxRows(["20260304", "1", "Coffee"]),
      ofxRows(["20260304", "1", "Bakery"], ["20260304", "1", "Florist"]),
    ],
    [
      "one of them came from a CSV",
      ids("2026-03-04,Coffee,-2.50,1"),
      ofxRows(["20260304", "1", "Bakery"]),
    ],
  ])("never include another OFX payment with the same id: %s", async (_why, first, second) => {
    const { money, counts } = await adding(first, second);
    const rows = await allTransactions(money);
    // Every payment of the second file is in Money, whatever its id.
    for (const [, name] of second.matchAll(/<NAME>([^<]+)/g))
      expect(rows.map(({ description }) => description)).toContain(name);
    expect(rows).toHaveLength((counts[0]?.[0] ?? 0) + (counts[1]?.[0] ?? 0));
  });

  it("never include one of two stored OFX payments with one id", async () => {
    const { counts } = await adding(
      ofxRows(["20260304", "1", "Coffee"]),
      ofxRows(["20260305", "1", "Tea"]),
      ofxRows(["20260304", "1", "Bakery"], ["20260305", "9", "Rolls"]),
    );
    expect(counts.at(-1)).toEqual([2, 0]);
  });

  it("include ones that the person typed in", async () => {
    const { counts } = await adding(generic("2026-03-01,Rent,-500"), {
      text: ids("2026-03-04,Coffee,-2.50,a", "2026-03-04,Coffee,-2.50,b"),
      before: async (money) => {
        const [account] = await statementAccounts(money, TODAY);
        await addTransaction(money, "typed", {
          account: account?.id as string,
          postingTime: "2026-03-04",
          amount: "-2.50",
          currency: "GBP",
          description: "coffee",
        });
      },
    });
    expect(counts).toEqual([
      [1, 0],
      [1, 1],
    ]);
  });

  it("are recognised without the original statement, by what they look like", async () => {
    const drop = (status: number, body: string) => ({
      text: ids("2026-03-04,Coffee,-2.50,z"),
      before: async (money: ReturnType<typeof client>) => {
        const real = money.fetch;
        money.fetch = (async (input, init) =>
          /statement-[a-f0-9]+\.csv$/.test(String(input)) && !init?.method && status
            ? new Response(status === 404 ? null : body, { status })
            : real(input, init)) as typeof fetch;
      },
    });
    const first = ids("2026-03-04,Coffee,-2.50,a");
    expect((await adding(first, first, ids("2026-03-04,Coffee,-2.50,b"))).counts).toEqual([
      [1, 0],
      [0, 1],
      [1, 0],
    ]);
    // An older statement, from before ids were kept.
    expect(
      (await adding(generic("2026-03-04,Coffee,-2.50"), ids("2026-03-04,Coffee,-2.50,b"))).counts,
    ).toEqual([
      [1, 0],
      [0, 1],
    ]);
    // A copy that has been replaced with something unreadable.
    const broken = drop(200, 'Date,Description,Amount,Reference\n"never closed');
    const money = client();
    const part = only((await readStatement(file(first))).parts);
    await importStatementParts(money, [newAccount(part, { currency: "GBP" })], never, () => {});
    const [existing] = await statementAccounts(money, TODAY);
    const later = only((await readStatement(file(broken.text))).parts);
    const target: StatementTarget = {
      part: later,
      currency: "GBP",
      account: { kind: "existing", id: existing?.id as string },
    };
    const real = money.fetch;
    const down = drop(500, "");
    await down.before(money);
    await expect(alreadyIn(money, target)).rejects.toThrow("500");
    for (const other of [broken, drop(404, "")]) {
      money.fetch = real;
      await other.before(money);
      expect(await alreadyIn(money, target)).toEqual([true]);
    }
  });
  const alreadyIn = (money: ReturnType<typeof client>, { part, account }: StatementTarget) =>
    alreadyStored(
      money,
      account.kind === "existing" ? account.id : "",
      "GBP",
      "csv",
      part.sample.map((row, index) => ({ row, reference: part.references?.[index] })),
    );

  // Money used to read every file as UTF-8, so a bank's windows-1252 "é" was stored as U+FFFD.
  // The same file read properly then looked new, and every accented payment counted twice.
  it("are known when an earlier import lost their accents", async () => {
    for (const [lost, whole] of [
      [
        generic("2026-01-20,Caf\uFFFD Zo\uFFFD,-2.50"),
        generic("2026-01-20,Café Zoë,-2.50", "2026-01-20,Café Zoé Bar,-2.50"),
      ],
      [
        ofxRows(["20260120", "a", "Caf\uFFFD Zo\uFFFD"]),
        ofxRows(["20260120", "a", "Café Zoë"], ["20260120", "b", "Café Zoé Bar"]),
      ],
    ] as const) {
      const twice = [
        [1, 0],
        [1, 1],
      ];
      expect((await adding(lost, whole)).counts).toEqual(twice);
      expect((await adding(whole, lost)).counts).toEqual([
        [2, 0],
        [0, 1],
      ]);
    }
    // Two whole names that differ only in an accent are two payees.
    expect(
      (await adding(generic("2026-01-20,Café,-2.50"), generic("2026-01-20,Cafè,-2.50"))).counts,
    ).toEqual([
      [1, 0],
      [1, 0],
    ]);
  });

  it("keep Revolut's own day, and know the day it was given before", async () => {
    const late = (day: string) =>
      `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
CARD_PAYMENT,Current,${day} 00:05:00,${day} 00:10:00,Taxi,-9.00,0.00,GBP,COMPLETED,1.00
`;
    const part = only((await readStatement(file(late("2026-07-01")))).parts);
    expect(part).toMatchObject({ from: "2026-07-01", to: "2026-07-01" });
    const { counts } = await adding(generic("2026-06-30,Taxi,-9.00"), late("2026-07-01"));
    expect(counts).toEqual([
      [1, 0],
      [0, 1],
    ]);
  });
});

describe("a statement that is already in another account", () => {
  it.each([
    ["CSV", GENERIC, 2],
    ["OFX", OFX, 1],
  ])("can still be added to the right one (%s)", async (_name, text, count) => {
    const money = client();
    const part = only((await readStatement(file(text))).parts);
    expect(await statementHolder(money, part.text)).toBeUndefined();
    const wrong = newAccount(part, { key: "wrong", currency: "GBP" });
    const right = newAccount(part, { key: "right", currency: "GBP" });
    expect(await importStatementParts(money, [wrong], never, () => {})).toMatchObject({
      added: count,
      already: 0,
    });
    const root = `${money.storageUrl}money/accounts`;
    expect(await statementHolder(money, part.text)).toEqual({
      account: `${root}/wrong.ttl#account`,
      currency: "GBP",
      status: "completed",
    });
    expect(await importStatementParts(money, [right], never, () => {})).toMatchObject({
      added: count,
      already: 0,
    });
    // Both have it now, and neither takes it twice.
    for (const target of [wrong, right])
      expect(await importStatementParts(money, [target], never, () => {})).toMatchObject({
        added: 0,
        already: count,
      });
    const rows = await allTransactions(money);
    expect(rows.filter(({ account }) => account === `${root}/right.ttl#account`)).toHaveLength(
      count,
    );
    expect(rows).toHaveLength(2 * count);
  });
});

describe("taking back what was added", () => {
  it("removes every part's transactions, keeps the changed ones, and lets the file in again", async () => {
    const money = client();
    const { parts } = await readStatement(file(REVOLUT));
    const targets = parts.map((part, index) => newAccount(part, { key: `account-${index}` }));
    const { added, imports } = await importStatementParts(money, targets, never, () => {});
    expect([added, imports.length]).toEqual([2, 2]);
    const cafe = (await allTransactions(money)).find(({ description }) => description === "Café");
    await updateTransaction(money, cafe as Transaction, {
      ...(cafe as Transaction),
      description: "Café with Ana",
    });
    expect(await undoStatements(money, imports)).toEqual({ removed: 1, kept: 1 });
    expect((await allTransactions(money)).map(({ description }) => description)).toEqual([
      "Café with Ana",
    ]);
    // The other part is as if it had never been added; a file with nothing new makes nothing.
    const again = await importStatementParts(money, targets, never, () => {});
    expect(again).toMatchObject({ added: 1, already: 1 });
    expect(again.imports).toHaveLength(1);
  });
});

describe("several statements for one new account", () => {
  it("open it once, before the earliest", async () => {
    const money = client();
    const month = async (text: string) =>
      newAccount(only((await readStatement(file(`Date,Description,Amount\n${text}\n`))).parts), {
        currency: "GBP",
      });
    const targets = [
      await month("2026-02-10,B,-1"),
      await month("2026-01-10,A,-2"),
      await month("2026-03-10,C,-3"),
    ];
    expect((await importStatementParts(money, targets, never, () => {})).added).toBe(3);
    const account = only(await listAccounts(money, TODAY));
    expect(account.asOf.slice(0, 10)).toBe("2026-01-09");
    expect(account.currentBalance).toBe("-6");
  });
});

describe("parts of one file that go to the same account", () => {
  const read = async (...rows: string[]) =>
    only(
      (await readStatement(file(`Date,Description,Amount,Transaction ID\n${rows.join("\n")}\n`)))
        .parts,
    );
  it("are added together, so rows that look the same in both are all kept", async () => {
    // One after the other, the second part's coffee would pass for the first one's.
    const money = client();
    const first = await read("2026-02-04,Coffee,-2.50,", "2026-02-05,Lunch,-9,");
    const second = await read("2026-02-04,Coffee,-2.50,b", "2026-01-31,Rent,-700,c");
    const [target, ...rest] = joinTargets(
      [first, second].map((part) => ({ file: 0, target: newAccount(part) })),
    );
    expect(rest).toEqual([]);
    expect(target?.part).toMatchObject({ rows: 4, from: "2026-01-31", to: "2026-02-05" });
    const targets = [target as StatementTarget];
    expect(await importStatementParts(money, targets, never, () => {})).toMatchObject({
      added: 4,
      already: 0,
    });
    expect(await importStatementParts(money, targets, never, () => {})).toMatchObject({
      added: 0,
      already: 4,
    });
  });
  it("stay apart when the file or the account is another", async () => {
    const part = await read("2026-02-04,Coffee,-2.50,a");
    const placed = [
      { file: 0, target: newAccount(part) },
      { file: 1, target: newAccount(part) },
      { file: 0, target: newAccount(part, { key: "second" }) },
      // A stored account whose id happens to equal a new one's key is still another account.
      {
        file: 0,
        target: { ...newAccount(part), account: { kind: "existing" as const, id: "second" } },
      },
    ];
    expect(joinTargets(placed)).toEqual(placed.map(({ target }) => target));
  });
});
