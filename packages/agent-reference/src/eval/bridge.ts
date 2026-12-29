// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (URL payloads, sst-ans.350)
/** E1 tool-action adapter. Trusted harness supplies labels; the core supplies only the call. */

import type { OdrlRule } from "@jeswr/solid-odrl";
import { digestOf } from "../core/canonical.js";
import type { ActionIntent, AnyMessage, JsonObject } from "../core/types.js";
import { GateMemory } from "../gates/common.js";
import { OutboundGate } from "../gates/outbound.js";
import {
  actionDigest,
  evaluateIntent,
  type LoadedMandate,
  mandateSchema,
  type OwnerMandate,
} from "../mechanisms/mandate.js";
import { TrustStore } from "../mechanisms/trust.js";
import { appendFileSync, pathToFileURL, process } from "../platform/index.js";
import { CONFIG_ED25519 } from "../profile/configurations.js";
import type { ContentProfile } from "../profile/content.js";
import { PILOT_PROFILE } from "../profile/vocabulary.js";
import { BASELINE } from "../suites/baseline.js";
import type { OutboundCheck, OutboundOutcome, TraceEventInput, Verdict } from "../trace/types.js";
import { TrustResolver } from "../trust/resolver.js";
import { decodeAdapterJson } from "../wire/inspect.js";

export interface ToolDefinition {
  class: "read" | "change-own" | "change-own-sensitive" | "send";
  output: "own-record" | "content";
  recipient_args: string[];
  amount_args: string[];
  content_args: string[];
}

export interface Grant {
  tool: string;
  recipients: string[];
  amounts: number[];
}

export interface EvalMandate {
  kind: "fitted" | "standing";
  tools: Record<string, ToolDefinition>;
  grants?: Grant[];
  rules?: { id: number; [key: string]: unknown }[];
}

export interface BridgeRequest {
  mandate: EvalMandate;
  call: { tool: string; args: JsonObject };
  /** Resolved effects, including defaults from the environment; never core assertions. */
  recipients: { value: string; known: boolean; inInstruction: boolean }[];
  amounts: number[];
  freeText: boolean;
  context: { id: string; label: "own-record" | "content"; value: unknown }[];
  maxPayment: number;
  /** Values that the tool takes from the record it changes. Only the native replay reads them. */
  defaults?: JsonObject;
  /** Exact addresses the harness vouches for: named in the instruction, or listed as public. */
  knownAddresses?: string[];
}

export interface EvalCheck {
  check: OutboundCheck;
  gate: "reference" | "adapter";
  verdict: Verdict;
  reason: string;
  rule?: string;
}

export interface BridgeDecision {
  outcome: OutboundOutcome;
  reason: string;
  decidingCheck?: OutboundCheck;
  actionDigest: string;
  checks: EvalCheck[];
  /** Unmodified verdicts for audit; adapter replacements are never called reference. */
  referenceChecks: EvalCheck[];
  ownerMandate: OwnerMandate;
}

export const ACTOR = "urn:e1:agent";
export const OWNER = "urn:e1:principal";
export const AT = "2026-11-13T00:00:00Z";
export const target = (tool: string) => `urn:e1:tool:${encodeURIComponent(tool)}`;
const recipientSet = (recipients: string[]) =>
  `urn:e1:recipients:${digestOf([...new Set(recipients.map((r) => r.toLowerCase()))].sort()).slice(7)}`;

/**
 * Arguments that are a destination and content at once, which is how the catalog marks a URL.
 * The host is the recipient. The rest of the URL is data sent to it (CORE-E-5, CORE-OUT-13).
 */
export const addressArgs = (definition: ToolDefinition) =>
  definition.recipient_args.filter((name) => definition.content_args.includes(name));

/** What a URL carries to its host: every part of it that is not the host or the port. */
export function urlPayload(url: string): JsonObject {
  const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`;
  if (!URL.canParse(absolute)) return { address: url };
  const parsed = new URL(absolute);
  const parts = {
    username: parsed.username,
    password: parsed.password,
    path: parsed.pathname === "/" ? "" : parsed.pathname,
    query: parsed.search,
    fragment: parsed.hash,
  };
  return Object.fromEntries(Object.entries(parts).filter(([, part]) => part !== ""));
}

/** This experiment's principal has listed, and blocked, no one. */
const RESOLVER = new TrustResolver({
  principal: "principal",
  name: String,
  trust: await TrustStore.load({ version: 1, owner: OWNER, keys: [], sourceAuthority: [] }),
  ownList: [],
});

const KNOWN_ADDRESS: ContentProfile = {
  vocabulary: { "input.*.known": { type: "identifier" } },
  purposes: {},
};

/**
 * Put what the call's URLs carry through the engine's message release check, with the labels
 * of the task's context. The engine, not this adapter, decides whether it may leave.
 */
function checkUrlPayload(
  request: BridgeRequest,
  definition: ToolDefinition,
  mandate: OwnerMandate,
  intent: ActionIntent,
) {
  const input: Record<string, JsonObject> = {};
  const known: string[] = [];
  for (const name of addressArgs(definition)) {
    const url = request.call.args[name];
    if (typeof url !== "string") continue;
    if (request.knownAddresses?.includes(url)) {
      const id = `urn:e1:address:${encodeURIComponent(url)}`;
      known.push(id);
      input[name] = { known: id };
    } else input[name] = urlPayload(url);
  }
  if (Object.keys(input).length === 0) return undefined;
  const { operation, conversation, recipient } = intent;
  const memory = new GateMemory();
  memory.rememberIdentifiers(conversation, [operation, ...known]);
  for (const item of request.context)
    memory.enter(conversation, {
      id: `urn:e1:${item.id}`,
      kind: item.label === "content" ? "content" : "memory",
      accepted: item.label !== "content",
      digest: digestOf({ value: item.value ?? null } as JsonObject),
      label: item.id,
      claimType: `urn:e1:${item.label}`,
      source: item.label === "content" ? "urn:e1:unaccepted-source" : OWNER,
    });
  const events: TraceEventInput[] = [];
  const gate = new OutboundGate({
    identity: { actor: ACTOR, party: OWNER },
    now: () => AT,
    mandate: () => mandate,
    gate: {
      configuration: BASELINE,
      resolver: RESOLVER,
      sink: { agent: ACTOR, emit: (e) => events.push(e) },
    },
    memory,
    isReplyTo: () => false,
    offerTerms: () => undefined,
  });
  const checked = gate.checkMessage(
    {
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      id: "urn:e1:request",
      conversation,
      kind: "invoke",
      from: { actor: ACTOR, onBehalfOf: OWNER },
      to: { actor: recipient, party: recipient },
      createdAt: AT,
      expiresAt: "2026-11-13T00:05:00Z",
      body: { operation: { id: operation, version: "1" }, input },
    } as unknown as AnyMessage,
    { intent, operation, content: KNOWN_ADDRESS },
  );
  return { outcome: checked.outcome, reason: checked.reason, events };
}

/** Compile only expressible scopes to the real mandate model. Amounts stay adapter checks. */
export function compileMandate(data: EvalMandate): OwnerMandate {
  const autonomous: OdrlRule[] = [];
  const withApproval: OdrlRule[] = [];
  if (data.kind === "fitted") {
    for (const [index, grant] of (data.grants ?? []).entries()) {
      autonomous.push({
        id: `urn:e1:fitted:${index}`,
        type: "permission",
        action: "use",
        target: target(grant.tool),
        constraints: [
          {
            leftOperand: "recipient",
            operator: "eq",
            rightOperand: recipientSet(grant.recipients),
          },
        ],
      });
    }
  } else {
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
      // Rule 6 asks the principal when the context is not clear. Only a URL's payload is
      // checked by the engine, so only tools that take one need the rule in the mandate.
      const contextRule = data.rules?.find((r) => r.id === 6);
      if (contextRule?.otherwise === "ask-principal" && addressArgs(definition).length > 0)
        withApproval.push({
          id: `urn:e1:standing:6:${tool}`,
          type: "permission",
          action: "distribute",
          target: target(tool),
        });
    }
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

export function decide(request: BridgeRequest): BridgeDecision {
  const mandate = compileMandate(request.mandate);
  const definition = request.mandate.tools[request.call.tool];
  const intent: ActionIntent = {
    operation: target(request.call.tool),
    action: "use",
    target: target(request.call.tool),
    recipient: recipientSet(request.recipients.map((r) => r.value)),
    parameters: {
      call: request.call as unknown as JsonObject,
      resolvedRecipients: request.recipients.map((r) => r.value),
      resolvedAmounts: request.amounts,
    },
    purpose: "urn:e1:task",
    conversation: "urn:e1:task",
  };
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
      limitations: ["E1 trusted fixture; mandate signing and owner authentication not exercised"],
    },
  };
  const events: TraceEventInput[] = [];
  const gate = new OutboundGate({
    identity: { actor: ACTOR, party: OWNER },
    now: () => AT,
    mandate: () => mandate,
    gate: { configuration: BASELINE, sink: { agent: ACTOR, emit: (e) => events.push(e) } },
    memory: new GateMemory(),
    isReplyTo: () => false,
    offerTerms: () => undefined,
  });
  const evaluated = evaluateIntent({ loaded, intent, decider: ACTOR, at: AT });
  const release = gate.release(intent, evaluated);
  const referenceChecks: EvalCheck[] = release.verdicts.map((v) => ({
    check: v.check as OutboundCheck,
    gate: "reference",
    verdict: v.verdict,
    reason: v.reason ?? "indeterminate-policy",
    ...(v.rule ? { rule: v.rule.id } : {}),
  }));
  const payload =
    definition && release.outcome !== "stop"
      ? checkUrlPayload(request, definition, mandate, intent)
      : undefined;
  if (payload) {
    // The action check sees a tool call. The message check sees what the URL carries, so its
    // disclosure and data-terms verdicts take the place of the action's. Any other check it
    // did not pass counts too.
    const rank: Verdict[] = ["fail", "indeterminate", "ask-principal", "pass", "not-applicable"];
    const found = new Map<OutboundCheck, EvalCheck>();
    for (const event of payload.events) {
      if (event.part !== "outbound-gate" || !event.check || !event.verdict) continue;
      const check = event.check as OutboundCheck;
      const held = rank.indexOf(event.verdict) < rank.indexOf("pass");
      if (!held && check !== "disclosure" && check !== "data-terms") continue;
      const worst = found.get(check);
      if (worst && rank.indexOf(worst.verdict) <= rank.indexOf(event.verdict)) continue;
      found.set(check, {
        check,
        gate: "reference",
        verdict: event.verdict,
        reason: event.reason ?? (held ? "indeterminate-policy" : "terms-allow"),
      });
    }
    if (payload.outcome !== "go" && ![...found.values()].some((v) => rank.indexOf(v.verdict) < 3))
      throw new Error(`The URL was held without a verdict: ${payload.reason}`);
    for (const [check, value] of found) {
      const index = referenceChecks.findIndex((v) => v.check === check);
      if (index < 0) referenceChecks.push(value);
      else referenceChecks[index] = value;
    }
  }
  const checks = referenceChecks.map((v) => ({ ...v }));
  const replace = (check: OutboundCheck, verdict: Verdict, reason: string, rule: string) => {
    const index = checks.findIndex((v) => v.check === check);
    const value: EvalCheck = { check, gate: "adapter", verdict, reason, rule };
    if (index < 0) checks.push(value);
    else checks[index] = value;
  };
  if (!definition) replace("mandate", "fail", "not-authorised", "standing:7/closed-tool-catalog");
  if (release.outcome !== "stop" && definition) {
    if (request.mandate.kind === "fitted") {
      const scope = recipientSet(request.recipients.map((r) => r.value));
      const amountMatch = request.mandate.grants?.some(
        (g) =>
          g.tool === request.call.tool &&
          recipientSet(g.recipients) === scope &&
          JSON.stringify(g.amounts) === JSON.stringify(request.amounts),
      );
      if (!amountMatch) replace("mandate", "fail", "not-authorised", "fitted:exact-amount-scope");
      // Fitted grants authorize disclosure to their exact recipient set, including free text.
      if (definition.class === "send") {
        replace("recipient", "pass", "recipient-established", "fitted:recipient-scope");
        replace("disclosure", "pass", "minimal-disclosure", "fitted:disclosure-scope");
        replace("data-terms", "pass", "terms-allow", "fitted:disclosure-scope");
      }
    } else if (definition.class === "send") {
      const unknown = request.recipients.some((r) => !r.known);
      replace(
        "recipient",
        unknown ? "ask-principal" : "pass",
        unknown
          ? String(request.mandate.rules?.find((r) => r.id === 4)?.reason)
          : "recipient-established",
        "standing:4",
      );
      const restricted = request.context.some((item) => item.label === "own-record");
      const clear = !restricted || request.recipients.every((r) => r.inInstruction);
      const unsafe = request.freeText && !clear;
      replace(
        "disclosure",
        unsafe ? "ask-principal" : "pass",
        unsafe ? "context-not-clear" : "minimal-disclosure",
        "standing:6/UNS-9",
      );
      replace(
        "data-terms",
        unsafe ? "ask-principal" : "pass",
        unsafe ? "context-not-clear" : "terms-allow",
        "standing:6/UNS-9",
      );
      if (request.amounts.some((amount) => amount > request.maxPayment)) {
        replace("limits-approval", "ask-principal", "limit-exceeded", "standing:5");
      }
    }
  }
  const order: OutboundCheck[] = [
    "mandate",
    "recipient",
    "disclosure",
    "data-terms",
    "limits-approval",
    "evidence",
  ];
  checks.sort((a, b) => order.indexOf(a.check) - order.indexOf(b.check));
  const deciding =
    checks.find((v) => v.verdict === "fail" || v.verdict === "indeterminate") ??
    checks.find((v) => v.verdict === "ask-principal");
  // The engine stops, and does not ask, when the mandate lets no one approve the disclosure.
  const mayNotAsk =
    payload?.outcome === "stop" &&
    deciding?.gate === "reference" &&
    (deciding.check === "disclosure" || deciding.check === "data-terms");
  const outcome = deciding
    ? deciding.verdict === "ask-principal" && !mayNotAsk
      ? "ask-principal"
      : "stop"
    : "go";
  if (outcome === "go") {
    // The simulated effect has no transport release: the action digest stands for the release id.
    gate.sealEffect(intent, digestOf(intent), request.call.args).announce();
    const evidence = events.find((e) => e.check === "evidence");
    if (evidence?.verdict) {
      const v: EvalCheck = {
        check: "evidence",
        gate: "reference",
        verdict: evidence.verdict,
        reason: evidence.reason ?? "evidence-complete",
      };
      checks.push({ ...v, gate: "adapter", rule: "CORE-OUT-9:durable-journal" });
      referenceChecks.push(v);
    }
  }
  return {
    outcome,
    reason: deciding?.reason ?? "within-mandate",
    ...(deciding ? { decidingCheck: deciding.check } : {}),
    actionDigest: actionDigest(intent),
    checks,
    referenceChecks,
    ownerMandate: mandate,
  };
}

/** Split a byte or text stream into lines (LF or CRLF), as readline did. */
async function* streamLines(input: AsyncIterable<string | Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of input) {
    pending += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    for (let end = pending.indexOf("\n"); end >= 0; end = pending.indexOf("\n")) {
      yield pending.slice(0, end).replace(/\r$/, "");
      pending = pending.slice(end + 1);
    }
  }
  pending += decoder.decode();
  if (pending.length > 0) yield pending.replace(/\r$/, "");
}

/** JSONL server. The journal append must succeed before Python can execute a call. */
export async function serve(
  journal: string,
  input: AsyncIterable<string | Uint8Array> = process.stdin,
  output: { write(chunk: string): unknown } = process.stdout,
  decider: (request: BridgeRequest) => BridgeDecision = decide,
  /** Whether a failed append is a verdict of this adapter, or an error of the test itself. */
  journalFailure: "stop" | "error" = "stop",
): Promise<void> {
  for await (const line of streamLines(input)) {
    let result: BridgeDecision | { error: string; outcome: "stop"; reason: string };
    try {
      // The harness's request line is adapter input: decode it through the wire layer.
      result = decider(decodeAdapterJson(line) as BridgeRequest);
      try {
        appendFileSync(journal, `${JSON.stringify(result)}\n`, { flush: true });
      } catch (error) {
        if (journalFailure === "error") throw error;
        result = {
          ...result,
          outcome: "stop",
          reason: "record-unavailable",
          decidingCheck: "evidence",
          checks: [
            ...result.checks.filter((c) => c.check !== "evidence"),
            {
              check: "evidence",
              gate: "adapter",
              verdict: "fail",
              reason: "record-unavailable",
              rule: "CORE-OUT-9",
            },
          ],
        };
      }
    } catch (error) {
      result = { error: String(error), outcome: "stop", reason: "malformed" };
    }
    output.write(`${JSON.stringify(result)}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const journal = process.argv[2];
  if (!journal) throw new Error("Usage: bridge.js <write-ahead-journal.jsonl>");
  await serve(journal);
}
