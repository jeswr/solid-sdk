// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { canonicalJson } from "../../core/canonical.js";
import type { PaymentData } from "../../model/payment.js";
import type { HttpExchange } from "../http.js";
import type { ProtocolObjects } from "../types.js";
import type { TransferConfirmation } from "./onchain.js";
import type { PayeeReceipt } from "./payee-receipt.js";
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
  /** Unix seconds when the authorization was signed. Older records lack this field. */
  signedAt?: number;
  payload: PaymentPayload;
  objects: ProtocolObjects;
}

export interface StoredShopReceipt {
  receiptJws: string;
  exchange: HttpExchange;
  supportingEvidence?: RealSettlementResponse;
}

export interface AdmittedShopReceipt extends StoredShopReceipt {
  statement: PayeeReceipt;
}

export interface ShopOrderAcceptance {
  txHash: string;
  confirmation: TransferConfirmation;
  state: "completed";
}

export interface ShopOrderRecord {
  reservation: ShopOrderReservation;
  revision: number;
  order?: StoredShopOrder;
  receipt?: AdmittedShopReceipt;
  otherReceipts?: AdmittedShopReceipt[];
  acceptance?: ShopOrderAcceptance;
  orphaned?: ShopOrderAcceptance;
}

type MaybePromise<T> = T | Promise<T>;

/** Host-owned durable state. Mutations must be atomic across all payer instances. */
export interface ShopOrderStore {
  /** Uniquely reserve order ID, once-key and (agreement, instalment). Reservations never expire. */
  reserve(reservation: ShopOrderReservation): MaybePromise<"reserved" | "existing" | "conflict">;
  get(orderId: string): MaybePromise<ShopOrderRecord | undefined>;
  /** Write a reserved order exactly once, before any signed bytes can be dispatched. */
  saveSigned(orderId: string, order: StoredShopOrder): MaybePromise<void>;
  /** Retain admitted statements for distinct transactions while the order is waiting. */
  saveReceipt(orderId: string, receipt: AdmittedShopReceipt): MaybePromise<void>;
  /** Atomically allow one acceptance per order and per chain/token/authorizer/nonce. */
  accept(
    orderId: string,
    revision: number,
    nonceKey: string,
    confirmation: Omit<ShopOrderAcceptance, "state">,
    receipt: AdmittedShopReceipt,
  ): MaybePromise<boolean>;
  /** Clear both active acceptance keys in one step, keeping the reservation and statement. */
  voidCompletion(orderId: string, revision: number, nonceKey: string): MaybePromise<boolean>;
}

/** Test-only, single-process store. Production payers require durable storage. */
export class InMemoryShopOrderStore implements ShopOrderStore {
  private readonly records = new Map<string, ShopOrderRecord>();
  private readonly onceKeys = new Set<string>();
  private readonly instalments = new Set<string>();
  private readonly acceptedNonces = new Map<string, string>();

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
    this.records.set(orderId, { reservation: structuredClone(reservation), revision: 0 });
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

  saveReceipt(orderId: string, receipt: AdmittedShopReceipt): void {
    const record = this.records.get(orderId);
    if (!record?.order) throw new Error("Missing signed order");
    if (record.acceptance) return;
    if (!record.receipt) {
      record.receipt = structuredClone(receipt);
    } else if (
      record.receipt.statement.txHash !== receipt.statement.txHash &&
      !record.otherReceipts?.some(({ statement }) => statement.txHash === receipt.statement.txHash)
    ) {
      record.otherReceipts ??= [];
      record.otherReceipts.push(structuredClone(receipt));
    }
  }

  accept(
    orderId: string,
    revision: number,
    nonceKey: string,
    confirmation: Omit<ShopOrderAcceptance, "state">,
    receipt: AdmittedShopReceipt,
  ): boolean {
    const record = this.records.get(orderId);
    if (
      !record?.order ||
      record.revision !== revision ||
      record.acceptance ||
      this.acceptedNonces.has(nonceKey)
    )
      return false;
    if (record.receipt && record.receipt.statement.txHash !== receipt.statement.txHash) {
      const previous = record.receipt;
      record.otherReceipts = [
        previous,
        ...(record.otherReceipts ?? []).filter(
          ({ statement }) => statement.txHash !== receipt.statement.txHash,
        ),
      ];
    }
    record.receipt = structuredClone(receipt);
    record.acceptance = { ...structuredClone(confirmation), state: "completed" };
    record.orphaned = undefined;
    record.revision++;
    this.acceptedNonces.set(nonceKey, orderId);
    return true;
  }

  voidCompletion(orderId: string, revision: number, nonceKey: string): boolean {
    const record = this.records.get(orderId);
    if (
      !record?.acceptance ||
      record.revision !== revision ||
      this.acceptedNonces.get(nonceKey) !== orderId
    )
      return false;
    record.orphaned = record.acceptance;
    record.acceptance = undefined;
    record.revision++;
    this.acceptedNonces.delete(nonceKey);
    return true;
  }
}
