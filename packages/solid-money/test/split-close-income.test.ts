// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import * as money from "../src/index.js";
import {
  closeAccount,
  MoneyDocument,
  parseMoney,
  putAccount,
  putCategories,
  putTransaction,
  refileParts,
  reopenAccount,
  serialiseMoney,
  type Transaction,
  V,
} from "../src/index.js";
import { account, base, categories, row } from "./money-model-fixtures.js";

const url = `${base}transactions/2026-10.ttl`;
const food = categories[0].id;
const home = `${base}categories.ttl#home`;
const shop: Transaction = {
  ...row,
  amount: "-55.00",
  parts: [
    { amount: "-40.00", category: food },
    { amount: "-15.00", category: home },
  ],
};
const stored = async (value: Transaction) => {
  const document = new MoneyDocument();
  putTransaction(document, value);
  return parseMoney(await serialiseMoney(document), url);
};
/** One payment of 55 written by hand, with these parts and any other statements. */
const written = (parts: string, more = "") =>
  parseMoney(
    `@prefix fin: <https://jeswr.org/ns/sectors/finance#> . @prefix pm: <https://jeswr.org/ns/pod-money#> .
     @prefix schema: <https://schema.org/> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
     <${row.id}> a fin:Transaction; pm:account <${account}>; fin:postingTime "2026-10-24"^^xsd:date;
       schema:description "Market"; fin:hasMonetaryAmount [ a fin:MonetaryAmount; schema:value "-55"; schema:currency "GBP" ]
       ${parts ? `; schema:hasPart ${parts}` : ""} ${more ? `; ${more}` : ""} .`,
    url,
  );
const part = (amount: string, more = "", currency = "GBP") =>
  `[ a fin:MonetaryAmount; schema:value "${amount}"; schema:currency "${currency}"${more ? `; ${more}` : ""} ]`;

describe("a payment for several things", () => {
  it("stays one transaction with its full amount, with the parts beside it", async () => {
    const document = await stored(shop);
    expect(document.transactions()).toEqual([shop]);
    expect(document.listTransactions()).toEqual({ items: [shop], skipped: [] });
    // No reader looks for transactions among the parts, and an older one sees the total.
    expect(document.nodes(V.transactionClass)).toHaveLength(1);
    expect(document.partNodes(row.id).map((node) => [...node.types])).toEqual([
      [V.amountClass],
      [V.amountClass],
    ]);
    expect(document.linkIris(row.id, "category")).toEqual([]);
  });

  it("lists the largest part first, whatever order they were given in", async () => {
    const parts = [
      { amount: "-10.00", category: home },
      { amount: "-10.00" },
      { amount: "-35", category: food },
    ];
    const document = await stored({ ...shop, parts });
    expect(document.transactions()[0]?.parts).toEqual([parts[2], parts[1], parts[0]]);
    const refund = {
      ...shop,
      amount: "3.50",
      parts: [{ amount: "2", category: food }, { amount: "1.5" }],
    };
    expect((await stored(refund)).transactions()).toEqual([refund]);
  });

  it.each<[string, Partial<Transaction>]>([
    ["one part", { parts: [{ amount: "-55" }] }],
    ["no parts", { parts: [] }],
    ["too little", { parts: [{ amount: "-40" }, { amount: "-14.99" }] }],
    ["the wrong sign", { parts: [{ amount: "-60" }, { amount: "5" }] }],
    ["a part of nothing", { parts: [{ amount: "-55" }, { amount: "0" }] }],
    ["nothing to split", { amount: "0", parts: [{ amount: "0" }, { amount: "0" }] }],
    [
      "an unsafe category",
      { parts: [{ amount: "-40", category: "javascript:x" }, { amount: "-15" }] },
    ],
    ["a category of its own", { category: food }],
    ["broken parts as well", { brokenParts: [] }],
    ["broken parts that are not stored", { parts: undefined, brokenParts: [] }],
  ])("refuses %s, and writes nothing", (_name, change) => {
    const document = new MoneyDocument();
    expect(() => putTransaction(document, { ...shop, ...change } as Transaction)).toThrow(
      TypeError,
    );
    expect(document.dataset.size).toBe(0);
  });

  it("changes only the parts that changed, and leaves nothing behind when they go", async () => {
    const document = await stored(shop);
    const kept = document.partNodes(row.id).find((node) => node.amount === "-40.00");
    const note = DataFactory.quad(
      DataFactory.blankNode(kept?.value),
      DataFactory.namedNode("https://example.org/note"),
      DataFactory.literal("kept"),
    );
    document.dataset.add(note);
    const next = { ...shop, parts: [...(shop.parts ?? []).slice(0, 1), { amount: "-15.00" }] };
    putTransaction(document, next);
    expect(document.transactions()).toEqual([next]);
    expect(document.dataset.has(note)).toBe(true);
    const { parts: _, ...whole } = { ...shop, category: food };
    putTransaction(document, whole);
    expect(document.transactions()).toEqual([whole]);
    const plain = new MoneyDocument();
    putTransaction(plain, whole);
    expect(document.dataset.size).toBe(plain.dataset.size);
  });

  it("keeps a part another record points at, and other things that hang off a payment", async () => {
    const document = await written(
      `_:p, <https://pod.example/receipt>, "a note", <${base}part>, ${part("-15")}`,
      `<https://example.org/x> "y" . _:p a fin:MonetaryAmount; schema:value "-40"; schema:currency "GBP" .
       <${base}part> a fin:Other . <${base}z> <https://example.org/sees> _:p`,
    );
    expect(document.transactions()[0]?.parts).toEqual([{ amount: "-40" }, { amount: "-15" }]);
    const { parts: _, ...whole } = document.transactions()[0] as Transaction;
    putTransaction(document, whole);
    expect(document.partNodes(row.id)).toEqual([]);
    const turtle = await serialiseMoney(document);
    expect(turtle).toContain("https://pod.example/receipt");
    expect(turtle).toContain("a note");
    expect(turtle).toContain('"-40"');
    expect(turtle).not.toContain('"-15"');
  });

  it.each([
    ["do not add up", `${part("-40")}, ${part("-10")}`, "", 2],
    ["are in another currency", `${part("-40")}, ${part("-15", "", "EUR")}`, "", 1],
    ["cannot be read", `${part("-40")}, [ a fin:MonetaryAmount ]`, "", 1],
    ["have an unreadable category", `${part("-40")}, ${part("-15", 'pm:category "x"')}`, "", 1],
    ["stand beside a category", `${part("-40")}, ${part("-15")}`, `pm:category <${food}>`, 2],
    ["stand beside an unreadable category", `${part("-40")}, ${part("-15")}`, 'pm:category "x"', 2],
  ])("marks stored parts that %s, and keeps the payment's own amount", async (_n, parts, more, n) => {
    const document = await written(parts, more);
    const [read] = document.transactions() as [Transaction];
    expect(read.amount).toBe("-55");
    expect(read.parts).toBeUndefined();
    expect(read.brokenParts).toHaveLength(n);
    if (read.unreadableLinks) return;
    // A change to something else leaves them alone; parts that add up replace them.
    const before = document.partNodes(row.id).map((node) => node.value);
    putTransaction(document, { ...read, description: "Shop" });
    expect(document.partNodes(row.id).map((node) => node.value)).toEqual(before);
    expect(document.transactions()[0]?.brokenParts).toHaveLength(n);
    putTransaction(document, shop);
    expect(document.transactions()).toEqual([shop]);
  });

  it("files the parts of one category under another, whole or broken", async () => {
    const document = await stored(shop);
    refileParts(document, row.id, food, home);
    expect(document.transactions()[0]?.parts?.map((p) => p.category)).toEqual([home, home]);
    refileParts(document, row.id, home, undefined);
    expect(document.transactions()[0]?.parts).toEqual([{ amount: "-40.00" }, { amount: "-15.00" }]);
    const broken = await written(`${part("-40", `pm:category <${food}>`)}, ${part("-1")}`);
    refileParts(broken, row.id, food, home);
    expect(broken.transactions()[0]?.brokenParts).toEqual([
      { amount: "-40", category: home },
      { amount: "-1" },
    ]);
    expect(() => refileParts(broken, row.id, home, "x:y")).toThrow();
  });
});

describe("a closed account", () => {
  const open = () => {
    const document = new MoneyDocument();
    putAccount(document, { id: account, label: "Old bank" });
    return document;
  };
  it("keeps its closing day through a rename, and can be opened again", async () => {
    const document = open();
    expect(document.accounts()).toEqual([{ id: account, label: "Old bank" }]);
    const before = document.dataset.size;
    closeAccount(document, account, "2026-12-01");
    const closed = { id: account, label: "Old bank", closed: true, closedOn: "2026-12-01" };
    const back = await parseMoney(await serialiseMoney(document), base);
    expect(back.accounts()).toEqual([closed]);
    putAccount(back, { id: account, label: "First bank" });
    closeAccount(back, account, "2026-12-02");
    expect(back.accounts()).toEqual([{ ...closed, label: "First bank", closedOn: "2026-12-02" }]);
    reopenAccount(back, account);
    expect(back.accounts()).toEqual([{ id: account, label: "First bank" }]);
    expect(back.dataset.size).toBe(before);
  });
  it("is still closed when its day can't be read, and an end date alone closes nothing", () => {
    const document = open();
    const node = document.node(account);
    node.closedOn = "2026-12-01";
    reopenAccount(document, account);
    expect(document.accounts()).toEqual([{ id: account, label: "Old bank" }]);
    expect(node.closedOn).toBe("2026-12-01");
    node.types.add(V.closedAccountClass);
    for (const day of [undefined, "2026-02-31", "2026-12-01T10:00:00Z"]) {
      node.closedOn = day;
      expect(document.accounts()).toEqual([{ id: account, label: "Old bank", closed: true }]);
    }
  });
  it("needs an account and a real day", () => {
    const document = open();
    const before = document.dataset.size;
    expect(() => closeAccount(document, `${base}none`, "2026-12-01")).toThrow("does not exist");
    expect(() => closeAccount(document, account, "2026-12-01T10:00:00Z")).toThrow("closing date");
    expect(() => closeAccount(document, account, "2026-02-31")).toThrow();
    expect(document.dataset.size).toBe(before);
  });
});

describe("whether a category is income", () => {
  it("is stored apart from its name, and kept by a write that doesn't say", async () => {
    const document = new MoneyDocument();
    putCategories(document, [
      { ...categories[0], income: true },
      { ...categories[1], income: false },
    ]);
    const back = await parseMoney(await serialiseMoney(document), base);
    expect(back.categories()).toEqual([
      { ...categories[0], income: true },
      { ...categories[1], income: false },
    ]);
    putCategories(back, [{ ...categories[0], label: "Pay" }, categories[1]]);
    expect(back.categories().map((c) => c.income)).toEqual([true, false]);
    putCategories(back, [
      { ...categories[0], income: false },
      { ...categories[1], income: true },
    ]);
    expect(back.categories().map((c) => c.income)).toEqual([false, true]);
  });
  it("keeps other concepts, and says nothing when a file says both", () => {
    const document = new MoneyDocument();
    putCategories(document, [{ ...categories[0], income: true }]);
    const says = (iri: string) =>
      DataFactory.quad(
        DataFactory.namedNode(categories[0].id),
        DataFactory.namedNode(V.concept),
        DataFactory.namedNode(iri),
      );
    document.dataset.add(says("https://example.org/salary"));
    document.dataset.add(says(V.expense));
    expect(document.categories()).toEqual([categories[0]]);
    putCategories(document, [{ ...categories[0], income: true }]);
    expect(document.dataset.has(says("https://example.org/salary"))).toBe(true);
    expect(document.categories()).toEqual([{ ...categories[0], income: true }]);
  });
});

it("still adds amounts from the package's front door", () => {
  expect(money.addAmounts("0.1", "0.2")).toBe("0.3");
});
