// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { z } from "zod";
import { digestOf } from "../../core/canonical.js";
import { addressSchema, bytes32Schema, uint256Schema } from "../eip3009.js";
import { decodeJson, encodeJson } from "../http.js";
import {
  paymentPayloadSchema,
  paymentRequiredSchema,
  paymentRequirementsSchema,
} from "./objects.js";

const chainId = 84532;
const asset = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const network = `eip155:${chainId}` as const;
export const BASE_SEPOLIA_USDC = Object.freeze({
  chainId,
  network,
  asset,
  decimals: 6,
  domain: Object.freeze({
    name: "USDC",
    version: "2",
    chainId: String(chainId),
    verifyingContract: asset,
  }),
});

const exactEvmRequirements = paymentRequirementsSchema.extend({
  network: z.literal(network),
  asset: addressSchema.refine((value) => value.toLowerCase() === asset.toLowerCase()),
  extra: z.strictObject({
    name: z.literal(BASE_SEPOLIA_USDC.domain.name),
    version: z.literal(BASE_SEPOLIA_USDC.domain.version),
    assetTransferMethod: z.literal("eip3009").optional(),
    paymentFlow: z.literal("authorization").optional(),
  }),
});
export const realRequirementsSchema = exactEvmRequirements;

export const resourceSchema = paymentRequiredSchema.shape.resource;
export const realPaymentRequiredSchema = paymentRequiredSchema.extend({
  accepts: z.tuple([realRequirementsSchema]),
});
export const realPaymentPayloadSchema = paymentPayloadSchema.extend({
  resource: resourceSchema,
  accepted: realRequirementsSchema,
});
const protocolData = z.record(z.string(), z.json()).optional();
const reason = z.string().min(1);
export const facilitatorVerificationSchema = z
  .strictObject({
    isValid: z.boolean(),
    invalidReason: reason.optional(),
    payer: addressSchema.optional(),
    extra: protocolData,
    extensions: protocolData,
  })
  .refine((value) => !value.isValid || value.invalidReason === undefined);

export const realSettlementResponseSchema = z
  .strictObject({
    success: z.boolean(),
    transaction: z.union([z.literal(""), bytes32Schema]),
    network: z.literal(network),
    payer: addressSchema.optional(),
    amount: uint256Schema.optional(),
    errorReason: reason.optional(),
    extensions: protocolData,
  })
  .refine((value) => {
    if (value.success) return value.transaction !== "" && value.errorReason === undefined;
    return value.errorReason !== "settlement_pending" || value.transaction !== "";
  });

export type PaymentRequirements = z.infer<typeof realRequirementsSchema>;
export type PaymentRequired = z.infer<typeof realPaymentRequiredSchema>;
export type PaymentPayload = z.infer<typeof realPaymentPayloadSchema>;
export type PaymentResource = z.infer<typeof resourceSchema>;
export type RealSettlementResponse = z.infer<typeof realSettlementResponseSchema>;

const headers = {
  required: "PAYMENT-REQUIRED",
  signature: "PAYMENT-SIGNATURE",
  response: "PAYMENT-RESPONSE",
} as const;

export { headers as X402_HEADERS };

export const ERRAND_RESOURCE_BINDING = "errand-resource-binding";
export const termsDigestSchema = z.string().min(1).max(1024);
export const errandBindingSchema = z.strictObject({
  orderId: z.string().min(1).max(1024),
  termsDigest: termsDigestSchema,
  salt: bytes32Schema,
});
export type ErrandResourceBinding = z.infer<typeof errandBindingSchema>;

/** EIP-3009 signs the nonce. The public salt lets a seller verify the signed resource binding. */
export function resourceNonce(method: string, url: string, binding: ErrandResourceBinding): string {
  return `0x${digestOf([ERRAND_RESOURCE_BINDING, method, url, binding]).slice("sha-256:".length)}`;
}

export const realHeaders = {
  encodeRequired: (value: PaymentRequired) =>
    encodeJson(realPaymentRequiredSchema.parse(value), "base64"),
  parseRequired: (value: string) => realPaymentRequiredSchema.parse(decodeJson(value, "base64")),
  encodeSignature: (value: PaymentPayload) =>
    encodeJson(realPaymentPayloadSchema.parse(value), "base64"),
  parseSignature: (value: string) => realPaymentPayloadSchema.parse(decodeJson(value, "base64")),
  encodeResponse: (value: RealSettlementResponse) =>
    encodeJson(realSettlementResponseSchema.parse(value), "base64"),
  parseResponse: (value: string) => realSettlementResponseSchema.parse(decodeJson(value, "base64")),
};

/** Bind optional response echoes to the submitted payment when a facilitator supplies them. */
export function matchesSettlement(
  response: RealSettlementResponse,
  payload: PaymentPayload,
): boolean {
  const { authorization } = payload.payload;
  return (
    (response.payer === undefined ||
      response.payer.toLowerCase() === authorization.from.toLowerCase()) &&
    (response.amount === undefined || response.amount === authorization.value)
  );
}
