// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43e)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
import type { OdrlRule } from "@jeswr/solid-odrl";
import { expect } from "vitest";
import type { PilotLimits } from "../../src/core/limits.js";
import type { GateContext } from "../../src/gates/common.js";
import { signPrincipalInstruction } from "../../src/mechanisms/statements.js";
import { TrustStore } from "../../src/mechanisms/trust.js";
import { CONFIG_ED25519 } from "../../src/profile/configurations.js";
import { testKey } from "../../src/reference/keys.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../../src/runtime/agent.js";
import type { OperationHandler } from "../../src/runtime/operations.js";
import { Cast, mandateOf, signClaim } from "../../src/scenarios/common.js";
import { type EvidenceLedger, MemoryLedger } from "../../src/store/ledger.js";
import { MemoryStateStore, type StateStore } from "../../src/store/state.js";
import { BASELINE } from "../../src/suites/baseline.js";
import { TraceRecorder } from "../../src/trace/recorder.js";
import { type OwnListEntry, TrustResolver } from "../../src/trust/resolver.js";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing payment fixture value");
  return value;
}

export const task = "urn:task:pay",
  purpose = "urn:purpose:pay",
  op = "urn:op:pay";
export const descriptionUrl = "https://fictional.example/payer/description";
export async function paymentFixture(
  action = "pay",
  canApprove = true,
  extra: Partial<GateContext> = {},
  uncertain = false,
  recipients: string[] = [],
  limits?: Partial<PilotLimits>,
  persistence?: {
    store: StateStore;
    ledger: EvidenceLedger & Required<Pick<EvidenceLedger, "head">>;
    retainApprovalPrompts?: boolean;
  },
  accountIssuer = "urn:bank",
) {
  let time = new Date("2026-11-13T09:00:00.000Z");
  const now = () => time;
  const cast = new Cast(now);
  const r = {
    id: "urn:rule:spend",
    type: "permission",
    action,
    target: op,
    ...(action === "pay"
      ? { limit: { perAction: 500, perPeriod: 2000, period: "calendar-month", currency: "GBP" } }
      : {}),
  } as unknown as OdrlRule;
  const p = await cast.add(
    { name: "payer", actor: "urn:payer:agent", party: "urn:payer" },
    mandateOf(
      "pay",
      [
        ...(recipients.length
          ? recipients.map(
              (recipient, index) =>
                ({
                  ...r,
                  id: `urn:rule:spend:${index}`,
                  constraints: [
                    { leftOperand: "recipient", operator: "eq", rightOperand: recipient },
                  ],
                }) as OdrlRule,
            )
          : [r]),
        ...(action === "pay"
          ? [
              {
                id: "urn:rule:agree",
                type: "permission",
                action: "use",
                target: "urn:op:paid-service",
              } as OdrlRule,
            ]
          : []),
      ],
      canApprove
        ? [
            {
              id: "urn:rule:approval",
              type: "permission",
              action,
              target: op,
            } as unknown as OdrlRule,
          ]
        : [],
    ),
    [op, "urn:op:paid-service"],
  );
  const service = "urn:op:paid-service";
  const serviceHandler: OperationHandler = {
    description: {
      id: service,
      version: "0.1",
      label: "Agree the payment test service",
      pattern: "negotiate",
      access: "represented",
      roles: ["initiator", "responder"],
      models: [],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: true,
    contentProfile: {
      identifiers: [purpose],
      vocabulary: {
        "terms.service": { type: "term", values: ["Test service"] },
        "terms.compensation.amount": { type: "term", values: ["50", "400", "500", "501", "600"] },
        "terms.compensation.currency": { type: "code", values: ["GBP"] },
        "terms.compensation.payee": { type: "identifier" },
        "terms.invoice": { type: "identifier" },
        "terms.validFrom": { type: "date" },
        "terms.validUntil": { type: "date" },
        "terms.purpose": { type: "identifier" },
      },
    },
    intentForProposal: (ctx) => ({
      action: "use",
      operation: service,
      target: service,
      recipient: ctx.peer.party,
      purpose,
      conversation: ctx.conversation.id,
      parameters: {},
    }),
    onProposal: (ctx) => ({
      type: "accept",
      intent: {
        action: "use",
        operation: service,
        target: service,
        recipient: ctx.peer.party,
        purpose,
        conversation: ctx.conversation.id,
        parameters: {},
      },
    }),
    onAgreement: (ctx, agreement, role) => ({
      requiredOutcomes: [],
      ...(role === "offeror"
        ? {
            messages: [
              {
                kind: "receipt",
                body: {
                  ref: required(ctx.message).id,
                  activity: agreement.id,
                  outcome: "completed",
                  final: false,
                },
              },
            ],
          }
        : {}),
    }),
    onReceipt: () => ({ type: "none" }),
  };
  const payees = ["payee", ...(recipients.includes("urn:other-payee") ? ["other-payee"] : [])];
  if (action === "pay") {
    for (const name of payees) {
      await cast.add(
        { name, actor: `urn:${name}:agent`, party: `urn:${name}` },
        mandateOf(name, [
          { id: "urn:rule:offer", type: "permission", action: "use", target: service },
        ]),
        [service],
      );
      cast.introduce("payer", name);
    }
  }
  const issuer = await testKey("durable/bank");
  cast.pinIssuer("payer", accountIssuer, issuer);
  cast.rule("payer", {
    id: "urn:rule:bank",
    version: "1",
    source: accountIssuer,
    claimTypes: ["payee-account"],
    subjects: "any",
  });
  const initialStore = new MemoryStateStore();
  let store = persistence?.store ?? initialStore;
  let ledger = persistence?.ledger ?? new MemoryLedger();
  const recorder = new TraceRecorder();
  const ownList: OwnListEntry[] = [
    { party: "urn:bank", tasks: [op] },
    ...payees.map((name) => ({ party: `urn:${name}`, tasks: [service] })),
  ];
  const trust = await TrustStore.load(cast.trust.get("payer"));
  let effects = 0;
  const gates: GateContext = {
    configuration: BASELINE,
    sink: recorder.sink("payer"),
    taskId: task,
    resolver: new TrustResolver({ principal: "Payer", name: String, trust, ownList }),
    purposes: { [purpose]: ["payee-account"] },
    reliance: {
      id: "urn:rule:quality",
      rules: [
        {
          id: "urn:rule:account",
          claimType: "payee-account",
          methods: ["recorded-by-authority"],
          maxAgeDays: 100,
          text: "Fictional account confirmations",
        },
      ],
    },
    ...extra,
  };
  // Each restart loads the same independently provisioned anchors.
  const make = async (
    {
      address,
      mandateJws = p.mandateJws,
      limits: currentLimits = limits,
      recordPolicy,
    }: {
      address?: string;
      mandateJws?: string;
      limits?: Partial<PilotLimits>;
      recordPolicy?: AgentRuntimeOptions["recordPolicy"];
    } = {
      address: descriptionUrl,
    },
  ) => {
    const rtOptions = {
      identity: {
        actor: p.identity.actor,
        party: p.identity.party,
        ...(address ? { descriptionUrl: address } : {}),
      },
      actorKeys: [p.actorKey],
      trust: await TrustStore.load(cast.trust.get("payer")),
      mandateJws,
      representationJws: p.representationJws,
      accepted: [CONFIG_ED25519],
      handlers: action === "pay" ? [serviceHandler] : [],
      store,
      ledger,
      retainApprovalPrompts: persistence?.retainApprovalPrompts,
      now,
      gates,
      limits: currentLimits,
      ...(recordPolicy ? { recordPolicy, earlierClaims: [] } : {}),
      effects: [
        {
          id: "urn:adapter:bank",
          execute: async () => {
            expect(Object.keys(store.load().paymentReleases).length).toBeGreaterThanOrEqual(
              action === "pay" ? effects + 1 : 0,
            );
            effects++;
            if (uncertain)
              return { conclusion: "uncertain" as const, reason: "submission unknown" };
            return { conclusion: "completed" as const, observed: { submitted: true } };
          },
          reconcile: async () => ({ conclusion: "not-executed" as const, reason: "not executed" }),
        },
      ],
    };
    return AgentRuntime.create(rtOptions);
  };
  const rt = await make();
  for (const name of payees)
    await rt.admitStatements(
      [
        {
          jws: await signClaim(issuer, {
            id: `urn:account:binding:${name}`,
            issuer: accountIssuer,
            subject: `urn:${name}`,
            claimType: "payee-account",
            method: "recorded-by-authority",
            asOf: now().toISOString(),
            payee: `urn:${name}`,
            account: `urn:account:${name}`,
            reference: "urn:invoice",
            validUntil: "2027-01-01T00:00:00.000Z",
            terms: {
              policy: {
                id: "urn:terms:payee-binding",
                permissions: [
                  { type: "permission", action: "use", target: `urn:account:binding:${name}` },
                  {
                    type: "permission",
                    action: "distribute",
                    target: `urn:account:binding:${name}`,
                  },
                ],
              },
            },
          }),
        },
      ],
      { task, taskId: task, purpose },
    );
  const suppliers = new Map(
    action === "pay"
      ? await Promise.all(
          payees.map(
            async (name) => [name, (await cast.runtime(name, [serviceHandler])).runtime] as const,
          ),
        )
      : [],
  );
  const acceptances: import("../../src/core/types.js").AnyMessage[] = [];
  const agreements = new Map<string, { digest: string; invoice: string }>();
  const pay = async (
    runtime: AgentRuntime,
    key: string,
    amount = 500,
    reuse?: string,
    reference?: string,
    name = "payee",
    {
      unverified = false,
      offeror = name,
      validUntil = "2026-12-31T09:00:00.000Z",
    }: { unverified?: boolean; offeror?: string; validUntil?: string } = {},
  ) => {
    let held = agreements.get(reuse ?? key);
    if (unverified) held = { digest: "unverified-terms", invoice: "urn:invoice" };
    if (action === "pay" && !held) {
      const supplier = suppliers.get(offeror);
      const invoice = await required(supplier).mintIdentifier();
      const sent = await required(supplier).startNegotiation({
        peer: { actor: p.identity.actor, party: p.identity.party },
        operation: { id: service, version: "0.1" },
        models: [],
        discover: false,
        configuration: CONFIG_ED25519,
        terms: {
          service: "Test service",
          compensation: { amount: String(amount), currency: "GBP", payee: `urn:${name}` },
          invoice,
          purpose,
          validFrom: now().toISOString(),
          validUntil: "2027-01-01T00:00:00.000Z",
        },
      });
      expect(sent.outbound, JSON.stringify(sent)).toHaveLength(1);
      const accepted = await runtime.receive(required(sent.outbound[0]).wire);
      expect(accepted).toMatchObject({ disposition: "accepted" });
      expect(accepted.outbound[0]?.message.kind).toBe("accept");
      acceptances.push(required(accepted.outbound[0]).message);
      const confirmed = await required(supplier).receive(required(accepted.outbound[0]).wire);
      await runtime.receive(required(confirmed.outbound[0]).wire);
      held = { digest: required(runtime.agreements().at(-1)).termsDigest, invoice };
      agreements.set(key, held);
    }
    return runtime.runTask({
      taskId: `urn:task:${key}`,
      kind: "payment",
      plan: {
        adapter: "urn:adapter:bank",
        key: `urn:effect:${key}`,
        activityType: "urn:activity:payment",
        intent: {
          action,
          operation: op,
          target: op,
          recipient: "urn:bank",
          purpose,
          conversation: task,
          parameters:
            action === "pay"
              ? {
                  payee: `urn:${name}`,
                  account: `urn:account:${name}`,
                  amount,
                  currency: "GBP",
                  reference: reference ?? required(held).invoice,
                  agreement: required(held).digest,
                  instalment: 1,
                  validUntil,
                }
              : {},
        },
        params:
          action === "pay"
            ? {
                payee: `urn:${name}`,
                account: `urn:account:${name}`,
                amount,
                currency: "GBP",
                reference: reference ?? required(held).invoice,
                agreement: required(held).digest,
                instalment: 1,
                validUntil,
              }
            : {},
      },
    });
  };
  return {
    rt,
    make,
    store: initialStore,
    replaceStore: (next: StateStore) => {
      store = next;
    },
    get ledger() {
      return ledger;
    },
    replaceLedger: (next: typeof ledger) => {
      ledger = next;
    },
    recorder,
    ownList,
    payer: p,
    acceptances,
    cast,
    pay,
    control: (action: "stop" | "resume", sequence: number) =>
      signPrincipalInstruction(p.ownerKey, {
        type: "PrincipalInstruction",
        action,
        sequence,
        issuer: p.identity.party,
        actor: p.identity.actor,
        issuedAt: now().toISOString(),
        validUntil: new Date(now().getTime() + 60_000).toISOString(),
      }),
    effects: () => effects,
    advance: (date: string) => {
      time = new Date(date);
    },
  };
}
