// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import type { PublicKeyRecord } from "../../mechanisms/jws.js";
import { SettlementError } from "../adapter.js";
import type { HttpExchange } from "../http.js";
import {
  boundedFetch,
  type FetchFn,
  readBoundedJson,
  transportUrl,
  x402Transport,
} from "./network-io.js";
import {
  checkRecordedBlock,
  confirmTransferOnChain,
  type ExpectedTransfer,
  reconcileTransferOnChain,
  type TransferConfirmation,
  validConfirmationDepth,
} from "./onchain.js";
import { ANSWERABLE_ORDER_HEADER } from "./order-message.js";
import type { ShopOrderStore, StoredShopOrder, StoredShopReceipt } from "./order-store.js";
import { PAYEE_RECEIPT_PROFILE, type PayeeReceipt, verifyPayeeReceipt } from "./payee-receipt.js";
import { type RealSettlementResponse, realHeaders, X402_HEADERS } from "./real-objects.js";

export interface X402HttpOptions {
  /** The shop origin whose identity and account the host has already authenticated. */
  origin: string;
  rpcUrl: string;
  fetch?: FetchFn;
  rpcFetch?: FetchFn;
  minimumConfirmations: number;
  /** Share a durable order store across payer instances. */
  orders: ShopOrderStore;
}

export interface ShopPaymentResult extends StoredShopReceipt {
  receipt: PayeeReceipt;
  confirmation: TransferConfirmation;
}

export class SettledWithoutReceiptError extends SettlementError {
  constructor(readonly txHash: string) {
    super("settled-without-receipt");
  }
}

interface ApprovedPayment {
  agreement: string;
  identity: PublicKeyRecord;
  now: () => number;
}

const timeoutMs = 50_000;

export class ShopHttpTransport {
  private readonly origin: string;
  private readonly issueRequest: FetchFn;
  private readonly rpcFetch?: FetchFn;
  private readonly rpcUrl: string;
  private readonly minimumConfirmations: number;

  constructor(options: X402HttpOptions) {
    try {
      const origin = transportUrl(options.origin);
      if (origin.pathname !== "/" || origin.search) throw new Error();
      this.origin = origin.origin;
      this.rpcUrl = transportUrl(options.rpcUrl).href;
      this.issueRequest = options.fetch ?? x402Transport(origin, timeoutMs, 65_536);
      this.rpcFetch = options.rpcFetch;
      this.minimumConfirmations = options.minimumConfirmations;
      const store = options.orders;
      if (
        !validConfirmationDepth(this.minimumConfirmations) ||
        ![
          store?.reserve,
          store?.get,
          store?.saveSigned,
          store?.saveReceipt,
          store?.accept,
          store?.voidCompletion,
        ].every((method) => typeof method === "function")
      )
        throw new Error();
    } catch {
      throw new Error("Invalid x402 HTTP payer configuration");
    }
  }

  snapshot(input: Request): Request {
    const url = transportUrl(input.url);
    if (
      url.origin !== this.origin ||
      !["GET", "POST"].includes(input.method) ||
      input.body !== null ||
      input.headers.has(ANSWERABLE_ORDER_HEADER) ||
      Object.values(X402_HEADERS).some((name) => input.headers.has(name))
    )
      throw new Error("Invalid shop resource request");
    // Use only the route and method. The shop protocol needs no credentials or caller headers.
    return new Request(url, { method: input.method });
  }

  path(request: Request): string {
    const { pathname, search } = new URL(request.url);
    return pathname + search;
  }

  async quote(request: Request): Promise<HttpExchange> {
    try {
      return await boundedFetch(
        this.issueRequest,
        request,
        {},
        async (response) => {
          const required = response.headers.get(X402_HEADERS.required);
          void response.body?.cancel().catch(() => {});
          if (response.status !== 402 || !required) throw new Error();
          return {
            method: request.method,
            path: this.path(request),
            status: 402,
            headers: { [X402_HEADERS.required]: required },
            body: null,
          };
        },
        timeoutMs,
      );
    } catch {
      throw new Error("Shop did not return a payment request");
    }
  }

  checkRecordedBlock(confirmation: TransferConfirmation) {
    return checkRecordedBlock(
      { rpcUrl: this.rpcUrl, fetch: this.rpcFetch },
      confirmation,
      this.minimumConfirmations,
    );
  }

  private chainOrder(order: StoredShopOrder): ExpectedTransfer {
    return {
      ...order.payload.payload,
      asset: order.payload.accepted.asset,
      network: order.payload.accepted.network,
    };
  }

  reconcile(order: StoredShopOrder, now: number) {
    return reconcileTransferOnChain({
      rpcUrl: this.rpcUrl,
      fetch: this.rpcFetch,
      expected: this.chainOrder(order),
      checkFinality: this.expired(order, now),
      signedAt: order.signedAt,
    });
  }

  expired(order: StoredShopOrder, now: number): boolean {
    return BigInt(now) >= BigInt(order.payload.payload.authorization.validBefore);
  }

  async requestReceipt(
    order: StoredShopOrder,
    signature: string,
    correlation: string,
    now: () => number,
  ): Promise<StoredShopReceipt> {
    const request = this.snapshot(new Request(order.resource, { method: order.method }));
    const { validAfter } = order.payload.payload.authorization;
    for (const retry of [false, true]) {
      const time = now();
      if (this.expired(order, time)) {
        const result = await this.reconcile(order, time);
        if (result.state === "settled") throw new SettledWithoutReceiptError(result.txHash);
        throw new SettlementError(
          result.state === "finalized-unused" ? result.state : "expired-pending",
        );
      }
      if (BigInt(time) <= BigInt(validAfter)) throw new SettlementError("pending");
      try {
        return await this.sendPayment(request, signature, correlation);
      } catch {
        if (this.expired(order, now()) && !retry) continue;
        const result = await this.reconcile(order, now());
        if (result.state === "settled") throw new SettledWithoutReceiptError(result.txHash);
        if (result.state === "finalized-unused") throw new SettlementError(result.state);
        if (this.expired(order, now())) throw new SettlementError("expired-pending");
        if (result.state === "pending" || retry) throw new SettlementError("pending");
      }
    }
    throw new SettlementError("pending");
  }

  /** Recover a receipt for an observed transfer using the original signed headers only. */
  async recoverReceipt(
    order: StoredShopOrder,
    signature: string,
    correlation: string,
    now: number,
  ) {
    if (this.expired(order, now)) throw new SettlementError("expired-pending");
    const request = this.snapshot(new Request(order.resource, { method: order.method }));
    return this.sendPayment(request, signature, correlation);
  }

  private async sendPayment(
    request: Request,
    signature: string,
    correlation: string,
  ): Promise<StoredShopReceipt> {
    const { body, evidenceHeader } = await boundedFetch(
      this.issueRequest,
      request,
      { headers: { [X402_HEADERS.signature]: signature, [ANSWERABLE_ORDER_HEADER]: correlation } },
      async (response, signal) => {
        if (response.status !== 200) {
          void response.body?.cancel().catch(() => {});
          throw new Error("Shop did not return a settlement");
        }
        return {
          evidenceHeader: response.headers.get(X402_HEADERS.response),
          body: await readBoundedJson(response, 65_536, signal),
        };
      },
      timeoutMs,
    );
    if (
      typeof body !== "object" ||
      body === null ||
      !("receipt" in body) ||
      typeof body.receipt !== "object" ||
      body.receipt === null ||
      !("type" in body.receipt) ||
      body.receipt.type !== "receipt" ||
      !("jws" in body.receipt) ||
      typeof body.receipt.jws !== "string" ||
      !("profile" in body.receipt) ||
      body.receipt.profile !== PAYEE_RECEIPT_PROFILE
    )
      throw new Error("Missing shop receipt");

    let supportingEvidence: RealSettlementResponse | undefined;
    if (evidenceHeader !== null) {
      try {
        supportingEvidence = realHeaders.parseResponse(evidenceHeader);
      } catch {
        // An unusable facilitator header cannot invalidate independently verified facts.
      }
    }
    return {
      exchange: {
        method: request.method,
        path: this.path(request),
        status: 200,
        headers:
          supportingEvidence && evidenceHeader !== null
            ? { [X402_HEADERS.response]: evidenceHeader }
            : {},
        body,
      },
      receiptJws: body.receipt.jws,
      supportingEvidence,
    };
  }

  verifyReceipt(order: StoredShopOrder, receiptJws: string, approved: ApprovedPayment) {
    const { authorization, network, asset } = this.chainOrder(order);
    return verifyPayeeReceipt(
      receiptJws,
      approved.identity,
      {
        audience: order.facts.payer,
        configuration: order.receiptPolicy,
        network,
        asset: asset.toLowerCase(),
        payer: authorization.from.toLowerCase(),
        payTo: authorization.to.toLowerCase(),
        amount: authorization.value,
        nonce: authorization.nonce.toLowerCase(),
        resource: order.resource,
        orderId: order.facts.id,
        agreement: approved.agreement,
        termsDigest: order.facts.agreement,
      },
      approved.now(),
    );
  }

  confirmReceipt(order: StoredShopOrder, receipt: PayeeReceipt) {
    return this.confirmTransfer(order, receipt.txHash);
  }

  confirmExpiredTransfer(order: StoredShopOrder, txHash: string) {
    return this.confirmTransfer(order, txHash, true);
  }

  private confirmTransfer(order: StoredShopOrder, txHash: string, requireExpired = false) {
    return confirmTransferOnChain({
      rpcUrl: this.rpcUrl,
      fetch: this.rpcFetch,
      txHash,
      expected: this.chainOrder(order),
      minimumConfirmations: this.minimumConfirmations,
      requireExpired,
    });
  }
}
