// AUTHORED-BY Codex GPT-6
import type { Store } from "n3";
import type { Finding } from "../model.ts";
import { ANS, AWP, NS, RDF, SKOS } from "../names.ts";

const XSD = "http://www.w3.org/2001/XMLSchema#";

export function fields(data: Store, subject: string, findings: Finding[]) {
  const read = (
    iri: string,
    kind: "iri" | "string" | "integer",
    count: "one" | "optional" | "many",
  ) => {
    const terms = data.getObjects(subject, iri, null);
    const isTyped = terms.every((term) =>
      kind === "iri"
        ? term.termType === "NamedNode"
        : term.termType === "Literal" && term.datatype.value === XSD + kind,
    );
    if (
      !isTyped ||
      (count === "one" && terms.length !== 1) ||
      (count === "optional" && terms.length > 1)
    )
      findings.push({ where: subject, what: `expected ${count} ${kind} for ${iri}` });
    return terms.map(({ value }) => value);
  };
  return {
    iri: (predicate: string) => read(ANS + predicate, "iri", "optional")[0],
    iris: (predicate: string) => read(ANS + predicate, "iri", "many"),
    literals: (predicate: string) => read(ANS + predicate, "string", "many"),
    integer: (predicate: string) => read(ANS + predicate, "integer", "one")[0],
    text: (predicate: string, optional = false) =>
      read(predicate, "string", optional ? "optional" : "one")[0],
  };
}

const registry: Record<string, [string, string[]]> = {
  eventCheck: ["checks", ["check"]],
  eventVerdict: ["verdicts", ["verdict"]],
  eventReason: ["reason-codes", ["reason", "result"]],
  eventOutcome: ["outcomes", ["gate-outcome"]],
};

/** The spelling, scheme and IRI must all describe the same registered concept. */
export function eventCode(
  data: Store,
  event: string,
  property: string,
  findings: Finding[],
): string | undefined {
  const code = fields(data, event, findings).iri(property);
  if (!code) return;
  const [scheme, families] = registry[property] ?? ["", []];
  const notation = fields(data, code, findings).text(`${SKOS}notation`);
  if (
    !notation ||
    !families.some((family) => code === `${AWP}${family}/${notation}`) ||
    !data.countQuads(code, `${RDF}type`, `${SKOS}Concept`, null) ||
    data.getObjects(code, `${SKOS}inScheme`, null).length !== 1 ||
    !data.countQuads(code, `${SKOS}inScheme`, NS + scheme, null)
  ) {
    findings.push({ where: event, what: `${property} must name a registered ${scheme} concept` });
    return;
  }
  return notation;
}
