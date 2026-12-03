// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { z } from "zod";
import { canonicalJson } from "../../core/canonical.js";
import {
  addressSchema,
  bytes32Schema,
  recoverWalletMessage,
  signatureSchema,
  signWalletMessage,
} from "../eip3009.js";
import { decodeJson, encodeJson } from "../http.js";
import { networkSchema } from "./objects.js";
import { PAYEE_RECEIPT_PROFILE_VERSION } from "./payee-receipt.js";
import { termsDigestSchema } from "./real-objects.js";

export const ANSWERABLE_ORDER_HEADER = "ANSWERABLE-ORDER";

const orderMessage = z.strictObject({
  type: z.literal("x402-onchain-order"),
  version: z.literal(PAYEE_RECEIPT_PROFILE_VERSION),
  orderId: z.string().min(1).max(1024),
  agreement: z.string().min(1).max(1024),
  payer: z.string().min(1).max(1024),
  configuration: z.string().min(1).max(1024),
  termsDigest: termsDigestSchema,
  method: z.enum(["GET", "POST"]),
  resource: z.url(),
  network: networkSchema,
  asset: addressSchema,
  authorizer: addressSchema,
  nonce: bytes32Schema,
});
const signedOrderMessage = z.strictObject({ order: orderMessage, signature: signatureSchema });
type OrderMessage = z.infer<typeof orderMessage>;

export function validateOrderMessage(claims: Omit<OrderMessage, "type" | "version">) {
  return orderMessage.parse({
    ...claims,
    type: "x402-onchain-order",
    version: PAYEE_RECEIPT_PROFILE_VERSION,
  });
}

export function signOrderMessage(
  claims: Omit<OrderMessage, "type" | "version">,
  key: Uint8Array,
): string {
  const order = validateOrderMessage(claims);
  return encodeJson({ order, signature: signWalletMessage(canonicalJson(order), key) }, "base64");
}

export function verifyOrderMessage(
  value: string,
  expected: Pick<OrderMessage, "network" | "asset" | "authorizer" | "nonce" | "resource"> & {
    method: string;
  },
): OrderMessage {
  const { order, signature } = signedOrderMessage.parse(decodeJson(value, "base64"));
  if (
    order.method !== expected.method ||
    order.resource !== expected.resource ||
    order.network !== expected.network ||
    order.asset.toLowerCase() !== expected.asset.toLowerCase() ||
    order.authorizer.toLowerCase() !== expected.authorizer.toLowerCase() ||
    order.nonce.toLowerCase() !== expected.nonce.toLowerCase() ||
    recoverWalletMessage(canonicalJson(order), signature) !== expected.authorizer.toLowerCase()
  )
    throw new Error("Invalid Answerable order binding");
  return order;
}
