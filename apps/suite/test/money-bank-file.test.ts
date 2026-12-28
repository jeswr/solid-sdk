// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { beforeEach, describe, expect, it } from "vitest";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import {
  type BankFile,
  directionHint,
  PART_OPTIONS,
  previewPart,
  readBankFile,
  type StatementAnswers,
  usualPart,
} from "../src/apps/money/lib/data/bank-file";
import { type MoneyClient, readOnce, storeOf } from "../src/apps/money/lib/data/container";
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
  it("says so when there are columns and no payments", async () => {
    // The columns used to be asked for first.
    await expect(read("Date,Payee,Amount\n")).rejects.toThrow("There are no transactions");
  });
  it("doesn't take lines of another length for plain ones", async () => {
    const found = await read("Date,Payee,Amount,Type\n2026-07-01,Shop,-5\n");
    expect(found.kind === "columns" && found.sure).toBe(false);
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
  it("knows one that was typed in with a note, or has been renamed, when only the bank has an id", async () => {
    const typed = { account, currency: "GBP", amount: "-5.25", postingTime: "2026-07-01" };
    await addTransaction(client, "typed", { ...typed, description: "Shop\nFor the party" });
    const old = "Date,Payee,Amount\n2026-07-03,Pay,1200\n";
    await take(old, { columns: { date: 0, description: 1, amount: 2 } });
    const row = must((await allTransactions(client)).find(({ amount }) => amount === "1200"));
    await updateTransaction(client, row, { ...row, description: "Salary" });
    const { statement, options } = bank(await read(MONZO([SHOP, PAY])));
    const rows = await previewPart(client, account, "GBP", must(statement.parts[0]), options, []);
    // Both used to be ticked, and would have been counted twice.
    expect(rows.map(({ include, duplicate }) => [include, duplicate])).toEqual([
      [false, true],
      [false, true],
    ]);
  });
  it("still takes two ids for two payments, although they look the same", async () => {
    const first = bank(await read(MONZO([SHOP])));
    const part = must(first.statement.parts[0]);
    await add(
      part.text,
      first.options,
      await previewPart(client, account, "GBP", part, first.options, []),
    );
    const next = bank(await read(MONZO([SHOP.replace("tx-1", "tx-9")])));
    const [row] = await previewPart(
      client,
      account,
      "GBP",
      must(next.statement.parts[0]),
      next.options,
      [],
    );
    expect(row).toMatchObject({ include: true, duplicate: false });
  });
  it("asks the pod for each document once, however many statements there are", async () => {
    for (const month of ["01", "02", "03", "04"]) {
      const { statement, options } = bank(await read(MONZO([SHOP.replace("/07/", `/${month}/`)])));
      await take(must(statement.parts[0]).text, options);
    }
    const { statement, options } = bank(await read(MONZO([PAY])));
    const asked: string[] = [];
    const counted = {
      ...client,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        asked.push(String(input));
        return client.fetch(input, init);
      },
    };
    const once = readOnce(counted);
    const look = () => previewPart(once, account, "GBP", must(statement.parts[0]), options, []);
    await look();
    expect(asked.length).toBeGreaterThan(8);
    expect(new Set(asked).size).toBe(asked.length);
    const before = asked.length;
    await look();
    expect(asked).toHaveLength(before);
  });
  it("asks again when a server couldn't answer", async () => {
    let asked = 0;
    const once = readOnce({
      ...client,
      fetch: async () => new Response(null, { status: asked++ ? 404 : 503 }),
    });
    const status = async () => (await once.fetch("https://bank-file.example/a")).status;
    expect([await status(), await status(), await status()]).toEqual([503, 404, 404]);
    expect(asked).toBe(2);
  });
  it("asks again for what failed", async () => {
    let down = true;
    const once = readOnce({
      ...client,
      fetch: async (input, init) => {
        if (down) throw new TypeError("Failed to fetch");
        return client.fetch(input, init);
      },
    });
    await expect(allTransactions(once)).rejects.toThrow("Failed to fetch");
    down = false;
    expect(await allTransactions(once)).toEqual([]);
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

it("starts with the part that can only be this account's, and leaves any other to the person", async () => {
  const { parts } = bank(await read(REVOLUT)).statement;
  const usual = (label: string, currency: string, from = parts) =>
    usualPart(from, { label, currency })?.suggestedName;
  expect(usual("revolut current eur", "EUR")).toBe("Revolut Current EUR");
  expect(usual("Daily", "EUR")).toBe("Revolut Current EUR");
  // Payments of another account used to be taken when nothing matched.
  expect(usual("Daily", "USD")).toBeUndefined();
  expect(usual("revolut current eur", "GBP")).toBeUndefined();
  expect(usual("Daily", "USD", parts.slice(0, 1))).toBe("Revolut Current GBP");
});

it("goes by the name that the file gives each account", async () => {
  const text =
    "Date,Memo,Payee name,Amount,Account\n2026-07-01,x,Shop,-5.00,Main\n2026-07-02,x,Kiosk,-6.00,Second\n";
  const { parts } = bank(await read(text)).statement;
  expect(usualPart(parts, { label: "Second", currency: "GBP" })?.account).toBe("Second");
  expect(usualPart(parts, { label: "Other", currency: "GBP" })).toBeUndefined();
  const [first, second] = parts.map((part, index) => ({
    ...part,
    currency: ["GBP", "EUR"][index] as string,
  }));
  // The only one in the currency still has another account's name.
  expect(
    usualPart([must(first), must(second)], { label: "Other", currency: "GBP" }),
  ).toBeUndefined();
});

describe("a column that says debit or credit beside each amount", () => {
  const amounts = async (text: string) => {
    const { mapping, sure } = columns(await read(text));
    expect(sure).toBe(true);
    return (await previewImport(client, account, "GBP", text, "csv", mapping.options)).map(
      ({ row }) => row.amount,
    );
  };
  it.each([
    ["Type", "Debit", "Credit"],
    ["Dr/Cr", "DR", "CR"],
    ["Direction", "OUT", "IN"],
    ["Flag", "d.", "c."],
    ["Kind", "Withdrawal", "Deposit"],
  ])("gives the amounts their sign when it is called %s", async (name, out, into) => {
    // They used to come in as money received, one and all.
    expect(
      await amounts(
        `Date,Description,Amount,${name}\n2026-07-01,Shop,5.00,${out}\n2026-07-02,Pay,100.00,${into}\n`,
      ),
    ).toEqual(["-5", "100"]);
  });
  it.each([
    ["Debit", "Debit"],
    ["Credit", "Credit"],
    ["Debit", "Credit"],
  ])("leaves amounts that have signs of their own, beside %s and %s", async (one, two) => {
    // The name of the card's kind used to turn income into spending.
    expect(
      await amounts(
        `Date,Description,Amount,Card\n2026-07-01,Shop,-5.00,${one}\n2026-07-02,Pay,100.00,${two}\n`,
      ),
    ).toEqual(["-5", "100"]);
  });
  it.each([
    "",
    "Fee",
    "DEBIT CARD",
  ])("is for a person to look at when a row says “%s” instead", async (other) => {
    const found = columns(
      await read(
        `Date,Description,Amount,Type\n2026-07-01,Shop,5.00,Debit\n2026-07-02,Pay,100.00,Credit\n2026-07-03,Bank,2.00,${other}\n`,
      ),
    );
    expect(found.sure).toBe(false);
    expect(found.mapping.unclear).toBe("Type");
  });
  it("stays out of it next month too once a person said so", async () => {
    const text = (day: string) => `Date,Description,Amount,Card\n${day},Refund,5.00,Debit\n`;
    await take(text("2026-07-01"), {
      columns: { date: 0, description: 1, amount: 2 },
      unmarked: true,
    });
    expect(await amounts(text("2026-08-01"))).toEqual(["5"]);
  });
  it("doesn't turn an amount that has its minus already", async () => {
    expect(await amounts("Date,Description,Amount,Type\n2026-07-01,Shop,-5.00,Debit\n")).toEqual([
      "-5",
    ]);
  });
  it("isn't a column of kinds of payment", async () => {
    expect(
      await amounts(
        "Date,Description,Amount,Type\n2026-07-01,Shop,-5.00,Card\n2026-07-02,Bill,-6.00,Debit\n",
      ),
    ).toEqual(["-5", "-6"]);
  });
  const cardHead = "Date,Description,Amount,Card\n";
  const typeHead = "Date,Description,Amount,Type\n";
  const look = async (text: string) => {
    const { mapping, sure } = columns(await read(text));
    const rows = await previewImport(client, account, "GBP", text, "csv", mapping.options);
    return { sure, unclear: mapping.unclear, amounts: rows.map(({ row }) => row.amount) };
  };
  it.each([
    ["-3.00", "Debit"],
    ["(3.00)", "Debit"],
    ["-3.00", "Credit"],
  ])("is to be looked at when one amount, %s %s, says otherwise", async (amount, kind) => {
    // One minus used to bring every debit in as money received.
    const text = `Date,Description,Amount,Type\n2026-07-01,Shop,5.00,Debit\n2026-07-02,Pay,100.00,Credit\n2026-07-03,Back,${amount},${kind}\n`;
    const found = await look(text);
    expect(found).toMatchObject({ sure: false, unclear: "Type" });
    expect(found.amounts.slice(0, 2)).toEqual(["-5", "100"]);
  });
  it("is still read, and to be looked at, when next month has a minus as well", async () => {
    await take(
      "Date,Description,Amount,Type\n2026-07-01,Shop,5.00,Debit\n2026-07-02,Pay,100.00,Credit\n",
      { columns: { date: 0, description: 1, amount: 2, marker: 3 } },
    );
    const text =
      "Date,Description,Amount,Type\n2026-08-01,Shop,6.00,Debit\n2026-08-02,Back,-3.00,Debit\n";
    expect(await look(text)).toEqual({ sure: false, unclear: "Type", amounts: ["-6", "-3"] });
  });
  it("is the card's kind in a month without a minus too, once the amounts had signs", async () => {
    await take(
      "Date,Description,Amount,Card\n2026-07-01,Shop,-5.00,Debit\n2026-07-02,Pay,100.00,Debit\n",
      { columns: { date: "Date", description: "Description", amount: "Amount" } },
    );
    expect(await amounts("Date,Description,Amount,Card\n2026-08-01,Refund,101.00,Debit\n")).toEqual(
      ["101"],
    );
  });
  it("is to be looked at when it says the same on every row", async () => {
    const text = (day: string) => `Date,Description,Amount,Type\n${day},Shop,5.00,Debit\n`;
    const asks = { sure: false, unclear: "Type", amounts: ["-5"] };
    expect(await look(text("2026-07-01"))).toEqual(asks);
    // Columns from before the debits and credits were read don't settle it.
    await take(text("2026-07-01"), { columns: { date: 0, description: 1, amount: 2 } });
    expect(await look(text("2026-08-01"))).toEqual(asks);
  });
  it.each([
    ["Direct Debit", "Direct Credit"],
    ["Cash Withdrawal", "Bank Credit"],
    ["Debited", "Credited"],
    ["Withdrawals", "Deposits"],
    ["Paid out", "Paid in"],
  ])("is to be looked at when it says %s and %s", async (out, into) => {
    const text = `Date,Description,Amount,Type\n2026-07-01,Shop,5.00,${out}\n2026-07-02,Pay,100.00,${into}\n`;
    expect(await look(text)).toMatchObject({ sure: false, unclear: "Type" });
  });
  it("is the column with both words, not one with the card's kind", async () => {
    expect(
      await amounts(
        "Date,Description,Amount,Card,Type\n2026-07-01,Shop,5.00,Debit,Debit\n2026-07-02,Pay,100.00,Debit,Credit\n",
      ),
    ).toEqual(["-5", "100"]);
  });
  it("leaves a file that its columns can't read to the bank's reader, with a word of doubt", async () => {
    const found = await read(
      "Date,Description,Amount,Type\n2026-07-01,Shop,£5.00,Debit\n2026-07-02,Pay,£100.00,Credit\n2026-07-03,Bank,£2.00,\n",
    );
    expect(found).toMatchObject({ kind: "bank", unclear: "Type" });
  });
  it("needs no second look in a month of spending alone", async () => {
    await take(
      "Date,Description,Amount,Type\n2026-07-01,Shop,5.00,Debit\n2026-07-02,Pay,100.00,Credit\n",
      { columns: { date: 0, description: 1, amount: 2, marker: 3 } },
    );
    expect(await amounts("Date,Description,Amount,Type\n2026-08-01,Shop,6.00,Debit\n")).toEqual([
      "-6",
    ]);
  });
  it("doesn't go before the signs of next month, though it was matched once", async () => {
    await take("Date,Description,Amount,Card\n2026-07-01,Pay,100.00,Debit\n", {
      columns: { date: 0, description: 1, amount: "Amount", marker: "Card" },
      flip: true,
    });
    const next =
      "Date,Description,Amount,Card\n2026-08-01,Shop,-6.00,Debit\n2026-08-02,Pay,101.00,Debit\n";
    expect(await look(next)).toMatchObject({ sure: false, unclear: "Card" });
  });
  const Card = "Date,Description,Amount,Card\n";
  const Type = "Date,Description,Amount,Type\n";
  it("is to be looked at when a flip was for a file without signs", async () => {
    await take(`${Card}2026-07-01,Pay,100.00,Debit\n`, {
      columns: { date: 0, description: 1, amount: 2, marker: 3 },
      flip: true,
    });
    // Spending came in as money received.
    expect(await look(`${Card}2026-08-01,Shop,-6.00,Debit\n`)).toMatchObject({ sure: false });
  });
  it.each([
    { columns: { date: 0, description: 1, amount: 2, marker: 3 } },
    { columns: { date: 0, description: 1, amount: 2 }, unmarked: true, flip: true },
  ] satisfies CsvOptions[])("is asked about once for a card that counts spending as positive, with %o", async (options) => {
    const text = (month: string) =>
      `${Type}2026-${month}-01,Shop,5.00,Debit\n2026-${month}-02,Paid,-100.00,Credit\n`;
    expect(await look(text("07"))).toMatchObject({ sure: false, amounts: ["-5", "100"] });
    await take(text("07"), options);
    expect(await look(text("08"))).toMatchObject({ sure: true, amounts: ["-5", "100"] });
  });
  it("asks about a card that counts spending as positive when its first file is a payment", async () => {
    const paid = `${typeHead}2026-07-02,Paid,-100.00,Credit\n`;
    const found = columns(await read(paid));
    expect(found).toMatchObject({ sure: false, mapping: { unclear: "Type" } });
    await take(paid, found.mapping.options);
    // Purchases used to come in as money received from then on.
    expect(
      await look(`${typeHead}2026-08-01,Shop,5.00,Debit\n2026-08-02,Paid,-101.00,Credit\n`),
    ).toMatchObject({ sure: false, amounts: ["-5", "101"] });
  });
  it("is to be looked at when one word was beside signs before and isn't now", async () => {
    const options = { columns: { date: 0, description: 1, amount: 2, marker: 3 } };
    await take(`${cardHead}2026-07-01,Shop,-6.00,Debit\n`, options);
    expect((await look(`${cardHead}2026-08-01,Pay,101.00,Debit\n`)).sure).toBe(false);
    await take(`${cardHead}2026-09-01,Shop,-6.00,Debit\n2026-09-02,Pay,9.00,Credit\n`, options);
    expect(await look(`${cardHead}2026-10-01,Pay,101.00,Credit\n`)).toMatchObject({
      sure: true,
      amounts: ["101"],
    });
  });
  it("is to be looked at when it tells some apart, though the amounts had signs before", async () => {
    await take(`${Type}2026-07-01,Shop,5.00,Debit\n2026-07-02,Back,-3.00,Debit\n`, {
      columns: { date: 0, description: 1, amount: 2 },
    });
    expect(
      await look(
        `${Type}2026-08-01,Shop,6.00,Debit\n2026-08-02,Pay,101.00,Credit\n2026-08-03,Bank,2.00,Fee\n`,
      ),
    ).toMatchObject({ sure: false, unclear: "Type" });
  });
  it.each([
    { columns: { date: 0, description: 1, amount: 2 } },
    { columns: { date: 0, description: 1, amount: 2 }, unmarked: true },
  ] satisfies CsvOptions[])("is read when it has both words, after %o", async (options) => {
    await take(
      "Date,Description,Amount,Type\n2026-07-01,Shop,5.00,Debit\n2026-07-02,Back,-3.00,Debit\n",
      options,
    );
    expect(
      await amounts(
        "Date,Description,Amount,Type\n2026-08-01,Shop,6.00,Debit\n2026-08-02,Pay,101.00,Credit\n",
      ),
    ).toEqual(["-6", "101"]);
  });
  it.each([
    ["Debit", "Credit", "Fee"],
    ["Direct Debit", "Direct Credit", "Direct Debit"],
  ])("is to be looked at when %s and %s go against the signs", async (out, into, other) => {
    const text = `Date,Description,Amount,Type\n2026-07-01,Shop,5.00,${out}\n2026-07-02,Pay,100.00,${into}\n2026-07-03,Back,-3.00,${other}\n`;
    expect(await look(text)).toMatchObject({ sure: false, unclear: "Type" });
  });
  it("has a word of doubt when the bank's reader puts the card's kind before the signs", async () => {
    const found = await read(
      "Date,Description,Amount,Card\n2026-07-01,Shop,-£5.00,Debit\n2026-07-02,Pay,£100.00,Debit\n",
    );
    expect(found).toMatchObject({ kind: "bank", unclear: "Card" });
  });
  it.each([
    ["Pay,5.00,Direct Credit", false],
    ["Gym,5.00,Direct Debit", true],
  ])("is settled by %s for a month with both words", async (row, flip) => {
    const first = `${typeHead}2026-07-01,${row}\n`;
    const { mapping, sure } = columns(await read(first));
    expect(sure).toBe(false);
    await take(first, { ...mapping.options, ...(flip && { flip }) });
    const next = await look(
      `${typeHead}2026-08-01,Shop,6.00,Direct Debit\n2026-08-02,Pay,101.00,Direct Credit\n`,
    );
    // Turned round by hand, it stays so, as the words were read and then said to be wrong.
    expect(next.amounts).toEqual(flip ? ["6", "-101"] : ["-6", "101"]);
  });
  it("is asked about again when the other word turns up in a file matched without it", async () => {
    await take(`${typeHead}2026-07-01,Pay,5.00,Credit transfer\n2026-07-02,Fee,1.00,Fee\n`, {
      columns: { date: 0, description: 1, amount: 2 },
      unmarked: true,
    });
    expect(
      await look(
        `${typeHead}2026-08-01,Shop,6.00,Direct Debit\n2026-08-02,Pay,101.00,Credit transfer\n2026-08-03,Fee,1.00,Fee\n`,
      ),
    ).toMatchObject({ sure: false, unclear: "Type" });
  });
  it("is read under another name for the amounts, and below other lines", async () => {
    const amountsOf = async (text: string) => {
      const found = bank(await read(text));
      const part = must(found.statement.parts[0]);
      const rows = await previewPart(client, account, "GBP", part, found.options, []);
      return { unclear: found.unclear, amounts: rows.map(({ row }) => row.amount) };
    };
    const rows = (out: string, into: string) =>
      `2026-07-01,Shop,5.00,${out}\n2026-07-02,Pay,100.00,${into}\n`;
    const right = ["-5", "100"];
    expect(
      await amountsOf(`Date,Description,Amount (GBP),Direction\n${rows("Debit", "Credit")}`),
    ).toEqual({ unclear: undefined, amounts: right });
    expect(
      await amountsOf(
        `Date,Description,Amount (GBP),Type\n${rows("Direct Debit", "Direct Credit")}`,
      ),
    ).toEqual({ unclear: "Type", amounts: right });
    expect(
      await amountsOf(
        `Account 1234\nDate,Description,Amount,Direction\n${rows("Debit", "Credit")}`,
      ),
    ).toEqual({ unclear: undefined, amounts: right });
  });
  describe("for a bank's reader", () => {
    const month = async (text: string) => {
      const found = bank(await read(text));
      const part = must(found.statement.parts[0]);
      const amountsWith = async (options: CsvOptions) =>
        (await previewPart(client, account, "GBP", part, options, [])).map(({ row }) => row.amount);
      return {
        hinted: found.unclear !== undefined || found.bySign === true,
        amounts: await amountsWith(found.options),
        keep: (flip = false) => take(part.text, { ...found.options, ...(flip && { flip }) }),
      };
    };
    const cardHead = "Date,Description,Amount (GBP),Type\n";
    const wayHead = "Date,Description,Amount (GBP),Direction\n";

    it("is pointed out when a payment turns up after a month of purchases", async () => {
      const first = await month(`${cardHead}2026-07-01,Shop,5.00,Purchase\n`);
      expect(first).toMatchObject({ hinted: true, amounts: ["-5"] });
      await first.keep();
      const next = `${cardHead}2026-08-01,Shop,6.00,Purchase\n2026-08-02,Paid,-100.00,Payment\n`;
      // The purchase came in as money received, without a word.
      const second = await month(next);
      expect(second).toMatchObject({ hinted: true, amounts: ["6", "-100"] });
      await second.keep(true);
      expect((await month(next.replaceAll("2026-08", "2026-09"))).amounts).toEqual(["-6", "100"]);
      expect((await month(`${cardHead}2026-10-01,Shop,7.00,Purchase\n`)).amounts).toEqual(["-7"]);
    });
    it("stays turned round as it was before it was kept what the reader went by", async () => {
      const text = (day: string) => `Date,Description,Amount (GBP)\n${day},Shop,5.00\n`;
      const { statement } = bank(await read(text("2026-07-01")));
      await take(must(statement.parts[0]).text, { ...PART_OPTIONS, flip: true });
      expect((await month(text("2026-08-01"))).amounts).toEqual(["-5"]);
    });
    it("isn't turned round by what was said of a month with one letter", async () => {
      const first = await month(`${wayHead}2026-07-01,Shop,5.00,D\n`);
      expect(first).toMatchObject({ hinted: true, amounts: ["5"] });
      await first.keep(true);
      expect(
        await month(`${wayHead}2026-08-01,Shop,7.00,D\n2026-08-02,Pay,100.00,C\n`),
      ).toMatchObject({
        hinted: false,
        amounts: ["-7", "100"],
      });
    });
  });
  it("isn't asked about again for a file that was started", async () => {
    const text = "Date,Description,Amount,Type\n2026-07-01,Shop,5.00,Debit\n";
    await take(text, { columns: { date: 0, description: 1, amount: 2, marker: 3 } });
    expect(
      columns(await readBankFile(client, new File([text], "statement.csv"), text, account, []))
        .sure,
    ).toBe(true);
  });
});

it("says so again when a card's first file was only a payment", async () => {
  await take("Date,Description,Amount\n2026-07-01,Payment received,-100.00\n", {
    columns: { date: 0, description: 1, amount: 2 },
  });
  const next = "Date,Description,Amount\n2026-08-01,Shop,5.00\n";
  expect((await read(next)).bySign).toBe(true);
  await take(next, { columns: { date: 0, description: 1, amount: 2 } });
  expect((await read(next.replace("08-01", "09-01"))).bySign).toBe(false);
});
it("says when only signs tell which way money went in an account's first file", async () => {
  const text = (month: string) =>
    `Date,Description,Amount\n2026-${month}-01,Shop,5.00\n2026-${month}-02,Payment received,-100.00\n`;
  expect((await read(text("07"))).bySign).toBe(true);
  expect((await read(text("07").replace("Amount", "Amount (GBP)"))).bySign).toBe(true);
  expect((await read("Date,Description,Debit,Credit\n2026-07-01,Shop,5.00,\n")).bySign).toBe(false);
  await take(text("07"), { columns: { date: 0, description: 1, amount: 2 }, flip: true });
  const next = await read(text("08"));
  expect(next.bySign).toBeFalsy();
  expect(columns(next).mapping.options.flip).toBe(true);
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
  it("doesn't trip over one that says it is from a statement it isn't in", async () => {
    await take(text, options);
    const [row] = await allTransactions(client);
    const { id: _id, ...rest } = must(row);
    await addTransaction(client, "elsewhere", { ...rest, description: "Bakery" });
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
describe("checking the direction of a card statement", () => {
  it.each([
    "Payment by direct debit",
    "PAYMENT VIA INTERNET",
    "AMERICAN EXPRESS PAYMENT",
  ])("asks about %s without deciding which side of the transfer the file shows", async (description) => {
    for (const amount of ["Amount", "Amount (GBP)"]) {
      const text = `Date,Description,${amount}\n2026-07-14,${description},-40\n`;
      const found = await read(text);
      const options = found.kind === "bank" ? found.options : found.mapping.options;
      const source = found.kind === "bank" ? must(found.statement.parts[0]).text : text;
      const rows = await previewImport(client, account, "GBP", source, "csv", options);
      expect(rows.map(({ row }) => row.amount)).toEqual(["-40"]);
      expect(
        directionHint(
          rows.map(({ row }) => row),
          found,
          options,
        ),
      ).toBe("paid");
    }
  });
  it("checks all negative rows against the payment labels, even when there is a positive purchase", async () => {
    const text = [
      "Date,Description,Amount,Type",
      "2026-07-14,Local transfer,-100,Payment",
      "2026-07-15,Rail,5,Purchase",
      "2026-07-16,Shop,-17,Refund",
    ].join("\n");
    const found = columns(await read(text));
    const { options } = found.mapping;
    const rows = await previewImport(client, account, "GBP", text, "csv", options);
    expect(
      directionHint(
        rows.map(({ row }) => row),
        found,
        options,
      ),
    ).toBe("paid");
    const turned = { ...options, flip: true };
    await take(text, turned);
    expect(await stored()).toEqual([
      ["Local transfer", "100"],
      ["Rail", "-5"],
      ["Shop", "17"],
    ]);
    const next = text.replaceAll("2026-07", "2026-08");
    const again = columns(await read(next));
    const accepted = again.mapping.options;
    expect(accepted.flip).toBe(true);
    const preview = await previewImport(client, account, "GBP", next, "csv", accepted);
    expect(
      directionHint(
        preview.map(({ row }) => row),
        again,
        accepted,
      ),
    ).toBeUndefined();
  });
  it("leaves ordinary purchases, bill payments and payments to people alone", async () => {
    for (const label of [
      "Card payment",
      "Bill payment",
      "Payment to David",
      "Payment reference 1",
    ]) {
      const text = `Date,Description,Amount\n2026-07-14,${label},-10\n`;
      const found = columns(await read(text));
      expect(
        directionHint([{ amount: "-10", description: label }], found, found.mapping.options),
      ).toBeUndefined();
    }
  });
  it.each([
    "Amount",
    "Amount (GBP)",
  ])("asks about a month with only a payment under %s", async (amount) => {
    const text = `Date,Description,${amount},Type\n2026-07-01,ACH DEPOSIT,-100.00,Payment\n`;
    const found = await read(text);
    const options = found.kind === "bank" ? found.options : found.mapping.options;
    const source = found.kind === "bank" ? must(found.statement.parts[0]).text : text;
    const rows = await previewImport(client, account, "GBP", source, "csv", options);
    expect(
      directionHint(
        rows.map(({ row }) => row),
        found,
        options,
      ),
    ).toBe("paid");
    await take(source, { ...options, flip: true });
    expect(await stored()).toEqual([["ACH DEPOSIT", "100"]]);
  });
  it("doesn't treat paying the card more than four times as proof of spending", async () => {
    const lines = Array.from(
      { length: 5 },
      (_, n) => `2026-07-0${n + 1},Account transfer,-20.00,Payment`,
    );
    const text = ["Date,Description,Amount (GBP),Type", ...lines].join("\n");
    const found = bank(await read(text));
    const rows = await previewPart(
      client,
      account,
      "GBP",
      must(found.statement.parts[0]),
      found.options,
      [],
    );
    expect(
      directionHint(
        rows.map(({ row }) => row),
        found,
        found.options,
      ),
    ).toBe("paid");
  });
  it("checks an unfamiliar code against the last one-way month even when it was turned round", async () => {
    const file = (line: string) => `Date,Description,Amount (GBP),Direction\n${line}\n`;
    const first = bank(await read(file("2026-07-13,Shop,9.00,D")));
    await take(must(first.statement.parts[0]).text, { ...first.options, flip: true });
    const second = bank(await read(file("2026-08-13,Pay,101.00,C")));
    const rows = await previewPart(
      client,
      account,
      "GBP",
      must(second.statement.parts[0]),
      second.options,
      [],
    );
    expect(rows.map(({ row }) => row.amount)).toEqual(["101"]);
  });
  it("does not follow a transaction's foreign source while looking up last month's choices", async () => {
    const text = "Date,Payee,Amount\n2026-07-01,Shop,-2.00\n";
    const asked: string[] = [];
    const outside = "https://elsewhere.example/statement-f00.csv";
    const source = {
      id: `${account}-one`,
      account,
      currency: "GBP",
      amount: "-5",
      postingTime: "2026-06-01",
      description: "Store",
      derivedFrom: outside,
    };
    const found = await readBankFile(
      {
        ...client,
        fetch: async (url) => {
          asked.push(String(url));
          return new Response(null, { status: 404 });
        },
      },
      new File([text], "july.csv"),
      text,
      account,
      [source],
    );
    expect(found.kind).toBe("columns");
    expect(asked).toEqual([]);
  });
});
describe("how much a past import says about the next statement", () => {
  const labelled = (month: string, other = "") =>
    `Date,Description,Amount (GBP),Kind\n2026-${month}-13,Shop,5.00,D\n2026-${month}-14,Salary,10.00,C\n${other}`;
  const save = async (text: string, flip = false) => {
    const found = bank(await read(text));
    const part = must(found.statement.parts[0]);
    await take(part.text, { ...found.options, flip });
  };
  it("respects a person's correction to the codes even when an older month was accepted as written", async () => {
    await save(labelled("07"));
    await save(labelled("08"), true);
    const found = bank(await read(labelled("09")));
    const rows = await previewPart(
      client,
      account,
      "GBP",
      must(found.statement.parts[0]),
      found.options,
      [],
    );
    expect(rows.map(({ row }) => row.amount)).toEqual(["5", "-10"]);
  });
  it("keeps a deliberate reversal of both codes in a later month with only one code", async () => {
    await save(labelled("07"), true);
    const next = bank(await read("Date,Description,Amount (GBP),Kind\n2026-08-13,Shop,5.00,D\n"));
    const rows = await previewPart(
      client,
      account,
      "GBP",
      must(next.statement.parts[0]),
      next.options,
      [],
    );
    expect(next.options.by).toBe("words");
    expect(next.options.flip).toBe(true);
    expect(rows.map(({ row }) => row.amount)).toEqual(["5"]);
  });
  it("doesn't learn a rule from a file that didn't say which way every payment went", async () => {
    await save(labelled("07", "2026-07-15,Bank,5.00,Fee\n"));
    const found = bank(await read(labelled("08")));
    expect(found.unclear).toBe("Kind");
    expect(found.options.by).toBe("words");
    expect(found.options.flip).toBeUndefined();
  });
  it("doesn't trust a file with signs and no recorded direction choice to settle the next unsigned month", async () => {
    await take("Date,Description,Amount\n2026-07-13,Shop,-5.00\n", PART_OPTIONS);
    const found = bank(await read("Date,Description,Amount (GBP)\n2026-08-13,Shop,8.00\n"));
    expect(found.bySign).toBe(true);
    expect(found.options.flip).toBeUndefined();
  });
  it("asks about incomplete labels again if there are no signs left to help", async () => {
    const first =
      "Date,Description,Amount,Type\n2026-07-13,Shop,-5.00,Debit\n2026-07-14,Bank,-2.00,Fee\n2026-07-15,Pay,21.00,Credit\n";
    await take(first, { columns: { date: 0, description: 1, amount: 2 }, unmarked: true });
    const next = columns(await read(first.replaceAll("07-", "08-").replaceAll(",-", ",")));
    expect(next.mapping.unclear).toBe("Type");
  });
  it("asks about a positive purchase and negative refund, but not their ordinary signs", () => {
    const hint = (amount: string, returned: string) =>
      directionHint(
        [
          { amount, description: "Shop" },
          { amount: returned, description: "Refund" },
        ],
        { bySign: true },
        PART_OPTIONS,
      );
    expect(hint("10", "-5")).toBe("received");
    expect(hint("-10", "5")).toBeUndefined();
  });
});
it.each([
  { columns: { date: 0, description: 1, amount: 4 } },
  { ...PART_OPTIONS, by: "guess" },
  { ...PART_OPTIONS, unmarked: "false" },
  { ...PART_OPTIONS, pairs: "in" },
  { ...PART_OPTIONS, pairs: [] },
  { ...PART_OPTIONS, pairs: Array(7).fill("-") },
  { ...PART_OPTIONS, pairs: [["-out"]] },
  { columns: { date: 0, description: 1, amount: 2 }, by: "signs", pairs: [null] },
  { columns: { date: 0, description: 1, amount: 2 }, by: "signs", pairs: ["-out"], flip: "yes" },
])("a damaged earlier choice never settles the next statement or stops its preview (%o)", async (options) => {
  const first = "Date,Description,Amount\n2026-06-01,Shop,-8.00\n";
  await take(first, PART_OPTIONS);
  const fetch = client.fetch;
  client = {
    ...client,
    fetch: async (input, init) => {
      if (!String(input).endsWith(`/${statementId(first)}.import.json`)) return fetch(input, init);
      return Response.json({ format: "csv", account, options, status: "completed" });
    },
  };
  const found = bank(await read("Date,Description,Amount (GBP)\n2026-07-12,Payment,-100.00\n"));
  expect(found.options.flip).toBeUndefined();
  expect(found.bySign).toBe(true);
  expect(found.minus).toBe("paid");
});
describe("only intact earlier statements for the selected account settle directions", () => {
  it("can preview a payment when a previous file has been truncated", async () => {
    const first = "Date,Description,Amount\n2026-06-01,Shop,-8\n";
    await take(first, PART_OPTIONS);
    const { fetch } = client;
    client = {
      ...client,
      fetch: async (input, init) =>
        String(input).endsWith(`/${statementId(first)}.csv`)
          ? new Response("Date,Description,Amount\n2026-06-01")
          : fetch(input, init),
    };
    const next = columns(await read("Date,Description,Amount\n2026-07-01,Payment,-100\n"));
    expect(next.minus).toBe("paid");
  });
  it.each([
    "Date,Description,Amount\n2026-06-01,Shop\n",
    "Date,Description,Amount\n2026-06-01,Other,8\n",
    "Date,Description,Amount\n",
  ])("ignores an earlier CSV changed since it was imported (%s)", async (changed) => {
    const first = "Date,Description,Amount\n2026-06-01,Shop,8\n";
    await take(first, { ...PART_OPTIONS, flip: true });
    const { fetch } = client;
    client = {
      ...client,
      fetch: async (input, init) =>
        String(input).endsWith(`/${statementId(first)}.csv`)
          ? new Response(changed)
          : fetch(input, init),
    };
    const next = columns(await read("Date,Description,Amount\n2026-07-01,Shop,7\n"));
    expect(next.mapping.options.flip).toBeUndefined();
    expect(next.bySign).toBe(true);
  });
  it("doesn't use the minus on a different account's spending as evidence about this card payment", async () => {
    const header = "Date,Description,Amount,Account\n";
    const first = `${header}2026-06-01,Shop,-8,Other\n2026-06-02,Payment,-100,Main\n`;
    await take(first, { ...PART_OPTIONS, only: { column: 3, value: "Main" } });
    const text = `${header}2026-07-02,Payment,-101,Main\n`;
    const next = columns(await read(text));
    const rows = await previewImport(client, account, "GBP", text, "csv", next.mapping.options);
    expect(
      directionHint(
        rows.map((item) => item.row),
        next,
        next.mapping.options,
      ),
    ).toBe("paid");
  });
});
it("ignores a saved flip when the stored account choice no longer selects a row", async () => {
  const header = "Date,Description,Amount,Account\n";
  const first = `${header}2026-06-01,Shop,8,Main\n`;
  const only = { column: 3, value: "Main" };
  const options = { ...PART_OPTIONS, only, flip: true };
  await take(first, options);
  const { fetch } = client;
  client = {
    ...client,
    fetch: async (input, init) => {
      if (!String(input).endsWith(`/${statementId(first, only)}.import.json`))
        return fetch(input, init);
      return Response.json({
        account,
        status: "completed",
        format: "csv",
        options: { ...options, only: { ...only, column: 0 } },
      });
    },
  };
  const next = columns(await read(`${header}2026-07-01,Shop,7,Main\n`));
  expect(next.mapping.options.flip).toBeUndefined();
  expect(next.bySign).toBe(true);
});
describe("when a single sign or a single word cannot distinguish both directions", () => {
  it.each([2, "How much?"])("rechecks directions with a saved amount column %s", async (amount) => {
    const header = "Date,Description,How much?,Type\n";
    await take(`${header}2026-06-15,Shop,-15,Debit\n2026-06-16,Return,+3,Debit\n`, {
      columns: { date: 0, description: 1, amount },
      dateFormat: "YYYY-MM-DD",
    });
    const text = `${header}2026-07-15,Market,15,Debit\n2026-07-16,Pay,3,Credit\n`;
    const { mapping } = columns(await read(text));
    const rows = await previewImport(client, account, "GBP", text, "csv", mapping.options);
    expect(rows.map(({ row }) => row.amount)).toEqual(["-15", "3"]);
    expect(mapping.unclear).toBe("Type");
    expect(mapping.options).toMatchObject({
      columns: { date: 0, description: 1, amount, marker: 3 },
      dateFormat: "YYYY-MM-DD",
    });
    await add(text, mapping.options, rows);
    expect(await stored()).toContainEqual(["Market", "-15"]);
    expect(await stored()).toContainEqual(["Pay", "3"]);
  });
  it("asks again when the words of a saved direction column are new", async () => {
    const header = "Date,Description,How much?,Type\n";
    await take(`${header}2026-06-15,Shop,15,Debit\n2026-06-16,Pay,3,Credit\n`, {
      columns: { date: 0, description: 1, amount: 2, marker: 3 },
      dateFormat: "YYYY-MM-DD",
    });
    const found = columns(await read(`${header}2026-07-15,Market,15,DD\n2026-07-16,Pay,3,BGC\n`));
    expect(found.sure).toBe(false);
    expect(found.mapping.unclear).toBe("Type");
    expect(found.mapping.options.columns.amount).toBe(2);
  });
  it("uses the mapped amount even when another column is called Amount", async () => {
    const header = "Who?,Amount,Type,When?,How much?\n";
    await take(`${header}Shop,-10,Debit,15/06/2026,-15\nReturn,-7,Debit,16/06/2026,+3\n`, {
      columns: { date: "When?", description: "Who?", amount: "How much?" },
      dateFormat: "DD/MM/YYYY",
      unmarked: true,
    });
    const text = `${header}Market,-5,Debit,15/07/2026,15\nPay,-2,Credit,16/07/2026,3\n`;
    const { mapping } = columns(await read(text));
    expect(mapping.unclear).toBe("Type");
    expect(mapping.options.unmarked).toBeUndefined();
    const rows = await previewImport(client, account, "GBP", text, "csv", mapping.options);
    expect(rows.map(({ row }) => [row.date, row.description, row.amount])).toEqual([
      ["2026-07-15", "Market", "-15"],
      ["2026-07-16", "Pay", "3"],
    ]);
  });
  it("checks a newly complete direction column in place of a remembered card label", async () => {
    const header = "Date,Description,Amount,Card,Type\n";
    await take(`${header}2026-06-15,Shop,15,Debit,Online\n`, {
      columns: { date: 0, description: 1, amount: 2, marker: 3 },
    });
    const text = `${header}2026-07-15,Station,15,Debit,Debit\n2026-07-16,Pay,3,Debit,Credit\n`;
    const { mapping } = columns(await read(text));
    const rows = await previewImport(client, account, "GBP", text, "csv", mapping.options);
    expect(rows.map(({ row }) => row.amount)).toEqual(["-15", "3"]);
    expect(mapping.unclear).toBe("Type");
  });
  it.each([
    ["Amount", "Debit", "Credit"],
    ["Amount (GBP)", "Debit", "Credit"],
    ["Amount (GBP)", "D", "C"],
  ])("checks a change from signed amounts to unsigned %s with %s and %s", async (column, debit, credit) => {
    const header = `Date,Description,${column},Type\n`;
    const preview = async (text: string) => {
      const file = await read(text);
      const original = file.kind === "bank" ? must(file.statement.parts[0]).text : text;
      const options = file.kind === "bank" ? file.options : file.mapping.options;
      const rows = await previewImport(client, account, "GBP", original, "csv", options);
      return {
        amounts: rows.map(({ row }) => row.amount),
        unclear: file.kind === "bank" ? file.unclear : file.mapping.unclear,
        accept: () => add(original, options, rows),
      };
    };
    const first = await preview(
      `${header}2026-06-15,Shop,-15,${debit}\n2026-06-16,Return,+3,${debit}\n`,
    );
    expect(first.amounts).toEqual(["-15", "3"]);
    await first.accept();
    const next = await preview(
      `${header}2026-07-15,Market,15,${debit}\n2026-07-16,Pay,3,${credit}\n`,
    );
    expect(next).toMatchObject({ amounts: ["-15", "3"], unclear: "Type" });
    await next.accept();
    expect(await stored()).toEqual([
      ["Market", "-15"],
      ["Pay", "3"],
      ["Return", "3"],
      ["Shop", "-15"],
    ]);
  });
  it("checks a card payment if the only earlier evidence was a repeated Debit label", async () => {
    const header = "Date,Description,Amount,Type\n";
    const previous = `${header}2026-09-14,Shop,15,Debit\n`;
    await take(previous, { columns: { date: 0, description: 1, amount: 2, marker: 3 } });
    const payment = `${header}2026-10-15,Payment received,(150),Debit\n`;
    const found = columns(await read(payment));
    expect(found).toMatchObject({ sure: false, mapping: { unclear: "Type" } });
    const preview = await previewImport(client, account, "GBP", payment, "csv", {
      ...found.mapping.options,
      flip: true,
    });
    expect(preview[0]?.row.amount).toBe("150");
  });
  it("distinguishes both codes when the bank puts a plus on every amount", async () => {
    const text =
      "Date,Description,Amount (GBP),Direction\n2026-11-14,Shop,+5.00,DR\n2026-11-16,Salary,+100.00,CR\n";
    const found = bank(await read(text));
    expect(found.unclear).toBe("Direction");
    const preview = await previewPart(
      client,
      account,
      "GBP",
      must(found.statement.parts[0]),
      found.options,
      [],
    );
    expect(preview.map(({ row }) => row.amount)).toEqual(["-5", "100"]);
  });
});
