// AUTHORED-BY Claude Opus 5.6
import { beforeEach, describe, expect, it } from "vitest";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import {
  type BankFile,
  previewPart,
  readBankFile,
  type StatementAnswers,
  usualPart,
} from "../src/apps/money/lib/data/bank-file";
import { type MoneyClient, storeOf } from "../src/apps/money/lib/data/container";
import {
  commitImport,
  type PreviewRow,
  previewImport,
  statementId,
} from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import type { CsvOptions } from "../src/apps/money/lib/import";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

// Synthetic statements in the banks' own layouts.
const MONZO = (rows: readonly string[]) =>
  `Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency\n${rows.join("\n")}\n`;
const SHOP = "tx-1,01/07/2026,12:00:00,Card payment,Shop,,Shopping,-5.25,GBP,-6.00,EUR";
const PAY = "tx-2,03/07/2026,12:00:00,Faster payment,Pay,,Income,1200.00,GBP,1200.00,GBP";
const REVOLUT = `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
CARD_PAYMENT,Current,2026-07-01 10:00:00,2026-07-01 10:00:00,Café,-12.50,0.20,GBP,COMPLETED,987.30
TOPUP,Current,2026-07-02 09:00:00,2026-07-02 09:00:00,Top up,40.00,0.00,EUR,COMPLETED,40.00
CARD_PAYMENT,Current,2026-07-03 09:00:00,,Waiting,-1.00,0,GBP,PENDING,
`;

let client: MoneyClient;
let account: string;
beforeEach(async () => {
  const pod = createDemoPod({ root: "https://bank-file.example/", latency: 0 });
  client = {
    fetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}profile#me`,
    mode: "demo",
  };
  account = (
    await createAccount(client, "main", {
      name: "Main",
      type: "current",
      currency: "GBP",
      openingBalance: "0",
      date: "2026-01-01",
    })
  ).id;
});
const read = async (text: string, answers?: StatementAnswers, into = account) =>
  readBankFile(
    client,
    new File([text], "statement.csv"),
    text,
    into,
    await allTransactions(client),
    answers,
  );
const columns = (found: BankFile) => {
  if (found.kind !== "columns") throw new Error("Expected matched columns");
  return found;
};
const bank = (found: BankFile) => {
  if (found.kind !== "bank") throw new Error("Expected a bank's own file");
  return found;
};
const add = (text: string, options: CsvOptions, rows: readonly PreviewRow[]) =>
  commitImport(client, account, "GBP", text, "csv", options, rows, () => {});
const take = async (text: string, options: CsvOptions) =>
  add(text, options, await previewImport(client, account, "GBP", text, "csv", options));
const stored = async () =>
  (await allTransactions(client)).map(({ description, amount }) => [description, amount]).sort();

describe("what a chosen file is", () => {
  it("reads plainly named columns as they are", async () => {
    const found = columns(await read("Date,Payee,Amount\n2026-07-01,Shop,-5\n"));
    expect(found.sure).toBe(true);
    expect(found.mapping.options.columns).toEqual({ date: 0, description: 1, amount: 2 });
  });
  it("takes plain names although the day could be the month, which is asked at the date", async () => {
    expect(columns(await read("Date,Payee,Amount\n01/07/2026,Shop,-5\n")).sure).toBe(true);
  });
  it("leaves a bank's own layout to its reader, with what is pending", async () => {
    const monzo = bank(await read(MONZO([SHOP, PAY])));
    expect(monzo.statement.parts.map(({ suggestedName, rows }) => [suggestedName, rows])).toEqual([
      ["Monzo", 2],
    ]);
    const revolut = bank(await read(REVOLUT));
    expect(revolut.statement.parts.map(({ currency }) => currency)).toEqual(["GBP", "EUR"]);
    expect(revolut.statement.skipped).toBe(1);
    expect(revolut.options.flip).toBeUndefined();
  });
  it("looks past the lines above a table", async () => {
    const text = 'Account statement\n"Main, 1234"\n\nDate;Payee;Amount\n2026-07-01;Shop;-5.00\n';
    const found = bank(await read(text));
    expect(found.statement.parts[0]?.rows).toBe(1);
  });
  it("asks what a bank's dates mean, and takes the answer", async () => {
    const text = "Buchungstag;Verwendungszweck;Betrag\n01/07/2026;Laden;-5,00\n";
    const asked = bank(await read(text));
    expect(asked.statement.unanswered).toBe(true);
    expect(asked.statement.questions?.dateOrder).toBeDefined();
    const told = bank(await read(text, { dateOrder: "day-first" }));
    expect(told.statement.parts[0]).toMatchObject({ from: "2026-07-01", rows: 1 });
  });
  it("leaves the columns to be matched when nothing can say what they are", async () => {
    const found = columns(await read("When?,Who?,How much?,Else\nsoon,Shop,five,x\n"));
    expect(found.sure).toBe(false);
  });
  it("says what is wrong with a file that has no table at all", async () => {
    await expect(read("")).rejects.toThrow();
  });
  it("shows a file that is in Money already as it was imported", async () => {
    const text = MONZO([SHOP]);
    await take(text, { columns: { date: 1, description: 4, amount: 7 }, dateFormat: "DD/MM/YYYY" });
    // Read with the bank's own reader, it would be another statement, and could come in twice.
    expect(columns(await read(text, undefined, "https://bank-file.example/other")).sure).toBe(true);
  });
});

describe("the columns matched last month", () => {
  const month = (day: string, shop = "Shop") => `When,Who,Out,In\n${day},${shop},5.00,\n`;
  const options: CsvOptions = {
    columns: { date: 0, description: 1, debit: 2, credit: 3 },
    dateFormat: "DD/MM/YYYY",
  };
  it("are used for the next file with the same names, and only for that account", async () => {
    await take(month("01/07/2026"), options);
    const next = month("02/08/2026", "Kiosk");
    expect(columns(await read(next))).toMatchObject({ sure: true, mapping: { options } });
    const other = await read(next, undefined, "https://bank-file.example/other");
    expect(other.kind === "columns" && other.mapping.options.dateFormat).toBeFalsy();
  });
  it("don't carry over which rows of a file with several accounts were taken", async () => {
    await take(month("01/07/2026"), { ...options, only: { column: 1, value: "Shop" } });
    const found = columns(await read(month("02/08/2026", "Kiosk")));
    expect(found.mapping.options.only).toBeUndefined();
  });
  it("aren't used when this file writes its dates another way", async () => {
    const text = (day: string) => `Date,Payee,Amount\n${day},Shop,-5\n`;
    await take(text("2026-07-01"), {
      columns: { date: 0, description: 1, amount: 2 },
      dateFormat: "YYYY-MM-DD",
    });
    const found = columns(await read(text("25/08/2026")));
    expect(found.sure).toBe(true);
    expect(found.mapping.options.dateFormat).toBeUndefined();
  });
  it("are looked for in the latest statements, past ones that have other names or are gone", async () => {
    await take(month("01/05/2026"), options);
    await take("Date,Payee,Amount\n2026-07-01,Shop,-5\n", {
      columns: { date: 0, description: 1, amount: 2 },
    });
    const gone = "Datum,Wer,Betrag\n2026-08-01,Laden,-6\n";
    await take(gone, { columns: { date: 0, description: 1, amount: 2 } });
    const removed = await client.fetch(
      storeOf(client).resolve(`statements/${await statementId(gone)}.csv`),
      { method: "DELETE" },
    );
    expect(removed.ok).toBe(true);
    expect(columns(await read(month("02/09/2026"))).mapping.options).toMatchObject(options);
  });
  it("only save a step, so a pod that can't answer doesn't stop the import", async () => {
    await take(month("01/07/2026"), options);
    const answers = client.fetch;
    client = {
      ...client,
      fetch: async (input, init) => {
        if (String(input).endsWith(".csv")) throw new TypeError("Failed to fetch");
        return answers(input, init);
      },
    };
    expect((await read(month("20/08/2026"))).kind).toBeDefined();
  });
  it("remember for a bank's own file that money in and out were the wrong way round", async () => {
    const first = bank(await read(MONZO([SHOP])));
    await take(must(first.statement.parts[0]).text, { ...first.options, flip: true });
    expect(await stored()).toEqual([["Shop", "5.25"]]);
    expect(bank(await read(MONZO([PAY]))).options.flip).toBe(true);
  });
});

describe("the preview of a bank's file", () => {
  it("knows a payment by the bank's own id, whatever it is called now", async () => {
    const first = bank(await read(MONZO([SHOP])));
    const part = must(first.statement.parts[0]);
    await add(
      part.text,
      first.options,
      await previewPart(client, account, "GBP", part, first.options, []),
    );
    const row = must((await allTransactions(client))[0]);
    await updateTransaction(client, row, { ...row, description: "Corner shop" });
    const next = bank(await read(MONZO([SHOP, PAY])));
    const rows = await previewPart(
      client,
      account,
      "GBP",
      must(next.statement.parts[0]),
      next.options,
      [],
    );
    expect(
      rows.map(({ row, include, duplicate }) => [row.description, include, duplicate]),
    ).toEqual([
      ["Shop", false, true],
      ["Pay", true, false],
    ]);
  });
  it("goes by what payments look like when the bank gives no ids", async () => {
    await addTransaction(client, "typed", {
      account,
      currency: "GBP",
      amount: "-12.7",
      postingTime: "2026-07-01",
      description: "Café",
    });
    const { statement, options } = bank(await read(REVOLUT));
    const { references: _none, ...part } = must(statement.parts[0]);
    const rows = await previewPart(client, account, "GBP", part, options, []);
    expect(rows.map(({ duplicate }) => duplicate)).toEqual([true]);
  });
});

it("starts with the part that is called as the account, then one in its currency", async () => {
  const { parts } = bank(await read(REVOLUT)).statement;
  const usual = (label: string, currency: string) =>
    usualPart(parts, { label, currency })?.suggestedName;
  expect(usual("revolut current eur", "GBP")).toBe("Revolut Current EUR");
  expect(usual("Daily", "EUR")).toBe("Revolut Current EUR");
  expect(usual("Daily", "USD")).toBe("Revolut Current GBP");
});

describe("a payee that was renamed after the import", () => {
  const options: CsvOptions = { columns: { date: 0, description: 1, amount: 2 } };
  const text = "Date,Payee,Amount\n2026-07-01,SHOP 123 LONDON,-5\n2026-07-02,Kiosk,-2\n";
  const rename = async () => {
    const row = must((await allTransactions(client)).find(({ amount }) => amount === "-5"));
    await updateTransaction(client, row, { ...row, description: "Corner shop" });
  };
  const again = (next: string, format: "csv" | "ofx" = "csv") =>
    previewImport(client, account, "GBP", next, format, options).then((rows) =>
      rows.map(({ duplicate }) => duplicate),
    );
  it("is still known by what the bank called it", async () => {
    await take(text, options);
    await rename();
    expect(await again(`${text}2026-07-03,Bakery,-3\n`)).toEqual([true, true, false]);
  });
  it("is known in an OFX statement too", async () => {
    const payment = (id: string, date: string, amount: string, name: string) =>
      `<STMTTRN><FITID>${id}</FITID><DTPOSTED>${date}</DTPOSTED><TRNAMT>${amount}</TRNAMT><NAME>${name}</NAME></STMTTRN>`;
    const ofx = (more = "") => `<OFX>${payment("1", "20260701", "-5", "SHOP 123")}${more}</OFX>`;
    await commitImport(
      client,
      account,
      "GBP",
      ofx(),
      "ofx",
      options,
      await previewImport(client, account, "GBP", ofx(), "ofx", options),
      () => {},
    );
    await rename();
    const more = payment("2", "20260702", "-6", "Kiosk");
    expect(await again(ofx(more), "ofx")).toEqual([true, false]);
  });
  it.each([
    ["the statement", ".csv"],
    ["how it was read", ".import.json"],
  ])("is taken for another payment when %s is gone, and nothing else changes", async (_, ending) => {
    await take(text, options);
    await rename();
    const gone = storeOf(client).resolve(`statements/${await statementId(text)}${ending}`);
    expect((await client.fetch(gone, { method: "DELETE" })).ok).toBe(true);
    expect(await again(`${text}2026-07-03,Bakery,-3\n`)).toEqual([false, true, false]);
  });
  it("doesn't stop the import when the statement can't be reached", async () => {
    await take(text, options);
    const answers = client.fetch;
    client = {
      ...client,
      fetch: async (input, init) => {
        if (String(input).endsWith(".csv")) throw new TypeError("Failed to fetch");
        return answers(input, init);
      },
    };
    expect(await again(`${text}2026-07-03,Bakery,-3\n`)).toEqual([true, true, false]);
  });
});
