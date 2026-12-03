// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { canonicalJson } from "../../core/canonical.js";
import type { PaymentData } from "../../model/payment.js";
import type { HttpExchange } from "../http.js";
import type { ProtocolObjects } from "../types.js";
import type { TransferConfirmation } from "./onchain.js";
import type { PaymentPayload, RealSettlementResponse } from "./real-objects.js";

export interface ShopOrderReservation {
  orderId: string;
  onceKey: string;
  agreement: string;
  instalment: number;
  approval: string;
}

export interface StoredShopOrder {
  facts: PaymentData;
  method: string;
  resource: string;
  receiptPolicy: string;
  payload: PaymentPayload;
  objects: ProtocolObjects;
}

export interface StoredShopReceipt {
  receiptJws: string;
  exchange: HttpExchange;
  supportingEvidence?: RealSettlementResponse;
}

export interface ShopOrderAcceptance {
  txHash: string;
  confirmation: TransferConfirmation;
  state: "completed" | "reconciliation-required";
}

export interface ShopOrderRecord {
  reservation: ShopOrderReservation;
  order?: StoredShopOrder;
  receipt?: StoredShopReceipt;
  acceptance?: ShopOrderAcceptance;
}

type MaybePromise<T> = T | Promise<T>;

/** Host-owned durable state. Mutations must be atomic across all payer instances. */
export interface ShopOrderStore {
  /** Uniquely reserve order ID, once-key and (agreement, instalment). Reservations never expire. */
  reserve(reservation: ShopOrderReservation): MaybePromise<"reserved" | "existing" | "conflict">;
  get(orderId: string): MaybePromise<ShopOrderRecord | undefined>;
  /** Write a reserved order exactly once, before any signed bytes can be dispatched. */
  saveSigned(orderId: string, order: StoredShopOrder): MaybePromise<void>;
  /** Retain an authenticated receipt while its chain evidence is pending. */
  saveReceipt(orderId: string, receipt: StoredShopReceipt): MaybePromise<StoredShopReceipt>;
  /** Atomically allow one acceptance per order and per chain/token/authorizer/nonce. */
  accept(
    orderId: string,
    nonceKey: string,
    confirmation: Omit<ShopOrderAcceptance, "state">,
  ): MaybePromise<boolean>;
  /** Void completion, preserving the reservation and both acceptance uniqueness keys. */
  voidCompletion(orderId: string): MaybePromise<void>;
}

/** Single-process implementation for tests. */
export class InMemoryShopOrderStore implements ShopOrderStore {
  private readonly records = new Map<string, ShopOrderRecord>();
  private readonly onceKeys = new Set<string>();
  private readonly instalments = new Set<string>();
  private readonly acceptedNonces = new Set<string>();

  reserve(reservation: ShopOrderReservation): "reserved" | "existing" | "conflict" {
    const { orderId, onceKey, agreement, instalment } = reservation;
    const previous = this.records.get(orderId);
    if (previous)
      return canonicalJson(previous.reservation) === canonicalJson(reservation)
        ? "existing"
        : "conflict";
    const due = JSON.stringify([agreement, instalment]);
    if (this.onceKeys.has(onceKey) || this.instalments.has(due)) return "conflict";
    this.onceKeys.add(onceKey);
    this.instalments.add(due);
    this.records.set(orderId, { reservation: structuredClone(reservation) });
    return "reserved";
  }

  get(orderId: string): ShopOrderRecord | undefined {
    return structuredClone(this.records.get(orderId));
  }

  saveSigned(orderId: string, order: StoredShopOrder): void {
    const record = this.records.get(orderId);
    if (!record || record.order || order.facts.id !== orderId)
      throw new Error("Cannot persist signed order");
    record.order = structuredClone(order);
  }

  saveReceipt(orderId: string, receipt: StoredShopReceipt): StoredShopReceipt {
    const record = this.records.get(orderId);
    if (!record?.order) throw new Error("Missing signed order");
    record.receipt ??= structuredClone(receipt);
    return structuredClone(record.receipt);
  }

  accept(
    orderId: string,
    nonceKey: string,
    confirmation: Omit<ShopOrderAcceptance, "state">,
  ): boolean {
    const record = this.records.get(orderId);
    if (!record?.order || record.acceptance || this.acceptedNonces.has(nonceKey)) return false;
    record.acceptance = { ...structuredClone(confirmation), state: "completed" };
    this.acceptedNonces.add(nonceKey);
    return true;
  }

  voidCompletion(orderId: string): void {
    const acceptance = this.records.get(orderId)?.acceptance;
    if (!acceptance) throw new Error("Missing accepted order");
    acceptance.state = "reconciliation-required";
  }
}
