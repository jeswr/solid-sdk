// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { isKnownBankCsv, parseBankCsv } from "./csv.js";
import { MONZO, REVOLUT, STARLING } from "./fixtures.js";
import { isPlainCsv, type PlainCsvAnswers, PlainCsvError, readPlainCsv } from "./plain-csv.js";

const read = (text: string, answers?: PlainCsvAnswers) => {
  const { rows, skipped } = readPlainCsv(text, answers);
  if (!rows) throw new Error("There is a question");
  return { rows, skipped };
};
const dates = (cells: readonly string[], answers?: PlainCsvAnswers) =>
  readPlainCsv(
    `Date,Description,Amount\n${cells.map((cell) => `"${cell}",Tea,-1.00`).join("\n")}`,
    answers,
  );
const amounts = (cells: readonly string[], answers?: PlainCsvAnswers) =>
  readPlainCsv(
    `Date,Description,Amount\n${cells.map((cell) => `2026-01-02,Tea,"${cell}"`).join("\n")}`,
    answers,
  );
const daysOf = (cells: readonly string[], answers?: PlainCsvAnswers) =>
  dates(cells, answers).rows?.map(({ date }) => date);
const valuesOf = (cells: readonly string[], answers?: PlainCsvAnswers) =>
  amounts(cells, answers).rows?.map(({ amount }) => amount);
const problemOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof PlainCsvError ? error.problem : error;
  }
  return undefined;
};

describe("dates in a bank CSV", () => {
  it("reads one order for the whole column, not one per row", () => {
    // The first cell alone reads as 3 April; the others show the file is month first.
    expect(daysOf(["03/04/2026", "03/13/2026", "03/25/2026"])).toEqual([
      "2026-03-04",
      "2026-03-13",
      "2026-03-25",
    ]);
    expect(daysOf(["03/04/2026", "13/04/2026"])).toEqual(["2026-04-03", "2026-04-13"]);
  });

  it("asks when every date fits both orders, showing what each would mean", () => {
    const cells = ["03/04/2026", "03/04/2026", "05/04/2026", "06/04/2026", "07/04/2026"];
    const open = dates(cells);
    expect(open.rows).toBeUndefined();
    expect(open.questions).toEqual({
      dateOrder: [
        { raw: "03/04/2026", readings: { "day-first": "2026-04-03", "month-first": "2026-03-04" } },
        { raw: "05/04/2026", readings: { "day-first": "2026-04-05", "month-first": "2026-05-04" } },
        { raw: "06/04/2026", readings: { "day-first": "2026-04-06", "month-first": "2026-06-04" } },
      ],
    });
    // The question stays, so that the answer can be changed.
    expect(dates(cells, { dateOrder: "month-first" }).questions).toEqual(open.questions);
    expect(daysOf(cells, { dateOrder: "month-first" })[0]).toBe("2026-03-04");
    expect(daysOf(cells, { dateOrder: "day-first" })[0]).toBe("2026-04-03");
  });

  it("does not ask when both orders name the same day, and ignores an answer the file contradicts", () => {
    expect(daysOf(["04/04/2026"])).toEqual(["2026-04-04"]);
    expect(daysOf(["25/04/2026"], { dateOrder: "month-first" })).toEqual(["2026-04-25"]);
  });

  it("refuses a column that holds both orders", () => {
    expect(problemOf(() => dates(["13/04/2026", "04/13/2026"]))).toBe("mixed-dates");
  });

  it("leaves out and counts impossible or implausible dates instead of moving them", () => {
    const read = dates([
      "31/02/2026",
      "28/02/2026",
      "2026-02-30",
      "1/1/2999",
      "1969-12-31",
      "soon",
    ]);
    expect(read.rows?.map(({ date }) => date)).toEqual(["2026-02-28"]);
    expect(read.skipped).toBe(5);
    expect(dates(["32/13/2026", "2026-01-02"]).skipped).toBe(1);
  });

  it("reads named months, other separators, short years and times", () => {
    for (const [cell, day] of [
      ["04 Mar 2026", "2026-03-04"],
      ["4-Mar-26", "2026-03-04"],
      ["Wed, 4 March 2026", "2026-03-04"],
      ["4th March 2026", "2026-03-04"],
      ["Mar 4, 2026", "2026-03-04"],
      ["4. März 2026", "2026-03-04"],
      ["4 févr. 2026", "2026-02-04"],
      ["4 de enero de 2026", "2026-01-04"],
      ["13.03.26", "2026-03-13"],
      ["13-03-2026", "2026-03-13"],
      ["20260304", "2026-03-04"],
      ["2026/03/04", "2026-03-04"],
      ["2026-03-04T23:59:59+05:30", "2026-03-04"],
      ["2026-07-01 00:10:00", "2026-07-01"],
      ["13/03/2026 9:05 pm", "2026-03-13"],
    ] as const)
      expect(daysOf([cell]), cell).toEqual([day]);
    expect(dates(["4 Smarch 2026", "Smarch 4 2026"]).skipped).toBe(2);
  });
});

describe("amounts in a bank CSV", () => {
  it("reads a decimal comma as pence, decided from the whole column", () => {
    expect(valuesOf(["-12,50", "1.234,56", "1.234"])).toEqual(["-12.50", "1234.56", "1234"]);
    expect(valuesOf(["-12.50", "1,234.56", "1,234", "12"])).toEqual([
      "-12.50",
      "1234.56",
      "1234",
      "12",
    ]);
    expect(valuesOf(["1.234.567", "2.000"])).toEqual(["1234567", "2000"]);
    expect(valuesOf(["1 234,50", "1\u00a0234,50", "1'234,50"])).toEqual([
      "1234.50",
      "1234.50",
      "1234.50",
    ]);
  });

  it("asks when no amount shows which mark is the decimal", () => {
    expect(amounts(["1.234", "1.234", "5"]).questions).toEqual({
      decimal: [{ raw: "1.234", readings: { ".": "1.234", ",": "1234" } }],
    });
    expect(valuesOf(["1.234"], { decimal: "," })).toEqual(["1234"]);
    expect(valuesOf(["1,234"], { decimal: "." })).toEqual(["1234"]);
  });

  it("refuses a column that uses both marks for the decimal", () => {
    expect(problemOf(() => amounts(["12,50", "12.50"]))).toBe("mixed-amounts");
  });

  it("honours DR and CR, brackets, trailing signs, symbols and codes", () => {
    for (const [cell, amount] of [
      ["12.50 DR", "-12.50"],
      ["12.50D", "-12.50"],
      ["(12.50)", "-12.50"],
      ["(£12.50)", "-12.50"],
      ["12.50-", "-12.50"],
      ["\u221212.50", "-12.50"],
      ["-£12.50", "-12.50"],
      ["£-12.50", "-12.50"],
      ["GBP 12.50", "12.50"],
      ["12.50 €", "12.50"],
      ["+12.50", "12.50"],
      ["012.50", "12.50"],
      ["-0.00", "0.00"],
    ] as const)
      expect(valuesOf([cell]), cell).toEqual([amount]);
    // A card statement marks only what came back.
    expect(valuesOf(["12.50", "100.00 CR"])).toEqual(["-12.50", "100.00"]);
    expect(valuesOf(["12.50 DR", "100.00 CR", "3.00"])).toEqual(["-12.50", "100.00", "3.00"]);
  });

  it("leaves out and counts an amount it cannot read", () => {
    const read = amounts(["12.5x", "", "1,23.45", "9".repeat(65), "7.00"]);
    expect(read.rows).toHaveLength(1);
    expect(read.skipped).toBe(4);
  });

  it("turns every sign around when asked", () => {
    expect(valuesOf(["-12.50", "100.00", "0.00"], { flip: true })).toEqual([
      "12.50",
      "-100.00",
      "0.00",
    ]);
  });

  it("uses separate columns for money out and in, and never one for the other", () => {
    const { rows, skipped } = read(
      [
        "Posting Date,Memo,Debit,Credit",
        "2026-01-02,Tea,3.20,",
        "2026-01-03,Pay,,100.00",
        "2026-01-04,Refund,0.00,5.00",
        "2026-01-05,Out,-4.00,0.00",
        "2026-01-06,Zero,0.00,",
        "2026-01-07,Both,1.00,2.00",
        "2026-01-08,Broken,x,2.00",
        "2026-01-09,Broken,2.00,x",
        "2026-01-10,Nothing,,",
      ].join("\n"),
    );
    expect(rows.map(({ description, amount }) => [description, amount])).toEqual([
      ["Tea", "-3.20"],
      ["Pay", "100.00"],
      ["Refund", "5.00"],
      ["Out", "-4.00"],
      ["Zero", "0.00"],
    ]);
    expect(skipped).toBe(4);
  });

  it("reads a debit or credit column beside the amount, and ignores a type that is neither", () => {
    expect(
      read("Date,Type,Amount\n2026-01-02,Debit,3.20\n2026-01-03,CR,100").rows.map(
        ({ amount }) => amount,
      ),
    ).toEqual(["-3.20", "100"]);
    expect(
      read("Date,Type,Amount\n2026-01-02,Card payment,-3.20\n2026-01-03,Debit,-4").rows.map(
        ({ amount }) => amount,
      ),
    ).toEqual(["-3.20", "-4"]);
    expect(read("Date,Type,Amount\n2026-01-02,Debit,3.20\n2026-01-03,,4").skipped).toBe(1);
  });
});

describe("the columns of a bank CSV", () => {
  it("keeps the currency each row names", () => {
    const { rows, skipped } = read(
      "Date,Description,Amount,Currency\n2026-01-02,Tea,-3.20,EUR\n2026-01-03,Pay,5,gbp\n2026-01-04,Odd,5,",
    );
    expect(rows.map(({ currency }) => currency)).toEqual(["EUR", "GBP"]);
    // The other rows say; guessing this one would mix currencies.
    expect(skipped).toBe(1);
    expect(read("Date,Amount,Currency\n2026-01-02,1,points").rows[0]).not.toHaveProperty(
      "currency",
    );
  });

  it("takes the currency from the heading or the amounts when there is no column", () => {
    const currencyOf = (text: string) => read(text).rows[0]?.currency;
    expect(currencyOf("Date,Amount (GBP)\n2026-01-02,1.00")).toBe("GBP");
    expect(currencyOf("Date,Paid out (£),Paid in (£)\n2026-01-02,1.00,")).toBe("GBP");
    expect(currencyOf("Date,Amount EUR\n2026-01-02,1.00")).toBe("EUR");
    expect(currencyOf("Date,Amount\n2026-01-02,€1.00")).toBe("EUR");
    expect(currencyOf("Date,Paid in\n2026-01-02,SEK 1.00")).toBe("SEK");
    expect(currencyOf("Date,Amount\n2026-01-02,$1.00")).toBeUndefined();
  });

  it("finds the table below a preamble, with other separators and languages", () => {
    const german = read(
      [
        "Kontonummer;DE00 0000",
        "Zeitraum;01.03.2026 bis 31.03.2026",
        "",
        "Buchungstag;Wertstellung;Verwendungszweck;Betrag;Währung",
        '31.03.2026;31.03.2026;"Miete; März";-1.050,00;EUR',
      ].join("\r\n"),
    );
    expect(german.rows).toEqual([
      { date: "2026-03-31", description: "Miete; März", amount: "-1050.00", currency: "EUR" },
    ]);
    expect(read("Date\tDetails\tAmount\n2026-01-02\tTea\t-1.00").rows).toHaveLength(1);
    expect(read("Fecha|Concepto|Importe\n13/01/2026|Té|-1,00").rows[0]?.amount).toBe("-1.00");
    expect(read("Datum;Naam;Bedrag;Af Bij\n20260113;Thee;1,00;Af").rows[0]?.amount).toBe("-1.00");
  });

  it("keeps the bank's ids, and names the account only when there are several", () => {
    const one = read(
      "Date,Amount,Transaction ID,Account Number\n2026-01-02,1,abc,111\n2026-01-03,1,,111",
    );
    expect(one.rows).toEqual([
      { date: "2026-01-02", description: "Transaction", amount: "1", reference: "abc" },
      { date: "2026-01-03", description: "Transaction", amount: "1" },
    ]);
    expect(
      read(
        "Date,Amount,Account Number\n2026-01-02,1,111\n2026-01-03,1,222\n2026-01-04,1,",
      ).rows.map(({ account }) => account),
    ).toEqual(["111", "222", undefined]);
  });

  it("falls back to another text column when the first is empty", () => {
    expect(
      read(
        "Date,Description,Reference,Amount\n2026-01-02,,Rent  for May,1\n2026-01-03,,,1",
      ).rows.map(({ description }) => description),
    ).toEqual(["Rent for May", "Transaction"]);
  });

  it("refuses a file without a date and an amount column", () => {
    expect(problemOf(() => read("Date,Weather\n2026-01-02,Rain"))).toBe("no-columns");
    expect(problemOf(() => read(""))).toBe("no-columns");
    expect(isPlainCsv("Date,Weather\n")).toBe(false);
    expect(isPlainCsv("Date;Betrag\n")).toBe(true);
  });
});

describe("whose account a column names", () => {
  const accounts = (text: string) => read(text).rows.map(({ account }) => account);
  it.each([
    [
      "DKB",
      "Buchungstag;Wertstellung;Buchungstext;Auftraggeber / Begünstigter;Verwendungszweck;Kontonummer;BLZ;Betrag (EUR)\n13.01.2026;13.01.2026;Lastschrift;Stadtwerke;Strom;DE001;100;-1,00\n14.01.2026;14.01.2026;Lastschrift;Vermieter;Miete;DE002;200;-2,00\n",
      ["Stadtwerke", "Vermieter"],
    ],
    [
      "Sparkasse",
      "Auftragskonto;Buchungstag;Valutadatum;Buchungstext;Verwendungszweck;Beguenstigter/Zahlungspflichtiger;Kontonummer;BLZ;Betrag;Waehrung;Info\nDE9;13.01.26;13.01.26;FOLGELASTSCHRIFT;Strom;Stadtwerke;DE001;100;-1,00;EUR;x\nDE9;14.01.26;14.01.26;FOLGELASTSCHRIFT;Miete;Vermieter;DE002;200;-2,00;EUR;x\n",
      ["Stadtwerke", "Vermieter"],
    ],
    [
      "N26",
      "Date,Payee,Account number,Transaction type,Amount (EUR)\n2026-01-13,Power,DE001,Transfer,-1.00\n2026-01-14,Rent,DE002,Transfer,-2.00\n",
      ["Power", "Rent"],
    ],
    [
      "a list of IBANs",
      "Date,Partner Name,Reference,IBAN,Amount\n2026-01-13,Power,A,DE001,-1.00\n2026-01-14,Rent,B,DE002,-2.00\n",
      ["Power", "Rent"],
    ],
  ])("is not the payee's: %s is one account", (_name, text, descriptions) => {
    // Every payee used to become an account of its own.
    expect(accounts(text)).toEqual([undefined, undefined]);
    expect(read(text).rows.map(({ description }) => description)).toEqual(descriptions);
  });
  it.each([
    "Auftragskonto;Buchungstag;Kontonummer;Betrag",
    "IBAN Auftragskonto;Buchungstag;Kontonummer;Betrag",
    "Account number;Date;IBAN;Amount",
  ])("is the person's own when the heading says so: %s", (header) => {
    expect(accounts(`${header}\nA;13.01.2026;X;1,00\nB;13.01.2026;X;1,00\n`)).toEqual(["A", "B"]);
  });
  it("is the person's own beside a column for the other side's", () => {
    const text =
      "Datum,Naam / Omschrijving,Rekening,Tegenrekening,Af Bij,Bedrag (EUR)\n20260113,Thee,A,X,Af,1.00\n20260114,Loon,B,Y,Bij,2.00\n";
    expect(accounts(text)).toEqual(["A", "B"]);
    expect(read(text).rows.map(({ description }) => description)).toEqual(["Thee", "Loon"]);
  });
  it("reads the currency under either German spelling", () => {
    for (const name of ["Währung", "Waehrung"])
      expect(read(`Buchungstag;Betrag;${name}\n13.01.2026;1,00;CHF\n`).rows[0]?.currency).toBe(
        "CHF",
      );
  });
});

describe("a CSV made to be slow", () => {
  /** Far above what it takes, far below the minutes it used to take. */
  const quick = (run: () => unknown) => {
    const from = performance.now();
    run();
    expect(performance.now() - from).toBeLessThan(2_000);
  };
  it("is read in time that grows with its size only", () => {
    const spaces = " ".repeat(60_000);
    quick(() => isPlainCsv(`Date,a${spaces}b\n`));
    quick(() => isPlainCsv(`Date,${"a ".repeat(30_000)}!\n`));
    quick(() => isPlainCsv(`Date,${"a".repeat(60_000)}!\n`));
    quick(() => expect(dates([`13/01/2026${spaces}x`]).skipped).toBe(1));
    quick(() => expect(dates(["T, ".repeat(20_000)]).skipped).toBe(1));
    quick(() => expect(amounts([`1${spaces}2x`]).skipped).toBe(1));
    expect(isPlainCsv(`Date,  Amount${spaces}(GBP) \n`)).toBe(true);
  });
});

describe("known bank layouts", () => {
  it("are told apart from every other CSV, near misses included", () => {
    for (const text of [REVOLUT, MONZO, STARLING]) expect(isKnownBankCsv(text)).toBe(true);
    expect(isKnownBankCsv("Type,Product,Started Date,Completed Date,Amount\n")).toBe(true);
    expect(isKnownBankCsv("Date,Description,Amount\n")).toBe(false);
    expect(isKnownBankCsv("")).toBe(false);
  });

  it("keep the bank's own day, whatever the time zone makes of it", () => {
    const text = [
      "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance",
      "CARD_PAYMENT,Current,2026-07-01 00:05:00,2026-07-01 00:10:00,Taxi,-9.00,0.00,GBP,COMPLETED,1.00",
    ].join("\n");
    const [row] = parseBankCsv(text);
    expect(row?.postingTime).toBe("2026-06-30T23:10:00.000Z");
    expect(row?.day).toBe("2026-07-01");
    expect(parseBankCsv(MONZO)[0]?.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("which way money went", () => {
  const ways = (text: string) => {
    const { rows, doubt, bySign } = readPlainCsv(text);
    return { amounts: (rows ?? []).map(({ amount }) => amount), doubt, bySign };
  };
  const file = (amount: string, column: string, ...rows: readonly string[]) =>
    [`Date,Description,${amount},${column}`, ...rows.map((row) => `2026-07-13,Shop,${row}`)].join(
      "\n",
    );

  it.each([
    ["Direction", "Debit", "Credit"],
    ["Direction", "D", "C"],
    ["", "S", "H"],
    ["Richting", "Af", "Bij"],
  ])("is told by a column called “%s” with %s and %s", (name, out, into) => {
    // Every amount used to come in as money received.
    expect(ways(file("Amount (GBP)", name, `5.00,${out}`, `100.00,${into}`))).toEqual({
      amounts: ["-5.00", "100.00"],
      doubt: undefined,
      bySign: false,
    });
  });
  it.each([
    ["Direct Debit", "Direct Credit"],
    ["Paid out", "Paid in"],
    ["Purchase", "Payment received"],
  ])("is taken from %s and %s, with a word of doubt", (out, into) => {
    expect(ways(file("Amount (GBP)", "Kind", `5.00,${out}`, `100.00,${into}`))).toEqual({
      amounts: ["-5.00", "100.00"],
      doubt: "Kind",
      bySign: false,
    });
  });
  it("is in doubt when one word is on every row, or one letter", () => {
    expect(ways(file("Amount (GBP)", "Card", "5.00,Debit", "6.00,Debit"))).toMatchObject({
      amounts: ["-5.00", "-6.00"],
      doubt: "Card",
    });
    expect(ways(file("Amount (GBP)", "Way", "5.00,D"))).toMatchObject({
      amounts: ["5.00"],
      doubt: "Way",
    });
  });
  it("is in doubt when letters stand under a name that says nothing about it", () => {
    expect(ways(file("Amount (GBP)", "Class", "5.00,S", "100.00,H"))).toMatchObject({
      amounts: ["-5.00", "100.00"],
      doubt: "Class",
    });
  });
  it("is in doubt when a purchase has no minus and a payment has one", () => {
    expect(ways(file("Amount (GBP)", "Type", "5.00,Purchase", "-100.00,Payment"))).toMatchObject({
      amounts: ["5.00", "-100.00"],
      doubt: "Type",
    });
  });
  it("passes over long texts and rows that end early", () => {
    const long = "credit ".repeat(30);
    expect(ways(file("Amount (GBP)", "Kind", `5.00,${long}`, "6.00"))).toMatchObject({
      amounts: ["5.00", "6.00"],
      doubt: undefined,
    });
    expect(ways(file("Amount", "Type", "-5.00", "6.00,Debit")).doubt).toBe("Type");
    expect(ways(file("Amount (GBP)", "Kind", "-5.00", "6.00,Purchase")).doubt).toBe("Kind");
  });
  it("is in doubt when only some rows say", () => {
    expect(ways(file("Amount (GBP)", "Kind", "5.00,Debit", "6.00,Fee"))).toMatchObject({
      amounts: ["5.00", "6.00"],
      doubt: "Kind",
    });
  });
  it("is left to the signs, with a word of doubt when words of both kinds go against them", () => {
    const signs = (...rows: readonly string[]) => ways(file("Amount (GBP)", "Kind", ...rows));
    expect(signs("-5.00,Debit", "100.00,Credit")).toMatchObject({
      amounts: ["-5.00", "100.00"],
      doubt: undefined,
      bySign: true,
    });
    expect(signs("5.00,Debit", "-100.00,Credit")).toMatchObject({
      amounts: ["5.00", "-100.00"],
      doubt: "Kind",
    });
    // One word is the kind of the card.
    expect(signs("-5.00,Debit", "100.00,Debit").doubt).toBeUndefined();
  });
  it("is in doubt when a column of directions goes against the signs", () => {
    const named = (...rows: readonly string[]) => ways(file("Amount", "Type", ...rows)).doubt;
    expect(named("-5.00,Debit", "100.00,Credit", "0.00,Debit")).toBeUndefined();
    expect(named("5.00,Debit", "-100.00,Credit")).toBe("Type");
    expect(named("+5.00,Debit", "+100.00,Credit")).toBeUndefined();
  });
  it("is in doubt when a debit or a credit column has a minus here and there", () => {
    const columns = (...rows: readonly string[]) => ways(file("Debit", "Credit", ...rows)).doubt;
    expect(columns("5.00,", "-3.00,")).toBe("Debit");
    expect(columns("5.00,", ",-100.00")).toBe("Credit");
    expect(columns("-5.00,", "-3.00,", ",100.00")).toBeUndefined();
  });
  it("only looks at the signs when nothing else says", () => {
    expect(ways("Date,Description,Amount\n2026-07-13,Shop,5.00")).toEqual({
      amounts: ["5.00"],
      doubt: undefined,
      bySign: true,
    });
    expect(
      ways(file("Amount (GBP)", "Note", `5.00,${"debit ".repeat(100)}`)).doubt,
    ).toBeUndefined();
  });
});
describe("direction evidence for later months", () => {
  it.each(["Debit", "Credit", "D"])("keeps both signs when Type always says %s", (word) => {
    const file = `Date,Description,Amount (GBP),Type\n2026-01-03,Shop,-5,${word}\n2026-01-04,Pay,8,${word}`;
    const parsed = readPlainCsv(file);
    expect(parsed.rows?.map(({ amount }) => amount)).toEqual(["-5", "8"]);
    expect(parsed).toMatchObject({ bySign: true, words: "Type", paid: false });
  });
  it("can go by a previously confirmed direction column or by the signs", () => {
    const file = "Date,Description,Amount (GBP),Type\n2026-01-03,Bank,-40,Credit";
    expect(readPlainCsv(file)).toMatchObject({
      bySign: true,
      doubt: "Type",
      pairs: ["-in"],
      rows: [{ amount: "-40" }],
    });
    expect(read(file, { by: "words" }).rows[0]?.amount).toBe("40");
    const purchase = file.replace("Credit", "Purchase").replace("-40", "40");
    expect(read(purchase, { by: "signs" }).rows[0]?.amount).toBe("40");
    expect(read(purchase).rows[0]?.amount).toBe("-40");
  });
  it.each([
    "Payment",
    "Payment thank you",
    "Autopay",
    "Paiement reçu",
    "ACH DEPOSIT",
    "Payment - Thank you",
    "Refund",
  ])("recognises a possible credit in %s", (label) => {
    expect(readPlainCsv(`Date,Description,Amount\n2026-04-15,${label},-12`).paid).toBe(true);
  });
  it.each([
    "Card payment",
    "Bill payment",
    "Refundable deposit",
  ])("keeps ordinary spending on %s", (label) => {
    expect(readPlainCsv(`Date,Description,Amount\n2026-04-15,${label},-12`).paid).toBe(false);
  });
});
it("does not take a property of Object for a direction code", () => {
  const file =
    "Date,Description,Amount (GBP),Type\n2026-01-03,Shop,-5,constructor\n2026-01-04,Pay,12,Credit";
  expect(readPlainCsv(file).rows?.map(({ amount }) => amount)).toEqual(["-5", "12"]);
});
