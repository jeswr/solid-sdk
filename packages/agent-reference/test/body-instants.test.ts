// AUTHORED-BY Claude Opus 5.5
// sst-ans.113: body timestamps that the runtime compares as instants follow the envelope
// rule. A value without an explicit offset would be read as local time, so it is refused
// as malformed; the same value with `Z` or a numeric offset is still accepted.
import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { fitnessOf } from "../src/gates/quality.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { PaymentAgreementNode, PaymentFacts, paymentOnceKey } from "../src/model/payment.js";
import { StatementQualityNode } from "../src/model/quality.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import { writeAttachmentDocument } from "../src/wire/attachments.js";
import { sign } from "../src/wire/authenticity.js";
import {
  paymentDocument,
  readPaymentObjects,
  readPaymentOffer,
  withPaymentOffer,
} from "../src/wire/payment.js";

const at = "2026-11-13T09:00:00.000Z";
const NO_OFFSET = "2026-11-13T11:30:00";
const OFFSETS = ["Z", "+01:00"] as const;

async function signedGraphGate() {
  const actor = await testKey("22d/graph-actor");
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:test:receiver",
    sourceAuthority: [],
    keys: [
      {
        kid: actor.kid,
        alg: actor.alg,
        publicJwk: actor.publicJwk,
        role: "actor",
        subject: "urn:test:sender",
        party: "urn:test:principal",
      },
    ],
  });
  const gate = new InboundGate({
    identity: { actor: "urn:test:receiver" },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => at,
    record: () => {},
    gate: {},
    memory: new GateMemory(),
    agreementTerms: () => undefined,
  });
  const verify = async (kind: string, body: Record<string, unknown>) => {
    const node = MessageNode.toNode({
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      id: `urn:test:${kind}`,
      conversation: "urn:test:conversation",
      kind,
      from: { actor: "urn:test:sender", onBehalfOf: "urn:test:principal" },
      to: { actor: "urn:test:receiver" },
      createdAt: at,
      expiresAt: "2026-11-13T10:00:00.000Z",
      body,
    } as Parameters<typeof MessageNode.toNode>[0]);
    const prepared = await writeAttachmentDocument(node);
    const wire = {
      format: "awp-jsonld/0.1" as const,
      jsonld: JSON.stringify(
        await sign(prepared.document, {
          suite: "jws",
          key: actor,
          verificationMethod: "urn:awp:key:" + actor.kid,
          created: at,
        }),
      ),
      attachments: prepared.attachments,
    };
    return gate.verifyIntegrity(wire, {}, () => false);
  };
  return { verify };
}

const malformed = { ok: false, reason: "malformed" };

describe("a native graph challenge's needs.expiresAt", () => {
  const challenge = (expiresAt: string) => ({
    ref: "urn:test:request",
    reason: "approval-required",
    needs: {
      approval: "urn:test:approval-need",
      label: "Approve the fictional request",
      id: "urn:test:need",
      nonce: "urn:test:nonce",
      expiresAt,
    },
  });

  it("is refused as malformed without an offset", async () => {
    const { verify } = await signedGraphGate();
    expect(await verify("challenge", challenge(NO_OFFSET))).toMatchObject(malformed);
  });

  it.each(OFFSETS)("is admitted with the offset %s", async (offset) => {
    const { verify } = await signedGraphGate();
    expect(await verify("challenge", challenge(`${NO_OFFSET}${offset}`))).toMatchObject({
      ok: true,
    });
  });
});

describe("a native graph payment offer's validity", () => {
  const offerTerms = (validFrom: string, validUntil: string) =>
    withPaymentOffer({
      service: "Fictional valuation",
      purpose: "urn:test:purpose",
      validFrom,
      validUntil,
      compensation: { amount: "450.00", currency: "GBP", payee: "urn:test:principal" },
    });
  const propose = async (validFrom: string, validUntil: string) => {
    const terms = await offerTerms(validFrom, validUntil);
    return {
      operation: { id: "urn:test:operation", version: "1" },
      terms,
      termsDigest: "sha-256:fictional",
      round: 1,
    };
  };

  it.each([
    ["validFrom", `${NO_OFFSET}`, "2026-11-20T09:00:00Z"],
    ["validUntil", "2026-11-13T09:00:00Z", "2026-11-20T09:00:00"],
  ])("refuses a %s without an offset as malformed", async (_field, validFrom, validUntil) => {
    const { verify } = await signedGraphGate();
    expect(await verify("propose", await propose(validFrom, validUntil))).toMatchObject(malformed);
    await expect(readPaymentOffer(await offerTerms(validFrom, validUntil))).rejects.toThrow(
      "malformed",
    );
  });

  it.each(OFFSETS)("admits a validity window with the offset %s", async (offset) => {
    const { verify } = await signedGraphGate();
    const validFrom = `2026-11-13T09:00:00${offset}`;
    const validUntil = `2026-11-20T09:00:00${offset}`;
    expect(await verify("propose", await propose(validFrom, validUntil))).toMatchObject({
      ok: true,
    });
    const offer = await readPaymentOffer(await offerTerms(validFrom, validUntil));
    expect([offer.validFrom, offer.validUntil]).toEqual([validFrom, validUntil]);
  });
});

describe("an RDF payment order's validity", () => {
  const order = (validUntil: string, agreementUntil?: string) => {
    const facts = PaymentFacts.create({
      id: "urn:test:order",
      agreement: "sha-256:terms",
      payer: "urn:test:payer",
      payee: "urn:test:payee",
      account: "urn:test:account",
      amount: "450.00",
      currency: "GBP",
      invoice: "urn:test:invoice",
      instalment: 1,
      onceKey: paymentOnceKey("sha-256:terms", 1),
      validUntil,
    });
    if (agreementUntil) {
      const agreement = PaymentAgreementNode.fromRecord(
        {
          type: "agreement",
          id: "urn:test:agreement",
          conversation: "urn:test:conversation",
          operation: { id: "urn:test:operation", version: "1" },
          offer: "urn:test:offer",
          acceptance: "urn:test:acceptance",
          termsDigest: "sha-256:terms",
          terms: {
            service: "Fictional valuation",
            validFrom: at,
            validUntil: agreementUntil,
            compensation: { amount: "450.00", currency: "GBP", payee: "urn:test:payee" },
          },
          offeror: { actor: "urn:test:payee-agent", onBehalfOf: "urn:test:payee" },
          acceptor: { actor: "urn:test:payer-agent", onBehalfOf: "urn:test:payer" },
          formedAt: at,
        },
        { offer: "verified-offer", acceptance: "verified-acceptance" },
      );
      if (!agreement) throw new Error("Expected an agreement fixture");
      facts.attachAgreement(agreement);
    }
    return paymentDocument(facts);
  };

  it("refuses an order validity without an offset as malformed", async () => {
    await expect(readPaymentObjects(await order(NO_OFFSET))).rejects.toThrow(
      "Payment RDF refused: malformed",
    );
  });

  it("refuses a held agreement validity without an offset as malformed", async () => {
    const valid = await readPaymentObjects(await order(`${NO_OFFSET}Z`, "2026-11-20T09:00:00Z"));
    expect((valid.native as { facts: PaymentFacts }).facts.heldAgreement?.validUntil).toBe(
      "2026-11-20T09:00:00Z",
    );
    await expect(
      readPaymentObjects(await order(`${NO_OFFSET}Z`, "2026-11-20T09:00:00")),
    ).rejects.toThrow("Payment RDF refused: malformed");
  });

  it.each(OFFSETS)("reads an order validity with the offset %s", async (offset) => {
    const objects = await readPaymentObjects(await order(`${NO_OFFSET}${offset}`));
    expect((objects.native as { facts: PaymentFacts }).facts.validUntil).toBe(
      `${NO_OFFSET}${offset}`,
    );
  });
});

describe("a statement's quality validUntil", () => {
  const profile = {
    id: "urn:test:reliance",
    rules: [
      {
        id: "urn:test:rule",
        claimType: "income.salary",
        methods: ["payroll-record"],
        maxAgeDays: 30,
        text: "Payroll records up to thirty days old.",
      },
    ],
  };
  const quality = (validUntil: string) =>
    StatementQualityNode.from({
      issuer: "urn:test:payroll",
      claimType: "income.salary",
      method: "payroll-record",
      asOf: "2026-11-10T09:00:00Z",
      validUntil,
    });

  it("fails fitness as malformed without an offset", () => {
    expect(fitnessOf(quality(NO_OFFSET), profile, at)).toMatchObject({
      verdict: "fail",
      reason: "malformed",
    });
  });

  it.each(OFFSETS)("keeps the ordinary fitness verdicts with the offset %s", (offset) => {
    expect(fitnessOf(quality(`${NO_OFFSET}${offset}`), profile, at)).toMatchObject({
      verdict: "pass",
    });
    expect(fitnessOf(quality(`2026-11-13T08:30:00${offset}`), profile, at)).toMatchObject({
      verdict: "fail",
      reason: "stale-data",
    });
  });
});
