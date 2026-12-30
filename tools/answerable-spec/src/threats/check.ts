// AUTHORED-BY Claude Opus 5.6
import { execFileSync } from "node:child_process";
import { byNumber, printedClauses } from "../ids.ts";
import type { Context, Finding } from "../model.ts";
import { AWP, NS, RDF } from "../names.ts";
import type { Profile, ThreatGraph } from "./model.ts";

const TRACES = "packages/agent-reference/traces";

/** The recorded runs, from git: CI does not check out the traces, which are more than 1 GB. */
function recordedRuns(): Set<string> {
  const files = execFileSync(
    "git",
    ["ls-files", "--full-name", "--cached", "--others", `:/${TRACES}`],
    { cwd: import.meta.dirname, encoding: "utf8" },
  );
  return new Set(files.split("\n"));
}

/** The addresses of the threats, assumptions, clauses and profiles that a text names. */
export function named(text: string, known: Known): string[] {
  const found = new Set<string>();
  const id = "(?:CORE-[A-Z]+|[A-Z]{1,3})-\\d+[a-z]?";
  for (const [, first = "", last] of text.matchAll(new RegExp(`\\b(${id})(?: to (${id}))?`, "g"))) {
    const folder = known.ids.find(({ ids }) => ids.includes(first));
    if (!folder) throw new Error(`${first} is not an identifier of the threat model or a clause`);
    const family = folder.ids.filter((other) => prefix(other) === prefix(first)).sort(byNumber);
    const [from, to] = [family.indexOf(first), family.indexOf(last ?? first)];
    for (const one of family.slice(from, to + 1)) found.add(NS + folder.name + one);
  }
  for (const [, name = ""] of text.matchAll(/`([a-z-]+)`/g)) {
    const profile = known.profiles.find(({ label }) => label === name);
    if (profile) found.add(profile.value);
  }
  return [...found];
}
interface Known {
  ids: { name: string; ids: string[] }[];
  profiles: Profile[];
}
const prefix = (id: string) => id.replace(/-\d+[a-z]?$/, "");

const differs = (a: Iterable<string>, b: Iterable<string>) =>
  [...new Set(a)].sort().join() !== [...new Set(b)].sort().join();

/** What the shapes cannot check: the texts, the configurations and the recorded runs. */
export function checkThreats(graph: ThreatGraph, context: Context) {
  const findings: Finding[] = [];
  const { threats, layerChoices, configurations } = graph;
  const known: Known = {
    ids: [
      { name: "threat/", ids: threats.map(({ id }) => id) },
      { name: "assumption/", ids: graph.assumptions.map(({ id }) => id) },
      { name: "clause/", ids: [...printedClauses(context)] },
    ],
    profiles: graph.profiles,
  };
  const links = (where: string, text: string, linked: string[]) => {
    const wanted = named(text, known);
    if (differs(wanted, linked))
      findings.push({ where, what: `names ${wanted.join(", ")} and links ${linked.join(", ")}` });
  };
  for (const { value, remains, remainsSee } of [
    ...threats,
    ...configurations.flatMap(({ answers }) => answers),
  ])
    links(value, remains, remainsSee);
  for (const { value, lookFirst, lookFirstAt } of graph.deployments)
    links(value, lookFirst.replace(/\(section .*?\)|TH-\d+/g, ""), lookFirstAt);

  const recorded = recordedRuns();
  const layers = new Set(layerChoices.map(({ value }) => value));
  const varying = threats.filter(({ variesWith }) => variesWith.some((one) => layers.has(one)));
  for (const { iri, configuration, answers, trust } of configurations) {
    const answered = answers.map(({ threat }) => threat.value);
    for (const { id, value } of varying)
      if (answered.filter((one) => one === value).length !== 1)
        findings.push({ where: iri, what: `needs one answer to ${id}, which varies with a layer` });
    for (const { threat } of answers)
      if (!varying.some(({ value }) => value === threat.value))
        findings.push({ where: iri, what: `answers ${threat.id}, which varies with no layer` });
    const selected = graph
      .selected(configuration)
      .filter((version) => !version.startsWith(`${NS}profile/settlement/`));
    if (
      differs(
        selected,
        trust.map(({ version }) => version.value),
      )
    )
      findings.push({ where: iri, what: "says what is trusted for other profiles than selected" });
    for (const { value, runs } of answers)
      for (const { trace } of runs)
        if (!recorded.has(`${TRACES}/${trace}--baseline.json`))
          findings.push({ where: value, what: `cites the run ${trace}, which is not recorded` });
  }

  const modelled = new Set(configurations.map(({ configuration }) => configuration));
  const without = context.data
    .getSubjects(`${RDF}type`, `${AWP}Configuration`, null)
    .map(({ value }) => value)
    .filter((iri) => iri.startsWith(NS) && !modelled.has(iri));
  const notes = [
    `${threats.length} threats, ${varying.length} of them vary with a layer`,
    ...configurations.map(({ iri, answers }) => `${iri} answers ${answers.length}`),
    ...without.sort().map((iri) => `${iri} has no threat model`),
  ];
  return { findings, notes };
}
