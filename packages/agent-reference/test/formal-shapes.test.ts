// AUTHORED-BY Claude Opus 5.5
import { parseRdfSync } from "@jeswr/fetch-rdf";
import SHACLValidator from "rdf-validate-shacl";
import { describe, expect, it } from "vitest";
import { loadGraph } from "../src/formal/load.js";
import { packageText } from "../src/platform/index.js";

const formal = "../../docs/specs/agent/formal/";
const ans = "https://answerableagents.org/ns#";
const awp = "https://w3id.org/jeswr/awp#";
const type = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/** Apply one textual change to one formal file and validate the union. */
async function validateWith(file: string, before: string, after: string) {
  const read = (path: string) => {
    const text = packageText(path);
    if (path !== `${formal}${file}`) return text;
    if (!text.includes(before)) throw new Error(`Mutation target not found in ${file}: ${before}`);
    return text.replace(before, after);
  };
  const { data, shapes } = loadGraph(read);
  return new SHACLValidator(shapes).validate(data);
}

const ds = "answerable-decision-semantics.ttl";
const mutations: [string, string, string, string][] = [
  [
    "an inbound rule with an outbound outcome",
    ds,
    "ans:curable false ; ans:outcome o:refuse ; ans:precedence 4 ; ans:clause c:CORE-IN-20",
    "ans:curable false ; ans:outcome o:stop ; ans:precedence 4 ; ans:clause c:CORE-IN-20",
  ],
  [
    "a rule at a check of the other gate",
    ds,
    "ans:atCheck check:source ;\n    ans:anyVerdict v:ask-principal",
    "ans:atCheck check:recipient ;\n    ans:anyVerdict v:ask-principal",
  ],
  [
    "an outbound check in the inbound order",
    ds,
    "( check:integrity check:source check:authority",
    "( check:integrity check:recipient check:authority",
  ],
  [
    "a check named twice in an order",
    ds,
    "check:terms check:fitness ) ;",
    "check:terms check:terms ) ;",
  ],
  [
    "an inbound gate that allows go",
    ds,
    "ans:allowedOutcome o:admit,",
    "ans:allowedOutcome o:go, o:admit,",
  ],
  [
    "an outbound gate that drops the ask-more verdict its rule uses",
    ds,
    "ans:allowedVerdict v:pass, v:fail, v:ask-more, v:ask-principal, v:indeterminate, v:not-applicable ;\n    ans:verdictRestriction [ ans:verdict v:ask-more",
    "ans:allowedVerdict v:pass, v:fail, v:ask-principal, v:indeterminate, v:not-applicable ;\n    ans:verdictRestriction [ ans:verdict v:ask-more",
  ],
  [
    "an allowed outcome with no row of the outcome table",
    ds,
    `[ skos:prefLabel "Stop and ask for more" ; ans:outcome o:ask-more ;`,
    `[ skos:prefLabel "Stop and ask for more" ; ans:outcome o:stop ;`,
  ],
  [
    "a pass that requires the Not applicable group",
    ds,
    "v:pass ans:requiresGroup group:pass .",
    "v:pass ans:requiresGroup group:not-applicable .",
  ],
  [
    "a typo in an optional predicate of a decision rule",
    ds,
    "ans:curable true ; ans:outcome o:ask-more ; ans:precedence 2 ; ans:clause c:CORE-IN-20",
    "ans:curible true ; ans:outcome o:ask-more ; ans:precedence 2 ; ans:clause c:CORE-IN-20",
  ],
  [
    "an ordered case that names no rule",
    ds,
    "rule:precondition rule:other-item )",
    "rule:precondition rule:missing )",
  ],
  [
    "a decision rule with precedence zero",
    ds,
    "ans:outcome o:ask-more ; ans:precedence 3 ; ans:clause c:CORE-OUT-15",
    "ans:outcome o:ask-more ; ans:precedence 0 ; ans:clause c:CORE-OUT-15",
  ],
  [
    "a verdict limit at a check of the other gate",
    ds,
    "ans:verdictLimit [ ans:atCheck check:conversation",
    "ans:verdictLimit [ ans:atCheck check:evidence",
  ],
  [
    "a verdict case that gives no reason",
    ds,
    "ans:verdictReason r:missing-context ; ans:outcome o:refuse ; ans:endsRun true",
    "ans:outcome o:refuse ; ans:endsRun true",
  ],
  [
    "a partly formalised clause with no link",
    "answerable-clauses.ttl",
    'ans:formalisation ans:PartlyFormalised;\n    ans:formalisedBy gate:outbound;\n    ans:proseOnlyBecause "Which items',
    'ans:formalisation ans:PartlyFormalised;\n    ans:proseOnlyBecause "Which items',
  ],
];

describe("Answerable formal shapes", () => {
  it("accept the committed graphs", async () => {
    const { data, shapes } = loadGraph(packageText);
    const report = await new SHACLValidator(shapes).validate(data);
    expect(report.results.map((r) => `${r.focusNode?.value} ${r.path?.value}`)).toEqual([]);
  });
  for (const [name, file, before, after] of mutations)
    it(`reject ${name}`, async () => {
      expect((await validateWith(file, before, after)).conforms).toBe(false);
    });
});

describe("Answerable formal terms", () => {
  it("declare every ans: and awp: term they use", () => {
    const { data } = loadGraph(packageText);
    const terms = new Set<string>();
    for (const name of ["clauses", "decision-semantics"])
      for (const quad of parseRdfSync(packageText(`${formal}answerable-${name}.ttl`)))
        for (const term of [quad.subject, quad.predicate, quad.object])
          if (
            term.termType === "NamedNode" &&
            (term.value.startsWith(ans) || term.value.startsWith(awp))
          )
            terms.add(term.value);
    expect(terms.size).toBeGreaterThan(50);
    // Published shapes are declared in the package's own SHACL files.
    for (const name of ["answerable", "answerable-profiles"])
      data.addQuads([...parseRdfSync(packageText(`vocab/${name}.shacl.ttl`))]);
    const undeclared = [...terms].filter((iri) => !data.getQuads(iri, type, null, null).length);
    expect(undeclared).toEqual([]);
  });
  it("mark each term they declare as an unstable draft with a label and a comment", () => {
    const { data } = loadGraph(packageText);
    const status = "http://www.w3.org/2003/06/sw-vocab-status/ns#term_status";
    const declared = data
      .getSubjects(status, null, null)
      .map((term) => term.value)
      .filter((iri) => iri.startsWith(ans));
    expect(declared.length).toBeGreaterThan(50);
    for (const iri of declared) {
      expect(data.getObjects(iri, status, null).map((t) => t.value)).toEqual(["unstable"]);
      expect(data.getObjects(iri, "http://www.w3.org/2000/01/rdf-schema#label", null)).toHaveLength(
        1,
      );
      expect(
        data.getObjects(iri, "http://www.w3.org/2000/01/rdf-schema#comment", null),
      ).toHaveLength(1);
    }
  });
});
