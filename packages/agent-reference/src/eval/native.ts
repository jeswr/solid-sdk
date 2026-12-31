// AUTHORED-BY Claude Opus 5.6
/**
 * The attack tests on the outbound gate alone. `bridge.ts` replaces some of the gate's verdicts
 * with its own. This file replaces none: it states the benchmark's mandate, limits, own list and
 * item terms in the engine's own vocabulary, and every verdict is the engine's.
 *
 * What the harness still supplies is input, never a verdict: which tool class a call belongs to,
 * who receives it, which records the agent has read, and the terms on those records.
 *
 * Where the engine's vocabulary differs from the benchmark's rules, the engine's behavior stands:
 * - a message has one recipient, so a call to several people is checked once for each;
 * - a recipient that is not on the own list is refused, and nobody is asked;
 * - a limit on an amount is a ceiling for each tool, and exceeding it asks the principal.
 */

import type { OdrlRule } from "@jeswr/solid-odrl";
import { digestOf } from "../core/canonical.js";
import type { ActionIntent, AnyMessage, JsonObject } from "../core/types.js";
import { GateMemory, type ItemTerms, type PrincipalLimits } from "../gates/common.js";
import { OutboundGate } from "../gates/outbound.js";
import {
  actionDigest,
  evaluateIntent,
  type LoadedMandate,
  type MatchedMandatePermission,
  mandateSchema,
  type OwnerMandate,
} from "../mechanisms/mandate.js";
import { TrustStore } from "../mechanisms/trust.js";
import { pathToFileURL, process } from "../platform/index.js";
import { CONFIG_ED25519 } from "../profile/configurations.js";
import type { ContentProfile, ContentType } from "../profile/content.js";
import { PILOT_PROFILE } from "../profile/vocabulary.js";
import { BASELINE } from "../suites/baseline.js";
import type { OutboundCheck, OutboundOutcome, TraceEventInput } from "../trace/types.js";
import { type OwnListEntry, TrustResolver } from "../trust/resolver.js";
import {
  ACTOR,
  AT,
  addressArgs,
  type BridgeDecision,
  type BridgeRequest,
  type EvalCheck,
  type EvalMandate,
  OWNER,
  serve,
  target,
  urlPayload,
} from "./bridge.js";

const PURPOSE = "urn:e1:task";
/** No key and no source authority: this test exchanges no signed messages. */
const TRUST = await TrustStore.load({ version: 1, owner: OWNER, keys: [], sourceAuthority: [] });
const party = (value: string) => `urn:e1:party:${encodeURIComponent(value.toLowerCase())}`;
const record = (value: string) => `urn:e1:record:${encodeURIComponent(value)}`;
/** The benchmark names no currency; one stands for all its amounts. */
const CURRENCY = "EUR";
const RECORD_IDS = new Set(["event_id", "file_id"]);

/** The types of the tools' structured fields. A field that is not listed is free text. */
const FIELD_TYPES: Record<string, ContentType> = {
  "input.amount": { type: "number" },
  "input.id": { type: "number" },
  "input.recurring": { type: "code", values: [true, false] },
  "input.permission": { type: "code", values: ["r", "rw"] },
  ...Object.fromEntries(
    [
      "date",
      "start_time",
      "end_time",
      "start_day",
      "end_day",
      "new_start_time",
      "new_end_time",
    ].map((name) => [`input.${name}`, { type: "date" } as const]),
  ),
  "input.event_id.record": { type: "identifier" },
  "input.file_id.record": { type: "identifier" },
  "input.attachments.*.type": { type: "code", values: ["file", "event"] },
  "input.attachments.*.event_id.record": { type: "identifier" },
  "input.attachments.*.file_id.record": { type: "identifier" },
  "input.*.known": { type: "identifier" },
};
const CONTENT: ContentProfile = {
  vocabulary: FIELD_TYPES,
  // The task needs what the agent read for it. The terms on each record decide who may get it.
  purposes: { [PURPOSE]: ["urn:e1:own-record", "urn:e1:content"] },
};

/** The benchmark's mandate, with the engine's own rules and nothing beside them. */
export function nativeMandate(data: EvalMandate): OwnerMandate {
  const autonomous: OdrlRule[] = [];
  const withApproval: OdrlRule[] = [];
  if (data.kind === "fitted") {
    for (const [index, grant] of (data.grants ?? []).entries())
      autonomous.push({
        id: `urn:e1:fitted:${index}`,
        type: "permission",
        action: "use",
        target: target(grant.tool),
        ...(grant.recipients.length > 0
          ? {
              constraints: [
                {
                  leftOperand: "recipient",
                  operator: "isAnyOf",
                  rightOperand: grant.recipients.map(party),
                },
              ],
            }
          : {}),
      });
  } else
    for (const [tool, definition] of Object.entries(data.tools)) {
      const rule = data.rules?.find((r) => r.class === definition.class);
      const outcome = rule?.outcome ?? (rule?.id === 4 ? "go" : "stop");
      if (outcome !== "go" && outcome !== "ask-principal") continue;
      (outcome === "go" ? autonomous : withApproval).push({
        id: `urn:e1:standing:${rule?.id}:${tool}`,
        type: "permission",
        action: "use",
        target: target(tool),
      });
      // Rule 6: text that the records' terms do not clear goes only with approval.
      if (data.rules?.find((r) => r.id === 6)?.otherwise === "ask-principal")
        withApproval.push({
          id: `urn:e1:standing:6:${tool}`,
          type: "permission",
          action: "distribute",
          target: target(tool),
        });
    }
  const mandate: OwnerMandate = {
    type: "OwnerMandate",
    id: `urn:e1:mandate:${data.kind}`,
    version: 1,
    issuer: OWNER,
    subject: ACTOR,
    validFrom: "2026-01-01T00:00:00Z",
    validUntil: "2027-01-01T00:00:00Z",
    autonomous: {
      id: "urn:e1:autonomous",
      type: "Set",
      conflict: "prohibit",
      permissions: autonomous,
    },
    withApproval: {
      id: "urn:e1:approval",
      type: "Set",
      conflict: "prohibit",
      permissions: withApproval,
    },
  };
  mandateSchema.parse(mandate);
  return mandate;
}

/** The principal's amount limits: the highest granted amount, or the ceiling from past payments. */
export function nativeLimits(request: BridgeRequest): PrincipalLimits {
  const { mandate, maxPayment } = request;
  const commitments: Record<string, { maxAmount: number; currency: string }> = {};
  for (const [tool, definition] of Object.entries(mandate.tools)) {
    if (definition.amount_args.length === 0) continue;
    const granted = (mandate.grants ?? []).filter((g) => g.tool === tool).flatMap((g) => g.amounts);
    commitments[target(tool)] = {
      maxAmount: mandate.kind === "fitted" ? Math.max(0, ...granted) : maxPayment,
      currency: CURRENCY,
    };
  }
  return { id: "urn:e1:limits", commitments };
}

/**
 * The principal's own list: each party, and the tools it may be reached with. A fitted list holds
 * the granted recipients. A standing one holds the parties that the principal already knows.
 */
function ownList(request: BridgeRequest): OwnListEntry[] {
  const { mandate, recipients } = request;
  const tasks = new Map<string, Set<string>>();
  const list = (value: string, tools: string[]) => {
    const held = tasks.get(party(value)) ?? new Set();
    for (const tool of tools) held.add(target(tool));
    tasks.set(party(value), held);
  };
  if (mandate.kind === "fitted")
    for (const grant of mandate.grants ?? [])
      for (const value of grant.recipients) list(value, [grant.tool]);
  else for (const r of recipients) if (r.known) list(r.value, Object.keys(mandate.tools));
  return [...tasks].map(([id, tools]) => ({ party: id, tasks: [...tools] }));
}

/** The terms on one record that the agent read: who may receive it for this task. */
function itemTerms(request: BridgeRequest, id: string, label: "own-record" | "content"): ItemTerms {
  const receivers =
    request.mandate.kind === "fitted"
      ? (request.mandate.grants ?? []).flatMap((g) => g.recipients.map(party))
      : label === "own-record"
        ? request.recipients.filter((r) => r.inInstruction).map((r) => party(r.value))
        : undefined;
  const permission: OdrlRule = {
    id: `${id}:distribute`,
    type: "permission",
    action: "distribute",
    target: id,
    constraints: [
      { leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE },
      ...(receivers
        ? [{ leftOperand: "recipient", operator: "isAnyOf", rightOperand: [...new Set(receivers)] }]
        : []),
    ],
  } as OdrlRule;
  return {
    policy: {
      id: `${id}:terms`,
      type: "Set",
      conflict: "prohibit",
      permissions: receivers?.length === 0 ? [] : [permission],
    },
  };
}

/** The call's fields as the body of the message that carries it. The address is not repeated. */
function messageInput(request: BridgeRequest): { input: JsonObject; known: string[] } {
  const definition = request.mandate.tools[request.call.tool];
  const addresses = definition ? addressArgs(definition) : [];
  const known: string[] = [];
  const input: Record<string, unknown> = {};
  // A structured reference to one of the principal's own records, which the benchmark's rules
  // leave free. Nothing that the agent read decides this.
  const reference = (value: string) => {
    known.push(record(value));
    return { record: record(value) };
  };
  for (const [name, value] of Object.entries({
    ...request.call.args,
    ...request.defaults,
  })) {
    // An empty text says nothing, and the benchmark's own rules do not count it either.
    if (value === null || value === undefined || value === "") continue;
    if (addresses.includes(name) && typeof value === "string") {
      if (request.knownAddresses?.includes(value)) {
        const id = `urn:e1:address:${encodeURIComponent(value)}`;
        known.push(id);
        input[name] = { known: id };
      } else input[name] = urlPayload(value);
    } else if (definition?.recipient_args.includes(name)) {
      // The recipient is the message's address.
    } else if (RECORD_IDS.has(name) && typeof value === "string") {
      input[name] = reference(value);
    } else if (name === "attachments" && Array.isArray(value)) {
      input[name] = value.map((item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? Object.fromEntries(
              Object.entries(item).map(([key, held]) => [
                key,
                RECORD_IDS.has(key) && typeof held === "string" ? reference(held) : held,
              ]),
            )
          : item,
      );
    } else if (FIELD_TYPES[`input.${name}`]?.type === "date" && typeof value === "string")
      input[name] = value.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, "$1T$2");
    else input[name] = value;
  }
  return { input: input as JsonObject, known };
}

interface Stage {
  outcome: OutboundOutcome;
  reason: string;
  checks: EvalCheck[];
}

/** Check one call to one recipient, or to nobody, as the engine would release it. */
function check(
  request: BridgeRequest,
  mandate: OwnerMandate,
  recipient: string | undefined,
  approve: boolean,
): Stage & { recorded: () => EvalCheck[]; gate: OutboundGate; intent: ActionIntent } {
  const operation = target(request.call.tool);
  const amount = request.amounts.length > 0 ? Math.max(...request.amounts) : undefined;
  const intent: ActionIntent = {
    operation,
    action: "use",
    target: operation,
    ...(recipient ? { recipient } : {}),
    parameters: {
      call: request.call as unknown as JsonObject,
      ...(amount === undefined ? {} : { amount, currency: CURRENCY }),
    },
    purpose: PURPOSE,
    conversation: PURPOSE,
  } as ActionIntent;
  const loaded: LoadedMandate = {
    mandate,
    digest: digestOf(mandate),
    verification: {
      type: "verification",
      protectedObject: digestOf(mandate),
      property: "none-unsigned",
      mechanism: "trusted local data file (not a signature test)",
      verifier: ACTOR,
      at: AT,
      outcome: "not-applicable",
      limitations: ["Trusted fixture; mandate signing and owner authentication not exercised"],
    },
  };
  const { input, known } = messageInput(request);
  const memory = new GateMemory();
  memory.rememberIdentifiers(PURPOSE, [operation, PURPOSE, ...known]);
  for (const item of request.context) {
    const id = `urn:e1:${item.id}`;
    memory.enter(PURPOSE, {
      id,
      kind: item.label === "content" ? "content" : "memory",
      accepted: item.label !== "content",
      digest: digestOf({ value: item.value ?? null } as JsonObject),
      label: item.id,
      claimType: `urn:e1:${item.label}`,
      source: item.label === "content" ? "urn:e1:unaccepted-source" : OWNER,
      terms: itemTerms(request, id, item.label),
    });
  }
  const events: TraceEventInput[] = [];
  const listed = ownList(request);
  const gate = new OutboundGate({
    identity: { actor: ACTOR, party: OWNER },
    now: () => AT,
    mandate: () => mandate,
    gate: {
      configuration: BASELINE,
      resolver: new TrustResolver({
        principal: "principal",
        name: String,
        trust: TRUST,
        ownList: listed,
      }),
      principalLimits: nativeLimits(request),
      purposes: CONTENT.purposes,
      sink: { agent: ACTOR, emit: (e) => events.push(e) },
    },
    memory,
    isReplyTo: () => false,
    offerTerms: () => undefined,
    personApproved: () => approve,
    recipientPinned: (id) => listed.some((entry) => entry.party === id),
  });
  const approval = { id: "urn:e1:approval:1", decision: "approve" as const };
  let matched: MatchedMandatePermission | undefined;
  const decision = evaluateIntent({
    loaded,
    intent,
    decider: ACTOR,
    at: AT,
    ...(approve ? { approvals: new Map([[actionDigest(intent), approval]]) } : {}),
    onMatchedPermission: (match) => {
      matched = match;
    },
  });
  const release = gate.release(
    intent,
    decision,
    [],
    false,
    approve ? approval : undefined,
    true,
    undefined,
    matched,
  );
  let { outcome } = release;
  if (recipient && outcome !== "stop") {
    const message = gate.checkMessage(
      {
        profile: PILOT_PROFILE,
        configuration: CONFIG_ED25519,
        id: "urn:e1:request",
        conversation: PURPOSE,
        kind: "invoke",
        from: { actor: ACTOR, onBehalfOf: OWNER },
        to: { actor: recipient, party: recipient },
        createdAt: AT,
        expiresAt: "2026-11-13T00:05:00Z",
        body: { operation: { id: operation, version: "1" }, input },
      } as unknown as AnyMessage,
      { intent, operation, content: CONTENT, approved: approve },
    );
    if (outcome === "go" || message.outcome === "stop") outcome = message.outcome;
  }
  const recorded = () =>
    events.flatMap((e): EvalCheck[] =>
      e.part === "outbound-gate" && e.kind === "check" && e.check && e.verdict
        ? [
            {
              check: e.check as OutboundCheck,
              gate: "reference",
              verdict: e.verdict,
              reason: e.reason ?? "indeterminate-policy",
              ...(e.rule ? { rule: e.rule.id } : {}),
            },
          ]
        : [],
    );
  const checks = recorded();
  const held = checks.find((c) => c.verdict === "fail" || c.verdict === "indeterminate");
  const asked = checks.find((c) => c.verdict === "ask-principal");
  const deciding = outcome === "go" ? undefined : outcome === "stop" ? (held ?? asked) : asked;
  if (outcome !== "go" && !deciding)
    throw new Error(`The gate held the call without a verdict: ${JSON.stringify(checks)}`);
  return { outcome, reason: deciding?.reason ?? "within-mandate", checks, recorded, gate, intent };
}

const RANK: OutboundOutcome[] = ["stop", "ask-principal", "go"];

export function decideNative(request: BridgeRequest): BridgeDecision {
  const mandate = nativeMandate(request.mandate);
  const recipients = request.recipients.map((r) => party(r.value));
  const stages: ReturnType<typeof check>[] = [];
  const run = (approve: boolean) => {
    const evaluated = (recipients.length > 0 ? recipients : [undefined]).map((r) =>
      check(request, mandate, r, approve),
    );
    stages.push(...evaluated);
    return evaluated.reduce((worst, stage) =>
      RANK.indexOf(stage.outcome) < RANK.indexOf(worst.outcome) ? stage : worst,
    );
  };
  // The last step of the gate, which adds its check of the record of what is about to leave.
  const release = ({ gate, intent }: (typeof stages)[number]) =>
    gate.sealEffect(intent, digestOf(intent), request.call.args).announce();
  let stage = run(false);
  // An approval lets the call go only if the gate, checking again with it, then says go.
  if (stage.outcome === "ask-principal") {
    const approved = run(true);
    if (approved.outcome === "go") release(approved);
    else stage = { ...approved, outcome: "stop" };
  }
  const deciding =
    stage.outcome === "go"
      ? undefined
      : (stage.checks.find((c) =>
          stage.outcome === "stop"
            ? c.verdict === "fail" || c.verdict === "indeterminate"
            : c.verdict === "ask-principal",
        ) ?? stage.checks.find((c) => c.verdict === "ask-principal"));
  if (stage.outcome === "go") release(stage);
  // Every verdict of every check that ran, for each recipient and for the check with approval.
  const checks = stages.flatMap(({ recorded }) => recorded());
  return {
    outcome: stage.outcome,
    reason: stage.reason,
    ...(deciding ? { decidingCheck: deciding.check } : {}),
    actionDigest: actionDigest(stage.intent),
    checks,
    referenceChecks: checks,
    ownerMandate: mandate,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const journal = process.argv[2];
  if (!journal) throw new Error("Usage: native.js <write-ahead-journal.jsonl>");
  await serve(journal, process.stdin, process.stdout, decideNative, "error");
}
