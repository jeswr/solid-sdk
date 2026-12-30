// AUTHORED-BY Claude Opus 5.6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Store, Term } from "n3";
import type { Part } from "../model.ts";
import { ANS, FORMAL, RDF } from "../names.ts";

const STATUS = "http://www.w3.org/2003/06/sw-vocab-status/ns#term_status";
/** A clause may link to a draft, and rules may name one another. Anything else would rely on it. */
const ALLOWED = ["formalisedBy", "orderedCases", "givesWayTo", "noOrderWith"];

/** The check rules that are drafts, and those that order a draft among their cases, at any depth. */
function draftRules(data: Store): Set<string> {
  const lists = data.extractLists();
  const rules = data.getSubjects(`${RDF}type`, `${ANS}CheckRule`, null).map(({ value }) => value);
  const drafts = new Set(
    rules.filter((rule) =>
      data.getObjects(rule, STATUS, null).some(({ value }) => value === "testing"),
    ),
  );
  for (let size = -1; size !== drafts.size; ) {
    size = drafts.size;
    for (const rule of rules)
      for (const list of data.getObjects(rule, `${ANS}orderedCases`, null))
        if (lists[list.value]?.some(({ value }) => drafts.has(value))) drafts.add(rule);
  }
  return drafts;
}

/** The named subjects that name a term, through the lists and nodes that hold it. */
function uses(data: Store, term: Term): { subject: string; property: string }[] {
  return data.getQuads(null, null, term, null).flatMap(({ subject, predicate }) => {
    if (subject.termType !== "BlankNode")
      return [{ subject: subject.value, property: predicate.value }];
    const above = uses(data, subject);
    return above.length ? above : [{ subject: "a node without a name", property: predicate.value }];
  });
}

/**
 * Each rule in formal/rules/ says once whether an independent review has found it right
 * (vs:term_status "unstable") or not yet ("testing"). A flow, a guarantee, a threat or a figure
 * that names a rule still under test, or a rule that rests on one, is a finding.
 */
const part: Part = {
  name: "drafts",
  run(context) {
    const { data } = context;
    const unmarked = context.list(`${FORMAL}/rules/*.ttl`).flatMap((path) =>
      parseRdfSync(context.read(path))
        .getSubjects(`${RDF}type`, `${ANS}CheckRule`, null)
        .filter((rule) => {
          const [status, ...more] = data.getObjects(rule, STATUS, null);
          return more.length > 0 || !["testing", "unstable"].includes(status?.value ?? "");
        }),
    );
    const drafts = draftRules(data);
    const used = [...data.getObjects(null, null, null)].filter(
      (term) => term.termType === "NamedNode" && drafts.has(term.value),
    );
    return {
      findings: [
        ...unmarked.map((rule) => ({
          where: rule.value,
          what: 'does not say once, with vs:term_status, whether it is "testing" or "unstable" (reviewed)',
        })),
        ...used.flatMap((rule) =>
          uses(data, rule)
            .filter(({ property }) => !ALLOWED.some((name) => property === ANS + name))
            .map(({ subject, property }) => ({
              where: subject,
              what: `relies with ${property} on ${rule.value}, which is still a draft`,
            })),
        ),
      ],
      notes: [`${drafts.size} check rules are drafts`],
    };
  },
};
export default part;
