// AUTHORED-BY Claude Opus 5.6
import type { OdrlRule } from "@jeswr/solid-odrl";
import { expect, it, vi } from "vitest";
import type { ActionIntent, AnyMessage, EvidenceItem, MessageKind } from "../src/core/types.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { ORGANISATION_APPROVAL_TYP } from "../src/gates/approvals.js";
import type { GateContext } from "../src/gates/common.js";
import type { OutboundMessage } from "../src/index.js";
import { type OwnerMandate, signMandate } from "../src/mechanisms/mandate.js";
import { unverifiedEvidenceClaim } from "../src/mechanisms/selective.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { ContentProfile } from "../src/profile/content.js";
import { testKey } from "../src/reference/keys.js";
import { AgentRuntime, type StepResult } from "../src/runtime/agent.js";
import type { HandlerContext, HandlerReply, OperationHandler } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { Cast, permit } from "../src/scenarios/common.js";
import { FictionalOriginDirectory } from "../src/standins/origin-hosted.js";
import { FixedUsageModel } from "../src/standins/usage-model.js";
import type { OutboxEntry } from "../src/store/state.js";
import { OriginHostedVerifier } from "../src/suites/authenticity-origin.js";
import { BASELINE } from "../src/suites/baseline.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import * as authenticity from "../src/wire/authenticity.js";
import { required } from "./helpers/runtime-controls.js";

/**
 * Sending a message is an action, whether or not the message asks for anything (CORE-E-5). So no
 * message of any kind carries an item that the mandate keeps back (CORE-OUT-2), and none carries
 * one that the mandate lets go only with approval before that approval is given (CORE-OUT-7).
 */
const alice = { name: "alice", actor: "urn:agent:alice", party: "urn:party:alice" };
const clinic = { name: "clinic", actor: "urn:agent:clinic", party: "urn:party:clinic" };
const practice = "urn:party:practice";
const reviewer = "urn:party:reviewer";
const op = { id: "urn:op:book-appointment", version: "0.1" };
const model = { id: "urn:model:appointment", version: "0.1" };
const purpose = "urn:purpose:appointment";
const record = "urn:statement:record";
const card = "urn:statement:public-card";
const kinds = { [record]: "health.record", [card]: "contact.card" };
const method = "recorded-by-authority";
const lender = "https://lender.example/";
const product = "urn:statement:product";

const rule = (action: "use" | "distribute", target: string) =>
  permit(action, target, [purpose], [clinic.party]) as OdrlRule;
const useOperation = rule("use", op.id);
const passOnInOperation = rule("distribute", op.id);
const passOnRecord = rule("distribute", record);
const passOnCard = rule("distribute", card);
const never = {
  id: "urn:rule:never-the-record",
  type: "prohibition",
  action: "distribute",
  target: record,
} as OdrlRule;
const membership = "urn:statement:membership";
const passOnMembership = rule("distribute", membership);
const neverMembership = { ...never, id: "urn:rule:never-the-membership", target: membership };

type Rules = { autonomous?: OdrlRule[]; withApproval?: OdrlRule[]; prohibitions?: OdrlRule[] };

async function fixture(
  rules: Rules,
  {
    action = "use" as "use" | "distribute",
    kind = "invoke" as "invoke" | "propose",
    target = op.id,
    parameters = {} as ActionIntent["parameters"],
    reply = undefined as ((ctx: HandlerContext) => HandlerReply) | undefined,
    paper = false,
    needsRecordToDescribe = false,
    usageModel = undefined as GateContext["usageModel"],
    origin = undefined as FictionalOriginDirectory | undefined,
  } = {},
) {
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const cast = new Cast(now);
  const mandate =
    ({ autonomous = [], withApproval = [], prohibitions = [] }: Rules) =>
    (ids: { owner: string; actor: string; validFrom: string; validUntil: string }) =>
      ({
        type: "OwnerMandate",
        id: `${ids.actor}/mandate`,
        version: 1,
        issuer: ids.owner,
        subject: ids.actor,
        validFrom: ids.validFrom,
        validUntil: ids.validUntil,
        autonomous: {
          id: `${ids.actor}/autonomous`,
          type: "Set",
          assigner: ids.owner,
          assignee: ids.actor,
          conflict: "prohibit",
          permissions: autonomous,
          prohibitions,
        },
        withApproval: {
          id: `${ids.actor}/with-approval`,
          type: "Set",
          assigner: ids.owner,
          assignee: ids.actor,
          conflict: "prohibit",
          permissions: withApproval,
          prohibitions,
        },
      }) as OwnerMandate;
  await cast.add(alice, mandate(rules), [op.id]);
  await cast.add(
    clinic,
    mandate({ autonomous: [{ type: "permission", action: "use", target: op.id }] }),
    [op.id],
  );
  cast.introduce(alice.name, clinic.name);
  const { actorKey: reviewerKey } = await cast.add(
    { name: "reviewer", actor: "urn:agent:reviewer", party: reviewer },
    mandate({}),
    [],
  );
  cast.pin(alice.name, "reviewer");
  if (origin) {
    cast.pinIssuer(alice.name, origin.register.identity, origin.register.key);
    cast.rule(alice.name, {
      id: "urn:rule:address-register",
      version: "1",
      source: origin.register.identity,
      claimTypes: ["source.address"],
      subjects: [lender],
    });
    cast.rule(alice.name, {
      id: "urn:rule:lender",
      version: "1",
      source: lender,
      claimTypes: ["mortgage.product"],
      subjects: "any",
    });
  }
  const practiceKey = await testKey("describe-evidence/practice");
  for (const { name } of [alice, clinic]) {
    cast.pinIssuer(name, practice, practiceKey);
    cast.rule(name, {
      id: "urn:rule:practice",
      version: "1",
      source: practice,
      claimTypes: Object.values(kinds),
      subjects: "any",
    });
  }
  const contentProfile: ContentProfile = {
    identifiers: [purpose],
    vocabulary: { "terms.purpose": { type: "identifier" } },
    reliance: {
      id: "urn:reliance:clinic",
      rules: Object.values(kinds).map((claimType) => ({
        id: `urn:rule:${claimType}`,
        claimType,
        methods: [method],
        maxAgeDays: 30,
        text: "Current.",
      })),
    },
  };
  const intent = (ctx: HandlerContext): ActionIntent => ({
    action,
    operation: op.id,
    target,
    recipient: ctx.peer.party,
    conversation: ctx.conversation.id,
    purpose,
    parameters,
  });
  const described: string[][] = [];
  const handler = (own: boolean): OperationHandler => ({
    description: {
      ...op,
      label: "Fictional appointment",
      pattern: kind === "invoke" ? "invoke" : "negotiate",
      access: "public",
      roles: ["initiator", "responder"],
      models: [model],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: false,
    contentProfile,
    intentForInvoke: intent,
    intentForProposal: intent,
    vetDescription: (_ctx, description) =>
      needsRecordToDescribe && description.slots === undefined
        ? { reason: "evidence-missing", detail: "The clinic did not show its slots." }
        : undefined,
    ...(own
      ? {}
      : {
          describeFor: (_ctx, evidence) => {
            described.push(evidence.map(idOf));
            const shown = !needsRecordToDescribe || evidence.some((e) => idOf(e) === record);
            return shown ? { slots: 3 } : undefined;
          },
        }),
    onProposal: () => ({ type: "refuse", reason: "terms-not-acceptable" }),
    onInvoke: (ctx) =>
      reply?.(ctx) ?? {
        type: "deliver",
        output: {},
        intent: { ...intent(ctx), action: "use", target: op.id, parameters: {} },
      },
  });
  const trace = new TraceRecorder();
  const gates = (name: string) => ({
    sink: trace.sink(name),
    purposes: { [purpose]: [...Object.values(kinds), ...(origin ? ["mortgage.product"] : [])] },
    ...(usageModel && {
      usageModel,
      configuration: {
        ...BASELINE,
        layers: { ...BASELINE.layers, "usage-control": "odrl-model-tighten" },
      },
    }),
    ...(origin && {
      originHosted: new OriginHostedVerifier(origin.register.identity, origin.fetch),
    }),
    ...(origin && {
      reliance: {
        id: "urn:reliance:hosted-product",
        rules: [
          ...required(contentProfile.reliance).rules,
          {
            id: "urn:rule:hosted-product",
            claimType: "mortgage.product",
            methods: ["published-by-lender"],
            maxAgeDays: 30,
            text: "Current.",
          },
        ],
      },
    }),
  });
  const make = async (name: string) =>
    (
      await cast.runtime(name, [handler(name === alice.name)], [], [CONFIG_ED25519], {
        gates: gates(name),
      })
    ).runtime;
  const patient = await make(alice.name);
  const receptionist = await make(clinic.name);
  const evidence: EvidenceItem[] = [];
  for (const [id, claimType] of Object.entries(kinds)) {
    const jws = await signStatement(practiceKey, "awp-statement+jws", {
      id,
      issuer: practice,
      subject: alice.party,
      claimType,
      method,
      asOf: now().toISOString(),
      issuedAt: now().toISOString(),
      terms: {
        policy: {
          id: `${id}#terms`,
          permissions: [
            permit("use", id, [purpose]),
            permit("distribute", id, [purpose], [clinic.party]),
          ],
        },
      },
    });
    for (const runtime of [patient])
      expect(await runtime.admitStatements([{ jws }], { task: "records", purpose })).toMatchObject({
        admitted: 1,
      });
    evidence.push({ role: "credential", format: "jws-compact", value: jws });
  }
  if (paper)
    evidence.push({
      role: "membership",
      format: "jws-compact",
      value: await signStatement(practiceKey, "awp-statement+jws", {
        id: membership,
        issuer: practice,
        subject: alice.party,
      }),
    });

  /** Every message that left either agent, with the statements it carried. */
  const left: { from: string; kind: MessageKind; carried: string[] }[] = [];
  const messages: AnyMessage[] = [];
  const wires: OutboundMessage["wire"][] = [];
  const deliver = async (from: AgentRuntime, out: readonly OutboundMessage[]) => {
    for (const message of out) {
      messages.push(message.message);
      wires.push(message.wire);
      const to = from === patient ? receptionist : patient;
      left.push({
        from: from === patient ? "alice" : "clinic",
        kind: message.kind,
        carried: (message.message.evidence ?? []).map(idOf),
      });
      await deliver(to, (await to.receive(message.wire)).outbound);
    }
  };
  const start = async (
    items = evidence,
    extra: { discover?: boolean } = {},
  ): Promise<StepResult> => {
    const base = {
      peer: clinic,
      operation: op,
      models: [model],
      configuration: CONFIG_ED25519,
      evidence: items,
      ...extra,
    };
    const step =
      kind === "invoke"
        ? await patient.startInvocation({
            ...base,
            input: {},
            basis: { kind: "represented" },
            purpose,
          })
        : await patient.startNegotiation({ ...base, terms: { purpose } });
    await deliver(patient, step.outbound);
    return step;
  };
  const answer = async (decision: "approve" | "deny") => {
    const pending = required(patient.pendingApprovals()[0]);
    const step = await patient.submitApproval(
      await cast.approval(alice.name, pending.actionDigest, pending.conversation, decision),
    );
    await deliver(patient, step.outbound);
    return step;
  };
  const carrying = (id: string) =>
    left.filter(({ carried }) => carried.includes(id)).map(({ from, kind: k }) => `${from} ${k}`);
  const questions = () =>
    trace.events().filter(({ agent, kind: k }) => agent === "alice" && k === "ask-principal");
  return {
    cast,
    patient,
    receptionist,
    evidence,
    trace,
    advance: (at: string) => {
      time = Date.parse(at);
    },
    left,
    messages,
    wires,
    reviewerKey,
    deliver,
    statements: new Map(evidence.map((item) => [idOf(item), item])),
    described,
    start,
    answer,
    carrying,
    questions,
    phase: (step: StepResult) => patient.conversation(required(step.conversation))?.phase,
    problems: () => gateRunProblems(trace.events()),
  };
}

function idOf(item: EvidenceItem): string {
  try {
    return String(unverifiedEvidenceClaim(item).id);
  } catch {
    return item.role;
  }
}

/** The ways a mandate can say that the record goes only with Alice's approval. */
const byApproval = [
  [
    "the operation, which passes data on",
    { withApproval: [passOnInOperation], autonomous: [passOnCard] },
    { action: "distribute" as const, parameters: { evidence: [record] } },
  ],
  [
    "the record itself, in an operation that needs no approval",
    { withApproval: [passOnRecord], autonomous: [useOperation, passOnCard] },
    {},
  ],
  [
    "passing data on in an operation that may be used without approval",
    { withApproval: [passOnInOperation], autonomous: [useOperation, passOnCard] },
    {},
  ],
] satisfies [string, Rules, Parameters<typeof fixture>[1]][];
const recordOnly = (f: Awaited<ReturnType<typeof fixture>>) => [required(f.evidence[0])];

it.each(
  byApproval,
)("asks once before a record leaves, when approval is needed for %s", async (_, rules, options) => {
  const f = await fixture(rules, options);
  await f.start(recordOnly(f));
  // Not answered: discovery is done, and the record has not left.
  expect(f.left.map(({ kind }) => kind)).toEqual(["describe", "description"]);
  expect(f.carrying(record)).toEqual([]);
  expect(f.patient.pendingApprovals()).toHaveLength(1);
  expect(f.questions()).toHaveLength(1);

  await f.answer("approve");
  expect(f.carrying(record)).toEqual(["alice invoke"]);
  expect(f.questions()).toHaveLength(1);
  expect(f.patient.pendingApprovals()).toEqual([]);
  expect(f.problems()).toEqual([]);
});

it.each(
  byApproval,
)("keeps the record when Alice says no, where approval is needed for %s", async (_, rules, options) => {
  const f = await fixture(rules, options);
  const step = await f.start(recordOnly(f));
  await f.answer("deny");
  expect(f.carrying(record)).toEqual([]);
  expect(f.left.map(({ kind }) => kind)).not.toContain("invoke");
  expect(f.patient.pendingApprovals()).toEqual([]);
  expect(f.phase(step)).toBe("refused");
});

it("asks before a proposal carries the record, and not in its describe", async () => {
  const f = await fixture(
    { withApproval: [passOnRecord], autonomous: [useOperation] },
    { kind: "propose" },
  );
  await f.start(recordOnly(f));
  expect(f.carrying(record)).toEqual([]);
  await f.answer("approve");
  expect(f.carrying(record)).toEqual(["alice propose"]);
});

it("still carries an item that needs no question in the describe", async () => {
  const f = await fixture({
    withApproval: [passOnRecord],
    autonomous: [useOperation, passOnCard],
  });
  await f.start();
  expect(f.carrying(card)).toEqual(["alice describe"]);
  expect(f.described).toEqual([[card]]);
  expect(f.carrying(record)).toEqual([]);
  await f.answer("approve");
  expect(f.carrying(card)).toEqual(["alice describe", "alice invoke"]);
  expect(f.carrying(record)).toEqual(["alice invoke"]);
});

it("ends the exchange when the clinic cannot describe itself without the record", async () => {
  const f = await fixture(
    { withApproval: [passOnRecord], autonomous: [useOperation] },
    { needsRecordToDescribe: true },
  );
  const step = await f.start(recordOnly(f));
  expect(f.left.map(({ from, kind }) => `${from} ${kind}`)).toEqual([
    "alice describe",
    "clinic description",
    "alice unsupported",
  ]);
  expect(f.phase(step)).toBe("unsupported");
  expect(f.carrying(record)).toEqual([]);
  expect(f.patient.pendingApprovals()).toEqual([]);
});

it.each([
  ["prohibits it", { autonomous: [useOperation, passOnInOperation], prohibitions: [never] }],
  [
    "prohibits it in a rule that also asks for approval",
    { autonomous: [useOperation], withApproval: [passOnRecord], prohibitions: [never] },
  ],
])("sends the record in no message when the mandate %s", async (_, rules) => {
  const f = await fixture(rules);
  expect(await f.start(recordOnly(f), { discover: false })).toMatchObject({ outbound: [] });
  expect(f.left).toEqual([]);
  await f.start(recordOnly(f));
  expect(f.carrying(record)).toEqual([]);
  expect(f.questions()).toEqual([]);
  expect(f.problems()).toEqual([]);
});

/** Each verdict of Alice's outbound gate about the mandate's rule for a carried item. */
const applied = (f: Awaited<ReturnType<typeof fixture>>, id: string) =>
  f.trace
    .events()
    .filter(
      ({ agent, kind, rule: used }) => agent === "alice" && kind === "check" && used?.id === id,
    )
    .map(({ check, verdict, reason }) => [check, verdict, reason]);

it.each([
  true,
  false,
])("closes an opening that the mandate stops (discovery: %s)", async (discover) => {
  const f = await fixture({
    autonomous: [useOperation, passOnInOperation],
    prohibitions: [never],
  });
  await f.start(recordOnly(f), { discover });
  expect(f.left.map(({ kind }) => kind)).toEqual(discover ? ["describe", "description"] : []);
  const [conversation, ...more] = Object.values(f.patient["state"].conversations);
  expect(more).toEqual([]);
  expect(conversation).toMatchObject({ phase: "refused", closedReason: "own mandate: prohibited" });
  // The stop names the rule that forbids the record, under the clause on the mandate.
  expect(applied(f, "urn:rule:never-the-record")).toEqual([["mandate", "fail", "prohibited"]]);
  expect(gateRows(f, "prohibited")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rule: "CORE-OUT-2", appliedRule: "urn:rule:never-the-record" }),
    ]),
  );
});

it("closes an opening that fails its check after the approval", async () => {
  const f = await fixture(asksAlice);
  const step = await f.start(recordOnly(f));
  withoutApprovalRules(f);
  expect(await f.answer("approve")).toMatchObject({ reason: "not-authorised", outbound: [] });
  expect(f.carrying(record)).toEqual([]);
  expect(f.phase(step)).toBe("refused");
});

it("keeps an opening open while Alice has not answered", async () => {
  const f = await fixture(asksAlice);
  expect(f.phase(await f.start(recordOnly(f)))).toBe("described");
});

it("asks before a membership leaves when a rule about the membership says so", async () => {
  const f = await fixture(
    { autonomous: [useOperation], withApproval: [passOnMembership] },
    { paper: true },
  );
  await f.start([required(f.evidence[2])]);
  expect(f.carrying(membership)).toEqual([]);
  expect(f.left.map(({ kind }) => kind)).toEqual(["describe", "description"]);
  expect(f.questions()).toHaveLength(1);
  await f.answer("approve");
  expect(f.carrying(membership)).toEqual(["alice invoke"]);
  expect(f.questions()).toHaveLength(1);
  expect(f.problems()).toEqual([]);
});

it("sends a membership in no message when a rule forbids that membership", async () => {
  const f = await fixture(
    { autonomous: [useOperation, passOnInOperation], prohibitions: [neverMembership] },
    { paper: true },
  );
  const step = await f.start([required(f.evidence[2])]);
  expect(f.carrying(membership)).toEqual([]);
  expect(f.phase(step)).toBe("refused");
  expect(f.questions()).toEqual([]);
  expect(applied(f, "urn:rule:never-the-membership")).toHaveLength(1);
});

it.each([
  ["a rule for another statement", { withApproval: [passOnRecord], prohibitions: [] }],
  ["a rule against passing on another statement", { prohibitions: [never] }],
])("lets a membership go with the action beside %s", async (_, rules) => {
  const f = await fixture({ autonomous: [useOperation], ...rules }, { paper: true });
  await f.start([required(f.evidence[2])]);
  expect(f.carrying(membership)).toEqual(["alice describe", "alice invoke"]);
  expect(f.questions()).toEqual([]);
});

const elsewhere = [{ leftOperand: "recipient", operator: "eq", rightOperand: practice }];
const neverAny = { id: "urn:rule:never-pass-on", type: "prohibition", action: "distribute" };

it.each([
  ["and no rule names the membership", []],
  ["although a permission names the membership", [passOnMembership]],
])("sends no membership when a prohibition names no target, %s", async (_, more) => {
  const f = await fixture(
    { autonomous: [useOperation, ...more], prohibitions: [neverAny as OdrlRule] },
    { paper: true },
  );
  const step = await f.start([required(f.evidence[2])]);
  expect(f.carrying(membership)).toEqual([]);
  expect(f.left.map(({ kind }) => kind)).toEqual(["describe", "description"]);
  expect(f.phase(step)).toBe("refused");
  expect(f.questions()).toEqual([]);
  expect(applied(f, neverAny.id)).toEqual([["mandate", "fail", "prohibited"]]);
  expect(f.problems()).toEqual([]);
});

it("applies a prohibition without a target to a chain and to a paper without an identifier", async () => {
  const f = await fixture(
    { autonomous: [useOperation], prohibitions: [neverAny as OdrlRule] },
    { paper: true },
  );
  const { value } = required(f.evidence[2]);
  const unnamed = await signStatement(
    await testKey("describe-evidence/practice"),
    "awp-statement+jws",
    { issuer: practice, subject: alice.party },
  );
  for (const item of [
    { role: "representation", format: "mandate-chain+jws", value: JSON.stringify([value]) },
    { role: "membership", format: "jws-compact", value: unnamed },
  ] as EvidenceItem[])
    await f.start([item]);
  expect(f.left.map(({ kind }) => kind)).toEqual([
    "describe",
    "description",
    "describe",
    "description",
  ]);
  expect(f.messages.flatMap(({ evidence }) => evidence ?? [])).toEqual([]);
});

it.each([
  ["a prohibition on the membership", { prohibitions: [neverMembership] }],
  ["a prohibition without a target", { prohibitions: [neverAny as OdrlRule] }],
  ["a permission that names the membership", { withApproval: [passOnMembership] }],
])("lets a membership go with the action when %s is for another recipient", async (_, rules) => {
  const forAnother = Object.fromEntries(
    Object.entries(rules).map(([k, [one]]) => [k, [{ ...one, constraints: elsewhere }]]),
  );
  const f = await fixture({ autonomous: [useOperation], ...forAnother }, { paper: true });
  await f.start([required(f.evidence[2])]);
  expect(f.carrying(membership)).toEqual(["alice describe", "alice invoke"]);
  expect(f.questions()).toEqual([]);

  // Where the action itself waits for Alice, the membership still waits with it.
  const held = await fixture({ withApproval: [useOperation], ...forAnother }, { paper: true });
  await held.start([required(held.evidence[2])]);
  expect(held.carrying(membership)).toEqual([]);
});

it.each([
  "authorisation",
  "approval",
  "representation",
  "credential",
])("finds the rule about a paper whatever role it is sent under (%s)", async (role) => {
  const f = await fixture(
    { autonomous: [useOperation], prohibitions: [neverMembership] },
    { paper: true },
  );
  await f.start([{ ...required(f.evidence[2]), role: role as EvidenceItem["role"] }]);
  expect(f.left.map(({ kind }) => kind)).toEqual(["describe", "description"]);
  expect(f.messages.flatMap(({ evidence }) => evidence ?? [])).toEqual([]);
});

it("finds the rule about a paper inside a chain of papers", async () => {
  const f = await fixture(
    { autonomous: [useOperation], prohibitions: [neverMembership] },
    { paper: true },
  );
  const { value } = required(f.evidence[2]);
  await f.start([
    { role: "representation", format: "mandate-chain+jws", value: JSON.stringify([value]) },
  ]);
  expect(f.left.map(({ kind }) => kind)).toEqual(["describe", "description"]);
  expect(f.messages.flatMap(({ evidence }) => evidence ?? [])).toEqual([]);
});

it("carries a paper that supports the action only when the action needs no question", async () => {
  const held = await fixture({ withApproval: [useOperation] }, { paper: true });
  const paper = (f: typeof held) => [required(f.evidence[2])];
  await held.start(paper(held));
  expect(held.carrying(membership)).toEqual([]);
  await held.answer("approve");
  expect(held.carrying(membership)).toEqual(["alice invoke"]);

  const free = await fixture({ autonomous: [useOperation] }, { paper: true });
  await free.start(paper(free));
  expect(free.carrying(membership)).toEqual(["alice describe", "alice invoke"]);
});

const asksAlice = { autonomous: [useOperation], withApproval: [passOnRecord] };

function clinicInvocation(f: Awaited<ReturnType<typeof fixture>>) {
  return f.receptionist.startInvocation({
    peer: alice,
    operation: op,
    models: [model],
    configuration: CONFIG_ED25519,
    discover: false,
    input: {},
    basis: { kind: "represented" },
    purpose,
  });
}

async function askAlice(f: Awaited<ReturnType<typeof fixture>>) {
  const step = await clinicInvocation(f);
  await f.deliver(f.receptionist, step.outbound);
}

/** The clinic asks Alice, whose agent answers with these items and names no action for it. */
async function answering(rules: Rules, item = record) {
  const f = await fixture(rules, {
    reply: () => ({ type: "deliver", output: {}, evidence: [required(f.statements.get(item))] }),
  });
  await askAlice(f);
  return f;
}

it("asks once before a reply carries the record", async () => {
  const f = await answering(asksAlice);
  expect(f.left.map(({ from, kind }) => `${from} ${kind}`)).toEqual(["clinic invoke"]);
  expect(f.questions().map(({ rule: asked }) => asked?.id)).toEqual(["CORE-OUT-7"]);
  await f.answer("approve");
  expect(f.carrying(record)).toEqual(["alice deliver"]);
  expect(f.questions()).toHaveLength(1);
  expect(f.problems()).toEqual([]);
});

function withoutApprovalRules({ patient }: Awaited<ReturnType<typeof fixture>>) {
  const loaded = required(patient["mandate"]);
  const { withApproval } = loaded.mandate;
  patient["mandate"] = {
    ...loaded,
    mandate: { ...loaded.mandate, withApproval: { ...withApproval, permissions: [] } },
  };
}

it("sends nothing on a yes when the rule that asked has left the mandate", async () => {
  const f = await answering(asksAlice);
  withoutApprovalRules(f);
  expect(await f.answer("approve")).toMatchObject({ reason: "not-authorised", outbound: [] });
  expect(f.carrying(record)).toEqual([]);
});

it("sends no reply with the record after a no, or after a rule that forbids it", async () => {
  const declined = await answering(asksAlice);
  await declined.answer("deny");
  expect(declined.carrying(record)).toEqual([]);

  const forbidden = await answering({ autonomous: [passOnInOperation], prohibitions: [never] });
  expect(forbidden.carrying(record)).toEqual([]);
  expect(forbidden.questions()).toEqual([]);
  expect(forbidden.problems()).toEqual([]);
});

it("sends a reply without a question when a rule names the item", async () => {
  const f = await answering({ autonomous: [passOnCard], withApproval: [passOnInOperation] }, card);
  expect(f.carrying(card)).toEqual(["alice deliver"]);
  expect(f.questions()).toEqual([]);
});

it.each([
  "describe",
  "description",
  "propose",
  "accept",
  "invoke",
  "challenge",
  "refuse",
  "unsupported",
  "indeterminate",
  "deliver",
  "receipt",
] as const)("lets no %s past the gate with a record that needs approval", async (kind) => {
  const f = await fixture(asksAlice);
  await f.start([], { discover: false });
  const [sent] = f.messages;
  const message = {
    ...required(sent),
    id: "urn:message:crafted",
    kind,
    body: {},
    evidence: recordOnly(f),
  } as unknown as AnyMessage;
  const checked = f.patient["outbound"].checkMessage(message, { operation: op.id });
  expect(checked.outcome).not.toBe("go");
  expect(checked.outcome === "stop" ? checked.reason : checked.outcome).toMatch(
    /^(ask-principal|approval-required|not-authorised)$/,
  );
  // An action that Alice's mandate allows does not take the record with it.
  const intent = {
    action: "use",
    operation: op.id,
    target: op.id,
    recipient: clinic.party,
    conversation: message.conversation,
    purpose,
    parameters: {},
  } as const;
  expect(
    f.patient["outbound"].checkMessage(message, { operation: op.id, intent }).outcome,
  ).not.toBe("go");
});

/**
 * NOT CONFORMING. This states what the engine does today, not what it should do.
 *
 * CORE-E-13 and CORE-OUT-2a say that an action that discloses data to another party must be
 * permitted by name. Here no rule in Alice's mandate names passing the record on. The record is
 * kept out of the `describe`, and no check asks the mandate about it in any other message, so it
 * goes with the action and with a reply. Only the purpose and the record's own terms are checked.
 */
it("fails CORE-E-13 and CORE-OUT-2a: a record that no rule names still goes, except in a describe", async () => {
  const f = await fixture({ autonomous: [useOperation] });
  await f.start(recordOnly(f));
  expect(f.carrying(record)).toEqual(["alice invoke"]);
  expect(f.questions()).toEqual([]);
  const run = f.trace
    .events()
    .filter(({ agent, part }) => agent === "alice" && part === "outbound-gate");
  const last = run.at(-1)?.gateRun;
  expect(
    run
      .filter(({ gateRun, kind }) => gateRun === last && kind === "check")
      .map((e) => [e.check, e.verdict, e.reason]),
  ).toEqual([
    // About `use` of the operation. Nothing asks about passing the record on.
    ["mandate", "pass", "within-mandate"],
    ["recipient", "pass", "recipient-established"],
    ["limits-approval", "pass", "within-limits"],
    ["disclosure", "pass", "minimal-disclosure"],
    ["data-terms", "pass", "terms-allow"],
    ["disclosure", "not-applicable", "no-personal-data"],
    ["evidence", "pass", "evidence-complete"],
  ]);

  const reply = await answering({ autonomous: [useOperation] });
  expect(reply.carrying(record)).toEqual(["alice deliver"]);
});

/** The rows of Alice's record about her outbound gate with this reason. */
const gateRows = (f: Awaited<ReturnType<typeof fixture>>, reason: string) =>
  f.patient["ledger"]
    .entries()
    .map(({ record: row }) => row)
    .filter((row) => row.gate === "outbound-gate" && row.reason === reason);

const sendSaved = (runtime: AgentRuntime, entry: Pick<OutboxEntry, "id" | "wire">) =>
  runtime.transmit(
    {
      messageId: entry.id,
      binding: "test",
      externalId: entry.id,
      wireDigest: wireDigest(entry.wire),
    },
    {
      async send(_, lastCheck) {
        lastCheck();
        return { outcome: "accepted", providerRef: "sent" };
      },
    },
  );

it.each([
  true,
  false,
])("sends an older describe with an opening target distinct from its operation (plan retained: %s)", async (keepPlan) => {
  const target = "urn:appointment:opening";
  const f = await fixture(
    { autonomous: [rule("use", target), rule("distribute", target)] },
    { target },
  );
  const { patient } = f;
  const out = required(
    (
      await patient.startInvocation({
        peer: clinic,
        operation: op,
        models: [model],
        configuration: CONFIG_ED25519,
        evidence: recordOnly(f),
        input: {},
        basis: { kind: "represented" },
        purpose,
      })
    ).outbound[0],
  );
  expect(out).toMatchObject({ kind: "describe", message: { evidence: recordOnly(f) } });
  const { conveyance, ...legacy } = required(patient["state"].outbox[out.id]);
  expect(conveyance?.opening?.target).toBe(target);
  patient["state"].outbox[out.id] = legacy;
  if (!keepPlan) delete patient["state"].domain[`_start:${out.conversation}`];
  expect(await sendSaved(patient, legacy)).toMatchObject({ status: "sent" });
  if (keepPlan) {
    const { mandate } = required(patient["mandate"]);
    expect(
      await patient.reloadMandate(
        await signMandate(f.cast.get(alice.name).ownerKey, {
          ...mandate,
          version: mandate.version + 1,
          autonomous: { ...mandate.autonomous, prohibitions: [{ ...never, target }] },
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(patient.disclosureHold(out.id)).toMatchObject({ holds: false });
  }
});

it.each([
  "admitted",
  "unavailable",
  "prohibited",
] as const)("checks a saved hosted locator after restart with its fact %s", async (state) => {
  const at = "2026-11-13T09:00:00.000Z";
  const address = `${lender}products/fixed`;
  const register = { identity: "https://register.example/", key: await testKey("release-origin") };
  const origin = new FictionalOriginDirectory(register, at);
  await origin.publish(address, {
    id: product,
    issuer: lender,
    claimType: "mortgage.product",
    method: "published-by-lender",
    issuedAt: at,
    asOf: at,
    terms: {
      policy: {
        id: `${product}#terms`,
        permissions: [
          { type: "permission", action: "distribute", target: product },
          { type: "permission", action: "use", target: product },
        ],
      },
    },
  });
  const evidence = {
    role: "credential" as const,
    format: "origin-hosted",
    value: origin.locator(product),
  };
  const f = await fixture(
    { autonomous: [useOperation, rule("distribute", product)] },
    {
      origin,
      reply: () => ({ type: "deliver", output: {}, evidence: [evidence] }),
    },
  );
  const { patient } = f;
  const admitted = await patient.admitStatements(
    [{ jws: evidence.value, format: evidence.format }],
    {
      task: "product",
      purpose,
    },
  );
  expect(
    admitted,
    JSON.stringify(
      f.trace
        .events()
        .slice(-8)
        .map(({ caption, reason }) => [caption, reason]),
    ),
  ).toMatchObject({ admitted: 1 });
  const request = required((await clinicInvocation(f)).outbound[0]);
  const out = required((await patient.receive(request.wire)).outbound[0]);
  expect(out).toMatchObject({ kind: "deliver", message: { evidence: [evidence] } });
  expect(patient["store"].load().outbox[out.id]?.intent).toBeUndefined();

  const verifier = new OriginHostedVerifier(register.identity, origin.fetch);
  const options = patient["options"];
  patient.close();
  const reopened = await AgentRuntime.create({
    ...options,
    gates: { ...options.gates, originHosted: verifier },
  });
  try {
    expect(verifier.claim(evidence.value)).toBeUndefined();
    expect(reopened["gateMemory"].facts.get(product)?.statement?.id).toBe(product);
    if (state === "unavailable") reopened["gateMemory"].facts.delete(product);
    if (state === "prohibited") {
      const { mandate } = required(reopened["mandate"]);
      expect(
        await reopened.reloadMandate(
          await signMandate(f.cast.get(alice.name).ownerKey, {
            ...mandate,
            version: mandate.version + 1,
            autonomous: { ...mandate.autonomous, prohibitions: [{ ...never, target: product }] },
          }),
        ),
      ).toMatchObject({ ok: true });
    }
    const requests = origin.requests.length;
    expect(await sendSaved(reopened, out)).toMatchObject(
      state === "prohibited"
        ? { status: "refused", detail: "A carried item can no longer be shared: prohibited." }
        : { status: "sent" },
    );
    expect(origin.requests).toHaveLength(requests);
  } finally {
    reopened.close();
  }
});

it("keeps the gate phases in order when a carried item is refused after signing", async () => {
  const changeAt = "2026-11-13T09:00:01.000Z";
  const f = await fixture(
    {
      autonomous: [useOperation, passOnRecord],
      prohibitions: [
        {
          ...never,
          constraints: [{ leftOperand: "dateTime", operator: "gteq", rightOperand: changeAt }],
        },
      ],
    },
    { reply: () => ({ type: "deliver", output: {}, evidence: recordOnly(f) }) },
  );
  const request = required((await clinicInvocation(f)).outbound[0]);
  const sign = authenticity.sign;
  const signing = vi.spyOn(authenticity, "sign").mockImplementation(async (...args) => {
    const signed = await sign(...args);
    f.advance(changeAt);
    return signed;
  });
  try {
    const result = await f.patient.receive(request.wire);
    expect(result.outbound.every(({ kind }) => kind === "refuse")).toBe(true);
    expect(gateRows(f, "prohibited")).toContainEqual(expect.objectContaining({ outcome: "stop" }));
    expect(f.problems()).toEqual([]);
  } finally {
    signing.mockRestore();
  }
});

it("keeps the usage model opinion from the first release check", async () => {
  const usageModel = new FixedUsageModel();
  const f = await fixture(
    { autonomous: [useOperation, passOnRecord] },
    {
      usageModel,
      reply: () => ({ type: "deliver", output: {}, evidence: recordOnly(f) }),
    },
  );
  const request = required((await clinicInvocation(f)).outbound[0]);
  const out = required((await f.patient.receive(request.wire)).outbound[0]);
  const opinions = f.trace.events().filter(({ fact }) => fact?.claimType === "usage-model.opinion");
  expect(opinions.length).toBeGreaterThan(0);
  const callsAtRelease = usageModel.calls.length;
  expect(f.patient.disclosureHold(out.id).holds).toBe(true);
  expect.soft(usageModel.calls).toHaveLength(callsAtRelease);
  expect.soft(callsAtRelease).toBe(opinions.length);
});

it.each([
  ["prohibited", true, false],
  ["prohibited", false, true],
  ["approval-required", true, true],
  ["approval-required", false, false],
  ["permitted", true, false],
  ["permitted", false, true],
  ["approved", false, true],
] as const)("checks a saved attachment when it is %s under the renewed mandate (intent: %s, at dispatch: %s)", async (rule, withIntent, atDispatch) => {
  const needsApproval = rule === "approval-required" || rule === "approved";
  const f = await fixture(
    rule === "approved"
      ? asksAlice
      : {
          autonomous: [useOperation, passOnRecord],
        },
    {
      reply: ({ conversation, peer }) => ({
        type: "deliver",
        output: {},
        evidence: recordOnly(f),
        ...(withIntent && {
          intent: {
            action: "use" as const,
            operation: op.id,
            target: op.id,
            recipient: peer.party,
            conversation: conversation.id,
            purpose,
            parameters: {},
          },
        }),
      }),
    },
  );
  const runtime = f.patient;
  const request = required((await clinicInvocation(f)).outbound[0]);
  const received = await runtime.receive(request.wire);
  if (rule === "approved") {
    const pending = required(runtime.pendingApprovals()[0]);
    await runtime.submitApproval(
      await f.cast.approval(alice.name, pending.actionDigest, pending.conversation),
    );
  } else expect(received.outbound).toMatchObject([{ kind: "deliver" }]);
  const entry = required(
    Object.values(runtime["store"].load().outbox).find(({ kind }) => kind === "deliver"),
  );
  expect(!!entry.intent).toBe(withIntent);
  if (rule === "approved") expect(entry.approval).toBeDefined();
  const { mandate } = required(runtime["mandate"]);
  const renewal = await signMandate(f.cast.get(alice.name).ownerKey, {
    ...mandate,
    version: mandate.version + 1,
    autonomous: {
      ...mandate.autonomous,
      permissions: [useOperation, ...(rule === "permitted" ? [passOnRecord] : [])],
      prohibitions: rule === "prohibited" ? [never] : [],
    },
    withApproval: {
      ...mandate.withApproval,
      permissions: needsApproval ? [passOnRecord] : [],
    },
  });
  const renew = async () =>
    expect(await runtime.reloadMandate(renewal)).toMatchObject({ ok: true });
  if (!atDispatch) await renew();
  const sent = vi.fn();
  const firstRow = runtime["ledger"].entries().length;
  const result = await runtime.transmit(
    {
      messageId: entry.id,
      binding: "test",
      externalId: "saved-reply",
      wireDigest: wireDigest(entry.wire),
    },
    {
      async send(_, lastCheck) {
        if (atDispatch) await renew();
        lastCheck();
        sent();
        return { outcome: "accepted", providerRef: "sent" };
      },
    },
  );
  const allowed = rule === "permitted" || rule === "approved";
  expect.soft(sent).toHaveBeenCalledTimes(allowed ? 1 : 0);
  expect.soft(result.status).toBe(allowed ? "sent" : "refused");
  const refusals = runtime["ledger"]
    .entries()
    .slice(firstRow)
    .map(({ record: row }) => row)
    .filter(
      (row) =>
        row.gate === "outbound-gate" && row.type === "gate-decision" && row.outcome === "stop",
    );
  expect(refusals).toMatchObject(allowed ? [] : [{ reason: rule }]);
});

it("records the rule that lets a reply carry a statement", async () => {
  const rules = { autonomous: [{ ...passOnCard, id: "urn:rule:card" }] };
  const f = await answering(rules, card);
  expect(f.carrying(card)).toEqual(["alice deliver"]);
  expect(applied(f, "urn:rule:card")).toEqual([["mandate", "pass", "within-mandate"]]);
  expect(gateRows(f, "within-mandate")).toEqual([
    expect.objectContaining({
      check: "mandate",
      rule: "CORE-OUT-2",
      appliedRule: "urn:rule:card",
    }),
  ]);
  expect(f.problems()).toEqual([]);
});

it("records the rule under which Alice was asked, and that her yes was given", async () => {
  const asking = { ...passOnRecord, id: "urn:rule:ask-for-the-record" };
  const f = await fixture({ autonomous: [useOperation], withApproval: [asking] });
  await f.start(recordOnly(f), { discover: false });
  await f.answer("approve");
  expect(applied(f, asking.id)).toEqual([
    ["limits-approval", "ask-principal", "approval-required"],
    // The release that Alice approved, checked again against the rule that asked.
    ["mandate", "pass", "within-mandate"],
    ["limits-approval", "pass", "approval-given"],
  ]);
  expect(f.problems()).toEqual([]);
});

const byReviewer = {
  ...passOnRecord,
  id: "urn:rule:reviewer-approves",
  approvals: { count: 1, people: [reviewer], distinctFromRequester: true },
} as OdrlRule;

/** The reviewer's signed yes to exactly the action that waits, or to a changed one. */
async function reviewerApproves(f: Awaited<ReturnType<typeof fixture>>) {
  const pending = required(f.patient.pendingApprovals()[0]);
  const step = await f.patient.submitOrganisationApproval(
    await signStatement(f.reviewerKey, ORGANISATION_APPROVAL_TYP, {
      type: "OrganisationApproval",
      id: "urn:approval:reviewer",
      signer: reviewer,
      actor: alice.actor,
      actionDigest: pending.actionDigest,
      conversation: pending.conversation,
      issuedAt: "2026-11-13T09:00:00.000Z",
      validUntil: "2026-11-13T09:30:00.000Z",
    }),
  );
  await f.deliver(f.patient, step.outbound);
  return step;
}

it("lets the record go on the yes of the person the rule names, to exactly that action", async () => {
  const f = await fixture(
    { autonomous: [byReviewer] },
    { action: "distribute", target: record, parameters: { evidence: [record] } },
  );
  await f.start(recordOnly(f));
  expect(f.carrying(record)).toEqual([]);
  await reviewerApproves(f);
  expect(f.carrying(record)).toEqual(["alice invoke"]);
  expect(f.problems()).toEqual([]);
});

it.each([
  ["does not name the record", {}],
  ["names another statement", { evidence: [card] }],
])("keeps the record when the person approved an action that %s", async (_, parameters) => {
  const f = await fixture(
    { autonomous: [byReviewer, { ...byReviewer, id: "urn:rule:reviewer-op", target: op.id }] },
    { action: "distribute", parameters },
  );
  await f.start(recordOnly(f));
  await reviewerApproves(f);
  expect(f.carrying(record)).toEqual([]);
  expect(f.left.map(({ kind }) => kind)).not.toContain("invoke");
});

it("records the rule of a second paper and the yes that the same person gave for it", async () => {
  const forOperation = { ...byReviewer, id: "urn:rule:reviewer-op", target: op.id };
  const f = await fixture(
    { autonomous: [byReviewer, forOperation] },
    { action: "distribute", parameters: { evidence: [record] } },
  );
  await f.start(recordOnly(f));
  expect(f.carrying(record)).toEqual([]);
  expect(applied(f, "urn:rule:reviewer-approves")).not.toContainEqual([
    "limits-approval",
    "pass",
    "approval-given",
  ]);
  await reviewerApproves(f);
  expect(f.carrying(record)).toEqual(["alice invoke"]);
  // The run that let it go has one verdict of each check for the operation and for the record.
  const sent = f.trace
    .events()
    .filter(({ agent, part }) => agent === "alice" && part === "outbound-gate");
  const last = sent.filter(({ gateRun }) => gateRun === sent.at(-1)?.gateRun);
  const under = (id: string) =>
    last
      .filter(({ kind, rule: used }) => kind === "check" && used?.id === id)
      .map(({ check, verdict, reason }) => [check, verdict, reason]);
  expect(under("urn:rule:reviewer-approves")).toEqual([
    ["mandate", "pass", "within-mandate"],
    ["limits-approval", "pass", "approval-given"],
  ]);
  expect(under("urn:rule:reviewer-op")).toContainEqual(["mandate", "pass", "within-mandate"]);
  expect(f.problems()).toEqual([]);
});

it("does not take Alice's yes for that of the person whom the rule names", async () => {
  const f = await fixture(
    { withApproval: [passOnInOperation], autonomous: [byReviewer] },
    { action: "distribute", parameters: { evidence: [record] } },
  );
  await f.start(recordOnly(f));
  await f.answer("approve");
  expect(f.carrying(record)).toEqual([]);
});

/** The clinic asks again with the same bytes, after Alice approved the reply. */
async function askedAgain(change?: (entry: OutboxEntry) => OutboxEntry) {
  const f = await answering(asksAlice);
  await f.answer("approve");
  expect(f.carrying(record)).toEqual(["alice deliver"]);
  const { outbox } = f.patient["state"];
  const saved = required(Object.values(outbox).find(({ kind }) => kind === "deliver"));
  if (change) outbox[saved.id] = change(saved);
  return { f, saved, again: await f.patient.receive(required(f.wires[0])) };
}

it("gives the same approved reply again to the same recipient, without a question", async () => {
  const { f, saved, again } = await askedAgain();
  expect(again.outbound.map(({ wire }) => wire)).toEqual([saved.wire]);
  expect(f.questions()).toHaveLength(1);
});

it("does not give a saved reply again when the approval was for another message", async () => {
  const other = await askedAgain((entry) => ({ ...entry, approvedMessage: "sha-256:other" }));
  expect(other.again).toMatchObject({ reason: "approval-required", outbound: [] });
  const unbound = await askedAgain(({ approvedMessage: _, ...entry }) => entry);
  expect(unbound.again).toMatchObject({ reason: "approval-required", outbound: [] });
});

it("records the rule for a statement that goes with an action, as the mandate's own verdict", async () => {
  const f = await fixture({
    autonomous: [useOperation, { ...passOnCard, id: "urn:rule:card" }],
  });
  await f.start([required(f.statements.get(card))], { discover: false });
  expect(f.carrying(card)).toEqual(["alice invoke"]);
  expect(applied(f, "urn:rule:card")).toEqual([["mandate", "pass", "within-mandate"]]);
  expect(f.problems()).toEqual([]);
});

it("answers a request with a refusal when the mandate forbids the statement that would go", async () => {
  const f = await fixture(
    { autonomous: [useOperation, passOnInOperation], prohibitions: [never] },
    {
      reply: ({ conversation, peer }) => ({
        type: "deliver",
        output: {},
        evidence: [required(f.statements.get(record))],
        intent: {
          action: "use",
          operation: op.id,
          target: op.id,
          recipient: peer.party,
          conversation: conversation.id,
          purpose,
          parameters: {},
        },
      }),
    },
  );
  await askAlice(f);
  expect(f.left.map(({ from, kind }) => `${from} ${kind}`)).toEqual([
    "clinic invoke",
    "alice refuse",
  ]);
  expect(f.carrying(record)).toEqual([]);
  expect(applied(f, "urn:rule:never-the-record")).toEqual([["mandate", "fail", "prohibited"]]);
  // The clinic does not learn which statement or rule it was.
  expect(JSON.stringify(f.messages.at(-1))).not.toMatch(/record|never/);
  expect(f.problems()).toEqual([]);
});
