// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import type { PublicKeyRecord } from "../../mechanisms/jws.js";
import { SettlementError } from "../adapter.js";
import { authorizationOnceKey } from "../eip3009.js";
import type { HttpExchange } from "../http.js";
import {
  boundedFetch,
  type FetchFn,
  readBoundedJson,
  transportUrl,
  x402Transport,
} from "./network-io.js";
import {
  confirmTransferOnChain,
  reconcileTransferOnChain,
  type TransferConfirmation,
} from "./onchain.js";
import {
  PAYEE_RECEIPT_PROFILE,
  type PayeeReceipt,
  type PayeeReceiptBinding,
  verifyPayeeReceipt,
} from "./payee-receipt.js";
import {
  BASE_SEPOLIA_USDC,
  type PaymentPayload,
  type RealSettlementResponse,
  realHeaders,
  X402_HEADERS,
} from "./real-objects.js";

export interface X402HttpOptions {
  /** The shop origin whose identity and account the host has already authenticated. */
  origin: string;
  rpcUrl: string;
  fetch?: FetchFn;
  rpcFetch?: FetchFn;
  minimumConfirmations: number;
  /** Share a durable, atomically updated store across payer instances to reject receipt replay. */
  seenNonces: SeenNonceStore;
}

export interface ShopPaymentResult {
  exchange: HttpExchange;
  receipt: PayeeReceipt;
  receiptJws: string;
  confirmation: TransferConfirmation;
  supportingEvidence?: RealSettlementResponse;
}

/** Atomically record a new rail/asset/payer/nonce key and return false if it already exists. */
export interface SeenNonceStore {
  claim(key: string): boolean | Promise<boolean>;
}

/** Suitable for tests and a single process. */
export class InMemorySeenNonceStore implements SeenNonceStore {
  private readonly keys = new Set<string>();

  claim(key: string): boolean {
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    return true;
  }
}

export class SettledWithoutReceiptError extends SettlementError {
  constructor(readonly txHash: string) {
    super("settled-without-receipt");
  }
}

interface ApprovedPayment {
  orderId: string;
  termsDigest: string;
  payTo: string;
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
  private readonly seenNonces: SeenNonceStore;

  constructor(options: X402HttpOptions) {
    try {
      const origin = transportUrl(options.origin);
      if (origin.pathname !== "/" || origin.search) throw new Error();
      this.origin = origin.origin;
      this.rpcUrl = transportUrl(options.rpcUrl).href;
      this.issueRequest = options.fetch ?? x402Transport(origin, timeoutMs, 65_536);
      this.rpcFetch = options.rpcFetch;
      this.minimumConfirmations = options.minimumConfirmations;
      this.seenNonces = options.seenNonces;
      if (typeof this.seenNonces?.claim !== "function") throw new Error();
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

  claimReceipt(payload: PaymentPayload): boolean | Promise<boolean> {
    return this.seenNonces.claim(
      authorizationOnceKey(BASE_SEPOLIA_USDC.domain, payload.payload.authorization),
    );
  }

  async settle(
    request: Request,
    signature: string,
    payload: PaymentPayload,
    approved: ApprovedPayment,
  ): Promise<ShopPaymentResult> {
    const auth = payload.payload.authorization;
    const { asset, network } = payload.accepted;
    const expected: PayeeReceiptBinding = {
      profile: PAYEE_RECEIPT_PROFILE,
      network,
      asset: asset.toLowerCase(),
      payer: auth.from.toLowerCase(),
      payTo: approved.payTo.toLowerCase(),
      amount: auth.value,
      nonce: auth.nonce.toLowerCase(),
      resource: request.url,
      orderId: approved.orderId,
      termsDigest: approved.termsDigest,
    };
    if (expected.payTo !== auth.to.toLowerCase()) throw new Error("Unbound shop recipient");
    const rpc = { rpcUrl: this.rpcUrl, fetch: this.rpcFetch };
    const retryable = () => approved.now() < Number(auth.validBefore);
    const reconcile = async () => {
      const result = await reconcileTransferOnChain({
        ...rpc,
        expected,
        validAfter: auth.validAfter,
        validBefore: auth.validBefore,
      });
      if (result.state === "settled") throw new SettledWithoutReceiptError(result.txHash);
    };
    if (!retryable()) {
      await reconcile();
      throw new Error("Shop authorization expired");
    }
    for (const retry of [false, true]) {
      try {
        return await this.sendPayment(request, signature, expected, approved);
      } catch (error) {
        await reconcile();
        if (retry || !retryable()) throw error;
      }
    }
    throw new Error("Shop receipt unavailable");
  }

  private async sendPayment(
    request: Request,
    signature: string,
    expected: PayeeReceiptBinding,
    approved: ApprovedPayment,
  ): Promise<ShopPaymentResult> {
    const { body, evidenceHeader } = await boundedFetch(
      this.issueRequest,
      request,
      { headers: { [X402_HEADERS.signature]: signature } },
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
      !("jws" in body.receipt) ||
      typeof body.receipt.jws !== "string" ||
      !("profile" in body.receipt) ||
      body.receipt.profile !== PAYEE_RECEIPT_PROFILE
    )
      throw new Error("Missing shop receipt");

    const receiptJws = body.receipt.jws;
    const receipt = await verifyPayeeReceipt(
      receiptJws,
      approved.identity,
      expected,
      approved.now(),
    );
    const confirmation = await confirmTransferOnChain({
      rpcUrl: this.rpcUrl,
      fetch: this.rpcFetch,
      txHash: receipt.txHash,
      expected,
      minimumConfirmations: this.minimumConfirmations,
    });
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
      receipt,
      receiptJws,
      confirmation,
      supportingEvidence,
    };
  }
}
