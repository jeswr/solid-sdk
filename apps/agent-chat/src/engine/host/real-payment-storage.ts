// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import { digestOf } from "@jeswr/agent-reference/host";
import type {
  AdmittedShopReceipt,
  ShopOrderAcceptance,
  ShopOrderRecord,
  ShopOrderReservation,
  ShopOrderStore,
  StoredShopOrder,
} from "@jeswr/agent-reference/settlement/x402/browser-payer";
import { type TestRealTransaction, testRealTransaction } from "../storage.js";

const orderPrefix = "x402:order:";

export class IndexedDbShopOrderStore implements ShopOrderStore {
  constructor(private readonly transaction: TestRealTransaction = testRealTransaction()) {}

  get(orderId: string): Promise<ShopOrderRecord | undefined> {
    return this.transaction("readonly", (store) => store.get(this.key(orderId)));
  }

  async signedOrders(): Promise<StoredShopOrder[]> {
    const rows = await this.transaction("readonly", (store) =>
      store.list<ShopOrderRecord>(orderPrefix),
    );
    return rows.flatMap(({ order }) => (order ? [order] : []));
  }

  reserve(reservation: ShopOrderReservation) {
    const { orderId, onceKey, agreement, instalment } = reservation;
    const key = this.key(orderId);
    const once = `x402:once:${onceKey}`;
    const due = `x402:due:${JSON.stringify([agreement, instalment])}`;
    return this.transaction<"reserved" | "existing" | "conflict">("readwrite", async (store) => {
      const current = await store.get<ShopOrderRecord>(key);
      if (current)
        return digestOf(current.reservation) === digestOf(reservation) ? "existing" : "conflict";
      if ((await store.get(once)) !== undefined || (await store.get(due)) !== undefined)
        return "conflict";
      await store.put(once, orderId);
      await store.put(due, orderId);
      await store.put(key, { reservation, revision: 0 });
      return "reserved";
    });
  }

  saveSigned(orderId: string, order: StoredShopOrder) {
    return this.transaction("readwrite", async (store) => {
      const key = this.key(orderId);
      const current = await store.get<ShopOrderRecord>(key);
      if (!current || current.order || order.facts.id !== orderId)
        throw new Error("Cannot persist signed test order.");
      await store.put(key, { ...current, order });
    });
  }

  saveReceipt(orderId: string, receipt: AdmittedShopReceipt) {
    return this.transaction("readwrite", async (store) => {
      const key = this.key(orderId);
      const current = await store.get<ShopOrderRecord>(key);
      if (!current?.order) throw new Error("Missing signed test order.");
      if (current.acceptance) return;
      if (!current.receipt) {
        await store.put(key, { ...current, receipt });
        return;
      }
      const others = current.otherReceipts ?? [];
      if (
        [current.receipt, ...others].some(
          (other) => other.statement.txHash === receipt.statement.txHash,
        )
      )
        return;
      await store.put(key, { ...current, otherReceipts: [...others, receipt] });
    });
  }

  accept(
    orderId: string,
    revision: number,
    nonceKey: string,
    confirmation: Omit<ShopOrderAcceptance, "state">,
    receipt: AdmittedShopReceipt,
  ) {
    return this.transaction("readwrite", async (store) => {
      const key = this.key(orderId);
      const nonce = this.nonce(nonceKey);
      const current = await store.get<ShopOrderRecord>(key);
      if (
        !current?.order ||
        current.revision !== revision ||
        current.acceptance ||
        (await store.get(nonce)) !== undefined
      )
        return false;
      const previous = [current.receipt, ...(current.otherReceipts ?? [])].filter(
        (other): other is AdmittedShopReceipt =>
          !!other && other.statement.txHash !== receipt.statement.txHash,
      );
      await store.put(nonce, orderId);
      await store.put(key, {
        ...current,
        receipt,
        otherReceipts: previous,
        acceptance: { ...confirmation, state: "completed" },
        orphaned: undefined,
        revision: revision + 1,
      });
      return true;
    });
  }

  voidCompletion(orderId: string, revision: number, nonceKey: string) {
    return this.transaction("readwrite", async (store) => {
      const key = this.key(orderId);
      const nonce = this.nonce(nonceKey);
      const current = await store.get<ShopOrderRecord>(key);
      if (
        !current?.acceptance ||
        current.revision !== revision ||
        (await store.get(nonce)) !== orderId
      )
        return false;
      await store.delete(nonce);
      await store.put(key, {
        ...current,
        orphaned: current.acceptance,
        acceptance: undefined,
        revision: revision + 1,
      });
      return true;
    });
  }

  private key(id: string) {
    return `${orderPrefix}${id}`;
  }

  private nonce(id: string) {
    return `x402:accepted:${id}`;
  }
}
