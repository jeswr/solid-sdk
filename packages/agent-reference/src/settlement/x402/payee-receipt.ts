// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { calculateJwkThumbprint } from "jose";
import { z } from "zod";
import { canonicalJson } from "../../core/canonical.js";
import {
  loadSigningKey,
  type PublicKeyRecord,
  type SigningKey,
  signCompact,
} from "../../mechanisms/jws.js";
import { verifyIdentity, verifySigningHandle } from "../adapter.js";
import { addressSchema, bytes32Schema } from "../eip3009.js";
import { decodeBase64url } from "../http.js";
import { BASE_SEPOLIA_USDC, realRequirementsSchema } from "./real-objects.js";

export const PAYEE_RECEIPT_PROFILE =
  "x402-payee-signed-onchain (proposed, outside conformance profile)";
const receiptType = "errand-x402-payee-receipt+jws";

const keyBytes = z
  .string()
  .length(43)
  .refine((value) => {
    try {
      return decodeBase64url(value, 32).length === 32;
    } catch {
      return false;
    }
  });
const publicJwkSchema = z.strictObject({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: keyBytes,
});
const privateJwkSchema = publicJwkSchema.extend({
  d: keyBytes,
  kid: z.string().optional(),
  alg: z.literal("EdDSA").optional(),
  ext: z.boolean().optional(),
  use: z.literal("sig").optional(),
  key_ops: z.tuple([z.literal("sign")]).optional(),
});
export type ShopPublicJwk = z.infer<typeof publicJwkSchema>;

export async function shopReceiptIdentity(jwk: unknown): Promise<PublicKeyRecord> {
  try {
    const publicJwk = Object.freeze(publicJwkSchema.parse(jwk));
    return { alg: "EdDSA", kid: await calculateJwkThumbprint(publicJwk), publicJwk };
  } catch {
    throw new Error("Invalid shop public signing key");
  }
}

export async function loadShopSigningKey(jwk: unknown): Promise<SigningKey> {
  try {
    const { kty, crv, x, d } = privateJwkSchema.parse(jwk);
    const key = await loadSigningKey({ kty, crv, x, d }, "EdDSA");
    await verifySigningHandle(key, key);
    return key;
  } catch {
    throw new Error("Invalid shop signing key");
  }
}

const receiptSchema = z.strictObject({
  profile: z.literal(PAYEE_RECEIPT_PROFILE),
  txHash: bytes32Schema,
  network: z.literal(BASE_SEPOLIA_USDC.network),
  asset: realRequirementsSchema.shape.asset,
  payer: addressSchema,
  payTo: addressSchema,
  amount: realRequirementsSchema.shape.amount,
  nonce: bytes32Schema,
  resource: z.url(),
  orderId: z.string().min(1).max(1024),
});
export type PayeeReceipt = z.infer<typeof receiptSchema>;

export async function signPayeeReceipt(key: SigningKey, claims: PayeeReceipt): Promise<string> {
  try {
    if (key.alg !== "EdDSA") throw new Error();
    publicJwkSchema.parse(key.publicJwk);
    return await signCompact(key, receiptType, receiptSchema.parse(claims));
  } catch {
    throw new Error("Could not sign shop receipt");
  }
}

/** The identity must come from the host's authenticated shop identity document. */
export async function verifyPayeeReceipt(
  jws: string,
  identity: PublicKeyRecord,
  expected: PayeeReceipt,
): Promise<PayeeReceipt> {
  try {
    const pinned = await shopReceiptIdentity(identity.publicJwk);
    if (pinned.kid !== identity.kid || identity.alg !== pinned.alg) throw new Error();
    const claims = receiptSchema.parse(await verifyIdentity(jws, pinned, receiptType));
    if (canonicalJson(claims) !== canonicalJson(receiptSchema.parse(expected))) throw new Error();
    return claims;
  } catch {
    throw new Error("Invalid shop receipt");
  }
}
