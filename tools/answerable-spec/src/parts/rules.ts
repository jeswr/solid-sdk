// AUTHORED-BY Claude Opus 5.6
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Part } from "../model.ts";
import { ANS, FORMAL, RDF } from "../names.ts";
import { circles, disputedOrders, disputedVersions } from "../rules/order.ts";
import { compareReasons } from "../rules/reasons.ts";
import { isTesting, usesUnderTest } from "../rules/testing.ts";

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
        ...usesUnderTest(context),
      ],
      notes: [
        `${rules.length} rules; ${printed - open.length} of ${printed} reason codes in the clauses they carry are in a rule`,
        `${rules.filter((rule) => isTesting(context.data, rule)).length} rules wait for their review and may stand in no flow, figure or proof`,
        ...(open.length ? [`only in the text: ${open.join(", ")}`] : []),
      ],
    };
  },
};
export default part;
