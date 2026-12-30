// AUTHORED-BY Claude Opus 5.6
import type { Part } from "../model.ts";
import { ANS } from "../names.ts";

const STATUS = "http://www.w3.org/2003/06/sw-vocab-status/ns#term_status";
/** A clause may link to a draft, and rules may name one another. Anything else would rely on it. */
const ALLOWED = ["formalisedBy", "orderedCases", "givesWayTo", "noOrderWith"];
const REST = "http://www.w3.org/1999/02/22-rdf-syntax-ns#rest";

/**
 * A check rule with vs:term_status "testing" is a draft that no independent review has found right
 * yet. A flow, a guarantee, a threat or a figure that names one is a finding.
 */
const part: Part = {
  name: "drafts",
  run({ data }) {
    const drafts = data
      .getSubjects(STATUS, null, null)
      .filter(
        (rule) =>
          data.getObjects(rule, STATUS, null).some(({ value }) => value === "testing") &&
          data.countQuads(rule, null, `${ANS}CheckRule`, null) > 0,
      );
    /** The statements that name a term, through the lists that hold it. */
    const uses = (term: (typeof drafts)[number]): { subject: string; property: string }[] =>
      data.getQuads(null, null, term, null).flatMap(({ subject, predicate }) => {
        if (subject.termType !== "BlankNode")
          return [{ subject: subject.value, property: predicate.value }];
        const head = subject as typeof term;
        const above = uses(head);
        return predicate.value === REST || above.some(({ property }) => property.startsWith(ANS))
          ? above
          : [{ subject: "a node without a name", property: predicate.value }];
      });
    return {
      findings: drafts.flatMap((rule) =>
        uses(rule)
          .filter(({ property }) => !ALLOWED.some((name) => property === ANS + name))
          .map(({ subject, property }) => ({
            where: subject,
            what: `relies with ${property} on ${rule.value}, which is still a draft`,
          })),
      ),
      notes: [`${drafts.length} check rules are drafts`],
    };
  },
};
export default part;
