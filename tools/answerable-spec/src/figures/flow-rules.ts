// AUTHORED-BY Claude Opus 5.6
/** What the specifications require of a flow, whatever a figure shows of it. */
import { ANS } from "../names.ts";
import { type Document, type Flow, localName, type Rules, type Step } from "./read.ts";

export interface Fault {
  /** The clauses that the flow breaks. Empty when the RDF itself is incomplete. */
  readonly clauses: readonly string[];
  readonly what: string;
}

/** The only profile in which someone other than the principal can issue a mandate. */
export const MANDATE_CREDENTIAL =
  "https://answerableagents.org/ns/profile/authority/mandate-credential";

/** Proposed, not published: a mandate names the agent by its identifier and not by its key. */
export const MANDATE_NAMES_AGENT = "https://answerableagents.org/ns/proposal/mandate-names-agent";

const type = (document: Document | undefined) => localName(document?.type ?? "");

const ids = (step: Step) => step.forActions.map((action) => action.id);
const sameActions = (actions: readonly string[], step: Step) =>
  [...actions].sort().join() === ids(step).sort().join();

/** The only two actions that one approval may cover (CORE-E-7). */
const isAcceptanceWithDelivery = (actions: Step["forActions"]) =>
  actions
    .map((action) => localName(action.kind ?? ""))
    .sort()
    .join() === "accept,deliver";

export function flowFaults(flow: Flow, rules: Rules): Fault[] {
  const faults: Fault[] = [];
  const fault = (what: string, ...clauses: string[]) => faults.push({ what, clauses });
  const entities = new Map(flow.entities.map((entity) => [entity.id, entity]));
  const documents = new Map(flow.documents.map((document) => [document.id, document]));
  const steps = new Map(flow.steps.map((step, index) => [step.id, { ...step, index }]));
  const nameOf = (id: string | undefined) =>
    (id && (entities.get(id)?.label ?? documents.get(id)?.label ?? flow.keys.get(id))) ||
    (id ? localName(id) : "nobody");
  const known = (id: string) =>
    entities.has(id) ||
    documents.has(id) ||
    steps.has(id) ||
    flow.keys.has(id) ||
    flow.agreements.some((agreement) => agreement.id === id);
  const holds = (entity: string | undefined, key: string | undefined) =>
    !!entity && !!key && !!entities.get(entity)?.keys.includes(key);

  for (const entity of flow.entities) {
    if (entity.actsFor && !entities.has(entity.actsFor))
      fault(`${entity.label} acts for someone who is not in the flow`, "CORE-M-10");
    for (const other of entity.qualifies)
      if (!entities.has(other))
        fault(`${entity.label} qualifies someone who is not in the flow`, "TF-4");
    for (const other of entity.citesNumberIn)
      if (!entities.get(other)?.roles.includes(`${ANS}Register`))
        fault(
          `${entity.label} cites a number in something that is no register of the flow`,
          "TF-4",
        );
  }

  for (const document of flow.documents) {
    const about = `The document "${document.label}"`;
    const rule = document.type && rules.types.get(document.type);
    if (!rule) {
      fault(`${about} has no known type`);
      continue;
    }
    const issuer = document.issuer && entities.get(document.issuer);
    if (!issuer) {
      fault(`${about} comes from someone who is not in the flow`, "CORE-M-6");
      continue;
    }
    if (!issuer.roles.some((role) => rule.roles.includes(role)))
      fault(
        `${about} is signed by ${issuer.label}, who is no ${rule.roles.map(localName).join(" or ").toLowerCase()}`,
        ...rule.clauses,
      );
    if (!holds(issuer.id, document.signingKey))
      fault(`${about} is signed with a key that is not one of ${issuer.label}`, "CORE-D-2");
    for (const { target } of document.references)
      if (!known(target)) fault(`${about} names ${localName(target)}, which is not in the flow`);
    for (const provider of document.canBeIssuedBy) {
      if (type(document) !== "Mandate")
        fault(
          `${about} is no mandate, so an identity provider cannot issue it for ${issuer.label}`,
        );
      if (!entities.get(provider)?.keys.length)
        fault(`${about} can be issued by ${nameOf(provider)}, who has no key in the flow`, "AU-2");
      if (!flow.profiles.includes(MANDATE_CREDENTIAL))
        fault(`${about} has a second issuer, and the flow does not use mandate-credential`, "AU-2");
    }
    const targets = (name: string) =>
      document.references.filter((one) => one.property === name).map((one) => one.target);
    if (type(document) === "Mandate") {
      const [agent, ...others] = targets("namesAgent");
      if (!agent || others.length) fault(`${about} does not name one agent`, "AU-3");
      else if (entities.get(agent)?.actsFor !== issuer.id)
        fault(`${about} is from ${issuer.label}, for whom ${nameOf(agent)} does not act`, "AU-2");
      const keys = targets("namesKey");
      if (flow.proposals.includes(MANDATE_NAMES_AGENT)) {
        if (keys.length)
          fault(`${about} names a key, although the flow follows the proposal that it names none`);
      } else if (!keys.length) fault(`${about} does not name the key of the agent`, "AU-3");
      else if (agent && !keys.every((key) => holds(agent, key)))
        fault(`${about} names a key that is not one of ${nameOf(agent)}`, "AU-3");
    }
    if (type(document) === "Approval") {
      const actions = targets("namesAction");
      const answer = flow.steps.find((step) => step.produces.includes(document.id));
      if (!answer?.approved)
        fault(`${about} is made in no step in which the approver says yes`, "CORE-E-7");
      else if (answer.from !== issuer.id)
        fault(`${about} is signed by someone other than the approver who was asked`, "CORE-E-7");
      else if (!sameActions(actions, answer))
        fault(`${about} is for another action than the one that was asked about`, "CORE-E-7");
      if (!actions.length) fault(`${about} names no action`, "CORE-E-7");
    }
  }

  /** A step may rely on a mandate for its own agent, and on an approval of this very step. */
  const relies = (step: Step & { index: number }, ids: readonly string[]) => {
    for (const document of ids.map((id) => documents.get(id))) {
      if (!document) continue;
      const names = (name: string) =>
        document.references.filter((one) => one.property === name).map((one) => one.target);
      if (type(document) === "Mandate" && !names("namesAgent").includes(step.from ?? ""))
        fault(`"${step.label}" rests on a mandate that names another agent`, "AU-3");
      if (
        type(document) === "Mandate" &&
        step.signingKey &&
        names("namesKey").length &&
        !names("namesKey").includes(step.signingKey)
      )
        fault(`"${step.label}" is signed with another key than its mandate names`, "AU-3");
      if (type(document) !== "Approval") continue;
      if (!names("namesAction").includes(step.id))
        fault(`"${step.label}" rests on an approval of another action`, "CORE-E-7");
      const made = flow.steps.findIndex((one) => one.produces.includes(document.id));
      if (made > step.index) fault(`"${step.label}" comes before its approval`, "CORE-E-7");
    }
  };

  for (const step of steps.values()) {
    const about = `The step "${step.label}"`;
    if (!step.type) {
      fault(`${about} has no known type`);
      continue;
    }
    for (const [end, id] of [
      ["starts with", step.from],
      ["is addressed to", step.to],
    ] as const)
      if ((end === "starts with" || step.type !== "Action") && !(id && entities.has(id)))
        fault(`${about} ${end} someone who is not in the flow`, "CORE-M-2");
    for (const id of [...step.produces, ...step.presents, ...step.reliesOn])
      if (!documents.has(id)) fault(`${about} points to ${localName(id)}, which is not a document`);
    for (const id of step.about)
      if (!known(id)) fault(`${about} is about ${localName(id)}, which is not in the flow`);
    relies(step, step.reliesOn);
    // An action that is asked about may never happen, as when an offer is withdrawn.
    const asks = step.type === "Approval" ? step.to : step.from;
    for (const action of step.forActions)
      if (!steps.has(action.id) && action.by !== asks)
        fault(`${about} is about an action that is not in the flow`, "CORE-E-7");
      else if ((steps.get(action.id)?.index ?? Infinity) <= step.index)
        fault(`${about} comes after the action that it is about`, "CORE-E-7");
    if (step.forActions.length > 1 && !isAcceptanceWithDelivery(step.forActions))
      fault(
        `${about} is about ${step.forActions.length} actions, and only accepting an offer and delivering what it needs go together`,
        "CORE-E-7",
      );
    const position = (kind: string) => {
      const action = step.forActions.find((one) => localName(one.kind ?? "") === kind);
      return (action && steps.get(action.id)?.index) ?? Infinity;
    };
    if (isAcceptanceWithDelivery(step.forActions) && position("deliver") < position("accept"))
      fault(`${about} covers a delivery that comes before its acceptance`, "CORE-E-7");
    if (step.type === "ApprovalCancellation") {
      const question = step.closes ? steps.get(step.closes) : undefined;
      if (question?.type !== "ApprovalRequest" || question.index >= step.index)
        fault(`${about} closes no question that was asked before it`, "CORE-E-14");
      else if (
        question.from !== step.from ||
        question.to !== step.to ||
        !sameActions(ids(step), question)
      )
        fault(`${about} closes a question of someone else or about another action`, "CORE-E-14");
    }
    if (step.type === "Approval") {
      const asked = flow.steps
        .slice(0, step.index)
        .some(
          (one) =>
            one.type === "ApprovalRequest" &&
            sameActions(ids(one), step) &&
            one.to === step.from &&
            one.from === step.to,
        );
      if (!asked) fault(`${about} answers no request for this action`, "CORE-E-7", "CORE-E-14");
    }
    if (step.type !== "Message") continue;

    const kind = localName(step.kind ?? "");
    const shown = [...step.reliesOn, ...step.parts.flatMap((part) => part.carries)];
    const wasAsked = flow.steps.some(
      (one) => one.type === "ApprovalRequest" && ids(one).includes(step.id),
    );
    const hasApproval = (from: readonly string[]) =>
      from.some((id) => type(documents.get(id)) === "Approval");
    if (kind !== "accept" && wasAsked && !hasApproval(shown))
      fault(`${about} needed an approval and does not rely on it`, "CORE-E-7");

    const rule = step.kind && rules.kinds.get(step.kind);
    if (!rule) {
      fault(`${about} has no known kind of message`, "CORE-M-7");
      continue;
    }
    const partName = (id: string) => rules.parts.get(id)?.label ?? localName(id);
    const present = step.parts.map((part) => part.part);
    for (const part of rule.required)
      if (!present.includes(part))
        fault(
          `${about} lacks the part "${partName(part)}" that every ${kind} has`,
          ...rule.clauses,
        );
    for (const part of present)
      if (!rule.allowed.includes(part))
        fault(`${about} has the part "${partName(part)}", which no ${kind} has`, ...rule.clauses);
    if (!holds(step.from, step.signingKey))
      fault(
        `${about} is signed with a key that is not one of ${nameOf(step.from)}`,
        "CORE-M-1",
        "CORE-D-2",
      );
    if (step.from === step.to) fault(`${about} is sent to its own sender`, "CORE-M-2");
    for (const [what, id] of [
      ["answers", step.inReplyTo],
      ["names", step.names],
    ] as const) {
      const target = id ? steps.get(id) : undefined;
      if (id && (target?.type !== "Message" || target.index >= step.index))
        fault(`${about} ${what} a message that was not sent before it`, "CORE-M-11", "CORE-M-12");
    }
    if (kind === "accept") {
      const carried = step.parts.flatMap((part) => part.carries);
      if (!carried.some((id) => type(documents.get(id)) === "Mandate"))
        fault(`${about} accepts and carries no mandate`, "CM-4");
      if (wasAsked && !hasApproval(carried))
        fault(`${about} needed an approval and does not carry it`, "CM-4");
    }
    for (const part of step.parts) {
      for (const id of [...part.carries, ...part.drawnFrom])
        if (!documents.has(id))
          fault(`${about} points to ${localName(id)}, which is not a document`);
      for (const id of part.carries) {
        const document = documents.get(id);
        const allowed = document?.type && rules.types.get(document.type);
        if (allowed && !allowed.parts.includes(part.part))
          fault(
            `${about} carries "${document?.label}" in the part "${partName(part.part)}", where it cannot travel`,
            ...allowed.clauses,
          );
        if (document && type(document) === "Offer" && document.signingKey !== step.signingKey)
          fault(`${about} carries an offer that its own proof does not cover`, "CM-2");
      }
      relies(step, part.carries);
    }
  }
  return faults;
}
