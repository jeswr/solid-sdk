// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { Transaction } from "@jeswr/solid-money";
import { describe, expect, it } from "vitest";
import { directionHint, readBankFile } from "../src/apps/money/lib/data/bank-file";
import type { MoneyClient } from "../src/apps/money/lib/data/container";
import { detectFormat, directionMapping, statementId } from "../src/apps/money/lib/data/import";
import { type CsvOptions, importCsv, importOfx } from "../src/apps/money/lib/import";
import { must } from "./money/helpers";

// A first file can make signs and words look interchangeable. For every prefix of every
// four-month history, use the choices that actually put the previous previews right.
const MONTHS = { mixed: [-5, -17, 100], spending: [-5, -17], income: [100] };
interface Layout {
  name: string;
  header: string;
  row: (date: string, amount: number) => string;
  mixed?: number[];
}
function layouts(): Layout[] {
  const formats: Layout[] = [];
  for (const amount of ["Amount", "Amount (GBP)", "How much?"]) {
    for (const column of ["Type", "Kind", "Direction"]) {
      for (const [sign, out, into, payment = "Salary"] of [
        ["unsigned", "Debit", "Credit"],
        ["unsigned", "D", "C"],
        ["unsigned", "Direct Debit", "Direct Credit"],
        ["signed", "Debit", "Credit"],
        ["signed", "D", "C"],
        ["signed", "Debit", "Debit"],
        ["signed", "Credit", "Credit"],
        ["signed", "D", "D"],
        ["signed", "C", "C"],
        ["signed", "Credit Card", "Credit Card"],
        ["signed", "Debit Card", "Debit Card"],
        ["signed", "Payment", "Deposit"],
        ["signed", "Purchase", "Payment", "Payment Thank You-Mobile"],
        ["signed", "Sale", "Payment", "Payment Thank You-Mobile"],
        ["card", "Purchase", "Payment", "ACH DEPOSIT INTERNET TRANSFER"],
        ["card", "Purchase", "Payment", "Payment"],
        ["card", "Debit", "Credit", "Autopay"],
        ["card", "D", "C", "Autopay"],
        ["card", "Debit", "Debit", "Payment received"],
        ["card", "Credit", "Credit", "PAYMENT RECEIVED - THANK YOU"],
        ["card", "Sale", "Payment", "Payment Thank You-Mobile"],
        ["card", "Purchase", "Refund", "Shop refund"],
        ["card", "Purchase", "Payment", "Payment received"],
      ] as const) {
        formats.push({
          name: `${amount}, ${column}, ${sign} ${out}/${into} (${payment})`,
          header: `Date,Description,${amount},${column}`,
          row(date, value) {
            const raw = sign === "card" ? -value : sign === "signed" ? value : Math.abs(value);
            return `${date},${value < 0 ? "Shop" : payment},${raw}.00,${value < 0 ? out : into}`;
          },
        });
      }
      for (const [out, into] of [
        ["Debit", "Credit"],
        ["DR", "CR"],
        ["D", "C"],
      ]) {
        formats.push({
          name: `${amount}, ${column}, explicit plus on every ${out}/${into}`,
          header: `Date,Description,${amount},${column}`,
          row: (day, value) =>
            `${day},${value < 0 ? "Shop" : "Salary"},+${Math.abs(value)}.00,${value < 0 ? out : into}`,
        });
      }
      formats.push({
        name: `${amount}, ${column}, more card payments than purchases`,
        header: `Date,Description,${amount},${column}`,
        mixed: [100, -5, 17],
        row: (day, value) =>
          `${day},${value < 0 ? "Rail" : "Transfer"},${-value}.00,${value < 0 ? "Purchase" : "Payment"}`,
      });
    }
    for (const payment of [
      "Payment",
      "PAYMENT RECEIVED - THANK YOU",
      "Payment by direct debit",
      "Payment via Internet",
      "American Express payment",
      "Salary",
    ]) {
      formats.push({
        name: `${amount}, no words (${payment})`,
        header: `Date,Description,${amount}`,
        row: (day, value) =>
          `${day},${value < 0 ? "Shop" : payment},${payment === "Salary" ? value : -value}.00`,
      });
    }
  }
  return formats;
}

const banks: Layout[] = [
  {
    name: "Revolut",
    header:
      "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance",
    row: (date, value) =>
      `TRANSFER,Current,${date} 09:00:00,${date} 09:00:00,Shop,${value},0,GBP,COMPLETED,20`,
  },
  {
    name: "Starling",
    header: "Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP),Spending Category,Notes",
    row: (date, value) => `${british(date)},Shop,,CARD_PAYMENT,${value},20,Shopping,`,
  },
  {
    name: "Monzo",
    header: "Transaction ID,Date,Time,Type,Name,Amount,Currency",
    row: (date, value) => `tx-${date},${british(date)},10:00:00,Transfer,Shop,${value},GBP`,
  },
  {
    name: "HSBC",
    header: "",
    row: (date, value) => `${british(date)},Shop,${value}`,
  },
  {
    name: "Separate amounts",
    header: "Date,Description,Debit,Credit",
    row: (date, value) => `${date},Shop,${value < 0 ? -value : ""},${value > 0 ? value : ""}`,
  },
  {
    name: "Umsatz S/H",
    header: "Datum,Verwendungszweck,Umsatz,",
    row: (date, value) => `${date},Laden,${Math.abs(value)},${value < 0 ? "S" : "H"}`,
  },
  {
    name: "Af Bij",
    header: "Datum,Naam,Bedrag,Af Bij",
    row: (date, value) => `${date},Winkel,${Math.abs(value)},${value < 0 ? "Af" : "Bij"}`,
  },
];
const british = (day: string) => day.split("-").reverse().join("/");
const root = "https://money.example/";
const account = `${root}money/accounts/main.ttl#it`;

// Only the plan and original are read by the next preview. Keep one copy per prefix.
// money-bank-file.test.ts also exercises real commits, duplicate checks and recovery.
describe("no wrong sign without a question and a way to correct it", () => {
  it.each([...layouts(), ...banks])("$name", async ({ header, row, mixed = MONTHS.mixed }) => {
    const documents = new Map<string, string>();
    const client: MoneyClient = {
      storageUrl: root,
      webId: `${root}profile#me`,
      mode: "demo",
      async fetch(input) {
        const body = documents.get(String(input));
        return new Response(body, { status: body ? 200 : 404 });
      },
    };

    async function visit(earlier: Transaction[], history: string[]) {
      const month = earlier.length + 1;
      for (const [kind, amounts] of Object.entries({ ...MONTHS, mixed })) {
        const sequence = [...history, kind];
        const label = sequence.join(" → ");
        const lines = amounts.map((value, i) => row(`2026-0${month}-${15 + i}`, value));
        const text = `${[header, ...lines].filter(Boolean).join("\n")}\n`;
        const file = await readBankFile(
          client,
          new File([text], "month.csv"),
          text,
          account,
          earlier,
        );
        const original = file.kind === "bank" ? must(file.statement.parts[0]).text : text;
        let options = file.kind === "bank" ? file.options : file.mapping.options;
        // Pick the unfamiliar heading in the first file only. Every later file has
        // to recover the choice from the same statement plan that the app saves.
        if (month === 1 && file.kind === "columns" && header.includes("How much?")) {
          expect(file.sure).toBe(false);
          options = directionMapping(file.mapping.rows, {
            ...options,
            columns: { ...options.columns, amount: 2 },
          }).options;
        }
        const preview = (choice: CsvOptions) => importCsv(original, choice);
        const rows = preview(options);
        const check = file.kind === "bank" ? file.unclear : file.mapping.unclear;
        const asked =
          check !== undefined ||
          (file.kind === "columns" && !file.sure) ||
          directionHint(rows, file, options) !== undefined;
        const expected = amounts.map(String);
        let accepted = options;
        if (asked && rows.some((item, index) => item.amount !== expected[index])) {
          const { flip, ...rest } = options;
          accepted = flip ? rest : { ...rest, flip: true };
        }
        const result = preview(accepted);
        expect(
          result.map((item) => item.amount),
          `${label} (${asked ? "after checking" : "silent"})`,
        ).toEqual(expected);
        if (month === 4) continue;
        const key = `${root}money/statements/${statementId(original)}`;
        documents.set(`${key}.csv`, original);
        documents.set(
          `${key}.import.json`,
          JSON.stringify({
            format: "csv",
            account,
            currency: "GBP",
            options: accepted,
            status: "completed",
          }),
        );
        const first = must(result[0]);
        const transaction = {
          account,
          id: `${key}#one`,
          derivedFrom: `${key}.csv`,
          postingTime: first.date,
          currency: "GBP",
          amount: first.amount,
          description: first.description,
        };
        await visit([...earlier, transaction], sequence);
      }
    }
    await visit([], []);
  });
});
// These formats use the amount in each transaction directly and never inherit a CSV choice.
it.each([
  "ofx",
  "qfx",
])("keeps signed amounts across every monthly sequence of %s files", (extension) => {
  const visit = (earlier: string[], expected: string[]) => {
    const month = earlier.length + 1;
    for (const amounts of Object.values(MONTHS)) {
      const entries = amounts.map((value, index) => {
        const date = `20260${month}${15 + index}`;
        return `<STMTTRN><FITID>${date}</FITID><DTPOSTED>${date}</DTPOSTED><TRNAMT>${value}.00</TRNAMT><NAME>${value < 0 ? "Shop" : "Payment"}</NAME></STMTTRN>`;
      });
      const text = `<OFX>${entries.join("")}</OFX>`;
      expect(detectFormat(`month.${extension}`, text)).toBe("ofx");
      const result = [
        ...earlier,
        importOfx(text)
          .map((row) => row.amount)
          .join(","),
      ];
      const next = [...expected, amounts.map(String).join(",")];
      expect(result).toEqual(next);
      if (month < 4) visit(result, next);
    }
  };
  visit([], []);
});
