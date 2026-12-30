// AUTHORED-BY Claude Opus 5.6
import SHACLValidator from "rdf-validate-shacl";
import { printedClauses } from "../ids.ts";
import type { Finding, Part } from "../model.ts";
import { ANS, NS, RDF } from "../names.ts";

const CLAUSE = `${NS}clause/`;
/** A member of a published list, such as a check, a verdict, an outcome or a reason code. */
const CODE = /^https:\/\/w3id\.org\/jeswr\/awp#(?:check|verdict|gate-outcome|reason|result|kind)\//;

/**
 * Every term and every address under answerableagents.org that the graphs use has to be described
 * in one of them, as has every member of a published list, and the graphs have to meet the shapes. A clause counts as described when a
 * document prints it, because not every document has its clauses in RDF yet.
 */
const part: Part = {
  name: "terms",
  async run(context) {
    const { data, shapes } = context;
    const findings: Finding[] = [];
    const described = new Set(data.getSubjects(null, null, null).map((term) => term.value));
    const printed = printedClauses(context);
    const missing = new Map<string, string>();
    for (const { subject, predicate, object } of data) {
      if (predicate.value.startsWith(ANS) && !described.has(predicate.value))
        missing.set(predicate.value, subject.value);
      if (object.termType !== "NamedNode" || described.has(object.value)) continue;
      const clause = object.value.startsWith(CLAUSE) && object.value.slice(CLAUSE.length);
      if (clause && printed.has(clause)) continue;
      if (object.value.startsWith(NS) || CODE.test(object.value))
        missing.set(object.value, subject.value);
      if (object.value.startsWith(ANS) && predicate.value === `${RDF}type`)
        missing.set(object.value, subject.value);
    }
    for (const [term, user] of missing)
      findings.push({ where: user, what: `uses ${term}, which no graph describes` });
    if (shapes.size > 0) {
      const report = await new SHACLValidator(shapes).validate(data);
      for (const { focusNode, path, message } of report.results)
        findings.push({
          where: focusNode?.value ?? "shapes",
          what: `${path?.value ?? ""} ${message.map((text) => text.value).join(" ")}`.trim(),
        });
    }
    return { findings, notes: [`${data.size} statements`] };
  },
};
export default part;
