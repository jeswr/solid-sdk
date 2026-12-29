// AUTHORED-BY Claude Fable 5.2
import { expect, it } from "vitest";
import { MoneyDocument, parseMoney, putTransaction, serialiseMoney, V } from "../src/index.js";
import { base, row } from "./money-model-fixtures.js";

const second = { ...row, id: `${base}#two`, amount: "3.00", description: "Refund" };

/** A month document holding two complete records plus the given foreign Turtle. */
async function monthWith(foreign: string): Promise<MoneyDocument> {
  const document = new MoneyDocument();
  putTransaction(document, row);
  putTransaction(document, second);
  const extra = await parseMoney(foreign, base);
  for (const quad of extra.dataset) document.dataset.add(quad);
  return parseMoney(await serialiseMoney(document), base);
}

const amount = `<${V.amountNode}> [ <${V.amount}> "1.00"; <${V.currency}> "GBP" ]`;
const account = `<${V.account}> <${row.account}>`;
const posted = `<${V.postingTime}> "2026-10-24"`;

it.each([
  [
    "no required field",
    `<#x> a <${V.transactionClass}>; <${V.description}> "Kept" .`,
    "Incomplete money RDF record",
  ],
  [
    "no amount",
    `<#x> a <${V.transactionClass}>; ${account}; ${posted} .`,
    "Incomplete money RDF record",
  ],
  [
    "no posting time",
    `<#x> a <${V.transactionClass}>; ${account}; ${amount} .`,
    "Incomplete money RDF record",
  ],
  [
    "an invalid amount",
    `<#x> a <${V.transactionClass}>; ${account}; ${posted}; <${V.amountNode}> [ <${V.amount}> "abc"; <${V.currency}> "GBP" ] .`,
    "Invalid money amount",
  ],
  [
    "an invalid currency",
    `<#x> a <${V.transactionClass}>; ${account}; ${posted}; <${V.amountNode}> [ <${V.amount}> "1.00"; <${V.currency}> "pounds" ] .`,
    "Explicit currency is required",
  ],
  [
    "an invalid posting time",
    `<#x> a <${V.transactionClass}>; ${account}; ${amount}; <${V.postingTime}> "yesterday" .`,
    "Invalid money timestamp",
  ],
  [
    "an unsafe account",
    `<#x> a <${V.transactionClass}>; <${V.account}> <javascript:alert(1)>; ${posted}; ${amount} .`,
    "Invalid money resource IRI",
  ],
  [
    "a standalone transfer with no fields",
    `<#x> a <${V.transferClass}> .`,
    "Incomplete money RDF record",
  ],
])("lists the valid transactions beside a subject with %s", async (_name, foreign, reason) => {
  const document = await monthWith(foreign);
  // The strict read still refuses the whole document, with the first failure.
  expect(() => document.transactions()).toThrow(reason);
  const listing = document.listTransactions();
  expect(listing.items).toEqual([row, second]);
  expect(listing.skipped).toEqual([{ id: `${base}#x`, reason }]);
});

it("reports every skipped subject, including a blank node, and matches the strict read of a clean document", async () => {
  const clean = new MoneyDocument();
  putTransaction(clean, row);
  expect(clean.listTransactions()).toEqual({ items: [row], skipped: [] });
  expect(clean.listTransactions().items).toEqual(clean.transactions());
  const document = await monthWith(
    `<#x> a <${V.transactionClass}> . <#y> a <${V.transactionClass}>; ${account}; ${posted} . [] a <${V.transactionClass}>; <${V.description}> "Blank" .`,
  );
  const { items, skipped } = document.listTransactions();
  expect(items).toEqual([row, second]);
  expect(skipped.map((entry) => entry.id).slice(0, 2)).toEqual([`${base}#x`, `${base}#y`]);
  expect(skipped).toHaveLength(3);
  expect(skipped.every((entry) => entry.reason === "Incomplete money RDF record")).toBe(true);
});

it("keeps a skipped subject through a save of another record, and keeps strict reads strict", async () => {
  const document = await monthWith(
    `<#x> a <${V.transactionClass}>; <${V.description}> "Kept"; <https://other.example/p> "foreign" .`,
  );
  putTransaction(document, { ...second, amount: "4.00" });
  const saved = await parseMoney(await serialiseMoney(document), base);
  expect(saved.listTransactions().skipped).toEqual([
    { id: `${base}#x`, reason: "Incomplete money RDF record" },
  ]);
  expect(await serialiseMoney(saved)).toContain("foreign");
  const node = saved.node(`${base}#x`);
  expect(node.description).toBe("Kept");
  // Single-subject and whole-document strict reads of the incomplete record still throw.
  expect(() => saved.money(node)).toThrow("Incomplete money RDF record");
  expect(() => saved.transactions()).toThrow("Incomplete money RDF record");
  // Completing the subject makes it list again.
  putTransaction(saved, { ...row, id: `${base}#x` });
  expect(saved.listTransactions().skipped).toEqual([]);
  expect(saved.transactions()).toHaveLength(3);
});
