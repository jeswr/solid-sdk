// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { NS } from "@jeswr/suite-vocab";
import type { Term } from "@rdfjs/types";
import { TermAs } from "@rdfjs/wrapper";
import { DataFactory, type Store } from "n3";
import { DEFAULT_DESCRIPTION, MoneyDocument } from "./document.js";
import model, { entities } from "./generated/model.js";
import { categoryTree } from "./helpers.js";
import { migrateMoney } from "./migration.js";
import { MoneyNode } from "./node.js";
import { required } from "./records.js";
import type { Account, Balance, Category, Money, Transaction, TransactionPart } from "./types.js";
import {
  hasText,
  instant,
  iri,
  isTransactionWritable,
  validateMoney,
  validateTransaction,
} from "./validation.js";
import { compareAmounts } from "./values.js";
import { V } from "./vocab.js";

export { DEFAULT_DESCRIPTION, MoneyDocument, MoneyNode, migrateMoney, V };

const APART: ReadonlySet<string> = new Set([V.part, V.concept]);

/** Upsert generated fields only; retain unknown predicates, types and other subjects.
 * The fields in APART are written on their own, since other data may share their predicate.
 * Build in a small Store so the runtime migration budget is independent of shard size.
 */
function writeCore(document: MoneyDocument, id: string, name: keyof typeof entities, built: Store) {
  const entity = required(model.manifest.entities.find((entity) => entity.name === name));
  if (entity.kind === "composite") throw new TypeError("Money core must remain flat");
  for (const field of entity.fields.filter((field) => !APART.has(field.predicate)))
    for (const quad of document.dataset.match(
      DataFactory.namedNode(id),
      DataFactory.namedNode(field.predicate),
    ))
      document.dataset.delete(quad);
  for (const quad of built) document.dataset.add(quad);
}
/** Write an account's name. Whether it is closed stays as it is. */
export function putAccount(document: MoneyDocument, value: Account): void {
  iri(value.id);
  if (!hasText(value.label)) throw new TypeError("Account label is required");
  writeCore(
    document,
    value.id,
    "Account",
    entities.Account.build(value.id, { label: value.label }),
  );
}
/** Mark a stored account as closed on a day (`YYYY-MM-DD`). Its records all stay. */
export function closeAccount(document: MoneyDocument, id: string, on: string): void {
  const node = document.node(iri(id));
  if (!node.types.has(V.accountClass)) throw new TypeError("Account does not exist");
  if (on.length !== 10) throw new TypeError("Invalid closing date");
  instant(on);
  node.types.add(V.closedAccountClass);
  node.closedOn = on;
}
/** Make a closed account an open one again. Does nothing to an account that is open. */
export function reopenAccount(document: MoneyDocument, id: string): void {
  const node = document.node(iri(id));
  if (!node.types.has(V.closedAccountClass)) return;
  node.types.delete(V.closedAccountClass);
  node.closedOn = undefined;
}
/**
 * Write an isolated amount node and return its term for the caller to link. The owner IRI,
 * amount and currency are validated before anything is written.
 */
export function putMoney(document: MoneyDocument, id: string, value: Money): Term {
  iri(id);
  validateMoney(value);
  const owner = DataFactory.namedNode(id);
  let amountId = document.node(id).amountNode;
  if (
    amountId === undefined ||
    amountId.equals(owner) ||
    document.node(amountId).amountNode !== undefined ||
    [...document.dataset.match(null, null, amountId)].some(
      (quad) => !quad.subject.equals(owner) || quad.predicate.value !== V.amountNode,
    )
  ) {
    // Blank nodes cannot overlap record IRIs; the document reserves existing labels too.
    amountId = document.allocateAmountNode();
  }
  const amount = document.node(amountId);
  amount.types.add(V.amountClass);
  amount.amount = value.amount;
  amount.currency = value.currency;
  return amountId;
}
export function putBalance(document: MoneyDocument, value: Balance): void {
  iri(value.id);
  iri(value.account);
  validateMoney(value);
  if (value.asOf !== undefined) instant(value.asOf);
  const node = document.node(value.id);
  const core = entities.Balance.build(value.id, { balanceAccount: value.account });
  const amount = putMoney(document, value.id, value);
  writeCore(document, value.id, "Balance", core);
  node.asOf = value.asOf;
  node.amountNode = amount;
}
const sameParts = (a: TransactionPart, b: TransactionPart) =>
  compareAmounts(a.amount, b.amount) === 0 && a.category === b.category;

/** Drop one part; its own data goes too, unless something else points at the node. */
function dropPart(document: MoneyDocument, id: string, part: MoneyNode) {
  const term = TermAs.term(part) as Term;
  const owner = DataFactory.namedNode(id);
  for (const quad of [...document.dataset.match(owner, DataFactory.namedNode(V.part), term)])
    document.dataset.delete(quad);
  if (term.termType !== "BlankNode" || document.dataset.match(null, null, term).size) return;
  for (const quad of [...document.dataset.match(term)]) document.dataset.delete(quad);
}
/** Make the stored parts exactly `parts`, leaving the nodes of unchanged ones as they are. */
function putParts(document: MoneyDocument, value: Transaction) {
  const missing = [...(value.parts ?? [])];
  for (const node of document.partNodes(value.id)) {
    const stored = document.part(node, value.currency);
    const at = stored ? missing.findIndex((part) => sameParts(part, stored)) : -1;
    if (at < 0) dropPart(document, value.id, node);
    else missing.splice(at, 1);
  }
  for (const part of missing) {
    const term = document.allocateAmountNode();
    const node = document.node(term);
    node.types.add(V.amountClass);
    node.amount = part.amount;
    node.currency = value.currency;
    node.category = part.category;
    document.dataset.add(
      DataFactory.quad(DataFactory.namedNode(value.id), DataFactory.namedNode(V.part), term),
    );
  }
}
/**
 * File every part of a transaction that is under one category under another, or under none.
 * Works on broken parts too, so a category can go without leaving a link to it behind.
 */
export function refileParts(
  document: MoneyDocument,
  id: string,
  from: string,
  to: string | undefined,
): void {
  if (to !== undefined) iri(to);
  for (const node of document.partNodes(iri(id)))
    if (document.linkIris(node, "category").includes(from)) node.category = to;
}
export function putTransaction(document: MoneyDocument, value: Transaction): void {
  validateTransaction(value);
  // Writes check the text that survives control-character stripping; reads keep trim().
  if (!hasText(value.description)) throw new TypeError("Transaction description is required");
  // A snapshot of a record whose links could not be read must not be written anywhere,
  // including to another document, where no stored link would trip the check below.
  if (!isTransactionWritable(value)) throw new TypeError("Invalid transaction link");
  // Links that could not be read are not in the snapshot; refuse rather than erase them.
  document.assertTransactionWritable(value.id);
  // Broken parts are kept where they are stored; a copy elsewhere would lose them.
  if (value.brokenParts !== undefined && !document.partNodes(value.id).length)
    throw new TypeError("The parts of a transaction must add up to it");
  const node = document.node(value.id);
  // A stored description the model cannot read lists as the default text. Saving that
  // default back is not an edit of the description, so the stored terms are kept.
  const kept =
    value.description === DEFAULT_DESCRIPTION ? document.unreadableDescription(value.id) : [];
  const core = entities.Transaction.build(value.id, value);
  // An ambiguous stored amount can still throw. Leave the record intact in that case.
  const amount = putMoney(document, value.id, value);
  writeCore(document, value.id, "Transaction", core);
  if (kept.length) {
    for (const quad of [...document.dataset.match(kept[0]?.subject, kept[0]?.predicate)])
      document.dataset.delete(quad);
    for (const quad of kept) document.dataset.add(quad);
  }
  node.postingTime = value.postingTime;
  node.amountNode = amount;
  if (value.brokenParts === undefined) putParts(document, value);
}
/** `income` left out keeps what is stored, and so do concepts of other kinds. */
export function putCategories(document: MoneyDocument, values: readonly Category[]): void {
  categoryTree(values);
  if (values.some((value) => !hasText(value.label))) throw new TypeError("Invalid category");
  for (const value of values) {
    writeCore(document, value.id, "Category", entities.Category.build(value.id, value));
    if (value.income === undefined) continue;
    const id = DataFactory.namedNode(value.id);
    const concept = DataFactory.namedNode(V.concept);
    const says = (iri: string) => DataFactory.quad(id, concept, DataFactory.namedNode(iri));
    document.dataset.delete(says(value.income ? V.expense : V.income));
    document.dataset.add(says(value.income ? V.income : V.expense));
  }
}
export async function parseMoney(source: string, url: string): Promise<MoneyDocument> {
  return new MoneyDocument(await parseRdf(source, "text/turtle", { baseIRI: iri(url) }));
}
export async function serialiseMoney(document: MoneyDocument): Promise<string> {
  for (const quad of document.dataset)
    if (quad.graph.termType !== "DefaultGraph")
      throw new TypeError("Money Turtle documents cannot contain named graphs");
  return serialize([...migrateMoney(document.dataset)], {
    format: "text/turtle",
    prefixes: {
      fin: NS.FINANCE,
      pm: NS.POD_MONEY,
      schema: NS.SCHEMA,
      skos: NS.SKOS,
      prov: NS.PROV,
    },
  });
}
