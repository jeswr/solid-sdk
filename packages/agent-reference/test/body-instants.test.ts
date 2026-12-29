// AUTHORED-BY Claude Opus 5.5
// sst-ans.113: body timestamps that the runtime compares as instants follow the envelope
// rule. A value without an explicit offset would be read as local time, so it is refused
// as malformed; the same value with `Z` or a numeric offset is still accepted.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import {
  instantAtOrBefore,
  instantBefore,
  instantClockTick,
  instantNanoseconds,
  isIsoInstant,
  secondsToNanoseconds,
} from "../src/core/schema.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { checkPayment, type PaymentRecord } from "../src/gates/payment.js";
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
import { controlsFixture, principal } from "./helpers/runtime-controls.js";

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

describe("a certified product claim's quality validUntil", () => {
  // The certificate exempts per-record freshness, but not the timestamp syntax.
  const run = async (validUntil: string) => {
    const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "mortgage-main");
    const product = scenario.statements.find((statement) => statement.id === "north-product");
    if (!product) throw new Error("Expected the certified product fixture");
    (product.value as Record<string, unknown>).validUntil = validUntil;
    // Only the configuration's main path; its own branches replay the full journey.
    const certificate = scenario.configurations.find(
      (entry) => entry.id === "reliance-quality-certificate",
    );
    if (!certificate?.world) throw new Error("Expected the certificate configuration");
    certificate.world.branches = [];
    // Stop after the index admits the product statements under the certificate.
    const admission = scenario.script.findIndex((step) => step.id === "index-admission");
    const runs = await runScenario(
      profile,
      { ...scenario, branches: [], script: scenario.script.slice(0, admission + 1) },
      { configuration: "reliance-quality-certificate", compare: false },
    );
    const main = runs.find((entry) => entry.path === "main");
    return (main?.trace?.events ?? []).filter(
      (event) => event.agent === "index" && event.check === "fitness",
    );
  };

  it("fails fitness as malformed without an offset, before the certificate shortcut", async () => {
    const fitness = await run("2026-12-31T00:00:00");
    expect(fitness).toContainEqual(
      expect.objectContaining({ verdict: "fail", reason: "malformed" }),
    );
  }, 120_000);

  it("keeps the certificate's freshness exemption with an offset", async () => {
    const fitness = await run("2026-12-31T00:00:00Z");
    expect(fitness.some((event) => event.reason === "malformed")).toBe(false);
    expect(fitness).toContainEqual(
      expect.objectContaining({
        verdict: "pass",
        caption: expect.stringContaining("accepted current certificate"),
      }),
    );
  }, 120_000);
});

describe("payment validity compares exact instants", () => {
  // The readers accept up to nine fractional digits; a millisecond comparison would merge them.
  const record = (validFrom: string, validUntil: string): PaymentRecord => ({
    now: at,
    payer: "urn:test:payer",
    agreement: PaymentAgreementNode.create({
      digest: "sha-256:terms",
      service: "Fictional valuation",
      payee: "urn:test:payee",
      amount: "450.00",
      currency: "GBP",
      validFrom,
      validUntil,
      offerProof: "verified-offer",
      acceptanceProof: "verified-acceptance",
    }),
    proofsVerified: true,
    inEffect: true,
    protocolScoped: true,
    binding: () => undefined,
    mandate: () => ({}),
    approval: () => "approved",
    ordered: () => false,
  });
  const order = (validUntil: string) =>
    PaymentFacts.create({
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

  it("orders sub-millisecond instants exactly", () => {
    expect(
      instantNanoseconds("2026-11-20T09:00:00.000002Z")! -
        instantNanoseconds("2026-11-20T09:00:00.000001Z")!,
    ).toBe(1000n);
    expect(instantNanoseconds("2026-11-20T10:00:00.5+01:00")).toBe(
      instantNanoseconds("2026-11-20T09:00:00.500000000Z"),
    );
    expect(instantBefore("2026-11-20T09:00:00.000001Z", "2026-11-20T09:00:00.000002Z")).toBe(true);
    expect(instantAtOrBefore("2026-11-20T09:00:00.000002Z", "2026-11-20T09:00:00.000001Z")).toBe(
      false,
    );
    expect(instantAtOrBefore("2026-11-20T09:00:00.000001Z", "2026-11-20T09:00:00.000001Z")).toBe(
      true,
    );
    expect(instantBefore("2026-11-20T09:00:00", "2026-11-21T09:00:00Z")).toBe(false);
  });

  it("refuses an order that ends a microsecond after its agreement", () => {
    const agreement = record(at, "2026-11-20T09:00:00.000001Z");
    expect(checkPayment(order("2026-11-20T09:00:00.000001Z"), agreement).ok).toBe(true);
    expect(checkPayment(order("2026-11-20T09:00:00.000002Z"), agreement)).toMatchObject({
      ok: false,
      reason: "protocol-violation",
    });
  });

  it("does not treat an agreement as current a microsecond before its validFrom", () => {
    const early = record("2026-11-13T09:00:00.000001Z", "2026-11-20T09:00:00Z");
    expect(checkPayment(order("2026-11-14T09:00:00Z"), early)).toMatchObject({
      ok: false,
      reason: "expired",
    });
    const started = record(at, "2026-11-20T09:00:00Z");
    expect(checkPayment(order("2026-11-14T09:00:00Z"), started).ok).toBe(true);
  });
});

describe("a provider receipt's linked order validity", () => {
  // The receipt links its order through schema:about; the payee rebuilds that order.
  const order = (validUntil: string) =>
    PaymentFacts.create({
      id: "urn:test:order",
      agreement: "sha-256:terms",
      payer: "urn:test:payer",
      payee: principal.party,
      account: "urn:test:account",
      amount: "450.00",
      currency: "GBP",
      invoice: "urn:test:invoice",
      instalment: 1,
      onceKey: paymentOnceKey("sha-256:terms", 1),
      validUntil,
    });
  const receipt = (validUntil: string) =>
    PaymentFacts.receipt(order(validUntil), "urn:test:provider", "fictional-entry");

  it("is checked when the receipt document is read", async () => {
    await expect(readPaymentObjects(await paymentDocument(receipt(NO_OFFSET)))).rejects.toThrow(
      "Payment RDF refused: malformed",
    );
    for (const offset of OFFSETS) {
      const objects = await readPaymentObjects(
        await paymentDocument(receipt(`${NO_OFFSET}${offset}`)),
      );
      expect((objects.native as { facts: PaymentFacts }).facts.order).toBe("urn:test:order");
    }
  });

  it("is checked on the payee path before the receipt's order is accepted", async () => {
    const f = await controlsFixture();
    const runtime = await f.make();
    vi.spyOn(runtime, "heldPaymentAgreement").mockReturnValue(
      PaymentAgreementNode.create({
        digest: "sha-256:terms",
        service: "Fictional valuation",
        payee: principal.party,
        amount: "450.00",
        currency: "GBP",
        validFrom: at,
        validUntil: "2026-11-20T09:00:00Z",
        offerProof: "verified-offer",
        acceptanceProof: "verified-acceptance",
      }),
    );
    const receiptOrder = (
      runtime as unknown as {
        inbound: {
          deps: { receiptOrder(receipt: PaymentFacts): { order: PaymentFacts } | undefined };
        };
      }
    ).inbound.deps.receiptOrder;
    expect(receiptOrder(receipt(NO_OFFSET))).toBeUndefined();
    for (const offset of OFFSETS)
      expect(receiptOrder(receipt(`${NO_OFFSET}${offset}`))?.order.validUntil).toBe(
        `${NO_OFFSET}${offset}`,
      );
  });
});

describe("the shared instant parser on non-string input (re-review 2, Low)", () => {
  const valid = "2026-11-30T12:00:00Z";
  const nonStrings: unknown[] = [
    Symbol("instant"),
    { toString: () => valid },
    {
      toString: () => {
        throw new Error("toString");
      },
    },
    [valid],
    1_764_504_000_000,
    null,
  ];

  it("fails closed instead of throwing", () => {
    for (const value of nonStrings) {
      expect(Number.isNaN(instantClockTick(value))).toBe(true);
      expect(isIsoInstant(value)).toBe(false);
      expect(instantNanoseconds(value)).toBeUndefined();
      expect(instantBefore(value, valid)).toBe(false);
      expect(instantBefore(valid, value)).toBe(false);
      expect(instantAtOrBefore(value, valid)).toBe(false);
      expect(instantAtOrBefore(valid, value)).toBe(false);
      expect(instantAtOrBefore(value, value)).toBe(false);
    }
    expect(instantAtOrBefore(valid, valid)).toBe(true);
  });
});

it.each<[number, bigint]>([
  [1.025, 1_025_000_000n],
  [0.9999999999, 999_999_999n],
  [1e-9, 1n],
  [9.99e-10, 0n],
  [86_400, 86_400_000_000_000n],
  [1e21, 10n ** 30n],
])("takes %d seconds as whole nanoseconds, rounded down", (seconds, expected) => {
  expect(secondsToNanoseconds(seconds)).toBe(expected);
});
