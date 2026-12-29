// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { DataFactory, Store } from "n3";
import { FinanceDocument } from "../../../src/model";
import { serialiseTurtle } from "../../../src/serialise";
import { TypeIndexDataset } from "../../../src/typeIndex";
import { FinClass } from "../../../src/vocab";

export async function moneyDocuments(root: string) {
  // A fallback to finance/ledger.ttl must not satisfy the discovery check.
  const ledger = `${root}finance/current.ttl`;
  const typeIndex = `${root}settings/publicTypeIndex.ttl`;
  const index = new TypeIndexDataset(new Store(), DataFactory);
  index.markIndex(typeIndex, "public");
  index.register(typeIndex, "#transactions", FinClass.Transaction, { instance: ledger });

  const document = new FinanceDocument(new Store(), DataFactory);
  const accountId = `${ledger}#current`;
  const account = document.mintAccount(accountId);
  account.label = "Everyday Current";
  account.kind = "Current";
  account.status = "Active";
  for (let day = 1; day <= 12; day++) {
    const amountId = `${ledger}#amount-${day}`;
    const amount = document.mintMonetaryAmount(amountId);
    amount.amount = day * 1.5;
    amount.currency = "GBP";
    const txn = document.mintTransaction(`${ledger}#transaction-${day}`);
    txn.account = accountId;
    txn.monetaryAmount = amountId;
    txn.postingTime = new Date(Date.UTC(2026, 0, day, 10));
  }
  return {
    ledger,
    documents: {
      [`${root}settings/`]: "",
      [`${root}finance/`]: "",
      [typeIndex]: await serialiseTurtle(index),
      [ledger]: await serialiseTurtle(document),
    },
  };
}
