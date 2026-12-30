// AUTHORED-BY Claude Opus 5.6
import type { Finding, Part } from "../model.ts";
import { ANS, AWP, FORMAL, NS, RDF } from "../names.ts";
import { proofResults } from "../proofs/results.ts";
import { theoremsIn } from "../proofs/theorems.ts";

const LEAN = `${FORMAL}/lean`;
const FILE = `${LEAN}/Answerable/Results.lean`;

/**
 * What `results.ttl` says was proved, held to the Lean files. The generated file makes the build of
 * the proofs fail when a theorem is not one, or has other hypotheses than the result says.
 */
const part: Part = {
  name: "proofs",
  run({ data, list, read }) {
    const results = proofResults(data);
    const findings: Finding[] = [];
    const home = new Map<string, string>();
    for (const file of list(`${LEAN}/Answerable/*.lean`))
      if (file !== FILE)
        for (const name of theoremsIn(read(file)))
          home.set(name, file.slice(LEAN.length + 1, -".lean".length).replaceAll("/", "."));

    const imports = new Set(["Answerable.ResultCheck"]);
    const checks = new Set<string>();
    for (const result of results) {
      for (const theorem of [result.theorem, result.satisfiedBy]) {
        if (theorem === undefined) continue;
        const module = home.get(theorem);
        if (module === undefined)
          findings.push({ where: result.value, what: `there is no theorem ${theorem}` });
        else imports.add(module);
        checks.add(`is_theorem ${theorem}`);
      }
      // A result for one configuration bundles its hypotheses, so only the general ones compare.
      if (result.configuration === undefined && result.status === "proved")
        checks.add(`theorem_assumes ${result.theorem} [${result.assumptions.join(", ")}]`);
    }

    const instances = (type: string) =>
      data.getSubjects(`${RDF}type`, type, null).map((term) => term.value);
    const configurations = instances(`${AWP}Configuration`);
    if (configurations.length === 0) findings.push({ where: LEAN, what: "no configuration found" });
    const folder = `${NS}guarantee/`.length;
    for (const term of [...instances(`${ANS}Guarantee`), ...instances(`${ANS}GuaranteePart`)]) {
      const guarantee = term.slice(folder);
      const about = results.filter(({ address }) => `${address}/`.startsWith(`${guarantee}/`));
      for (const configuration of [undefined, ...configurations])
        if (!about.some((result) => result.configuration === configuration))
          findings.push({
            where: guarantee,
            what: `has no proof result for ${configuration ?? "the architecture"}`,
          });
    }

    const count = (status: string) => results.filter((result) => result.status === status).length;
    return {
      findings,
      files: [
        {
          file: FILE,
          text: [
            "-- Generated from docs/specs/agent/formal/lean/results.ttl by tools/answerable-spec. Do not edit.",
            ...[...imports].sort().map((module) => `import ${module}`),
            "",
            ...[...checks].sort(),
            "",
          ].join("\n"),
        },
      ],
      notes: [
        `${results.length} results: ${count("proved")} proved, ${count("refuted")} refuted, ${count("not-modelled")} not modelled`,
      ],
    };
  },
};
export default part;
