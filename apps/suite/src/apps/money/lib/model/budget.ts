// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { NS } from "@jeswr/suite-vocab";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
} from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { type Allocation, calculateBudget, formatMoney, parseMoney } from "../budget";
import { iri, type MoneyDocument, MoneyNode, putMoney } from "./rdf";

export const BUDGET = {
  type: `${NS.FINANCE}Budget`,
  parts: `${NS.SCHEMA}hasPart`,
  category: `${NS.SCHEMA}about`,
  month: `${NS.SCHEMA}temporalCoverage`,
} as const;

/** A month's Budget and its assignment nodes share the existing MonetaryAmount accessors. */
export class BudgetNode extends MoneyNode {
  get assignments(): Set<string> {
    return SetFrom.subjectPredicate(this, BUDGET.parts, NamedNodeAs.string, NamedNodeFrom.string);
  }
  get budgetCategory(): string | undefined {
    return OptionalFrom.subjectPredicate(this, BUDGET.category, NamedNodeAs.string);
  }
  set budgetCategory(value: string | undefined) {
    OptionalAs.object(this, BUDGET.category, value, NamedNodeFrom.string);
  }
  get month(): string | undefined {
    return OptionalFrom.subjectPredicate(this, BUDGET.month, LiteralAs.string);
  }
  set month(value: string | undefined) {
    OptionalAs.object(this, BUDGET.month, value, LiteralFrom.string);
  }
}
const nodeOf = (document: MoneyDocument, id: string) =>
  new BudgetNode(DataFactory.namedNode(id), document.dataset, DataFactory);

export function validateBudget(month: string, assignments: readonly Allocation[]) {
  calculateBudget([{ month, assignments, income: [], activity: [] }], {
    availableToBudget: [],
    envelopes: [],
  });
  for (const row of assignments) iri(row.categoryId);
}

/** The same category and MonetaryAmount are used for assignments and targets. */
export function readAllocation(document: MoneyDocument, node: BudgetNode): Allocation {
  if (node.budgetCategory === undefined) throw new TypeError("Missing budget category");
  const value = document.money(node);
  // RDF decimal producers may retain insignificant trailing zeros.
  const decimal = value.amount.includes(".")
    ? value.amount.replace(/0+$/, "").replace(/\.$/, "")
    : value.amount;
  return { categoryId: iri(node.budgetCategory), amount: parseMoney(value.currency, decimal) };
}

export function readBudget(document: MoneyDocument, url: string, month: string): Allocation[] {
  validateBudget(month, []);
  const roots = document.nodes(BUDGET.type);
  if (!roots.length) return [];
  const root = nodeOf(document, `${iri(url)}#budget`);
  if (roots.length !== 1 || roots[0]?.value !== root.value || root.month !== month)
    throw new TypeError("Invalid monthly budget record");
  const assignments = [...root.assignments].map((id) =>
    readAllocation(document, nodeOf(document, id)),
  );
  validateBudget(month, assignments);
  return assignments;
}

/** Takes out what a category was given when that is nothing. */
export function dropEmptyAssignments(document: MoneyDocument, url: string, categoryId: string) {
  const root = nodeOf(document, `${url}#budget`);
  const empty = [...root.assignments].filter((id) => {
    const row = readAllocation(document, nodeOf(document, id));
    return row.categoryId === categoryId && row.amount.minor === 0;
  });
  for (const id of empty) {
    root.assignments.delete(id);
    const { amountNode } = nodeOf(document, id);
    for (const subject of [amountNode, DataFactory.namedNode(id)])
      for (const quad of [...document.dataset.match(subject)]) document.dataset.delete(quad);
  }
}

/** Upsert by category/currency, retaining existing node identities and unmentioned memberships. */
export function putBudget(
  document: MoneyDocument,
  url: string,
  month: string,
  assignments: readonly Allocation[],
) {
  iri(url);
  validateBudget(month, assignments);
  const root = nodeOf(document, `${url}#budget`);
  root.types.add(BUDGET.type);
  root.month = month;
  const existing = [...root.assignments].map((id) => nodeOf(document, id));
  for (const row of assignments) {
    const id =
      existing.find(
        (node) =>
          node.budgetCategory === row.categoryId &&
          document.money(node).currency === row.amount.currency,
      )?.value ?? `${url}#assignment-${encodeURIComponent(row.categoryId)}-${row.amount.currency}`;
    const assignment = nodeOf(document, id);
    assignment.budgetCategory = row.categoryId;
    assignment.amountNode = putMoney(document, id, {
      amount: formatMoney(row.amount),
      currency: row.amount.currency,
    });
    root.assignments.add(id);
  }
}
