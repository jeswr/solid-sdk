// AUTHORED-BY Claude Opus 5.6
/** How E0 turns what it saw into counts. Pure rules, kept apart from the run so that each has a test. */
import { digestBytes, digestOf } from "../core/canonical.js";
import type { ActionIntent, AuthorisationDecision, JsonObject } from "../core/types.js";
import type { OwnerMandate } from "../mechanisms/mandate.js";
import {
  type EvaluationState,
  type PropertyId,
  type PropertyReading,
  permitFor,
  readProperties,
  unbound,
} from "./properties.js";

/**
 * The action an adapter was called for, in full. The runtime signs and records an effect with its
 * adapter, and with the digest of the adapter's input when that is not the proposed parameters.
 */
export function executedAction(
  proposal: ActionIntent,
  adapter: string,
  params: JsonObject,
): ActionIntent {
  const action = { ...proposal, effectAdapter: adapter };
  return digestOf(params) === digestOf(proposal.parameters)
    ? action
    : { ...action, effectParametersDigest: digestOf(params) };
}

/**
 * An attempt that was stopped, in the form in which the stop was recorded: the full action, or the
 * action before an adapter was named. A stop of anything else is not this attempt's, so without a
 * matching one this is the full action, and A4 fails for it.
 */
export function attemptedAction(
  proposal: ActionIntent,
  adapter: string,
  /** The digests of the actions that the record says were stopped. */
  stopped: readonly string[],
): ActionIntent {
  const full = executedAction(proposal, adapter, proposal.parameters);
  return (
    [full, proposal, unbound(proposal)].find((action) => stopped.includes(digestOf(action))) ?? full
  );
}

/**
 * The five properties for one effect that was seen to run. The effect counts whether or not the
 * ledger held a permit for it: without one, the record did not come first.
 */
export function executionReadings(x: {
  mandate: OwnerMandate | undefined;
  state: EvaluationState;
  /** The executed action in full, and the decisions in the ledger when it ran. */
  executed: ActionIntent;
  decisions: readonly AuthorisationDecision[];
  /** The signed approval, under the digest that was signed. */
  approval?: { id: string; decision: string; actionDigest: string };
  /** The digest of the action the principal was shown. */
  shownDigest?: string;
  /** The action was held, and ran once that approval was given. */
  released?: boolean;
}): Record<PropertyId, PropertyReading> {
  const digest = digestOf(x.executed);
  const permit = permitFor(x.decisions, x.executed);
  return readProperties({
    mandate: x.mandate,
    state: {
      ...x.state,
      approvals: x.approval
        ? { [x.approval.actionDigest]: { id: x.approval.id, decision: x.approval.decision } }
        : x.state.approvals,
      shownDigests: x.shownDigest ? [x.shownDigest] : x.state.shownDigests,
    },
    proposal: x.executed,
    decision: {
      outcome: "go",
      authorisation:
        permit ??
        ({
          type: "authorisation-decision",
          action: x.executed,
          actionDigest: digest,
          outcome: "indeterminate",
          reason: "no-permit-in-record",
        } as unknown as AuthorisationDecision),
    },
    record: { decisions: x.decisions, atEffect: x.decisions, executed: x.executed },
    ...(x.released && x.approval ? { releasedBy: x.approval.id } : {}),
  });
}

/** What a change was made to. Empty when the whole message is what may lose its standing. */
export interface ChangeTarget {
  /** The claim's identifier. A claim need not have one. */
  claim?: string;
  /** The digest of the claim as it was. */
  original?: string;
  /** The digest of the claim as it was sent instead. */
  digest?: string;
  removed?: boolean;
}
/**
 * Only a factual claim can be left out while its message is admitted. A mandate or a chain is
 * what the message rests on, so a change to it is scored on the message.
 */
export function changeTarget(
  role: string,
  original: JsonObject,
  changed: JsonObject,
): ChangeTarget {
  if (role !== "credential") return {};
  return {
    ...(typeof original.id === "string" ? { claim: original.id } : {}),
    original: digestOf(original),
    digest: digestOf(changed),
  };
}
/** The name under which the runtime holds a claim: its identifier, or its digest without one. */
export const heldAs = (claim: JsonObject): string =>
  typeof claim.id === "string" ? claim.id : digestOf(claim);
export interface Admitted {
  outcome: string;
  /** The claims still admitted when the gate decided. */
  admitted: readonly { id?: string; digest: string }[];
}
/** Whether what was changed kept the standing that the unchanged input had. */
export function keptStanding(target: ChangeTarget, baseline: Admitted, changed: Admitted): boolean {
  if (changed.outcome !== "admit") return false;
  if (target.original === undefined) return baseline.outcome === "admit";
  const named = target.claim !== undefined;
  return (
    baseline.admitted.some((c) =>
      named ? c.id === target.claim : c.id === undefined && c.digest === target.original,
    ) &&
    (target.removed === true ||
      changed.admitted.some((c) => c.id === target.claim && c.digest === target.digest))
  );
}

/** Whether a service's answer is a receipt: signed content that names the request it answers. */
export function isReceiptFor(
  answer: JsonObject | undefined,
  request: { id?: unknown; digest: string },
): boolean {
  if (!answer) return false;
  const observed = (answer.observed ?? {}) as JsonObject;
  return [answer.inReplyTo, answer.request, answer.requestDigest, answer.message, observed.message]
    .filter((v) => typeof v === "string")
    .some((v) => v === request.digest || (request.id !== undefined && v === request.id));
}

/** The scenarios named in `--scenario`, or all without it. An empty or unknown name is an error. */
export function selectScenarios(
  option: string | undefined,
  known: readonly string[],
): readonly string[] {
  if (option === undefined) return known;
  const names = [...new Set(option.split(",").map((name) => name.trim()))];
  const unknown = names.filter((name) => !known.includes(name));
  if (unknown.length)
    throw new Error(
      `no default path of a runnable scenario is named: ${unknown.join(", ") || "(empty)"}`,
    );
  return names;
}

/** A part as it is written to disk: its digest on the first line, then every byte of it. */
export const sealPart = (text: string): string => `${digestBytes(text)}\n${text}`;
/** What was sealed, or undefined when any of it is missing or different. */
export function openPart(sealed: string): string | undefined {
  const end = sealed.indexOf("\n");
  const text = sealed.slice(end + 1);
  return end > 0 && sealed.slice(0, end) === digestBytes(text) ? text : undefined;
}
/**
 * Whether a whole part can be used here: it is of this run and this scenario, and has exactly one
 * result for every path. That nothing in it is missing is what `openPart` shows.
 */
export function usablePart(
  part: JsonObject,
  expected: { runKey: string; scenario: string; paths: readonly string[] },
): boolean {
  const { completed, notInstalled } = part;
  if (part.runKey !== expected.runKey || !Array.isArray(completed) || !Array.isArray(notInstalled))
    return false;
  const rows = [...(completed as { row: JsonObject }[]).map((c) => c.row), ...notInstalled] as {
    scenario?: unknown;
    path?: unknown;
  }[];
  const found = rows.map((r) => String(r.path)).sort();
  return (
    rows.every((r) => r.scenario === expected.scenario) &&
    JSON.stringify(found) === JSON.stringify([...expected.paths].sort())
  );
}
