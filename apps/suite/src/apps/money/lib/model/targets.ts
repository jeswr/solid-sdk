// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { NS } from "@jeswr/suite-vocab";
import { LiteralAs, LiteralFrom, OptionalAs, OptionalFrom } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { type Allocation, formatMoney } from "../budget";
import { type BudgetTarget, validateTarget } from "../budget/targets";
import { BUDGET, BudgetNode, readAllocation } from "./budget";
import { iri, type MoneyDocument, putMoney, V } from "./rdf";

const frequency = `${NS.SCHEMA}repeatFrequency`;

/** The same temporalCoverage accessor as a monthly budget, here holding an interval. */
export class TargetNode extends BudgetNode {
  get repeat(): string | undefined {
    return OptionalFrom.subjectPredicate(this, frequency, LiteralAs.string);
  }
  set repeat(value: string | undefined) {
    OptionalAs.object(this, frequency, value, LiteralFrom.string);
  }
}

const nodeOf = (document: MoneyDocument, id: string) =>
  new TargetNode(DataFactory.namedNode(id), document.dataset, DataFactory);

export const targetKey = (row: Allocation) => JSON.stringify([row.categoryId, row.amount.currency]);

function targetsOf(document: MoneyDocument, url: string) {
  const root = nodeOf(document, `${iri(url)}#targets`);
  const roots = document.nodes(BUDGET.type);
  const entries = new Map<string, { node: TargetNode; target: BudgetTarget }>();
  if (!roots.length && !root.assignments.size) return { root, entries };
  if (roots.length !== 1 || roots[0]?.value !== root.value)
    throw new TypeError("Invalid budget targets record");
  for (const id of root.assignments) {
    if (!id.startsWith(`${url}#`) || id === root.value) throw new TypeError("Invalid target link");
    const node = nodeOf(document, id);
    // OptionalFrom projects one value. Never discard a second value on a later edit.
    for (const field of [BUDGET.category, BUDGET.month, frequency]) {
      if (document.dataset.match(DataFactory.namedNode(id), DataFactory.namedNode(field)).size > 1)
        throw new TypeError("Ambiguous target field");
    }
    const allocation = readAllocation(document, node);
    const interval = node.month?.split("/");
    if (interval?.length !== 2) throw new TypeError("Missing target dates");
    const [start, end] = interval as [string, string];
    const repeat = node.repeat;
    if (repeat !== undefined && repeat !== "P1M" && repeat !== "P1Y")
      throw new TypeError("Unknown target frequency");
    const target: BudgetTarget = {
      ...allocation,
      start,
      ...(end !== ".." && { end }),
      ...(repeat && { repeat }),
    };
    validateTarget(target);
    const key = targetKey(target);
    if (entries.has(key)) throw new TypeError("Duplicate budget target");
    entries.set(key, { node, target });
  }
  return { root, entries };
}

export function readTargets(document: MoneyDocument, url: string): BudgetTarget[] {
  return [...targetsOf(document, url).entries.values()].map(({ target }) => target);
}

/** Update just this category and currency. Keep foreign metadata and other memberships. */
export function putTarget(document: MoneyDocument, url: string, target: BudgetTarget) {
  validateTarget(target);
  const { categoryId, amount, start, end, repeat } = target;
  iri(categoryId);
  const { root, entries } = targetsOf(document, url);
  const existing = entries.get(targetKey(target));
  const base = `${url}#target-${encodeURIComponent(categoryId)}-${amount.currency}`;
  let id = base;
  for (let n = 1; !existing && document.dataset.match(DataFactory.namedNode(id)).size; n++)
    id = `${base}-${n}`;
  const node = existing?.node ?? nodeOf(document, id);
  node.budgetCategory = categoryId;
  node.month = `${start}/${end ?? ".."}`;
  node.repeat = repeat;
  node.amountNode = putMoney(document, node.value, {
    amount: formatMoney(amount),
    currency: amount.currency,
  });
  root.types.add(BUDGET.type);
  root.assignments.add(node.value);
}

/** Only remove target fields. Other records may still point to the same MonetaryAmount. */
export function removeTarget(document: MoneyDocument, url: string, target: BudgetTarget) {
  const { root, entries } = targetsOf(document, url);
  const found = entries.get(targetKey(target));
  if (!found) return;
  const { node } = found;
  const amount = node.amountNode;
  root.assignments.delete(node.value);
  node.month = undefined;
  node.repeat = undefined;
  node.budgetCategory = undefined;
  node.amountNode = undefined;
  if (amount && !document.dataset.match(null, null, amount).size) {
    const value = document.node(amount);
    value.amount = undefined;
    value.currency = undefined;
    value.types.delete(V.amountClass);
  }
}
