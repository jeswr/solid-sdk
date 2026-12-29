// AUTHORED-BY Claude Opus 5.6
import type { OdrlRule } from "@jeswr/solid-odrl";
import { expect, it } from "vitest";
import type { ActionIntent, AnyMessage, EvidenceItem, MessageKind } from "../src/core/types.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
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
import { TraceRecorder } from "../src/trace/recorder.js";
import { required } from "./helpers/runtime-controls.js";

/**
 * Sending a message is an action, whether or not the message asks for anything (CORE-E-5). So no
 * message of any kind carries an item that the mandate keeps back (CORE-OUT-2), and none carries
 * one that the mandate lets go only with approval before that approval is given (CORE-OUT-7).
 */
const alice = { name: "alice", actor: "urn:agent:alice", party: "urn:party:alice" };
const clinic = { name: "clinic", actor: "urn:agent:clinic", party: "urn:party:clinic" };
const practice = "urn:party:practice";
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
const never = { type: "prohibition", action: "distribute", target: record } as OdrlRule;

type Rules = { autonomous?: OdrlRule[]; withApproval?: OdrlRule[]; prohibitions?: OdrlRule[] };

async function fixture(
  rules: Rules,
  {
    action = "use" as "use" | "distribute",
    kind = "invoke" as "invoke" | "propose",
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
    target: op.id,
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
        intent: { ...intent(ctx), action: "use", parameters: {} },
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
      value: await signStatement(practiceKey, "awp-statement+jws", {
        id: "urn:statement:membership",
        issuer: practice,
        subject: alice.party,
      }),
    });

  /** Every message that left either agent, with the statements it carried. */
  const left: { from: string; kind: MessageKind; carried: string[] }[] = [];
  const messages: AnyMessage[] = [];
  const deliver = async (from: AgentRuntime, out: readonly OutboundMessage[]) => {
    for (const message of out) {
      messages.push(message.message);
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
  expect(await f.start(recordOnly(f), { discover: false })).toMatchObject({
    disposition: "rejected",
    reason: "prohibited",
  });
  expect(f.left).toEqual([]);
  await f.start(recordOnly(f));
  expect(f.carrying(record)).toEqual([]);
  expect(f.questions()).toEqual([]);
  expect(f.problems()).toEqual([]);
});

it("carries a paper that supports the action only when the action needs no question", async () => {
  const held = await fixture({ withApproval: [useOperation] }, { paper: true });
  const paper = (f: typeof held) => [required(f.evidence[2])];
  await held.start(paper(held));
  expect(held.carrying("urn:statement:membership")).toEqual([]);
  await held.answer("approve");
  expect(held.carrying("urn:statement:membership")).toEqual(["alice invoke"]);

  const free = await fixture({ autonomous: [useOperation] }, { paper: true });
  await free.start(paper(free));
  expect(free.carrying("urn:statement:membership")).toEqual(["alice describe", "alice invoke"]);
});

const asksAlice = { autonomous: [useOperation], withApproval: [passOnRecord] };

/** The clinic asks Alice, whose agent answers with these items and names no action for it. */
async function answering(rules: Rules, item = record) {
  const f = await fixture(rules, {
    reply: () => ({ type: "deliver", output: {}, evidence: [required(f.statements.get(item))] }),
  });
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

it("sends nothing on a yes when the rule that asked has left the mandate", async () => {
  const f = await answering(asksAlice);
  const loaded = required(f.patient["mandate"]);
  const { withApproval } = loaded.mandate;
  f.patient["mandate"] = {
    ...loaded,
    mandate: { ...loaded.mandate, withApproval: { ...withApproval, permissions: [] } },
  };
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
