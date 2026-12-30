// AUTHORED-BY Codex GPT-6.2 Sol
import { parseRdfSync } from "@jeswr/fetch-rdf";
import {
  constraintSatisfied,
  IRI_TO_ACTION,
  ODRL,
  type OdrlConstraint,
  type OdrlDuty,
  type OdrlPolicy,
  type OdrlRule,
  safeIri,
} from "@jeswr/solid-odrl";
import { packageText } from "../platform/index.js";

export interface TermsUse {
  readonly action: string;
  readonly target: string;
  readonly agent: string;
  readonly party?: string;
  /** Which recipient operands are known identities, independently of kinds. */
  readonly knownParty?: (iri: string) => boolean;
  /** Inputs covered by an aggregate permission, separate from releases under a use permission. */
  readonly aggregateCount?: number;
  readonly purpose?: string;
  readonly recipient?: string;
  /** Omitted means unknown. An empty list means no kinds apply. */
  readonly recipientKinds?: readonly string[];
  readonly count?: number;
  readonly admittedAt: string;
  readonly at: string;
}

export interface Scheme {
  readonly listed: ReadonlySet<string>;
  readonly broader: ReadonlyMap<string, readonly string[]>;
}

export interface TermsVocabulary {
  /** ODRL short names or profile action IRIs. */
  readonly actions: Scheme & { readonly explicit: ReadonlySet<string> };
  readonly purposes: Scheme;
}

export type TermsDecision = {
  readonly rule?: string;
  readonly term?: string;
} & (
  | { readonly result: "permitted" | "prohibited" }
  | {
      readonly result: "not-decided";
      readonly reason: "unsupported-term" | "missing-context" | "indeterminate-policy";
    }
);

const ns = "https://answerableagents.org/ns/";
const skos = "http://www.w3.org/2004/02/skos/core#";
const xsd = "http://www.w3.org/2001/XMLSchema#";
const actionsScheme = `${ns}uses`;
const uses = new Set(["use", "read", "archive", "derive", "distribute", "aggregate"]);
const aliases = new Map([
  ["store", "archive"],
  ["share", "distribute"],
]);

/**
 * The bundled registry lists one version per scheme. A configured version absent
 * from this file contributes no concepts, even if the scheme has a newer version.
 */
export function loadTermsVocabulary(versions: readonly string[]): TermsVocabulary {
  const registry = parseRdfSync(packageText("vocab/answerable-registries.ttl"), {
    format: "text/turtle",
  });
  const selected = new Set(versions);
  const schemes = new Set<string>();
  for (const { subject, object } of registry.getQuads(
    null,
    "http://purl.org/dc/terms/hasVersion",
    null,
    null,
  )) {
    if (object.termType !== "NamedNode" || !selected.has(object.value)) continue;
    // As in the registry conformance checks, the version IRI must agree with versionInfo.
    const [info] = registry.getObjects(subject, "http://www.w3.org/2002/07/owl#versionInfo", null);
    if (!info) continue;
    const current = `${subject.value.replace(ns, `${ns}vocab/`)}/${info.value}`;
    if (object.value === current) schemes.add(subject.value);
  }
  const objects = (subject: string, property: string) =>
    registry
      .getObjects(subject, skos + property, null)
      .filter((term) => term.termType === "NamedNode")
      .map((term) => term.value);
  const actions = {
    listed: new Set<string>(),
    broader: new Map<string, string[]>(),
    explicit: new Set<string>(),
  };
  const purposes = { listed: new Set<string>(), broader: new Map<string, string[]>() };
  const names = new Map<string, string>();
  if (schemes.has(actionsScheme)) {
    for (const concept of registry.getSubjects(`${skos}inScheme`, actionsScheme, null)) {
      const mappings = [
        ...objects(concept.value, "exactMatch"),
        ...objects(concept.value, "closeMatch"),
      ];
      const iri = mappings[0];
      if (!iri || mappings.length !== 1) throw new TypeError("Expected one action mapping");
      const action = actionName(iri);
      names.set(concept.value, action);
      if (action !== "delete" && action !== "inform") actions.listed.add(action);
    }
    for (const [concept, action] of names) {
      actions.broader.set(
        action,
        objects(concept, "broader").map((parent) => names.get(parent) ?? parent),
      );
    }
    for (const concept of objects(`${actionsScheme}/explicit`, "member")) {
      actions.explicit.add(names.get(concept) ?? concept);
    }
  }
  for (const scheme of schemes) {
    if (scheme !== `${ns}purposes` && !scheme.startsWith(`${ns}purposes/`)) continue;
    for (const concept of registry.getSubjects(`${skos}inScheme`, scheme, null)) {
      purposes.listed.add(concept.value);
      purposes.broader.set(concept.value, objects(concept.value, "broader"));
    }
  }
  return { actions, purposes };
}

function ancestors(scheme: Scheme, name: string) {
  const known = new Set<string>();
  const seen = new Set<string>();
  const pending = [name];
  while (pending.length) {
    const next = pending.pop();
    if (next === undefined) break;
    if (seen.has(next)) continue;
    seen.add(next);
    if (scheme.listed.has(next)) known.add(next);
    for (const parent of scheme.broader.get(next) ?? []) pending.push(parent);
  }
  return { known, incomplete: known.size !== seen.size };
}

export function isNarrowerPurpose(vocabulary: TermsVocabulary, purpose: string, agreed: string) {
  return ancestors(vocabulary.purposes, purpose).known.has(agreed);
}

function iri(value: unknown): value is string {
  return typeof value === "string" && safeIri(value) === value;
}

function actionName(action: string) {
  return (
    aliases.get(action) ?? IRI_TO_ACTION[action] ?? (action === `${ODRL}derive` ? "derive" : action)
  );
}

function supportedAction(action: string, scheme: Scheme) {
  if (!scheme.listed.has(action)) return false;
  if (uses.has(action)) return true;
  // Domain actions extend the scheme through an absolute profile IRI.
  return (
    iri(action) &&
    !action.startsWith(ODRL) &&
    [...ancestors(scheme, action).known].some((parent) => uses.has(parent))
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}

function unknownKey(value: object, allowed: readonly string[]) {
  const key = Reflect.ownKeys(value).find((k) => typeof k !== "string" || !allowed.includes(k));
  return key === undefined ? undefined : String(key);
}

function list(value: unknown): boolean {
  return value === undefined || Array.isArray(value);
}

function identifier(value: unknown) {
  return typeof value === "string" && value.trim().length > 0;
}

function policyError(p: unknown): string | undefined {
  if (!record(p) || !identifier(p.id)) return "policy";
  const extra = unknownKey(p, [
    "id",
    "type",
    "assigner",
    "assignee",
    "conflict",
    "permissions",
    "prohibitions",
    "obligations",
  ]);
  if (extra !== undefined) return extra;
  if (p.type !== undefined && p.type !== "Set" && p.type !== "Offer" && p.type !== "Agreement")
    return "type";
  if (p.conflict !== undefined && p.conflict !== "prohibit") return "conflict";
  if (p.assignee !== undefined && !iri(p.assignee)) return "assignee";
  if (p.assigner !== undefined && !iri(p.assigner)) return "assigner";
  for (const key of ["permissions", "prohibitions", "obligations"]) if (!list(p[key])) return key;
}

function ruleError(
  rule: OdrlRule | OdrlDuty,
  side: "permission" | "prohibition" | "duty",
): string | undefined {
  if (!record(rule) || !identifier(rule.action)) return "action";
  const fields = ["action", "id", "target", "constraints"];
  if (side !== "duty") fields.push("type", "assignee", "assigner");
  if (side === "permission") fields.push("duties");
  const extra = unknownKey(rule, fields);
  if (extra !== undefined) return extra;
  if (side !== "duty" && rule.type !== side) return "type";
  if (rule.id !== undefined && !identifier(rule.id)) return "id";
  if (rule.target !== undefined && !iri(rule.target)) return "target";
  if (rule.assignee !== undefined && !iri(rule.assignee)) return "assignee";
  if (rule.assigner !== undefined && !iri(rule.assigner)) return "assigner";
  if (!list(rule.constraints)) return "constraints";
  if (!list(rule.duties)) return "duties";
}

const operators = new Map<string, readonly string[]>([
  ["purpose", ["eq", "neq", "isAnyOf", "isNoneOf"]],
  ["recipient", ["eq", "neq", "isAnyOf", "isNoneOf"]],
  ["dateTime", ["lt", "lteq", "gt", "gteq"]],
  ["elapsedTime", ["lt", "lteq"]],
  ["count", ["lt", "lteq", "gt", "gteq", "eq"]],
]);

function values(c: OdrlConstraint): readonly (string | number)[] {
  return typeof c.rightOperand === "string" || typeof c.rightOperand === "number"
    ? [c.rightOperand]
    : c.rightOperand;
}

function integer(value: unknown): value is number | string {
  return typeof value === "number"
    ? Number.isSafeInteger(value) && value >= 0
    : typeof value === "string" && /^\+?\d+$/.test(value);
}

function days(value: unknown): number | undefined {
  if (typeof value !== "string") return;
  const match = /^P(\d+)D$/.exec(value);
  if (match && Number.isSafeInteger(Number(match[1]))) return Number(match[1]);
}

// The library compares every fractional digit. Supply the clock explicitly.
function satisfies(c: OdrlConstraint, value: string | number) {
  return constraintSatisfied(
    c,
    { action: "use", attributes: { [c.leftOperand]: value } },
    new Date(0),
  );
}

// Both operands are validated instants. Keep the library's full fractional precision.
function compareTime(a: string, b: string) {
  if (satisfies({ leftOperand: "dateTime", operator: "lt", rightOperand: b }, a)) return -1;
  return satisfies({ leftOperand: "dateTime", operator: "gt", rightOperand: b }, a) ? 1 : 0;
}

function instant(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
    satisfies({ leftOperand: "dateTime", operator: "lteq", rightOperand: value }, value)
  );
}

function constraintError(c: OdrlConstraint): string | undefined {
  if (!record(c)) return "constraint";
  const extra = unknownKey(c, ["leftOperand", "operator", "rightOperand", "datatype"]);
  if (extra !== undefined) return extra;
  const { leftOperand: left, operator, rightOperand: right, datatype } = c;
  if (typeof left !== "string") return "constraint";
  if (!operators.get(left)?.includes(operator)) return left;
  if (left === "purpose" || left === "recipient") {
    if (datatype !== undefined) return left;
    if (operator === "eq" || operator === "neq") return iri(right) ? undefined : left;
    const terms = values(c);
    return Array.isArray(terms) && terms.length && [...terms].every(iri) ? undefined : left;
  }
  const expected = left === "count" ? "integer" : left === "elapsedTime" ? "duration" : "dateTime";
  if (datatype !== undefined && datatype !== xsd + expected) return left;
  if (left === "count" && !integer(right)) return left;
  if (left === "elapsedTime" && days(right) === undefined) return left;
  if (left === "dateTime" && !instant(right)) return left;
}

function constraintListError(constraints: readonly OdrlConstraint[] = []) {
  const seen = new Set<string>();
  for (const c of constraints) {
    const error = constraintError(c);
    if (error !== undefined) return error;
    if (seen.has(c.leftOperand)) return c.leftOperand;
    seen.add(c.leftOperand);
  }
}

function dutyError(duty: OdrlDuty): string | undefined {
  const error = ruleError(duty, "duty");
  if (error !== undefined) return error;
  const constraints = duty.constraints ?? [];
  if (duty.action === "inform" && !constraints.length) return;
  const limit = constraints[0];
  if (
    duty.action !== "delete" ||
    constraints.length !== 1 ||
    !limit ||
    !["elapsedTime", "dateTime"].includes(limit.leftOperand) ||
    limit.operator !== "lteq"
  )
    return duty.action;
  return constraintError(limit);
}

function absolute(c: OdrlConstraint, admittedAt: string): OdrlConstraint {
  if (c.leftOperand !== "elapsedTime") return c;
  const duration = days(c.rightOperand);
  if (duration === undefined || !instant(admittedAt))
    throw new RangeError("Invalid elapsed time or admission");
  // Add whole UTC days and preserve the fraction beyond Date's milliseconds.
  const digits = fraction(admittedAt);
  const end = new Date(Date.parse(admittedAt) + duration * 86400000);
  const time = end.toISOString().slice(0, 19);
  if (time.startsWith("+") || time.startsWith("-"))
    throw new RangeError("Deadline outside supported years");
  return {
    ...c,
    leftOperand: "dateTime",
    datatype: `${xsd}dateTime`,
    rightOperand: `${time}${digits ? `.${digits}` : ""}Z`,
  };
}

// An unknown admission or an out-of-range deadline cannot supply a time boundary.
function timeLimit(c: OdrlConstraint, admittedAt: string) {
  try {
    return absolute(c, admittedAt);
  } catch {
    return undefined;
  }
}

function matches(
  c: OdrlConstraint,
  use: TermsUse,
  purposes: Scheme,
  purpose: ReturnType<typeof ancestors>,
  deny: boolean,
): boolean | undefined {
  switch (c.leftOperand) {
    case "purpose": {
      if (!iri(use.purpose)) return undefined;
      const negative = c.operator === "neq" || c.operator === "isNoneOf";
      let incomplete = purpose.incomplete;
      for (const value of values(c)) {
        const name = String(value);
        if (purpose.known.has(name)) return !negative;
        if (!purposes.listed.has(name)) {
          incomplete = true;
          // UC-11 extends a prohibition of an unknown purpose to its known parents.
          if (
            deny &&
            !negative &&
            [...ancestors(purposes, name).known].some((parent) => purpose.known.has(parent))
          )
            return true;
        }
      }
      return incomplete ? undefined : negative;
    }
    case "recipient": {
      if (!iri(use.recipient)) return undefined;
      // A recipient and its kinds identify one party. Negate the whole membership test.
      const namesParty = (term: string) => term.startsWith("did:") || use.knownParty?.(term);
      const names = values(c).map(String);
      const found = names.some(
        (term) =>
          use.recipient === term || (!namesParty(term) && use.recipientKinds?.includes(term)),
      );
      if (!found && use.recipientKinds === undefined && names.some((term) => !namesParty(term)))
        return undefined;
      return c.operator === "neq" || c.operator === "isNoneOf" ? !found : found;
    }
    case "count": {
      if (typeof use.count !== "number" || !integer(use.count)) return undefined;
      // The library coerces numeric strings to Number. Keep large integers exact.
      if (Number.isSafeInteger(Number(c.rightOperand))) return satisfies(c, use.count);
      return c.operator === "lt" || c.operator === "lteq";
    }
    case "elapsedTime": {
      const limit = timeLimit(c, use.admittedAt);
      return limit && instant(use.at) ? satisfies(limit, use.at) : undefined;
    }
    case "dateTime":
      return instant(use.at) ? satisfies(c, use.at) : undefined;
  }
}

function undecided(
  reason: "unsupported-term" | "missing-context" | "indeterminate-policy",
  term?: string,
  rule?: string,
): TermsDecision {
  return {
    result: "not-decided",
    reason,
    ...(term !== undefined && { term }),
    ...(rule !== undefined && { rule }),
  };
}

/** UC-4a. Keep the findings separate until every readable prohibition has run. */
export function evaluateTerms(
  policy: unknown,
  use: TermsUse,
  vocabulary: TermsVocabulary,
  prohibitionsOnly = false,
): TermsDecision {
  try {
    return decide(policy, use, vocabulary, prohibitionsOnly);
  } catch {
    return undecided("unsupported-term", "policy");
  }
}

function decide(
  input: unknown,
  use: TermsUse,
  vocabulary: TermsVocabulary,
  prohibitionsOnly: boolean,
): TermsDecision {
  const error = policyError(input);
  if (!record(input) || !identifier(input.id)) return undecided("unsupported-term", "policy");
  const policy = input as unknown as OdrlPolicy;
  const { actions, purposes } = vocabulary;
  const action = actionName(use.action);
  const requested = ancestors(actions, action);
  const sharing = [...requested.known].some((name) => actions.explicit.has(name));
  const purpose = ancestors(purposes, use.purpose ?? "");
  let unsupported = error === undefined ? undefined : undecided("unsupported-term", error);
  let blocking: TermsDecision | undefined;
  let missingPermission: TermsDecision | undefined;
  let permission: TermsDecision | undefined;
  let unmatched: TermsDecision | undefined;
  if (!supportedAction(action, actions)) unsupported ??= undecided("unsupported-term", use.action);
  if (requested.incomplete) blocking ??= undecided("missing-context", action);
  if (use.purpose !== undefined) {
    if (!purposes.listed.has(use.purpose))
      unsupported ??= undecided("unsupported-term", use.purpose);
    else if (purpose.incomplete) blocking ??= undecided("missing-context", use.purpose);
  }
  function inspectDuty(duty: OdrlDuty, rule?: string) {
    const problem = dutyError(duty);
    if (problem !== undefined)
      unsupported ??= undecided(
        "unsupported-term",
        problem,
        rule ?? (typeof duty?.id === "string" ? duty.id : undefined),
      );
  }
  if (Array.isArray(policy.obligations)) {
    for (const duty of policy.obligations) inspectDuty(duty);
  }
  for (const side of ["prohibition", "permission"] as const) {
    const deny = side === "prohibition";
    const rules = deny ? policy.prohibitions : policy.permissions;
    if (!Array.isArray(rules)) continue;
    for (const rule of rules) {
      const problem = ruleError(rule, side) ?? constraintListError(rule.constraints);
      if (problem !== undefined) {
        unsupported ??= undecided(
          "unsupported-term",
          problem,
          typeof rule?.id === "string" ? rule.id : undefined,
        );
        continue;
      }
      for (const duty of rule.duties ?? []) inspectDuty(duty, rule.id);
      // solid-odrl represents odrl:derive as an extension IRI.
      const name = rule.action === `${ODRL}derive` ? "derive" : rule.action;
      const supported = supportedAction(name, actions);
      if (!supported) unsupported ??= undecided("unsupported-term", name, rule.id);
      const parents = ancestors(actions, name);
      if (supported && parents.incomplete) blocking ??= undecided("missing-context", name, rule.id);
      for (const c of rule.constraints ?? []) {
        if (c.leftOperand !== "purpose") continue;
        for (const value of values(c)) {
          const term = String(value);
          if (!purposes.listed.has(term))
            unsupported ??= undecided("unsupported-term", term, rule.id);
          else if (ancestors(purposes, term).incomplete)
            blocking ??= undecided("missing-context", term, rule.id);
        }
      }
      // UC-10 follows the configured hierarchy, with no reverse implication.
      const applies = deny
        ? name === "use" ||
          requested.known.has(name) ||
          (!supported && [...parents.known].some((parent) => requested.known.has(parent)))
        : supported && requested.known.has(name) && (!sharing || name === action);
      if (!applies) continue;
      const assignee = rule.assignee ?? policy.assignee;
      if (rule.target !== undefined && rule.target !== use.target && iri(use.target)) continue;
      if (
        assignee !== undefined &&
        assignee !== use.agent &&
        assignee !== use.party &&
        iri(use.agent)
      )
        continue;
      let absent =
        rule.target !== undefined && !iri(use.target)
          ? "target"
          : !iri(use.agent)
            ? "agent"
            : undefined;
      if (!deny && sharing && !iri(use.recipient)) absent ??= "recipient";
      let failed: string | undefined;
      let term = name;
      const context =
        name === "aggregate" && "aggregateCount" in use
          ? { ...use, count: use.aggregateCount }
          : use;
      for (const c of rule.constraints ?? []) {
        const match = matches(c, context, purposes, purpose, deny);
        if (match === false) {
          failed = c.leftOperand;
          break;
        }
        if (match === undefined) absent ??= c.leftOperand;
        term = c.leftOperand;
      }
      if (failed) {
        if (!deny) unmatched ??= undecided("indeterminate-policy", failed, rule.id);
      } else if (absent) {
        const doubt = undecided("missing-context", absent, rule.id);
        if (deny) blocking ??= doubt;
        else missingPermission ??= doubt;
      } else if (deny) {
        return { result: "prohibited", term, ...(rule.id !== undefined && { rule: rule.id }) };
      } else {
        permission ??= {
          result: "permitted",
          term,
          ...(rule.id !== undefined && { rule: rule.id }),
        };
      }
    }
  }
  if (prohibitionsOnly) return unsupported ?? blocking ?? { result: "permitted" };
  if (
    sharing &&
    !unsupported &&
    [...duties(policy)].some(
      ({ duty }) => duty.action === "inform" && (!duty.target || duty.target === use.target),
    )
  )
    return { result: "prohibited", term: "inform" };
  return (
    unsupported ??
    blocking ??
    permission ??
    missingPermission ??
    unmatched ??
    undecided("indeterminate-policy", action)
  );
}

export interface ScheduledDuty {
  readonly action: "delete" | "inform";
  readonly id?: string;
  readonly target?: string;
  readonly assigner?: string;
  /** Inform is due on sharing. Without a proposed share its instant is pending. */
  readonly dueAt?: string;
}

function* duties(policy: OdrlPolicy) {
  for (const duty of policy.obligations ?? []) yield { duty, assigner: policy.assigner };
  for (const rule of policy.permissions ?? []) {
    for (const duty of rule.duties ?? [])
      yield { duty, assigner: rule.assigner ?? policy.assigner };
  }
}

/** List readable duties, including those attached to individual permissions. */
export function listDuties(
  policy: OdrlPolicy,
  admittedAt: string,
  sharedAt?: string,
): ScheduledDuty[] {
  const result: ScheduledDuty[] = [];
  for (const { duty, assigner } of duties(policy)) {
    if (dutyError(duty) !== undefined) continue;
    const limit = duty.constraints?.[0];
    const dueAt = limit ? String(absolute(limit, admittedAt).rightOperand) : sharedAt;
    result.push({
      action: limit ? "delete" : "inform",
      ...(duty.id !== undefined && { id: duty.id }),
      ...(duty.target !== undefined && { target: duty.target }),
      ...(assigner !== undefined && { assigner }),
      ...(dueAt !== undefined && { dueAt }),
    });
  }
  return result;
}

export type RetentionCheck =
  | { readonly keeps: true }
  | {
      readonly keeps: false;
      readonly term: "delete";
      readonly rule?: string;
      readonly dueAt: string;
    }
  | { readonly keeps: false; readonly at: string; readonly decision: TermsDecision };

function fraction(at: string) {
  return /\.(\d+)/.exec(at)?.[1] ?? "";
}

// One digit beyond the finest boundary puts the sample strictly inside the next interval.
function justAfter(at: string, precision: number) {
  const digits = fraction(at).padEnd(precision, "0");
  // Midnight written as 24:00:00 cannot carry a nonzero fraction.
  if (at.includes("T24:00:00")) {
    const second = new Date(at).toISOString().split(".")[0];
    return `${second}.${digits}1Z`;
  }
  return at.replace(/(?:\.\d+)?(Z|[+-]\d\d:\d\d)$/, `.${digits}1$1`);
}

/** Require permission to store throughout the closed interval, subject to delete duties. */
export function checkRetention(
  policy: unknown,
  use: TermsUse,
  until: string,
  vocabulary: TermsVocabulary,
  storing = true,
): RetentionCheck {
  if (!instant(until)) throw new RangeError("Invalid retention end");
  if (!instant(use.at) || compareTime(use.at, until) > 0)
    throw new RangeError("Invalid retention start");

  const store = { ...use, action: "store" };
  const decision = storing ? evaluateTerms(policy, store, vocabulary) : undefined;
  const terms = policy as OdrlPolicy;
  try {
    for (const duty of listDuties(terms, use.admittedAt)) {
      if (duty.action === "delete" && duty.dueAt && compareTime(until, duty.dueAt) > 0)
        return { keeps: false, term: "delete", rule: duty.id, dueAt: duty.dueAt };
    }
  } catch {
    // A malformed duty or an uncomputable deadline cannot authorize retention.
    return {
      keeps: false,
      at: use.at,
      decision:
        !decision || decision.result === "permitted"
          ? undecided("missing-context", "elapsedTime")
          : decision,
    };
  }
  if (!decision) return { keeps: true };
  if (decision.result !== "permitted") return { keeps: false, at: use.at, decision };

  // A permitted decision has validated the policy's structure and constraints.
  const boundaries = new Set([use.at, until]);
  for (const rule of [...(terms.permissions ?? []), ...(terms.prohibitions ?? [])]) {
    for (const c of rule.constraints ?? []) {
      if (c.leftOperand !== "dateTime" && c.leftOperand !== "elapsedTime") continue;
      const limit = timeLimit(c, use.admittedAt)?.rightOperand;
      if (
        typeof limit === "string" &&
        compareTime(use.at, limit) <= 0 &&
        compareTime(limit, until) <= 0
      )
        boundaries.add(limit);
    }
  }
  const ordered = [...boundaries].sort(compareTime);
  const precision = ordered.reduce((max, at) => Math.max(max, fraction(at).length), 0);
  for (const boundary of ordered) {
    const samples = boundary === use.at ? [] : [boundary];
    if (compareTime(boundary, until) < 0) samples.push(justAfter(boundary, precision));
    for (const at of samples) {
      const result = evaluateTerms(policy, { ...store, at }, vocabulary);
      if (result.result !== "permitted") return { keeps: false, at, decision: result };
    }
  }
  return { keeps: true };
}

export class UnrepresentableTimeLimitsError extends TypeError {
  override readonly name = "UnrepresentableTimeLimitsError";
}

function earlierLimit(date: OdrlConstraint, elapsed: OdrlConstraint) {
  if (date.operator !== "lt" && date.operator !== "lteq")
    throw new UnrepresentableTimeLimitsError("Cannot express both time constraints");
  const order = compareTime(String(date.rightOperand), String(elapsed.rightOperand));
  return order < 0 || (order === 0 && date.operator === "lt") ? date : elapsed;
}

/** Freeze the holder's clock before passing the policy on. */
export function rewriteTimeLimits(policy: OdrlPolicy, admittedAt: string): OdrlPolicy {
  function rewrite<T extends OdrlDuty>(rule: T): T {
    if (!rule.constraints) return rule;
    const elapsed = rule.constraints.find((c) => c.leftOperand === "elapsedTime");
    if (!elapsed) return rule;
    if (constraintListError(rule.constraints) !== undefined)
      throw new TypeError("Invalid constraints");
    const date = rule.constraints.find((c) => c.leftOperand === "dateTime");
    const deadline = absolute(elapsed, admittedAt);
    const limit = date ? earlierLimit(date, deadline) : deadline;
    const constraints: OdrlConstraint[] = [];
    for (const c of rule.constraints) {
      if (c !== date && c !== elapsed) constraints.push(c);
      else if (!constraints.includes(limit)) constraints.push(limit);
    }
    return { ...rule, constraints };
  }
  function permission(rule: OdrlRule): OdrlRule {
    const updated = rewrite(rule);
    return rule.duties ? { ...updated, duties: rule.duties.map(rewrite) } : updated;
  }
  return {
    ...policy,
    ...(policy.permissions && { permissions: policy.permissions.map(permission) }),
    ...(policy.prohibitions && { prohibitions: policy.prohibitions.map(rewrite) }),
    ...(policy.obligations && { obligations: policy.obligations.map(rewrite) }),
  };
}
