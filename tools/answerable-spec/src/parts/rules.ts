// AUTHORED-BY Claude Opus 5.6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Part } from "../model.ts";
import { ANS, FORMAL, RDF } from "../names.ts";
import { compareReasons } from "../rules/reasons.ts";

/** The check rules in formal/rules/ against the clauses that state them. */
const part: Part = {
  name: "rules",
  run(context) {
    const rules = context
      .list(`${FORMAL}/rules/*.ttl`)
      .flatMap((path) =>
        parseRdfSync(context.read(path)).getSubjects(`${RDF}type`, `${ANS}CheckRule`, null),
      )
      .map((term) => term.value);
    const { findings, printed, open } = compareReasons(context.data, rules);
    return {
      findings,
      notes: [
        `${rules.length} rules; ${printed - open.length} of ${printed} reason codes in the clauses they carry are in a rule`,
        ...(open.length ? [`only in the text: ${open.join(", ")}`] : []),
      ],
    };
  },
};
export default part;
