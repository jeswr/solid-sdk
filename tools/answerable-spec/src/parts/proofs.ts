// AUTHORED-BY Claude Opus 5.6
import type { Finding, Part } from "../model.ts";
import { ANS, AWP, FORMAL, NS, RDF } from "../names.ts";
import { proofResults } from "../proofs/results.ts";
import { theoremsIn } from "../proofs/theorems.ts";

const LEAN = `${FORMAL}/lean`;
const FILE = `${LEAN}/Answerable/Results.lean`;

/** `config/public-read/0.1` is `Generated.publicRead_0_1` in Lean. */
const leanName = (configuration: string) => {
  const [name = "", version = ""] = configuration.slice(`${NS}config/`.length).split("/");
  const camel = name.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase());
  return `Generated.${camel}_${version.replaceAll(".", "_")}`;
};

/**
 * What `results.ttl` says was proved, held to the Lean files. The generated file makes the build of
 * the proofs fail when a theorem is not one, when it has other hypotheses than the result says, or when
 * a configuration does not keep a rule that a result applied to it uses.
 */
const part: Part = {
  name: "proofs",
  run({ data, list, read }) {
    const results = proofResults(data);
    const findings: Finding[] = [];
    const byAddress = new Map(results.map((result) => [result.value, result]));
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
      if (result.theorem !== undefined && result.status === "proved")
        checks.add(
          `theorem_premises ${result.theorem} [${result.premises.join(", ")}]` +
            ` rules [${result.rules.join(", ")}] others ${result.furtherConditions.length}`,
        );
      if (result.applies === undefined) continue;
      const general = byAddress.get(result.applies);
      if (general?.theorem === undefined || general.configuration !== undefined)
        findings.push({ where: result.value, what: `${result.applies} is no general result` });
      else if (general.status !== result.status || general.address !== result.address)
        findings.push({
          where: result.value,
          what: `is ${result.status} for ${result.address}, and ${result.applies} is ${general.status} for ${general.address}`,
        });
      else if (general.statement !== result.statement)
        findings.push({
          where: result.value,
          what: `${result.applies} is about another statement`,
        });
      else if (result.configuration !== undefined)
        for (const rule of general.rules)
          checks.add(
            `example : (Configurations.rulesOf ${leanName(result.configuration)}).${rule} = true := rfl`,
          );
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
            "open Answerable",
            "",
            ...[...checks].sort(),
            "",
          ].join("\n"),
        },
      ],
      notes: [
        `${results.length} results: ${count("proved")} proved, ${count("refuted")} refuted, ${count("not-modelled")} not modelled, ${count("not-applicable")} not applicable`,
      ],
    };
  },
};
export default part;
