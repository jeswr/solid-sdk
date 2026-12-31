// AUTHORED-BY Claude Opus 5.6
/** What the specifications require of a flow, whatever a figure shows of it. */
import { permitsPublicRequest } from "../flows/message-kinds.ts";
import { ANS, AWP, NS } from "../names.ts";
import { checkMandate, checkMandateUse } from "./mandates.ts";
import { type Document, type Flow, localName, type Rules, type Step } from "./read.ts";

export interface Fault {
  /** The clauses that the flow breaks. Empty when the RDF itself is incomplete. */
  readonly clauses: readonly string[];
  readonly what: string;
}

/** The only profile in which someone other than the principal can issue a mandate. */
export const MANDATE_CREDENTIAL =
  "https://answerableagents.org/ns/profile/authority/mandate-credential";

export { MANDATE_NAMES_AGENT } from "./mandates.ts";

const partId = (name: string) => `${NS}message-part/${name}`;
const type = (document: Document | undefined) => localName(document?.type ?? "");

const ids = (step: Step) => step.forActions.map((action) => action.id);
const sameActions = (actions: readonly string[], step: Step) =>
  actions.length === step.forActions.length &&
  actions.every((action) => ids(step).includes(action));

/** The only two actions that one approval may cover (CORE-E-7). */
const isAcceptanceWithDelivery = (actions: Step["forActions"]) =>
  actions.length === 2 &&
  actions.some(({ kind }) => kind === `${AWP}kind/accept`) &&
  actions.some(({ kind }) => kind === `${AWP}kind/deliver`);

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
    const authoredContent =
      document.type === `${ANS}Statement` &&
      flow.steps.some(
        (step) =>
          step.from === issuer.id &&
          step.type === "Message" &&
          step.parts.some(
            (part) => part.part === partId("content") && part.carries.includes(document.id),
          ),
      );
    if (!authoredContent && !issuer.roles.some((role) => rule.roles.includes(role)))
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
    if (type(document) === "Mandate") checkMandate(flow, document, issuer, fault);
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
      if (type(document) === "Mandate") checkMandateUse(flow, document, step, fault);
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
    const unsigned = step.type === "Message" && !step.signingKey;
    const anyone = step.type === "Message" && step.unrestricted;
    if (unsigned) {
      if (!permitsPublicRequest(flow.configuration, step.kind))
        fault(
          `${about} cannot be sent without a proof in this configuration`,
          "CORE-M-13",
          "BL-14",
        );
      if (step.from || step.namesPrincipalOrOperator)
        fault(`${about} names a sender, principal or operator in a public request`, "CORE-M-13");
    } else if (!step.from || !entities.has(step.from))
      fault(`${about} starts with someone who is not in the flow`, "CORE-M-2");
    if (anyone && step.to)
      fault(`${about} gives both a recipient and an unrestricted audience`, "CORE-M-2");
    if (step.type !== "Action" && !anyone && (!step.to || !entities.has(step.to)))
      fault(`${about} is addressed to someone who is not in the flow`, "CORE-M-2");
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
    if (isAcceptanceWithDelivery(step.forActions)) {
      const accept = flow.steps[position("accept")];
      const delivery = flow.steps[position("deliver")];
      if (position("deliver") < position("accept"))
        fault(`${about} covers a delivery that comes before its acceptance`, "CORE-E-7");
      else if (
        accept &&
        delivery &&
        (delivery.namesAgreementFrom !== accept.id ||
          delivery.from !== accept.from ||
          delivery.to !== accept.to)
      )
        fault(`${about} covers a delivery for another acceptance or another party`, "CORE-E-7");
    }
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
    const accepts = step.kind === `${AWP}kind/accept`;
    const wasAsked = flow.steps.some(
      (one) => one.type === "ApprovalRequest" && ids(one).includes(step.id),
    );
    const hasApproval = (from: readonly string[]) =>
      from.some((id) => {
        const document = documents.get(id);
        return (
          type(document) === "Approval" &&
          document?.references.some(
            (ref) => ref.property === "namesAction" && ref.target === step.id,
          )
        );
      });
    if (!accepts && wasAsked && !hasApproval(step.reliesOn))
      fault(`${about} needed an approval and does not rely on it`, "CORE-E-7");

    const rule = step.kind && rules.kinds.get(step.kind);
    if (!step.kind || !rule || (rule.domain && !flow.domainKinds.has(step.kind))) {
      fault(`${about} has no known kind of message`, "CORE-M-7");
      continue;
    }
    const partName = (id: string) => rules.parts.get(id)?.label ?? localName(id);
    const present = step.parts.map((part) => part.part);
    // The table describes the recordings. A figure can omit parts it does not
    // need (CORE-M-4), but still has the envelope and the kind's content.
    const conveysData = step.parts.some(
      (part) =>
        [partId("content"), partId("evidence")].includes(part.part) && part.carries.length > 0,
    );
    const required = [
      ...rule.required.filter((id) => {
        if (rule.domain) return true;
        if (id === partId("provenance")) return false;
        if (id === partId("terms")) return conveysData || accepts || kind === "propose";
        return true;
      }),
      ...(unsigned ? [] : rule.unlessPublic),
    ];
    for (const part of required)
      if (!present.includes(part))
        fault(
          `${about} lacks the part "${partName(part)}" needed by this ${kind}`,
          ...rule.clauses,
        );
    if (
      step.carriage?.length &&
      (step.carriage.length !== 1 || step.carriage[0] !== partId("carriage"))
    )
      fault(`${about} has an outer part that is not carriage`, "CORE-M-4");
    for (const [index, part] of present.entries()) {
      if (!part) {
        fault(`${about} must identify one part per row`, "CORE-M-4");
        continue;
      }
      if (present.indexOf(part) !== index)
        fault(`${about} repeats the part "${partName(part)}"`, "CORE-M-4");
      if (unsigned && [partId("authority"), partId("evidence")].includes(part))
        fault(`${about} carries "${partName(part)}" in a public request`, "CORE-M-13");
      else if (!rule.allowed.includes(part))
        fault(`${about} has the part "${partName(part)}", which no ${kind} has`, ...rule.clauses);
    }
    if (!unsigned && !holds(step.from, step.signingKey))
      fault(
        `${about} is signed with a key that is not one of ${nameOf(step.from)}`,
        "CORE-M-1",
        "CORE-D-2",
      );
    // A reply to a directed message comes from its addressee, including a self-addressed one.
    const original = step.inReplyTo ? steps.get(step.inReplyTo) : undefined;
    if (original?.to && step.from && original.to !== step.from) {
      const sent =
        original.to === original.from
          ? "is sent to its own sender"
          : `is addressed to ${nameOf(original.to)}`;
      fault(
        `The step "${original.label}" ${sent} but answered by ${nameOf(step.from)}`,
        "CORE-M-2",
      );
    }
    for (const [what, id] of [
      ["answers", step.inReplyTo],
      ["names", step.names],
    ] as const) {
      const target = id ? steps.get(id) : undefined;
      if (id && (target?.type !== "Message" || target.index >= step.index))
        fault(`${about} ${what} a message that was not sent before it`, "CORE-M-11", "CORE-M-12");
    }
    if (accepts) {
      // CM-4 places the authorization for this acceptance in the message itself.
      const carried = step.parts
        .filter((part) => part.part === partId("authority"))
        .flatMap((part) => part.carries);
      const reliesOn = (name: string) =>
        step.reliesOn.filter((id) => type(documents.get(id)) === name);
      const mandates = reliesOn("Mandate");
      const approvals = reliesOn("Approval");
      const supports = (id: string) => {
        const category = type(documents.get(id));
        return (
          (category === "Mandate" && !mandates.length) ||
          (category === "Approval" && !approvals.length && hasApproval([id]))
        );
      };
      // Where a flow leaves the reliance implicit, check the authorization
      // it carries. An explicitly selected mandate must itself travel.
      if (
        mandates.length
          ? !mandates.every((id) => carried.includes(id))
          : !carried.some((id) => type(documents.get(id)) === "Mandate")
      )
        fault(`${about} accepts and carries no mandate for this action`, "CM-4");
      relies(step, carried.filter(supports));
      if (wasAsked && (!hasApproval(carried) || !approvals.every((id) => carried.includes(id))))
        fault(`${about} needed an approval and does not carry it`, "CM-4");
    }
    for (const part of step.parts) {
      for (const id of [...part.carries, ...part.drawnFrom])
        if (!documents.has(id))
          fault(`${about} points to ${localName(id)}, which is not a document`);
      for (const id of part.carries) {
        const document = documents.get(id);
        const allowed = document?.type && rules.types.get(document.type);
        const statement = document?.type === `${ANS}Statement`;
        const originalContent = statement && part.part === partId("content");
        const attestation =
          statement &&
          part.part === partId("authority") &&
          flow.steps
            .slice(0, step.index)
            .some(
              (answer) =>
                answer.type === "Approval" &&
                answer.approved &&
                answer.produces.includes(id) &&
                ids(answer).includes(step.id),
            );
        if (allowed && !allowed.parts.includes(part.part) && !originalContent && !attestation)
          fault(
            `${about} carries "${document?.label}" in the part "${partName(part.part)}", where it cannot travel`,
            ...allowed.clauses,
          );
        if (document && type(document) === "Offer" && document.signingKey !== step.signingKey)
          fault(`${about} carries an offer that its own proof does not cover`, "CM-2");
      }
    }
  }
  return faults;
}
