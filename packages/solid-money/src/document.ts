// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import type { BlankNode, DatasetCore, Quad, Term } from "@rdfjs/types";
import { LiteralAs, TermAs } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { entities } from "./generated/model.js";
import { categoryTree } from "./helpers.js";
import { migrateMoney } from "./migration.js";
import { MoneyNode, rdfAmount, singleValue } from "./node.js";
import { optionalLinks, required } from "./records.js";
import type {
  Account,
  Balance,
  Category,
  Money,
  SkippedTransaction,
  Transaction,
  TransactionLink,
  TransactionListing,
  TransactionPart,
} from "./types.js";
import { instant, iri, validateMoney, validateTransaction } from "./validation.js";
import { compareAmounts } from "./values.js";
import { V } from "./vocab.js";

const OPTIONAL_LINKS: readonly TransactionLink[] = [
  "category",
  "payee",
  "derivedFrom",
  "debitAccount",
  "creditAccount",
];

/** Listed for a transaction with no readable `schema:description`. */
export const DEFAULT_DESCRIPTION = "Transaction";

export class MoneyDocument {
  readonly dataset: DatasetCore;
  private readonly blankLabels = new Set<string>();
  private nextBlankLabel = 0;
  constructor(dataset: DatasetCore = new Store()) {
    this.dataset = migrateMoney(dataset);
    for (const quad of this.dataset)
      for (const term of [quad.subject, quad.object, quad.graph])
        if (term.termType === "BlankNode") this.blankLabels.add(term.value);
  }
  allocateAmountNode(): BlankNode {
    let node: BlankNode;
    do {
      node = DataFactory.blankNode(`b${this.nextBlankLabel++}`);
      // The public dataset/accessors may introduce labels after construction.
    } while (
      this.blankLabels.has(node.value) ||
      this.dataset.match(node, null, null).size > 0 ||
      this.dataset.match(null, null, node).size > 0 ||
      this.dataset.match(null, null, null, node).size > 0
    );
    this.blankLabels.add(node.value);
    return node;
  }
  node(id: string | Term): MoneyNode {
    return new MoneyNode(
      typeof id === "string" ? DataFactory.namedNode(id) : id,
      this.dataset,
      DataFactory,
    );
  }
  nodes(type: string): MoneyNode[] {
    const subjects = new Set<string>();
    const nodes: MoneyNode[] = [];
    for (const quad of this.dataset.match(
      null,
      DataFactory.namedNode(V.type),
      DataFactory.namedNode(type),
    )) {
      if (subjects.has(quad.subject.value)) continue;
      subjects.add(quad.subject.value);
      nodes.push(this.node(quad.subject));
    }
    return nodes;
  }
  accounts(): Account[] {
    return this.nodes(V.accountClass).map((node) => {
      const { label } = required(entities.Account.parse(node.value, this.dataset));
      // Untrusted pod data: a record ID is a safe http(s) IRI, as for every other record.
      return { id: iri(node.value), label, ...this.closing(node) };
    });
  }
  /** A closed account whose date can't be read is still closed. */
  private closing(node: MoneyNode): Pick<Account, "closed" | "closedOn"> {
    if (!node.types.has(V.closedAccountClass)) return {};
    try {
      const closedOn = required(node.closedOn);
      if (closedOn.length !== 10) return { closed: true };
      instant(closedOn);
      return { closed: true, closedOn };
    } catch {
      return { closed: true };
    }
  }
  money(node: MoneyNode): Money {
    const amount = this.node(required(node.amountNode));
    // Pod Money's previous fin:amount/fin:currency remain readable.
    const value = {
      amount: required(amount.amount ?? singleValue(amount, `${NS.FINANCE}amount`, rdfAmount)),
      currency: required(
        this.dataset.match(TermAs.term(amount), DataFactory.namedNode(V.currency)).size
          ? amount.currency
          : singleValue(amount, `${NS.FINANCE}currency`, (term) =>
              term.termType === "Literal" ? LiteralAs.string(term) : undefined,
            ),
      ),
    };
    validateMoney(value);
    return value;
  }
  balances(): Balance[] {
    return this.nodes(V.balanceClass).map((node) => {
      const asOf = node.asOf;
      if (asOf !== undefined) instant(asOf);
      // Untrusted pod data: only a safe http(s) account IRI leaves the model.
      const account = iri(
        required(entities.Balance.parse(node.value, this.dataset)).balanceAccount,
      );
      return {
        id: iri(node.value),
        account,
        ...this.money(node),
        ...(asOf === undefined ? {} : { asOf }),
      };
    });
  }
  /**
   * Every transaction of this document, read strictly: one subject that cannot be read
   * (incomplete, or written by another application in another form) throws for the whole
   * document, so a total over the result never misses a stored record. Use
   * `listTransactions()` to read the valid records of such a document.
   */
  transactions(): Transaction[] {
    return this.transactionNodes().map((node) => this.readTransaction(node));
  }
  /**
   * The readable transactions, plus every transaction subject that could not be read and
   * why, so that one such subject does not hide the rest of the month. A skipped subject
   * may be a real transaction whose amount is missing from any sum over `items`: a caller
   * that totals them should tell the person when `skipped` is not empty.
   */
  listTransactions(): TransactionListing {
    const items: Transaction[] = [];
    const skipped: SkippedTransaction[] = [];
    for (const node of this.transactionNodes()) {
      try {
        items.push(this.readTransaction(node));
      } catch (error) {
        skipped.push({
          id: node.value,
          reason: error instanceof Error ? error.message : "Unreadable money RDF record",
        });
      }
    }
    return { items, skipped };
  }
  /** The subjects typed as a transaction, each once, in dataset order per class. */
  private transactionNodes(): MoneyNode[] {
    // Standalone Transfer/Payment classes occur in older finance producers.
    const nodes = new Map<string, MoneyNode>();
    for (const type of [
      V.transactionClass,
      V.transferClass,
      `${NS.FINANCE}Payment`,
      `${NS.FINANCE}CardPayment`,
    ])
      for (const node of this.nodes(type)) nodes.set(node.value, node);
    return [...nodes.values()];
  }
  /**
   * The nodes of a transaction's stored parts. Other things may be linked by
   * `schema:hasPart` too; only monetary amounts are parts of the payment.
   */
  partNodes(id: string): MoneyNode[] {
    return [...this.dataset.match(DataFactory.namedNode(id), DataFactory.namedNode(V.part))]
      .filter((quad) => quad.object.termType !== "Literal")
      .map((quad) => this.node(quad.object))
      .filter((node) => node.types.has(V.amountClass));
  }
  /** One stored part, or undefined when it can't be read or isn't in `currency`. */
  part(node: MoneyNode, currency: string): TransactionPart | undefined {
    try {
      const value = { amount: required(node.amount), currency: required(node.currency) };
      validateMoney(value);
      const category = node.category;
      const stored = this.dataset.match(TermAs.term(node), DataFactory.namedNode(V.category));
      if (value.currency !== currency || (category === undefined && stored.size > 0))
        return undefined;
      return { amount: value.amount, ...(category === undefined ? {} : { category }) };
    } catch {
      return undefined;
    }
  }
  /** The parts to list with a transaction: whole and adding up, or marked as broken. */
  private split(value: Transaction): Pick<Transaction, "parts" | "brokenParts"> {
    const nodes = this.partNodes(value.id);
    if (!nodes.length) return {};
    const parts = nodes
      .flatMap((node) => this.part(node, value.currency) ?? [])
      .sort(
        (a, b) =>
          compareAmounts(b.amount.replace("-", ""), a.amount.replace("-", "")) ||
          (a.category ?? "").localeCompare(b.category ?? ""),
      );
    try {
      if (parts.length !== nodes.length || value.unreadableLinks?.includes("category"))
        throw new TypeError("Unreadable transaction part");
      validateTransaction({ ...value, parts });
      return { parts };
    } catch {
      return { brokenParts: parts };
    }
  }
  /** One transaction subject, read strictly: an incomplete or invalid record throws. */
  private readTransaction(node: MoneyNode): Transaction {
    const entity = [
      entities.Transaction,
      entities.Transfer,
      entities.Payment,
      entities.CardPayment,
    ].find((entity) => node.types.has(entity.typeIri));
    const core = required(required(entity).parse(node.value, this.dataset));
    const unreadableLinks = this.unreadableLinks(node, core);
    const result: Transaction = {
      id: node.value,
      account: core.account,
      postingTime: required(node.postingTime),
      description: core.description ?? DEFAULT_DESCRIPTION,
      ...this.money(node),
      ...optionalLinks(core),
      ...(unreadableLinks.length ? { unreadableLinks } : {}),
    };
    validateTransaction(result);
    return { ...result, ...this.split(result) };
  }
  /**
   * A present optional link that does not project would be erased by the next save, so a
   * save of that record is refused. Reads still list the record without the link: one bad
   * link must not make the rest of the ledger unreadable.
   */
  assertLinksReadable(node: MoneyNode, core: Partial<Transaction>): void {
    if (this.unreadableLinks(node, core).length) throw new TypeError("Invalid transaction link");
  }
  /** The present optional links of `node` that `core` (its projection) does not carry. */
  unreadableLinks(node: MoneyNode, core: Partial<Transaction>): TransactionLink[] {
    return OPTIONAL_LINKS.filter(
      (key) =>
        core[key] === undefined &&
        this.dataset.match(TermAs.term(node), DataFactory.namedNode(V[key])).size > 0,
    );
  }
  /**
   * Refuse any write that would replace or remove the stored record `id`: a transfer leg
   * (legs change together) or a record holding an unreadable optional link. Check the
   * record's own document before writing a copy elsewhere, such as a move to another shard.
   */
  assertTransactionWritable(id: string): void {
    const node = this.node(id);
    if (node.types.has(V.transferClass))
      throw new TypeError("Transfer legs must be changed together");
    this.assertLinksReadable(node, node);
  }
  /**
   * The stored `schema:description` quads of `id` when the model cannot read them (several
   * values, a language tag or another datatype); empty when absent or readable. Such a
   * record lists with the default text. `putTransaction` keeps these terms when it is given
   * that default back in the same document; a caller that copies the record to another
   * document and deletes the original should check this first.
   */
  unreadableDescription(id: string): Quad[] {
    const stored = [
      ...this.dataset.match(DataFactory.namedNode(id), DataFactory.namedNode(V.description)),
    ];
    return stored.length && this.node(id).description === undefined ? stored : [];
  }
  /** Every IRI stored under an optional link of `id`, including values the read left out. */
  linkIris(id: string | MoneyNode, key: TransactionLink): string[] {
    const subject = typeof id === "string" ? DataFactory.namedNode(id) : TermAs.term(id);
    return [...this.dataset.match(subject, DataFactory.namedNode(V[key]))]
      .filter((quad) => quad.object.termType === "NamedNode")
      .map((quad) => quad.object.value);
  }
  categories(): Category[] {
    const categories = this.nodes(V.categoryClass).map((node) => {
      const category = required(entities.Category.parse(node.value, this.dataset));
      if (
        category.parent === undefined &&
        this.dataset.match(TermAs.term(node), DataFactory.namedNode(V.parent)).size
      )
        throw new TypeError("Invalid category parent");
      return {
        id: node.value,
        label: category.label,
        ...(category.parent === undefined ? {} : { parent: category.parent }),
        ...this.income(node),
      };
    });
    categoryTree(categories);
    return categories;
  }
  /** A category that says both says nothing, so it counts as its parent does. */
  private income(node: MoneyNode): Pick<Category, "income"> {
    const says = (concept: string) =>
      this.dataset.match(
        TermAs.term(node),
        DataFactory.namedNode(V.concept),
        DataFactory.namedNode(concept),
      ).size > 0;
    const income = says(V.income);
    return income === says(V.expense) ? {} : { income };
  }
}
