// AUTHORED-BY Codex GPT-6
import { ANS, NS } from "../names.ts";
import type { Document, Entity, Flow, Step } from "./read.ts";

export const MANDATE_NAMES_AGENT = `${NS}later-rule/mandate-names-agent`;

type Report = (what: string, ...clauses: string[]) => void;

/** The flow represents a key thumbprint by a reference to the key. */
function binding(flow: Flow, document: Document) {
  const targets = (property: string) =>
    document.references.filter((ref) => ref.property === property).map((ref) => ref.target);
  const agents = targets("namesAgent");
  const keys = targets("namesKey");
  const [key] = keys;
  const byIdentifier = flow.laterRules.includes(MANDATE_NAMES_AGENT);
  const named = flow.entities.find((entity) => entity.id === agents[0]);
  const holders = key ? flow.entities.filter((entity) => entity.keys.includes(key)) : [];
  const agent = byIdentifier ? named : holders.length === 1 ? holders[0] : undefined;
  return { agents, keys, named, agent, byIdentifier };
}

export function checkMandate(flow: Flow, document: Document, issuer: Entity, fault: Report): void {
  const about = `The document "${document.label}"`;
  const { agents, keys, named, agent, byIdentifier } = binding(flow, document);
  if (agents.length > 1 || ((byIdentifier || agents.length > 0) && !named))
    fault(`${about} does not name one agent`, "AU-3");

  if (byIdentifier) {
    if (keys.length) fault(`${about} names a key, although version 0.2 names none`, "AU-3");
    if (agent && !agent.identifiers.length)
      fault(`${about} names ${agent.label}, who has no identifier`, "AU-3");
  } else if (!keys.length) fault(`${about} does not name the key of the agent`, "AU-3");
  else if (keys.length > 1) fault(`${about} names more than one key`, "AU-3");
  else if (!agent) fault(`${about} does not identify one agent by key`, "AU-3");
  else if (named && named !== agent)
    fault(`${about} names a key that is not one of ${named.label}`, "AU-3");

  if (agent && !agent.roles.includes(`${ANS}Agent`))
    fault(`${about} names ${agent.label}, who is no agent`, "AU-3");
  if (agent && agent.actsFor !== issuer.id)
    fault(`${about} is from ${issuer.label}, for whom ${agent.label} does not act`, "AU-2");
}

export function checkMandateUse(flow: Flow, document: Document, step: Step, fault: Report): void {
  const { agent, keys, byIdentifier } = binding(flow, document);
  if (agent && agent.id !== step.from)
    fault(`"${step.label}" rests on a mandate that names another agent`, "AU-3");
  if (
    !byIdentifier &&
    keys.length === 1 &&
    (step.type === "Message" || step.signingKey) &&
    step.signingKey !== keys[0]
  )
    fault(`"${step.label}" is signed with another key than its mandate names`, "AU-3");
}
