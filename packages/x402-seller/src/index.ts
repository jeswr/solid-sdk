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
import type { ExpectedTransfer } from "@jeswr/agent-reference/settlement/x402/onchain";
import {
  loadShopSigningKey,
  PAYEE_RECEIPT_PROFILE,
  type ShopPublicJwk,
  shopReceiptIdentity,
  signPayeeReceipt,
} from "@jeswr/agent-reference/settlement/x402/payee-receipt";
import {
  BASE_SEPOLIA_USDC,
  ERRAND_RESOURCE_BINDING,
  errandBindingSchema,
  facilitatorVerificationSchema,
  matchesSettlement,
  type PaymentRequirements,
  type PaymentResource,
  type RealSettlementResponse,
  realHeaders,
  realRequirementsSchema,
  realSettlementResponseSchema,
  resourceNonce,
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
          extensions: { [ERRAND_RESOURCE_BINDING]: true },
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
  validAfter: string;
  validBefore: string;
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
      const checked = validatePayment(header, priced, time);
      if (!checked) return Response.json({ error: "invalid_payload" }, { status: 400 });
      const { payload, binding } = checked;
      const { orderId, termsDigest } = binding;
      const auth = payload.payload.authorization;
      // The commitment is only interpreted by Errand. Keep caller-controlled extensions
      // out of upstream facilitator hooks such as gas sponsorship.
      const facilitatorPayment = { ...payload, extensions: undefined };
      const nonceKey = authorizationOnceKey(BASE_SEPOLIA_USDC.domain, auth);
      let claim: Awaited<ReturnType<NonceStore["claim"]>>;
      try {
        claim = await nonces.claim({
          key: nonceKey,
          fingerprint: digestOf(header),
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

        const expected: ExpectedTransfer = {
          network: requirements.network,
          asset: requirements.asset.toLowerCase(),
          payer: auth.from.toLowerCase(),
          payTo: auth.to.toLowerCase(),
          amount: auth.value,
          nonce: auth.nonce.toLowerCase(),
        };
        const check = (txHash?: string) =>
          confirmOnChain?.({
            expected: { ...expected },
            validAfter: auth.validAfter,
            validBefore: auth.validBefore,
            txHash,
          });
        let txHash = retry.settlement?.success ? retry.settlement.transaction : undefined;
        // A facilitator may reject /verify on the consumed nonce. Check the chain, if configured,
        // or retry /settle with exactly the original authorization.
        const recovered = attemptedSettlement && !txHash ? await check() : undefined;
        txHash ??= recovered;
        if (txHash === undefined) {
          const settleTime = now();
          if (!validWindow(auth, settleTime, requirements.maxTimeoutSeconds))
            return failedPayment("invalid_payload");
          attemptedSettlement = true;
          const settlement = realSettlementResponseSchema.parse(
            await facilitator.settle(
              structuredClone(facilitatorPayment),
              settleTime,
              structuredClone(requirements),
            ),
          );
          if (!matchesSettlement(settlement, payload)) throw new Error();
          retry.settlement = { ...settlement, extensions: undefined };
          if (!settlement.success) return failureFrom(settlement);
          txHash = settlement.transaction;
        }
        txHash = bytes32Schema.parse(txHash).toLowerCase();
        if (
          confirmOnChain &&
          recovered === undefined &&
          (await check(txHash))?.toLowerCase() !== txHash
        )
          throw new Error();

        const receipt = {
          profile: PAYEE_RECEIPT_PROFILE,
          jws: await signPayeeReceipt(key, {
            ...expected,
            profile: PAYEE_RECEIPT_PROFILE,
            txHash,
            resource: resource.url,
            orderId,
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
      } catch {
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

function validatePayment(header: string, priced: PricedResource, now: number) {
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
    const binding = errandBindingSchema.parse(payload.extensions?.[ERRAND_RESOURCE_BINDING]);
    // Recompute the signed nonce to prevent reuse at a different same-price resource.
    if (
      auth.nonce.toLowerCase() !== resourceNonce(priced.method, priced.resource.url, binding) ||
      recoverAuthorization(BASE_SEPOLIA_USDC.domain, auth, signature) !== auth.from.toLowerCase()
    )
      return undefined;
    return { payload, binding };
  } catch {
    return undefined;
  }
}
