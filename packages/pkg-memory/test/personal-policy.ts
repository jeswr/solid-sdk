// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { policyToTurtle } from "@jeswr/solid-odrl";
import { MEMORY_PURPOSES } from "../src/purpose.js";
import { NS, RdfNode } from "../src/rdf.js";

/** The owner's explicit permission for a single test client and purpose. */
export function readPermission(id: string, assignee: string, categories: string[]) {
  return policyToTurtle({
    id,
    type: "Set",
    permissions: categories.map((category) => ({
      type: "permission",
      action: "read",
      assignee,
      target: NS.pd + category,
      constraints: [
        { leftOperand: "purpose", operator: "eq", rightOperand: MEMORY_PURPOSES.ServiceProvision },
      ],
    })),
  });
}

/** Read the actual activities, including the bounds on the disclosure. */
export async function auditActivities(turtle: string, url: string) {
  const dataset = await parseRdf(turtle, "text/turtle", { baseIRI: url });
  const subjects = new Set([...dataset].map(({ subject }) => subject.value));
  return [...subjects].map((id) => {
    const entry = new RdfNode(id, dataset);
    return {
      id,
      type: entry.oneIri(`${NS.rdf}type`),
      client: entry.oneIri(`${NS.prov}wasAssociatedWith`),
      purpose: entry.oneIri(`${NS.dpv}hasPurpose`),
      category: entry.oneIri(`${NS.dpv}hasPersonalData`),
      time: entry.oneDateTime(`${NS.prov}startedAtTime`),
    };
  });
}
