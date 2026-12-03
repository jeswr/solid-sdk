// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import type { PublicKeyRecord } from "../../mechanisms/jws.js";
import type { HttpExchange } from "../http.js";
import {
  boundedFetch,
  type FetchFn,
  readBoundedJson,
  transportUrl,
  x402Transport,
} from "./network-io.js";
import { confirmTransferOnChain, type TransferConfirmation } from "./onchain.js";
import { PAYEE_RECEIPT_PROFILE, type PayeeReceipt, verifyPayeeReceipt } from "./payee-receipt.js";
import {
  matchesSettlement,
  type PaymentPayload,
  realHeaders,
  X402_HEADERS,
} from "./real-objects.js";

export interface X402HttpOptions {
  /** The shop origin whose identity and account the host has already authenticated. */
  origin: string;
  rpcUrl: string;
  fetch?: FetchFn;
  rpcFetch?: FetchFn;
  minimumConfirmations?: number;
}

export interface ShopPaymentResult {
  exchange: HttpExchange;
  receipt: PayeeReceipt;
  receiptJws: string;
  confirmation: TransferConfirmation;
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
      this.minimumConfirmations = options.minimumConfirmations ?? 1;
      if (!Number.isSafeInteger(this.minimumConfirmations) || this.minimumConfirmations < 1)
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

  async settle(
    request: Request,
    signature: string,
    payload: PaymentPayload,
    orderId: string,
    identity: PublicKeyRecord,
  ): Promise<ShopPaymentResult> {
    const { authorization: auth } = payload.payload;
    const { asset, network } = payload.accepted;
    const { body, header, settlement } = await boundedFetch(
      this.issueRequest,
      request,
      {
        headers: { [X402_HEADERS.signature]: signature },
      },
      async (response, signal) => {
        const header = response.headers.get(X402_HEADERS.response);
        if (response.status !== 200 || header === null) {
          void response.body?.cancel().catch(() => {});
          throw new Error("Shop did not return a settlement");
        }
        const settlement = realHeaders.parseResponse(header);
        if (!settlement.success || !matchesSettlement(settlement, payload)) throw new Error();
        return { header, settlement, body: await readBoundedJson(response, 65_536, signal) };
      },
      timeoutMs,
    );
    if (
      typeof body !== "object" ||
      body === null ||
      !("receipt" in body) ||
      typeof body.receipt !== "object" ||
      body.receipt === null ||
      !("jws" in body.receipt) ||
      typeof body.receipt.jws !== "string" ||
      !("profile" in body.receipt) ||
      body.receipt.profile !== PAYEE_RECEIPT_PROFILE
    )
      throw new Error("Missing shop receipt");
    const expected: PayeeReceipt = {
      profile: PAYEE_RECEIPT_PROFILE,
      txHash: settlement.transaction.toLowerCase(),
      network,
      asset: asset.toLowerCase(),
      payer: auth.from.toLowerCase(),
      payTo: auth.to.toLowerCase(),
      amount: auth.value,
      nonce: auth.nonce.toLowerCase(),
      resource: request.url,
      orderId,
    };
    const receiptJws = body.receipt.jws;
    const receipt = await verifyPayeeReceipt(receiptJws, identity, expected);
    const confirmation = await confirmTransferOnChain({
      rpcUrl: this.rpcUrl,
      fetch: this.rpcFetch,
      txHash: receipt.txHash,
      expected,
      minimumConfirmations: this.minimumConfirmations,
    });
    return {
      exchange: {
        method: request.method,
        path: this.path(request),
        status: 200,
        headers: { [X402_HEADERS.response]: header },
        body,
      },
      receipt,
      receiptJws,
      confirmation,
    };
  }
}
