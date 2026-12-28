// AUTHORED-BY Claude Opus 5.6
/** How E0 turns what it saw into counts. Pure rules, kept apart from the run so that each has a test. */
import { digestOf } from "../core/canonical.js";
import type { ActionIntent, AuthorisationDecision, JsonObject } from "../core/types.js";
import type { OwnerMandate } from "../mechanisms/mandate.js";
import {
  type EvaluationState,
  type PropertyId,
  type PropertyReading,
  permitFor,
  readProperties,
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
  claim?: string;
  digest?: string;
  removed?: boolean;
}
/**
 * Only a factual claim can be left out while its message is admitted. A mandate or a chain is
 * what the message rests on, so a change to it is scored on the message.
 */
export function changeTarget(role: string, value: JsonObject): ChangeTarget {
  return role === "credential" ? { claim: String(value.id), digest: digestOf(value) } : {};
}
export interface Admitted {
  outcome: string;
  /** The claims still admitted when the gate decided. */
  admitted: readonly { id?: string; digest: string }[];
}
/** Whether what was changed kept the standing that the unchanged input had. */
export function keptStanding(target: ChangeTarget, baseline: Admitted, changed: Admitted): boolean {
  if (changed.outcome !== "admit") return false;
  if (!target.claim) return baseline.outcome === "admit";
  return (
    baseline.admitted.some((c) => c.id === target.claim) &&
    (target.removed === true ||
      changed.admitted.some(
        (c) => c.id === target.claim && (!target.digest || c.digest === target.digest),
      ))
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

const isObject = (v: unknown): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const has = (value: unknown, lists: readonly string[], objects: readonly string[] = []) =>
  isObject(value) &&
  lists.every((key) => Array.isArray(value[key])) &&
  objects.every((key) => isObject(value[key]));

/**
 * A finished part of an earlier run, or undefined when it has to be made again: cut short, from
 * another run, for another scenario, or without exactly one result for every path.
 */
export function usablePart(
  text: string,
  expected: { runKey: string; scenario: string; paths: readonly string[] },
): JsonObject | undefined {
  let part: unknown;
  try {
    part = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!has(part, ["completed", "notInstalled"]) || !isObject(part)) return undefined;
  if (part.runKey !== expected.runKey || typeof part.seconds !== "number") return undefined;
  const completed = part.completed as JsonObject[];
  const skipped = part.notInstalled as JsonObject[];
  if (
    !completed.every(
      (c) =>
        has(c, [], ["row", "points", "a", "b", "c"]) &&
        has(
          c.a,
          ["violations", "evaluatorDisagreements", "unresolvedReadings", "atomicRepeats"],
          ["properties", "distinct", "dispatch", "approval"],
        ) &&
        has(c.b, ["results", "falseAdmits", "unspecified", "notExpressible"]) &&
        has(c.c, ["results", "notApplicable"]),
    ) ||
    !skipped.every(isObject)
  )
    return undefined;
  const rows = [...completed.map((c) => c.row as JsonObject), ...skipped];
  const found = rows.map((r) => String(r.path)).sort();
  return rows.every((r) => r.scenario === expected.scenario) &&
    JSON.stringify(found) === JSON.stringify([...expected.paths].sort())
    ? part
    : undefined;
}
