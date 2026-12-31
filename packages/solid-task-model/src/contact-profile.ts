// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import type { DatasetCore, Term } from "@rdfjs/types";
import { DatasetWrapper, SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { rdf, schema, VCARD_ROLE, xsd } from "./vocab.js";

const ORG = "http://www.w3.org/ns/org#";
const SOLID = "http://www.w3.org/ns/solid/terms#";

class Profile extends DatasetWrapper {
  memberships(webId: string) {
    return this.matchSubjectsOf(
      TermWrapper,
      DataFactory.namedNode(`${ORG}member`),
      DataFactory.namedNode(webId),
    );
  }
}

/**
 * SolidOS Profile and Resume link a job to the person with org:member.
 * Read only the card. In particular, never fetch an employer's public identifier.
 * Leave the contact's own vCard role and title as separate fields.
 */
export function currentProfileJobs(webId: string, dataset: DatasetCore) {
  const card = dataset.match(null, null, null, DataFactory.defaultGraph());
  const values = (node: TermWrapper, predicate: string) => [
    ...SetFrom.subjectPredicate(node, predicate, TermAs.term, TermFrom.itself),
  ];
  const linked = (node: TermWrapper, predicate: string) => {
    const term = values(node, predicate).find(
      (t) => t.termType === "NamedNode" || t.termType === "BlankNode",
    );
    return term && new TermWrapper(term, card, DataFactory);
  };
  const text = (node: TermWrapper | undefined, predicate: string) =>
    node &&
    values(node, predicate).find(
      (t) => t.termType === "Literal" && (t.language || t.datatype.value === xsd("string")),
    )?.value;

  const jobs = [];
  for (const membership of new Profile(card, DataFactory).memberships(webId)) {
    const types = values(membership, rdf("type"))
      .filter((t) => t.termType === "NamedNode")
      .map((t) => t.value);
    if (
      types.includes(schema("EducationalOccupationalCredential")) ||
      types.includes(`${SOLID}PastRole`) ||
      types.includes(`${SOLID}FutureRole`) ||
      values(membership, schema("endDate")).length
    )
      continue;
    const role = text(membership, VCARD_ROLE);
    const occupation = text(linked(membership, `${ORG}role`), schema("name"));
    const title = [occupation, role].filter(Boolean).join(" - ") || undefined;
    if (!title && !types.includes(`${SOLID}CurrentRole`)) continue;
    const organization = linked(membership, `${ORG}organization`);
    const identifier = organization && linked(organization, `${SOLID}publicId`);
    jobs.push({
      membership: membership as Term,
      organization: organization as Term | undefined,
      title,
      role,
      organizationName: text(identifier, schema("name")) ?? text(organization, schema("name")),
    });
  }
  return jobs;
}
