// AUTHORED-BY Codex (GPT-6.1 Sol)

import { DataFactory } from "n3";
import { type MoneyDocument, putTransaction, V } from "./rdf.js";
import type { Money } from "./types.js";
import { instant, iri, validateMoney } from "./validation.js";
import { compareAmounts } from "./values.js";

/** One shard contains both signed legs; no cross-document transfer transaction is needed. */
export function createTransfer(
  document: MoneyDocument,
  id: string,
  from: string,
  to: string,
  postingTime: string,
  money: Money,
) {
  iri(id);
  iri(from);
  iri(to);
  instant(postingTime);
  validateMoney(money);
  if (from === to || compareAmounts(money.amount, "0") <= 0)
    throw new TypeError("Invalid transfer");
  const shared = {
    currency: money.currency,
    postingTime,
    description: "Transfer",
    debitAccount: from,
    creditAccount: to,
  };
  const debit = { ...shared, id: `${id}-debit`, account: from, amount: `-${money.amount}` };
  const credit = { ...shared, id: `${id}-credit`, account: to, amount: money.amount };
  // An untyped record can still have data. Reserve both IDs before writing either leg.
  const legs = [debit, credit];
  if (legs.some((leg) => document.dataset.match(DataFactory.namedNode(leg.id)).size > 0))
    throw new TypeError("Transfer already exists");
  for (const value of legs) {
    putTransaction(document, value);
    document.node(value.id).types.add(V.transferClass);
  }
  return legs;
}
