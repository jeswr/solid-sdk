// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  importStatementParts,
  MAX_STATEMENT_BYTES,
  newAccountProblem,
  readStatement,
  type StatementPart,
  type StatementTarget,
  statementAccounts,
} from "../src/apps/home/lib/connect/statement";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { commitImport, previewImport } from "../src/apps/money/lib/data/import";
import { allTransactions } from "../src/apps/money/lib/data/ledger";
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
const file = (text: string) => new File([text], "statement");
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
        size: MAX_STATEMENT_BYTES + 1,
        text: () => Promise.reject(new Error("read")),
      }),
    ).rejects.toThrow("larger than 10 MB");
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
    ).toEqual({ added: 2, already: 0 });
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
    expect(await importStatementParts(money, [target(first)], never, () => {})).toEqual({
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
    expect(await importStatementParts(money, [target(later)], never, () => {})).toEqual({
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
    ).toEqual({ added: 2, already: 0 });
    expect(await allTransactions(money)).toHaveLength(2);
  });

  it("adds the statement afresh when its unfinished record is gone by the time it is read", async () => {
    const money = client();
    const part = only((await readStatement(file(MONZO))).parts);
    let reads = 0;
    const racing = {
      ...money,
      fetch: (async (input, init) =>
        String(input).endsWith(".import.json") && !init?.method && reads++ === 0
          ? Response.json({ status: "pending" })
          : money.fetch(input, init)) as typeof fetch,
    };
    expect((await importStatementParts(racing, [newAccount(part)], never, () => {})).added).toBe(2);
    expect(await allTransactions(money)).toHaveLength(2);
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
