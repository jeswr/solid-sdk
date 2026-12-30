// AUTHORED-BY Claude Opus 5.6
import type { OdrlRule } from "@jeswr/solid-odrl";
import { expect, it } from "vitest";
import type { ActionIntent, AnyMessage, EvidenceItem, MessageKind } from "../src/core/types.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { ORGANISATION_APPROVAL_TYP } from "../src/gates/approvals.js";
import type { OutboundMessage } from "../src/index.js";
import type { OwnerMandate } from "../src/mechanisms/mandate.js";
import { unverifiedEvidenceClaim } from "../src/mechanisms/selective.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { ContentProfile } from "../src/profile/content.js";
import { testKey } from "../src/reference/keys.js";
import type { AgentRuntime, StepResult } from "../src/runtime/agent.js";
import type { HandlerContext, HandlerReply, OperationHandler } from "../src/runtime/operations.js";
import { Cast, permit } from "../src/scenarios/common.js";
import type { OutboxEntry } from "../src/store/state.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { isProtocolPaper } from "../src/wire/evidence-jws.js";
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

/** A paper of the protocol: it says that Alice belongs somewhere, and it is no claim. */
const paperType = "entity-statement+jwt";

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
  } = {},
) {
  const time = Date.parse("2026-11-13T09:00:00.000Z");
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
    purposes: { [purpose]: Object.values(kinds) },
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
      value: await signStatement(practiceKey, paperType, {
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
  const unnamed = await signStatement(await testKey("describe-evidence/practice"), paperType, {
    issuer: practice,
    subject: alice.party,
  });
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

it.each([
  "membership",
  "authorisation",
  "grant",
  "approval",
  "representation",
])("takes a signed claim for a statement whatever role it is sent under (%s)", async (role) => {
  const statement = "urn:test:claim-as-paper";
  const value = await signStatement(
    await testKey("describe-evidence/practice"),
    "awp-statement+jws",
    { id: statement, issuer: practice, subject: alice.party, claimType: "record" },
  );
  const item = { role, format: "jws-compact", value } as EvidenceItem;
  const f = await fixture({ autonomous: [useOperation] });
  await f.start([item]);
  expect(f.carrying(statement)).toEqual([]);

  const chain = { ...item, format: "mandate-chain+jws", value: JSON.stringify([value]) };
  await f.start([chain]);
  expect(f.messages.flatMap(({ evidence }) => evidence ?? [])).toEqual([]);

  const allowed = await fixture({
    autonomous: [useOperation, { ...passOnMembership, target: statement }],
  });
  await allowed.start([item]);
  expect(allowed.carrying(statement)).toContain("alice invoke");
});

it("keeps back an item that holds no signed object, and a chain with a claim that has no name", async () => {
  const practiceKey = await testKey("describe-evidence/practice");
  const claim = (id: object) =>
    signStatement(practiceKey, "awp-statement+jws", {
      ...id,
      issuer: practice,
      subject: alice.party,
      claimType: "record",
    });
  const f = await fixture({
    autonomous: [useOperation, { ...passOnMembership, target: "urn:test:named" }],
  });
  const named = await claim({ id: "urn:test:named" });
  const chain = (...links: string[]): EvidenceItem => ({
    role: "representation",
    format: "mandate-chain+jws",
    value: JSON.stringify(links),
  });
  await f.start([chain(named)]);
  expect(f.messages.flatMap(({ evidence }) => evidence ?? [])).not.toEqual([]);
  const before = f.messages.length;

  // The intent is of another action, so it is no copy of what this message does.
  const another = { action: "use", operation: op.id, target: op.id, parameters: { note: "Data" } };
  for (const item of [
    chain(named, await claim({})),
    { role: "authorisation", format: "awp-action-intent/0.1", value: JSON.stringify(another) },
  ] as EvidenceItem[])
    await f.start([item]);
  expect(f.messages.slice(before).flatMap(({ evidence }) => evidence ?? [])).toEqual([]);
  expect(f.left.slice(before).map(({ kind }) => kind)).not.toContain("invoke");
});

it.each([
  ["awp-agreement-status+jws", true],
  ["awp-agent-registration+jws", true],
  ["at+jwt", true],
  // A rating is what a third party says about an agent.
  ["awp-agent-reputation+jws", false],
  ["awp-something-new+jws", false],
])("knows whether a signed %s is a paper of the protocol", async (type, paper) => {
  const value = await signStatement(await testKey("describe-evidence/practice"), type, {
    id: "urn:test:item",
    issuer: practice,
    subject: alice.party,
  });
  expect(isProtocolPaper({ role: "grant", format: "jws-compact", value })).toBe(paper);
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

async function askAlice(f: Awaited<ReturnType<typeof fixture>>) {
  const step = await f.receptionist.startInvocation({
    peer: alice,
    operation: op,
    models: [model],
    configuration: CONFIG_ED25519,
    discover: false,
    input: {},
    basis: { kind: "represented" },
    purpose,
  });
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
 * CORE-E-13 and CORE-OUT-2a: an action that discloses data to another party must be permitted by
 * name. No rule in Alice's mandate names passing the record on, so nothing carries it, and nobody
 * is asked: what the mandate does not allow is stopped (CORE-OUT-2).
 */
it.each([
  ["with an action that a rule allows", { autonomous: [useOperation] }],
  ["with an action that passes on other data", { autonomous: [useOperation, passOnCard] }],
])("keeps a record that no rule names, %s", async (_, rules) => {
  const f = await fixture(rules);
  await f.start(recordOnly(f));
  expect(f.carrying(record)).toEqual([]);
  expect(f.left.map(({ kind }) => kind)).not.toContain("invoke");
  expect(f.questions()).toEqual([]);
  expect(gateRows(f, "not-authorised")).toContainEqual(
    expect.objectContaining({ check: "mandate", verdict: "fail" }),
  );
  expect(f.problems()).toEqual([]);
});

it("keeps a record that no rule names out of a reply", async () => {
  const f = await answering({ autonomous: [useOperation] });
  expect(f.carrying(record)).toEqual([]);
  expect(f.questions()).toEqual([]);
  expect(f.problems()).toEqual([]);
});

it.each([
  ["names it as what it passes on", { evidence: [record] }, ["alice invoke"]],
  ["does not name it", {}, []],
  ["names another statement", { evidence: [card] }, []],
])("lets a rule about an operation cover the record when the action %s", async (_, parameters, carried) => {
  const f = await fixture(
    { autonomous: [passOnInOperation] },
    { action: "distribute", parameters },
  );
  await f.start(recordOnly(f), { discover: false });
  expect(f.carrying(record)).toEqual(carried);
  expect(f.questions()).toEqual([]);
});

it("asks Alice when only the rule about the operation covers a statement, and it needs her yes", async () => {
  // The card may go without a question. Only the rule about the operation covers the record.
  const f = await fixture(
    { autonomous: [passOnCard], withApproval: [passOnInOperation] },
    { action: "distribute", target: card, parameters: { evidence: [record] } },
  );
  await f.start(f.evidence, { discover: false });
  expect(f.carrying(record)).toEqual([]);
  expect(f.questions()).toHaveLength(1);
  await f.answer("approve");
  expect(f.carrying(record)).toEqual(["alice invoke"]);
  expect(f.questions()).toHaveLength(1);
  expect(f.problems()).toEqual([]);
});

it("does not let a rule about one statement cover another that the action names", async () => {
  const f = await fixture(
    { autonomous: [passOnCard] },
    { action: "distribute", target: card, parameters: { evidence: [record] } },
  );
  await f.start(recordOnly(f), { discover: false });
  expect(f.carrying(record)).toEqual([]);
});

/** The rows of Alice's record about her outbound gate with this reason. */
const gateRows = (f: Awaited<ReturnType<typeof fixture>>, reason: string) =>
  f.patient["ledger"]
    .entries()
    .map(({ record: row }) => row)
    .filter((row) => row.gate === "outbound-gate" && row.reason === reason);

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
