// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { z } from "zod";
import { canonicalJson } from "../../core/canonical.js";
import {
  bytes32Schema,
  recoverWalletMessage,
  signatureSchema,
  signWalletMessage,
} from "../eip3009.js";
import { decodeJson, encodeJson } from "../http.js";
import { termsDigestSchema } from "./real-objects.js";

export const ANSWERABLE_ORDER_HEADER = "ANSWERABLE-ORDER";

const orderMessage = z.strictObject({
  type: z.literal("x402-onchain-order"),
  version: z.literal("0.1"),
  orderId: z.string().min(1).max(1024),
  agreement: z.string().min(1).max(1024),
  termsDigest: termsDigestSchema,
  method: z.enum(["GET", "POST"]),
  resource: z.url(),
  nonce: bytes32Schema,
});
const signedOrderMessage = z.strictObject({ order: orderMessage, signature: signatureSchema });
type OrderMessage = z.infer<typeof orderMessage>;

export function signOrderMessage(
  claims: Omit<OrderMessage, "type" | "version">,
  key: Uint8Array,
): string {
  const order = orderMessage.parse({ ...claims, type: "x402-onchain-order", version: "0.1" });
  return encodeJson({ order, signature: signWalletMessage(canonicalJson(order), key) }, "base64");
}

export function verifyOrderMessage(
  value: string,
  expected: Pick<OrderMessage, "nonce" | "resource"> & { method: string; authorizer: string },
): OrderMessage {
  const { order, signature } = signedOrderMessage.parse(decodeJson(value, "base64"));
  if (
    order.method !== expected.method ||
    order.resource !== expected.resource ||
    order.nonce.toLowerCase() !== expected.nonce.toLowerCase() ||
    recoverWalletMessage(canonicalJson(order), signature) !== expected.authorizer.toLowerCase()
  )
    throw new Error("Invalid Answerable order binding");
  return order;
}
