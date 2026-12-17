// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { canonicalJson, digestOf } from "@jeswr/agent-reference/core/canonical";
import {
  type Authorization,
  authorizationOnceKey,
  bytes32Schema,
  recoverAuthorization,
} from "@jeswr/agent-reference/settlement/eip3009";
import type { FacilitatorClient } from "@jeswr/agent-reference/settlement/x402/facilitator-http";
import { transportUrl } from "@jeswr/agent-reference/settlement/x402/network-io";
import {
  type ExpectedTransfer,
  OnchainEvidenceError,
} from "@jeswr/agent-reference/settlement/x402/onchain";
import {
  ANSWERABLE_ORDER_HEADER,
  verifyOrderMessage,
} from "@jeswr/agent-reference/settlement/x402/order-message";
import {
  loadShopSigningKey,
  PAYEE_RECEIPT_PROFILE,
  type ShopPublicJwk,
  shopReceiptIdentity,
  signPayeeReceipt,
} from "@jeswr/agent-reference/settlement/x402/payee-receipt";
import {
  BASE_SEPOLIA_USDC,
  facilitatorVerificationSchema,
  type PaymentRequirements,
  type PaymentResource,
  type RealSettlementResponse,
  realHeaders,
  realRequirementsSchema,
  realSettlementResponseSchema,
  X402_HEADERS,
} from "@jeswr/agent-reference/settlement/x402/real-objects";
import { InMemoryNonceStore, type NonceStore, type StoredReply } from "./nonce-store.js";

export {
  type ClaimResult,
  InMemoryNonceStore,
  type NonceClaim,
  type NonceStore,
  type SettlementRetry,
  type StoredReply,
} from "./nonce-store.js";

export interface PricedResource {
  method: "GET" | "POST";
  resource: PaymentResource;
  requirements: PaymentRequirements;
}

export function pricedResource({
  method,
  url,
  description,
  amount,
  payTo,
  maxTimeoutSeconds = 60,
}: {
  method: PricedResource["method"];
  url: string;
  description: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds?: number;
}): PricedResource {
  const { asset, network, domain } = BASE_SEPOLIA_USDC;
  try {
    if (!["GET", "POST"].includes(method)) throw new Error();
    return {
      method,
      resource: { url: transportUrl(url).href, description, mimeType: "application/json" },
      requirements: realRequirementsSchema.parse({
        scheme: "exact",
        network,
        amount,
        asset,
        payTo,
        maxTimeoutSeconds,
        extra: { name: domain.name, version: domain.version },
      }),
    };
  } catch {
    throw new Error("Invalid priced resource");
  }
}

export function paymentRequired(resource: PricedResource): Response {
  const error = "PAYMENT-SIGNATURE header is required";
  return Response.json(
    { error },
    {
      status: 402,
      headers: {
        [X402_HEADERS.required]: realHeaders.encodeRequired({
          x402Version: 2,
          resource: resource.resource,
          accepts: [resource.requirements],
          error,
        }),
        "Cache-Control": "no-store",
      },
    },
  );
}

function failedPayment(errorReason: string, transaction = ""): Response {
  return Response.json(
    { error: errorReason },
    {
      status: 402,
      headers: {
        [X402_HEADERS.response]: realHeaders.encodeResponse({
          success: false,
          transaction,
          network: BASE_SEPOLIA_USDC.network,
          errorReason,
        }),
        "Cache-Control": "no-store",
      },
    },
  );
}

function replyTo(reply: StoredReply): Response {
  return new Response(reply.body, {
    status: 200,
    headers: {
      ...(reply.paymentResponse === undefined
        ? {}
        : { [X402_HEADERS.response]: reply.paymentResponse }),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function failureFrom(settlement: RealSettlementResponse): Response {
  if (settlement.errorReason === "settlement_pending")
    return failedPayment("settlement_pending", settlement.transaction);
  if (settlement.errorReason === "insufficient_funds") return failedPayment("insufficient_funds");
  return failedPayment("invalid_payload");
}

export interface ChainCheck {
  expected: ExpectedTransfer;
  txHash?: string;
}

/** Confirm the supplied transaction or discover a matching transfer on retry. */
export type ConfirmOnChain = (payment: ChainCheck) => Promise<string | undefined>;

export interface SellerOptions {
  facilitator: FacilitatorClient;
  signingJwk: unknown;
  nonces?: NonceStore;
  confirmOnChain?: ConfirmOnChain;
  /** Unix seconds. */
  now?: () => number;
}

export interface X402Seller {
  readonly publicJwk: ShopPublicJwk;
  /**
   * fulfill prepares the resource after verify. Keep it free of irreversible effects
   * until the returned settlement response is successful.
   */
  handle(
    request: Request,
    priced: PricedResource,
    fulfill: (orderId: string) => Record<string, unknown> | Promise<Record<string, unknown>>,
  ): Promise<Response>;
}

export async function createX402Seller({
  facilitator,
  signingJwk,
  nonces = new InMemoryNonceStore(),
  confirmOnChain,
  now = () => Math.floor(Date.now() / 1000),
}: SellerOptions): Promise<X402Seller> {
  const key = await loadShopSigningKey(signingJwk);
  const identity = await shopReceiptIdentity(key.publicJwk);
  const publicJwk = identity.publicJwk as ShopPublicJwk;

  return {
    publicJwk,
    async handle(request, priced, fulfill) {
      // Snapshot price and resource so async facilitator calls cannot observe a different sale.
      priced = structuredClone(priced);
      const { method, resource, requirements } = priced;
      if (request.method !== method || request.url !== resource.url)
        return Response.json({ error: "Resource does not match request" }, { status: 400 });
      const header = request.headers.get(X402_HEADERS.signature);
      if (header === null) return paymentRequired(priced);

      const time = now();
      const correlation = request.headers.get(ANSWERABLE_ORDER_HEADER);
      const checked = correlation && validatePayment(header, correlation, priced, time);
      if (!checked) return Response.json({ error: "invalid_payload" }, { status: 400 });
      const { payload, binding } = checked;
      const { orderId, agreement, termsDigest } = binding;
      const auth = payload.payload.authorization;
      // Keep caller-controlled extensions out of upstream hooks such as gas sponsorship.
      const facilitatorPayment = { ...payload, extensions: undefined };
      const nonceKey = authorizationOnceKey(BASE_SEPOLIA_USDC.domain, auth);
      let claim: Awaited<ReturnType<NonceStore["claim"]>>;
      try {
        claim = await nonces.claim({
          key: nonceKey,
          fingerprint: digestOf([header, correlation]),
          expiresAt: Number(auth.validBefore),
          now: time,
        });
      } catch {
        return Response.json({ error: "Nonce store unavailable" }, { status: 503 });
      }
      if (claim.state === "complete") return replyTo(claim.reply);
      if (claim.state !== "claimed") {
        return Response.json(
          { error: "Authorization unavailable" },
          {
            status: claim.state === "full" ? 503 : 409,
          },
        );
      }

      let retry = claim.retry;
      let attemptedSettlement = retry !== undefined;
      let completed = false;
      try {
        const expected: ExpectedTransfer = {
          network: requirements.network,
          asset: requirements.asset,
          authorization: auth,
          signature: payload.payload.signature,
        };
        const check = (txHash?: string) => confirmOnChain?.({ expected, txHash });
        const hint = () => retry?.settlement?.transaction || undefined;
        let txHash: string | undefined;
        // A store with no record of this authorization may be another instance, or a restart,
        // after this exact signed authorization already settled. Confirm that on chain before
        // verify, which would refuse the used nonce and leave the payer without a receipt.
        if (!retry && confirmOnChain) {
          txHash = await check();
          if (txHash !== undefined) {
            attemptedSettlement = true;
            const order = JSON.stringify(await fulfill(orderId));
            if (order === undefined) throw new Error();
            retry = { order };
          }
        }
        if (!retry) {
          const verification = facilitatorVerificationSchema.parse(
            await facilitator.verify(
              structuredClone(facilitatorPayment),
              time,
              structuredClone(requirements),
            ),
          );
          if (
            !verification.isValid ||
            (verification.payer !== undefined &&
              verification.payer.toLowerCase() !== auth.from.toLowerCase())
          )
            return failedPayment(
              verification.invalidReason === "insufficient_funds"
                ? "insufficient_funds"
                : "invalid_payload",
            );

          // Check serializability before the first settlement attempt and reuse the order on retry.
          const order = JSON.stringify(await fulfill(orderId));
          if (order === undefined) throw new Error();
          retry = { order };
        }

        if (txHash === undefined && attemptedSettlement && confirmOnChain)
          txHash = await check(hint());
        if (txHash === undefined && !confirmOnChain && retry.settlement?.success)
          txHash = retry.settlement.transaction;
        if (txHash === undefined) {
          const settleTime = now();
          if (!validWindow(auth, settleTime, requirements.maxTimeoutSeconds))
            return failedPayment("invalid_payload");
          attemptedSettlement = true;
          let settlement: RealSettlementResponse | undefined;
          try {
            settlement = realSettlementResponseSchema.parse(
              await facilitator.settle(
                structuredClone(facilitatorPayment),
                settleTime,
                structuredClone(requirements),
              ),
            );
            retry.settlement = { ...settlement, extensions: undefined };
          } catch (error) {
            if (!confirmOnChain) throw error;
          }
          if (confirmOnChain) txHash = await check(hint());
          else if (settlement?.success) txHash = settlement.transaction;
          if (txHash === undefined) {
            if (settlement) return failureFrom(settlement);
            throw new Error();
          }
        }
        txHash = bytes32Schema.parse(txHash).toLowerCase();

        const receipt = {
          type: "receipt",
          profile: PAYEE_RECEIPT_PROFILE,
          jws: await signPayeeReceipt(key, {
            network: expected.network,
            asset: expected.asset.toLowerCase(),
            payer: auth.from.toLowerCase(),
            payTo: auth.to.toLowerCase(),
            amount: auth.value,
            nonce: auth.nonce.toLowerCase(),
            audience: binding.payer,
            configuration: binding.configuration,
            txHash,
            resource: resource.url,
            orderId,
            agreement,
            termsDigest,
            iat: now(),
          }),
        };
        const reply = {
          body: JSON.stringify({ order: JSON.parse(retry.order), receipt }),
          paymentResponse: retry.settlement && realHeaders.encodeResponse(retry.settlement),
        };
        await nonces.complete(nonceKey, claim.token, reply);
        completed = true;
        return replyTo(reply);
      } catch (error) {
        if (error instanceof OnchainEvidenceError && error.reason === "pending") {
          const transaction = retry?.settlement?.transaction;
          return transaction
            ? failedPayment("settlement_pending", transaction)
            : Response.json({ error: "settlement_pending" }, { status: 503 });
        }
        return Response.json({ error: "Payment processing failed" }, { status: 502 });
      } finally {
        if (!completed) {
          try {
            if (attemptedSettlement && retry) await nonces.retry(nonceKey, claim.token, retry);
            else await nonces.release(nonceKey, claim.token);
          } catch {
            // Leave the reservation to expire if the store is unavailable.
          }
        }
      }
    },
  };
}

function validWindow(
  auth: Pick<Authorization, "validAfter" | "validBefore">,
  now: number,
  maxTimeoutSeconds: number,
): boolean {
  if (!Number.isSafeInteger(now) || now < 0) return false;
  const start = BigInt(auth.validAfter);
  const end = BigInt(auth.validBefore);
  const current = BigInt(now);
  return start < current && current < end && end - current <= BigInt(maxTimeoutSeconds);
}

function validatePayment(header: string, correlation: string, priced: PricedResource, now: number) {
  try {
    const requirements = realRequirementsSchema.parse(priced.requirements);
    const payload = realHeaders.parseSignature(header);
    const { authorization: auth, signature } = payload.payload;
    if (
      canonicalJson(payload.accepted) !== canonicalJson(requirements) ||
      canonicalJson(payload.resource) !== canonicalJson(priced.resource) ||
      auth.to.toLowerCase() !== requirements.payTo.toLowerCase() ||
      auth.value !== requirements.amount ||
      !validWindow(auth, now, requirements.maxTimeoutSeconds)
    )
      return undefined;
    if (recoverAuthorization(BASE_SEPOLIA_USDC.domain, auth, signature) !== auth.from.toLowerCase())
      return undefined;
    const binding = verifyOrderMessage(correlation, {
      method: priced.method,
      resource: priced.resource.url,
      network: requirements.network,
      asset: requirements.asset,
      nonce: auth.nonce,
      authorizer: auth.from,
    });
    return { payload, binding };
  } catch {
    return undefined;
  }
}
