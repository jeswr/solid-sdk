// AUTHORED-BY Claude Opus 5.6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Part } from "../model.ts";
import { ANS, FORMAL, RDF, SPECS } from "../names.ts";
import { circles, disputedOrders, disputedVersions } from "../rules/order.ts";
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
    const prose = context
      .list(`${SPECS}/*.md`)
      .map((path) => context.read(path).replace(/\s+/g, " "))
      .join("\n");
    const { findings, printed, open } = compareReasons(context.data, rules, prose);
    // A proof or a figure reads a rule on its own, so the version it holds for stands on every rule.
    const unscoped = rules.filter(
      (rule) => context.data.countQuads(rule, `${ANS}appliesUnder`, null, null) !== 1,
    );
    return {
      findings: [
        ...findings,
        ...unscoped.map((where) => ({
          where,
          what: "does not say once, with ans:appliesUnder, which versions it holds for",
        })),
        ...circles(context.data),
        ...disputedVersions(context.data),
        ...disputedOrders(context.data),
      ],
      notes: [
        `${rules.length} rules; ${printed - open.length} of ${printed} reason codes in the clauses they carry are in a rule`,
        ...(open.length ? [`only in the text: ${open.join(", ")}`] : []),
      ],
    };
  },
};
export default part;
