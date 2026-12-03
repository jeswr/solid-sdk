// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { z } from "zod";
import { canonicalJson } from "../../core/canonical.js";
import { addressSchema } from "../eip3009.js";
import { type FetchFn, fetchJson, transportUrl, x402Transport } from "./network-io.js";
import {
  facilitatorVerificationSchema,
  matchesSettlement,
  type PaymentPayload,
  type PaymentRequirements,
  type RealSettlementResponse,
  realPaymentPayloadSchema,
  realRequirementsSchema,
  realSettlementResponseSchema,
} from "./real-objects.js";

const caipNetwork = /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$/;
const supportedSchema = z
  .strictObject({
    kinds: z.array(
      z.strictObject({
        x402Version: z.number().int().positive(),
        scheme: z.string().min(1),
        network: z.string().regex(caipNetwork),
        extra: z.record(z.string(), z.json()).optional(),
      }),
    ),
    extensions: z.array(z.string().min(1)),
    signers: z.record(
      z.string().refine((key) => caipNetwork.test(key) || /^[-a-z0-9]{3,8}:\*$/.test(key)),
      z.array(z.string().min(1)),
    ),
  })
  .refine(({ signers }) =>
    Object.entries(signers).every(
      ([pattern, values]) =>
        !pattern.startsWith("eip155:") ||
        values.every((value) => addressSchema.safeParse(value).success),
    ),
  );

export type SupportedResponse = z.infer<typeof supportedSchema>;
export type FacilitatorVerification = z.infer<typeof facilitatorVerificationSchema>;
/** The demo returns a ledger digest. A real caller must independently validate the transaction. */
export type FacilitatorSettlement = Omit<RealSettlementResponse, "network"> & { network: string };
type MaybePromise<T> = T | Promise<T>;

export interface FacilitatorClient {
  verify(
    payload: PaymentPayload,
    now: number,
    requirements: PaymentRequirements,
  ): MaybePromise<FacilitatorVerification>;
  settle(
    payload: PaymentPayload,
    now: number,
    requirements: PaymentRequirements,
  ): MaybePromise<FacilitatorSettlement>;
  supported(): MaybePromise<SupportedResponse>;
}

export class HttpFacilitatorClient implements FacilitatorClient {
  private readonly url: string;
  private readonly issueRequest: FetchFn;
  private readonly timeoutMs: number;

  constructor({
    url,
    fetch: issueRequest,
    timeoutMs = 20_000,
  }: {
    url: string;
    fetch?: FetchFn;
    timeoutMs?: number;
  }) {
    try {
      const endpoint = transportUrl(url);
      if (
        endpoint.search ||
        !Number.isSafeInteger(timeoutMs) ||
        timeoutMs < 1 ||
        timeoutMs > 60_000
      )
        throw new Error();
      this.url = endpoint.href.replace(/\/+$/, "");
      this.issueRequest = issueRequest ?? x402Transport(endpoint, timeoutMs, 65_536);
      this.timeoutMs = timeoutMs;
    } catch {
      throw new Error("Invalid facilitator configuration");
    }
  }

  private async call<T>(
    path: "verify" | "settle" | "supported",
    schema: z.ZodType<T>,
    body?: string,
    isFailure: (data: T) => boolean = () => false,
  ): Promise<T> {
    try {
      const { response, value } = await fetchJson(
        this.issueRequest,
        `${this.url}/${path}`,
        body === undefined
          ? { method: "GET" }
          : { method: "POST", headers: { "Content-Type": "application/json" }, body },
        this.timeoutMs,
        65_536,
      );
      const parsed = schema.parse(value);
      if (!response.ok && !(response.status >= 400 && response.status < 500 && isFailure(parsed)))
        throw new Error();
      return parsed;
    } catch {
      throw new Error("Invalid facilitator response");
    }
  }

  private request(payload: PaymentPayload, requirements: PaymentRequirements) {
    const accepted = realPaymentPayloadSchema.safeParse(payload);
    const expected = realRequirementsSchema.safeParse(requirements);
    if (
      !accepted.success ||
      !expected.success ||
      canonicalJson(accepted.data.accepted) !== canonicalJson(expected.data)
    )
      throw new Error("Invalid facilitator payment");
    const { authorization } = accepted.data.payload;
    if (
      authorization.value !== expected.data.amount ||
      authorization.to.toLowerCase() !== expected.data.payTo.toLowerCase()
    )
      throw new Error("Invalid facilitator payment");
    return {
      payment: accepted.data,
      body: JSON.stringify({
        x402Version: 2,
        paymentPayload: accepted.data,
        paymentRequirements: expected.data,
      }),
    };
  }

  async verify(payload: PaymentPayload, _now: number, requirements: PaymentRequirements) {
    const { payment, body } = this.request(payload, requirements);
    const result = await this.call(
      "verify",
      facilitatorVerificationSchema,
      body,
      (value) => !value.isValid,
    );
    if (
      result.payer !== undefined &&
      result.payer.toLowerCase() !== payment.payload.authorization.from.toLowerCase()
    )
      throw new Error("Invalid facilitator response");
    return result;
  }

  async settle(payload: PaymentPayload, _now: number, requirements: PaymentRequirements) {
    const { payment, body } = this.request(payload, requirements);
    const result = await this.call(
      "settle",
      realSettlementResponseSchema,
      body,
      (value) => !value.success,
    );
    if (!matchesSettlement(result, payment)) throw new Error("Invalid facilitator response");
    return result;
  }

  supported(): Promise<SupportedResponse> {
    // Discovery can list other networks. Only the pinned network can reach verify or settle.
    return this.call("supported", supportedSchema);
  }
}

export const DEFAULT_FACILITATOR_URL = "https://x402.org/facilitator";
