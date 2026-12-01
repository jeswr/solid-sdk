// AUTHORED-BY Claude Opus 5.5 (Brief 60-37)
import { isMoney } from "@jeswr/agent-consent";
import type { PurchaseReceipt } from "./tools.js";

type DisplayReceipt = Omit<PurchaseReceipt, "storeId"> & { readonly storeId?: string };

const sameAmount = (a: DisplayReceipt["total"], b: DisplayReceipt["total"]) =>
  a.minor === b.minor && a.currency === b.currency;

export function displayableReceipt(value: unknown): value is DisplayReceipt {
  const receipt = value as Partial<DisplayReceipt> | undefined;
  return (
    typeof receipt?.orderRef === "string" &&
    typeof receipt.store === "string" &&
    isMoney(receipt.total) &&
    Array.isArray(receipt.items) &&
    receipt.items.every((item) => typeof item?.name === "string" && isMoney(item.price))
  );
}

/** Compare the shown fields of two receipts, independent of property order. */
export function sameReceipt(a: DisplayReceipt, b: unknown): boolean {
  return (
    displayableReceipt(b) &&
    a.orderRef === b.orderRef &&
    a.store === b.store &&
    (a.storeId === undefined || b.storeId === undefined || a.storeId === b.storeId) &&
    sameAmount(a.total, b.total) &&
    a.items.length === b.items.length &&
    a.items.every(
      (item, index) =>
        item.name === b.items[index]?.name && sameAmount(item.price, b.items[index].price),
    )
  );
}
