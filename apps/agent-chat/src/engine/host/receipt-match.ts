// AUTHORED-BY Claude Opus 5.5 (Brief 60-37)
import type { PurchaseReceipt } from "./tools.js";

type Amount = { readonly minor: number; readonly currency: string };

const sameAmount = (a: Amount, b: Amount) => a.minor === b.minor && a.currency === b.currency;

/** Compare the shown fields of two receipts, independent of property order. */
export function sameReceipt(
  a: Omit<PurchaseReceipt, "storeId"> & { readonly storeId?: string },
  b: Omit<PurchaseReceipt, "storeId"> & { readonly storeId?: string },
): boolean {
  return (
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
