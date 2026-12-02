// AUTHORED-BY Claude Fable 5.2 (Brief 60-46)
import { parseRdfSync } from "@jeswr/fetch-rdf";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { spawnSync } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { existsSync, readdirSync, readFileSync } from "fs";
import SHACLValidator from "rdf-validate-shacl";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";
import { digestBytes } from "../src/core/canonical.js";
import { MESSAGE_KINDS, REASON_CODES } from "../src/core/types.js";
import { CONFIGURATIONS } from "../src/profile/configurations.js";
import { BASELINE } from "../src/suites/baseline.js";
import { PUBLIC_READ } from "../src/suites/public-read.js";

const AWP = "https://w3id.org/jeswr/awp#";
const NS = "https://answerableagents.org/ns/";
const ANS = "https://answerableagents.org/ns#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const SKOS = "http://www.w3.org/2004/02/skos/core#";
const PROF = "http://www.w3.org/ns/dx/prof/";
const DCT = "http://purl.org/dc/terms/";
const OWL = "http://www.w3.org/2002/07/owl#";
const SH = "http://www.w3.org/ns/shacl#";
const REGISTRY = `${NS}reason-codes`;

const vocab = (file: string) => readFileSync(new URL(`../vocab/${file}`, import.meta.url), "utf8");
const spec = (file: string) =>
  readFileSync(new URL(`../../../docs/specs/agent/${file}`, import.meta.url), "utf8");
const prefixes = `@prefix awp: <${AWP}> . @prefix ans: <${ANS}> . @prefix dcterms: <${DCT}> .
@prefix prof: <${PROF}> . @prefix rdfs: <${RDFS}> . @prefix owl: <${OWL}> .\n`;

const ontology = parseRdfSync(vocab("answerable.ttl"));
const registries = parseRdfSync(vocab("answerable-registries.ttl"));
const profilesTtl = vocab("answerable-profiles.ttl");
const profiles = parseRdfSync(profilesTtl);
const shapes = parseRdfSync(vocab("answerable-profiles.shacl.ttl"));

const objects = (store: typeof registries, subject: string, predicate: string) =>
  store.getObjects(subject, predicate, null).map((node) => node.value);
/** Every concept reachable from `start` by skos:broader, nearest first. */
function broaderChain(start: string): string[] {
  const seen: string[] = [];
  let frontier = [start];
  while (frontier.length) {
    const next: string[] = [];
    for (const node of frontier)
      for (const broader of objects(registries, node, `${SKOS}broader`))
        if (!seen.includes(broader)) {
          seen.push(broader);
          next.push(broader);
        }
    frontier = next;
  }
  return seen;
}
const validate = async (turtle: string) =>
  new SHACLValidator(shapes).validate(parseRdfSync(turtle));

/** The reason-code table of Answerable Core section 9: group name to codes. */
function registryTable(): Map<string, string[]> {
  const core = spec("01-core.md");
  const section = core.slice(core.indexOf("## 9. Reason codes"), core.indexOf("## 10."));
  const groups = new Map<string, string[]>();
  for (const line of section.split("\n")) {
    const row = line.match(/^\| ([A-Z][^|]+) \| (`.*) \|$/);
    if (row?.[1] && row[2])
      groups.set(
        row[1].trim(),
        [...row[2].matchAll(/`([^`]+)`/g)].map((match) => match[1] as string),
      );
  }
  return groups;
}

/** The rows of every profile table in the layer documents, with the IRI each row states. */
function profileRows(): { file: string; id: string; name: string; status: string; iri: string }[] {
  const rows = [];
  for (const file of readdirSync(new URL("../../../docs/specs/agent/", import.meta.url)).sort()) {
    if (!/^1\d[a-z]?-.*\.md$/.test(file)) continue;
    let header: string[] | undefined;
    for (const line of spec(file).split("\n")) {
      if (!line.startsWith("|")) {
        header = undefined;
        continue;
      }
      const cells = line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());
      if (!header) {
        header = cells;
        continue;
      }
      if (header[0] !== "Profile" || header[2] !== "Status" || /^-+$/.test(cells[0] ?? ""))
        continue;
      const iri = header.indexOf("IRI");
      rows.push({
        file,
        id: (cells[0] ?? "").replaceAll("`", ""),
        name: cells[1] ?? "",
        status: (cells[2] ?? "").toLowerCase(),
        iri: (cells[iri] ?? "").replaceAll("`", ""),
      });
    }
  }
  return rows;
}

describe("the control vocabularies as SKOS concept schemes", () => {
  it("adds to the published terms and never retypes or relabels them", () => {
    expect(registries.size).toBeGreaterThan(500);
    // The overlay states SKOS, a source and a version only: no rdfs:label, no class but SKOS.
    for (const quad of registries.match(null, null, null)) {
      expect(quad.predicate.value, quad.subject.value).toMatch(
        /^http:\/\/www\.w3\.org\/2004\/02\/skos\/core#|^http:\/\/purl\.org\/dc\/terms\/(source|hasVersion)$|^http:\/\/www\.w3\.org\/2002\/07\/owl#versionInfo$|^http:\/\/www\.w3\.org\/1999\/02\/22-rdf-syntax-ns#type$/,
      );
      if (quad.predicate.value === `${RDF}type`)
        expect([`${SKOS}Concept`, `${SKOS}ConceptScheme`, `${SKOS}Collection`]).toContain(
          quad.object.value,
        );
      // A version is stated about a scheme and about nothing else.
      if (/versionInfo$|hasVersion$/.test(quad.predicate.value))
        expect(
          registries.countQuads(quad.subject, `${RDF}type`, `${SKOS}ConceptScheme`, null),
          quad.subject.value,
        ).toBe(1);
    }
    // Everything that takes part in a scheme is typed as a concept, whatever else types it.
    for (const predicate of ["inScheme", "topConceptOf", "broader", "notation", "prefLabel"])
      for (const node of registries.getSubjects(SKOS + predicate, null, null))
        expect(
          registries.countQuads(node, `${RDF}type`, `${SKOS}Concept`, null) +
            registries.countQuads(node, `${RDF}type`, `${SKOS}ConceptScheme`, null) +
            (predicate === "prefLabel"
              ? registries.countQuads(node, `${RDF}type`, `${SKOS}Collection`, null)
              : 0),
          `${predicate} ${node.value}`,
        ).toBe(1);
    for (const node of registries.getObjects(null, `${SKOS}broader`, null))
      expect(registries.countQuads(node, `${RDF}type`, `${SKOS}Concept`, null), node.value).toBe(1);
    // Every concept under the old namespace is a term the engine's ontology already defines.
    for (const concept of registries.getSubjects(`${RDF}type`, `${SKOS}Concept`, null)) {
      if (!concept.value.startsWith(AWP) || concept.value.startsWith(`${AWP}purpose/`)) continue;
      expect(ontology.countQuads(concept, `${RDF}type`, null, null), concept.value).toBe(1);
    }
  });

  it("gives every concept one label, one definition and a scheme, and every scheme its top concepts", () => {
    for (const concept of registries.getSubjects(`${RDF}type`, `${SKOS}Concept`, null)) {
      expect(objects(registries, concept.value, `${SKOS}prefLabel`), concept.value).toHaveLength(1);
      expect(objects(registries, concept.value, `${SKOS}definition`), concept.value).toHaveLength(
        1,
      );
      const schemes = objects(registries, concept.value, `${SKOS}inScheme`);
      expect(schemes.length, concept.value).toBeGreaterThan(0);
      for (const scheme of schemes)
        expect(registries.countQuads(scheme, `${RDF}type`, `${SKOS}ConceptScheme`, null)).toBe(1);
      for (const broader of objects(registries, concept.value, `${SKOS}broader`))
        expect(registries.countQuads(broader, `${RDF}type`, `${SKOS}Concept`, null), broader).toBe(
          1,
        );
      expect(broaderChain(concept.value), concept.value).not.toContain(concept.value);
      // A top concept of a scheme has no broader concept in that scheme.
      for (const scheme of objects(registries, concept.value, `${SKOS}topConceptOf`)) {
        expect(schemes, concept.value).toContain(scheme);
        for (const broader of objects(registries, concept.value, `${SKOS}broader`))
          expect(objects(registries, broader, `${SKOS}inScheme`), concept.value).not.toContain(
            scheme,
          );
      }
    }
    expect(objects(registries, `${AWP}purpose/credit-assessment`, `${SKOS}topConceptOf`)).toEqual(
      [],
    );
    for (const scheme of registries.getSubjects(`${RDF}type`, `${SKOS}ConceptScheme`, null)) {
      expect(objects(registries, scheme.value, `${SKOS}prefLabel`), scheme.value).toHaveLength(1);
      expect(
        registries.countQuads(null, `${SKOS}topConceptOf`, scheme, null),
        scheme.value,
      ).toBeGreaterThan(0);
      // Each scheme has a version, and the version is described where configurations fix it.
      const versions = objects(registries, scheme.value, `${DCT}hasVersion`);
      expect(versions, scheme.value).toEqual([
        `${scheme.value.replace(NS, `${NS}vocab/`)}/${objects(registries, scheme.value, `${OWL}versionInfo`)[0]}`,
      ]);
      expect(objects(profiles, versions[0] as string, `${DCT}isVersionOf`)).toEqual([scheme.value]);
    }
  });

  it("makes every reason code of Answerable Core section 9 a concept with a broader group", () => {
    const table = registryTable();
    expect(table.size).toBe(12);
    const groups = new Map<string, string>();
    for (const group of registries.getSubjects(`${SKOS}topConceptOf`, REGISTRY, null))
      groups.set(objects(registries, group.value, `${SKOS}prefLabel`)[0] as string, group.value);
    expect([...groups.keys()].sort()).toEqual([...table.keys()].sort());

    const expected = new Map<string, string[]>();
    for (const [group, codes] of table)
      for (const code of codes)
        expected.set(code, [...(expected.get(code) ?? []), groups.get(group) as string]);
    const members = registries
      .getSubjects(`${SKOS}inScheme`, REGISTRY, null)
      .map((node) => node.value)
      .filter((iri) => !iri.startsWith(REGISTRY));
    expect(members.map((iri) => objects(registries, iri, `${SKOS}notation`)[0]).sort()).toEqual(
      [...expected.keys()].sort(),
    );
    for (const iri of members) {
      const code = objects(registries, iri, `${SKOS}notation`)[0] as string;
      // The existing IRI and its existing typing are kept.
      expect([`${AWP}reason/${code}`, `${AWP}result/${code}`]).toContain(iri);
      expect(
        ontology.countQuads(iri, `${RDF}type`, `${AWP}ReasonCode`, null) +
          ontology.countQuads(iri, `${RDF}type`, `${AWP}CheckResultCode`, null),
        iri,
      ).toBe(1);
      expect(objects(registries, iri, `${SKOS}broader`).sort(), code).toEqual(
        (expected.get(code) as string[]).sort(),
      );
      expect(objects(registries, iri, `${SKOS}prefLabel`)[0]).toBe(
        objects(ontology, iri, `${RDFS}label`)[0],
      );
    }
  });

  it("places every reason code the engine can emit under a registry group, and no added code under a passing one", () => {
    const passing = [`${REGISTRY}/pass`, `${REGISTRY}/not-applicable`];
    for (const code of REASON_CODES) {
      const iri = `${AWP}reason/${code}`;
      const chain = broaderChain(iri);
      const group = chain.filter(
        (node) => registries.countQuads(node, `${SKOS}topConceptOf`, REGISTRY, null) > 0,
      );
      expect(group.length, code).toBeGreaterThan(0);
      for (const node of group) expect(passing, code).not.toContain(node);
      if (!objects(registries, iri, `${SKOS}inScheme`).includes(REGISTRY)) {
        // An added code: its nearest broader concept is a registry concept (CORE-X-2).
        expect(objects(registries, iri, `${SKOS}inScheme`)).toEqual([`${REGISTRY}/reference`]);
        expect(objects(registries, chain[0] as string, `${SKOS}inScheme`)).toContain(REGISTRY);
      }
    }
  });

  it("gives every added reason code a code the pinned context can carry (CORE-X-2a)", () => {
    const context = vocab("context/v1.jsonld");
    const listed = (iri: string) => context.includes(`"${iri}"`);
    const passing = [`${REGISTRY}/pass`, `${REGISTRY}/not-applicable`];
    const refusing = (iri: string) =>
      objects(registries, iri, `${SKOS}inScheme`).includes(REGISTRY) &&
      !iri.startsWith(REGISTRY) &&
      !objects(registries, iri, `${SKOS}broader`).some((group) => passing.includes(group));
    // Every registry code that can go in a reply is in context version 1.
    for (const code of registries.getSubjects(`${SKOS}inScheme`, REGISTRY, null))
      if (refusing(code.value)) expect(listed(code.value), code.value).toBe(true);
    const unlisted: string[] = [];
    for (const code of registries.getSubjects(`${SKOS}inScheme`, `${REGISTRY}/reference`, null)) {
      if (listed(code.value)) continue;
      unlisted.push(objects(registries, code.value, `${SKOS}notation`)[0] as string);
      // A code the context does not list has a registry code, not only a group, to fall back to.
      expect(
        broaderChain(code.value).filter((node) => refusing(node) && listed(node)).length,
        code.value,
      ).toBeGreaterThan(0);
    }
    expect(unlisted.sort()).toEqual(["amount-differs", "payee-differs", "receipt-mismatch"]);
    const core = spec("01-core.md");
    const clause = core.slice(core.indexOf("**CORE-X-2a.**"), core.indexOf("**CORE-X-3.**"));
    for (const code of unlisted) expect(clause, code).toContain(`\`${code}\``);
  });

  it("keeps the other closed lists in step with the engine and the documents", () => {
    const notations = (scheme: string) =>
      registries
        .getSubjects(`${SKOS}inScheme`, scheme, null)
        .filter((node) => node.value.startsWith(AWP))
        .map((node) => objects(registries, node.value, `${SKOS}notation`)[0])
        .sort();
    expect(notations(`${NS}message-kinds`)).toEqual([...MESSAGE_KINDS].sort());
    for (const [scheme, type] of [
      ["verdicts", "Verdict"],
      ["outcomes", "GateOutcome"],
      ["checks", "CheckName"],
      ["assurances", "Assurance"],
    ])
      expect(
        registries
          .getSubjects(`${SKOS}inScheme`, `${NS}${scheme}`, null)
          .filter((node) => node.value.startsWith(AWP))
          .map((node) => node.value)
          .sort(),
        scheme,
      ).toEqual(
        ontology
          .getSubjects(`${RDF}type`, `${AWP}${type}`, null)
          .map((node) => node.value)
          .sort(),
      );
    // Every verdict is narrower than exactly one result of Answerable Core.
    for (const verdict of ontology.getSubjects(`${RDF}type`, `${AWP}Verdict`, null)) {
      const broader = objects(registries, verdict.value, `${SKOS}broader`);
      expect(broader, verdict.value).toHaveLength(1);
      expect(objects(registries, broader[0] as string, `${SKOS}inScheme`)).toEqual([
        `${NS}results`,
      ]);
    }
    expect(objects(registries, `${AWP}verdict/indeterminate`, `${SKOS}broader`)).toEqual([
      `${NS}result/not-decided`,
    ]);
    // The methods of 16b and the actions of 17 are each a concept, by the string on the wire.
    const reliance = spec("16b-reliance.md");
    const methods = reliance
      .slice(reliance.indexOf("from this list:"), reliance.indexOf("A domain profile gives"))
      .matchAll(/`([a-z-]+)`/g);
    expect(
      registries
        .getSubjects(`${SKOS}inScheme`, `${NS}methods`, null)
        .map((node) => objects(registries, node.value, `${SKOS}notation`)[0])
        .sort(),
    ).toEqual([...methods].map((match) => match[1]).sort());
    const usage = spec("17-usage-control.md");
    const actions = (usage.match(/^\| Actions \| (.*) \|$/m)?.[1] ?? "").matchAll(/`([a-z]+)`/g);
    for (const action of actions)
      expect(
        registries.countQuads(`${NS}use/${action[1]}`, `${SKOS}inScheme`, `${NS}uses`, null),
        action[1],
      ).toBe(1);
    // Prohibitions follow the ODRL hierarchy: sharing is under use, so a prohibition of use
    // reaches it. Permissions do not: sharing is in the collection of actions that need a
    // permission of their own, and nothing broader than it is (UC-10).
    expect(broaderChain(`${NS}use/share`)).toEqual([`${NS}use/use`]);
    expect(objects(registries, `${NS}use/share`, `${SKOS}topConceptOf`)).toEqual([]);
    expect(objects(registries, `${NS}use/use`, `${SKOS}exactMatch`)).toEqual([
      "http://www.w3.org/ns/odrl/2/use",
    ]);
    expect(objects(registries, `${NS}use/share`, `${SKOS}closeMatch`)).toEqual([
      "http://www.w3.org/ns/odrl/2/distribute",
    ]);
    const explicit = objects(registries, `${NS}uses/explicit`, `${SKOS}member`);
    expect(explicit).toEqual([`${NS}use/share`]);
    for (const action of explicit) {
      expect(objects(registries, action, `${SKOS}inScheme`)).toEqual([`${NS}uses`]);
      for (const broader of broaderChain(action)) expect(explicit, broader).not.toContain(broader);
    }
    // Every action that is not a duty is reached by a prohibition of use.
    for (const use of registries.getSubjects(`${SKOS}inScheme`, `${NS}uses`, null))
      if (
        !["use", "delete", "inform"].includes(
          objects(registries, use.value, `${SKOS}notation`)[0] as string,
        )
      )
        expect(broaderChain(use.value), use.value).toContain(`${NS}use/use`);
    // A purpose with two parents keeps both, so a prohibition on either branch is found (UC-11).
    expect(objects(registries, `${AWP}purpose/credit-assessment`, `${SKOS}broader`).sort()).toEqual(
      [`${AWP}purpose/mortgage-application`, `${NS}purpose/credit-checking`].sort(),
    );
    // Credit checking is in the finance extension of DPV, not in its core.
    expect(objects(registries, `${NS}purpose/credit-checking`, `${SKOS}exactMatch`)).toEqual([
      "https://w3id.org/dpv/sector/finance#CreditChecking",
    ]);
    expect(registries.countQuads(null, null, "https://w3id.org/dpv#CreditChecking", null)).toBe(0);
    for (const file of ["17-usage-control.md", "30-profile-mortgage.md"])
      expect(spec(file), file).not.toMatch(/dpv:CreditChecking|dpv#CreditChecking/);
    // A purpose a domain profile adds is narrower than a common purpose.
    for (const purpose of registries.getSubjects(`${SKOS}inScheme`, `${NS}purposes/mortgage`, null))
      expect(
        broaderChain(purpose.value).some((node) =>
          objects(registries, node, `${SKOS}inScheme`).includes(`${NS}purposes`),
        ),
        purpose.value,
      ).toBe(true);
  });
});

describe("profiles and configurations in RDF", () => {
  it("defines every new term with a label and a definition", () => {
    for (const term of profiles.getSubjects(`${RDF}type`, null, null)) {
      if (!term.value.startsWith(ANS)) continue;
      expect(objects(profiles, term.value, `${RDFS}label`), term.value).toHaveLength(1);
      expect(objects(profiles, term.value, `${RDFS}comment`), term.value).toHaveLength(1);
      if (profiles.countQuads(term, `${RDF}type`, `${RDF}Property`, null))
        for (const field of ["domain", "range"])
          expect(objects(profiles, term.value, RDFS + field), term.value).toHaveLength(1);
    }
    const defined = (iri: string) =>
      !iri.startsWith(ANS) || profiles.countQuads(iri, `${RDF}type`, null, null) > 0;
    for (const quad of [...profiles.match(null, null, null), ...shapes.match(null, null, null)]) {
      expect(defined(quad.predicate.value), quad.predicate.value).toBe(true);
      if (quad.predicate.value === `${RDF}type` || quad.predicate.value === `${SH}path`)
        expect(
          defined(quad.object.value) || shapes.countQuads(quad.subject, null, null, null) > 0,
          quad.object.value,
        ).toBe(true);
    }
  });

  it("validates against the shapes", async () => {
    const report = await validate(profilesTtl);
    expect(
      report.results.map((result) => `${result.focusNode?.value} ${result.path?.value}`),
    ).toEqual([]);
    expect(report.conforms).toBe(true);
    expect(profiles.countQuads(null, `${RDF}type`, `${AWP}Configuration`, null)).toBe(3);
  });

  it("gives every profile row in the layer documents an IRI that the Turtle describes", () => {
    const rows = profileRows();
    expect(rows.length).toBe(52);
    const described = profiles
      .getSubjects(`${RDF}type`, `${ANS}LayerProfile`, null)
      .map((node) => node.value);
    expect(rows.map((row) => row.iri).sort()).toEqual(described.sort());
    for (const row of rows) {
      expect(row.iri, `${row.file} ${row.id}`).toMatch(
        new RegExp(`^${NS.replaceAll(".", "\\.")}profile/[a-z-]+/${row.id}$`),
      );
      expect(profiles.countQuads(row.iri, `${RDF}type`, `${PROF}Profile`, null), row.iri).toBe(1);
      expect(objects(profiles, row.iri, `${DCT}identifier`)).toEqual([row.id]);
      expect(objects(profiles, row.iri, `${RDFS}label`)).toEqual([row.name]);
      expect(objects(profiles, row.iri, `${ANS}status`)).toEqual([
        `${NS}profile-status/${row.status}`,
      ]);
      const layer = objects(profiles, row.iri, `${ANS}layer`)[0] as string;
      expect(row.iri.startsWith(`${layer.replace("/layer/", "/profile/")}/`), row.iri).toBe(true);
      // Each row has one version, with the IRI CORE-L-15 gives it.
      const versions = objects(profiles, row.iri, `${DCT}hasVersion`);
      expect(versions).toEqual([`${row.iri}/0.1`]);
      expect(objects(profiles, versions[0] as string, `${DCT}isVersionOf`)).toEqual([row.iri]);
      expect(objects(profiles, versions[0] as string, `${OWL}versionInfo`)).toEqual(["0.1"]);
      // The resource with the specification role points into the document the row is in.
      const artifacts = objects(profiles, row.iri, `${PROF}hasResource`)
        .filter((resource) =>
          objects(profiles, resource, `${PROF}hasRole`).includes(`${PROF}role/specification`),
        )
        .flatMap((resource) => objects(profiles, resource, `${PROF}hasArtifact`));
      expect(artifacts).toEqual([
        `https://github.com/jeswr/solid-sdk/blob/main/docs/specs/agent/${row.file}#${row.id}`,
      ]);
      expect(spec(row.file), row.iri).toMatch(new RegExp(`^#{3,4} \`${row.id}\`$`, "m"));
    }
  });

  it("names the eleven layers of Answerable Core, with settlement under commitments", () => {
    const core = spec("01-core.md");
    const table = core.slice(core.indexOf("### 8.1"), core.indexOf("### 8.2"));
    const rows = [...table.matchAll(/^\| ([A-Z][^|]+) \| `([a-z-]+)` \| [^|]+\? \|$/gm)];
    const labels = rows.map((row) => (row[1] as string).trim());
    for (const row of rows)
      expect(objects(profiles, `${NS}layer/${row[2]}`, `${SKOS}prefLabel`)).toEqual([
        (row[1] as string).trim(),
      ]);
    expect(labels).toHaveLength(11);
    const top = profiles.getSubjects(`${SKOS}topConceptOf`, `${NS}layers`, null);
    expect(top.map((node) => objects(profiles, node.value, `${SKOS}prefLabel`)[0]).sort()).toEqual(
      labels.sort(),
    );
    expect(objects(profiles, `${NS}layer/settlement`, `${SKOS}broader`)).toEqual([
      `${NS}layer/commitments`,
    ]);
    // The layer identifiers are the ones traces use.
    expect(
      profiles
        .getSubjects(`${RDF}type`, `${ANS}Layer`, null)
        .map((node) => objects(profiles, node.value, `${SKOS}notation`)[0])
        .sort(),
    ).toEqual(Object.keys(BASELINE.layers).sort());
  });

  it("describes the configurations the reference implementation runs, layer for layer", () => {
    for (const [iri, engine] of [
      [`${NS}config/baseline/0.1`, BASELINE],
      [`${NS}config/public-read/0.1`, PUBLIC_READ],
    ] as const) {
      expect(objects(profiles, iri, `${DCT}identifier`)).toEqual([`${engine.id}/0.1`]);
      expect(objects(profiles, iri, `${ANS}selects`).sort()).toEqual(
        Object.entries(engine.layers)
          .map(([layer, profile]) => `${NS}profile/${layer}/${profile}/0.1`)
          .sort(),
      );
      expect(objects(profiles, iri, `${ANS}carriedAs`)).toEqual([engine.pilotConfiguration]);
    }
    for (const carried of profiles.getObjects(null, `${ANS}carriedAs`, null))
      expect(Object.keys(CONFIGURATIONS), carried.value).toContain(carried.value);
    // The versions a configuration names are the versions the documents carry.
    for (const [id, file] of [
      ["core", "01-core.md"],
      ["decision-semantics", "06-decision-semantics.md"],
    ]) {
      const draft = spec(file as string).match(/^Draft ([0-9.]+),/m)?.[1];
      expect(objects(profiles, `${NS}config/baseline/0.1`, `${DCT}conformsTo`)).toContain(
        `${NS}spec/${id}/${draft}`,
      );
    }
    // The entry configuration is the table in the baseline document.
    const baseline = spec("20-baseline.md");
    const entry = baseline.slice(baseline.indexOf("### The entry configuration"));
    const rows = [
      ...entry
        .slice(0, entry.indexOf("\n\n", entry.indexOf("|---")))
        .matchAll(/^\| ([A-Z][a-z ]+) \| `([a-z-]+)` \|/gm),
    ];
    expect(rows).toHaveLength(11);
    const selected = objects(profiles, `${NS}config/entry-email/0.1`, `${ANS}selects`);
    for (const row of rows) {
      const layer = profiles
        .getSubjects(`${SKOS}prefLabel`, null, null)
        .find(
          (node) =>
            objects(profiles, node.value, `${SKOS}prefLabel`)[0]?.startsWith(row[1] as string) &&
            node.value.startsWith(`${NS}layer/`),
        );
      expect(selected, row[1]).toContain(
        `${layer?.value.replace("/layer/", "/profile/")}/${row[2]}/0.1`,
      );
    }
  });

  // What a configuration fixes besides its profiles (CORE-L-6, CORE-L-16).
  it("pins the versions of the profiles and vocabularies each configuration selects, and its parameters", () => {
    for (const config of profiles.getSubjects(`${RDF}type`, `${AWP}Configuration`, null)) {
      expect(config.value).toMatch(/\/0\.1$/);
      expect(
        config.value.endsWith(`/${objects(profiles, config.value, `${DCT}identifier`)[0]}`),
      ).toBe(true);
      for (const selected of objects(profiles, config.value, `${ANS}selects`)) {
        expect(profiles.countQuads(selected, `${RDF}type`, `${ANS}ProfileVersion`, null)).toBe(1);
        expect(profiles.countQuads(selected, `${RDF}type`, `${ANS}LayerProfile`, null)).toBe(0);
      }
      const vocabularies = objects(profiles, config.value, `${ANS}vocabulary`);
      expect(vocabularies).toContain("https://w3id.org/jeswr/awp/context/v1");
      for (const scheme of [
        "reason-codes",
        "reason-codes/reference",
        "uses",
        "purposes",
        "methods",
      ])
        expect(vocabularies, config.value).toContain(`${NS}vocab/${scheme}/0.1`);
      for (const vocabulary of vocabularies)
        expect(
          profiles.countQuads(vocabulary, `${RDF}type`, `${ANS}VocabularyVersion`, null),
          vocabulary,
        ).toBe(1);
      // The jws profile leaves the algorithm open, so the configuration fixes it.
      const parameters = objects(profiles, config.value, `${ANS}parameter`);
      expect(
        parameters.map((parameter) => [
          objects(profiles, parameter, "https://schema.org/propertyID")[0],
          objects(profiles, parameter, "https://schema.org/value")[0],
        ]),
      ).toEqual([[`${NS}parameter/signature-algorithm`, "EdDSA"]]);
      const carried = objects(profiles, config.value, `${ANS}carriedAs`)[0] as string;
      const integrity = CONFIGURATIONS[carried]?.integrity;
      expect(integrity?.status === "selected" && integrity.alg).toBe("EdDSA");
    }
  });

  const Required = [
    "reason-codes",
    "results",
    "outcomes",
    "message-kinds",
    "assurances",
    "methods",
    "uses",
    "purposes",
  ];
  const pins = (lists: readonly string[]) =>
    `; ans:vocabulary <https://w3id.org/jeswr/awp/context/v1>${lists.map((list) => `, <${NS}vocab/${list}/0.1>`).join("")}`;
  const Alg = `<${NS}parameter/signature-algorithm>`;
  const Test = "https://example.org/config/test/0.1";
  const algorithm = (name: string, value: string) =>
    `<${Test}/${name}> a <https://schema.org/PropertyValue> ;
      <https://schema.org/propertyID> ${Alg} ; <https://schema.org/value> "${value}" .`;
  const Fixed = `${pins(Required)} ; ans:parameter <${Test}/alg>`;
  /** A configuration that fixes every required vocabulary and the signature algorithm. */
  const configuration = (body: string, iri = Test, fixed = Fixed) =>
    `${profilesTtl}\n${prefixes}<${iri}> a awp:Configuration ;
      rdfs:label "Test" ; dcterms:identifier "test/0.1" ; owl:versionInfo "0.1" ;
      dcterms:conformsTo <${NS}spec/core/0.7> ${fixed} ${body} .
      ${fixed.includes(`<${Test}/alg>`) ? algorithm("alg", "EdDSA") : ""}`;
  const ten = [
    "meaning/fixed-vocabulary",
    "authority/mandate-signed",
    "authenticity/jws",
    "trust/register-chain",
    "reliance/precedence-rules",
    "usage-control/odrl-rules",
    "commitments/signed-offer-acceptance",
    "accountability/local-ledger",
    "transport/direct-http",
    "data-access/by-value",
  ]
    .map((profile) => `<${NS}profile/${profile}/0.1>`)
    .join(", ");

  it("accepts exactly one profile for each layer", async () => {
    const report = await validate(
      configuration(`; ans:selects ${ten}, <${NS}profile/identity/pinned-key/0.1>`),
    );
    expect(report.conforms).toBe(true);
  });

  it("refuses a configuration with a layer unresolved", async () => {
    const report = await validate(configuration(`; ans:selects ${ten}`));
    expect(report.conforms).toBe(false);
    expect(report.results.map((result) => result.focusNode?.value)).toEqual([
      "https://example.org/config/test/0.1",
    ]);
  });

  it("refuses two profiles for one layer", async () => {
    const report = await validate(
      configuration(
        `; ans:selects ${ten}, <${NS}profile/identity/pinned-key/0.1>, <${NS}profile/identity/did/0.1>`,
      ),
    );
    expect(report.conforms).toBe(false);
  });

  it("accepts a layer marked not applicable only with a reason, and not beside a profile", async () => {
    const marked = (reason: string, extra = "") =>
      configuration(`; ans:selects ${ten}${extra} ;
        ans:notApplicable <https://example.org/config/test/0.1/no-identity> .
      <https://example.org/config/test/0.1/no-identity> a ans:LayerNotApplicable ;
        ans:layer <${NS}layer/identity> ${reason}`);
    expect(
      (await validate(marked('; dcterms:description "The asker is not named."'))).conforms,
    ).toBe(true);
    expect((await validate(marked(""))).conforms).toBe(false);
    expect(
      (
        await validate(
          marked(
            '; dcterms:description "The asker is not named."',
            `, <${NS}profile/identity/pinned-key/0.1>`,
          ),
        )
      ).conforms,
    ).toBe(false);
  });

  it("refuses a profile that is not described, a second settlement profile and a missing Core version", async () => {
    expect(
      (
        await validate(
          configuration(
            `; ans:selects ${ten}, <${NS}profile/identity/pinned-key/0.1>, <${NS}profile/identity/unknown/0.1>`,
          ),
        )
      ).conforms,
    ).toBe(false);
    expect(
      (
        await validate(
          configuration(
            `; ans:selects ${ten}, <${NS}profile/identity/pinned-key/0.1>, <${NS}profile/settlement/rdf-order/0.1>, <${NS}profile/settlement/x402/0.1>`,
          ),
        )
      ).conforms,
    ).toBe(false);
    const withoutCore = configuration(
      `; ans:selects ${ten}, <${NS}profile/identity/pinned-key/0.1>`,
    ).replace(`dcterms:conformsTo <${NS}spec/core/0.7> `, "rdfs:seeAlso <https://example.org/> ");
    expect((await validate(withoutCore)).conforms).toBe(false);
  });

  const eleven = `${ten}, <${NS}profile/identity/pinned-key/0.1>`;
  const conforms = async (turtle: string) => (await validate(turtle)).conforms;

  it("refuses a profile selected without its version, and a configuration IRI without one", async () => {
    expect(
      await conforms(configuration(`; ans:selects ${ten}, <${NS}profile/identity/pinned-key>`)),
    ).toBe(false);
    expect(await conforms(configuration(`; ans:selects ${eleven}`))).toBe(true);
    expect(
      await conforms(configuration(`; ans:selects ${eleven}`, "https://example.org/config/test")),
    ).toBe(false);
  });

  it("refuses a profile for a layer that is not one of the eleven or settlement", async () => {
    const extra = `<https://example.org/profile/extra/thing> a ans:LayerProfile, prof:Profile ;
        rdfs:label "Thing" ; dcterms:identifier "thing" ; ans:layer <https://example.org/layer/extra> ;
        ans:status <${NS}profile-status/sketch> ; prof:isProfileOf <${NS}spec/core/0.7> ;
        dcterms:hasVersion <https://example.org/profile/extra/thing/0.1> ;
        prof:hasResource <https://example.org/profile/extra/thing/resource> .
      <https://example.org/layer/extra> a ans:Layer .
      <https://example.org/profile/extra/thing/resource> a prof:ResourceDescriptor ;
        prof:hasRole <${PROF}role/specification> ; prof:hasArtifact <https://example.org/spec> .
      <https://example.org/profile/extra/thing/0.1> a ans:ProfileVersion ;
        dcterms:isVersionOf <https://example.org/profile/extra/thing> ; owl:versionInfo "0.1" ;
        ans:definedAt <https://example.org/spec> .`;
    const report = await validate(
      `${configuration(`; ans:selects ${eleven}, <https://example.org/profile/extra/thing/0.1>`)}\n${extra}`,
    );
    expect(report.conforms).toBe(false);
    expect(report.results.map((result) => result.focusNode?.value)).toContain(
      "https://example.org/config/test/0.1",
    );
  });

  it("refuses settlement marked not applicable beside a settlement profile, or marked twice", async () => {
    const marker = (
      name: string,
    ) => `<https://example.org/config/test/0.1/${name}> a ans:LayerNotApplicable ;
        ans:layer <${NS}layer/settlement> ; dcterms:description "Nothing is paid." .`;
    const settled = `<${NS}profile/settlement/rdf-order/0.1>`;
    expect(await conforms(configuration(`; ans:selects ${eleven}, ${settled}`))).toBe(true);
    expect(
      await conforms(
        `${configuration(`; ans:selects ${eleven} ; ans:notApplicable <https://example.org/config/test/0.1/a>`)}\n${marker("a")}`,
      ),
    ).toBe(true);
    expect(
      await conforms(
        `${configuration(`; ans:selects ${eleven}, ${settled} ; ans:notApplicable <https://example.org/config/test/0.1/a>`)}\n${marker("a")}`,
      ),
    ).toBe(false);
    expect(
      await conforms(
        `${configuration(`; ans:selects ${eleven}, ${settled} ; ans:notApplicable <https://example.org/config/test/0.1/a>, <https://example.org/config/test/0.1/b>`)}\n${marker("a")}\n${marker("b")}`,
      ),
    ).toBe(false);
    expect(
      await conforms(
        `${configuration(`; ans:selects ${eleven} ; ans:notApplicable <https://example.org/config/test/0.1/a>, <https://example.org/config/test/0.1/b>`)}\n${marker("a")}\n${marker("b")}`,
      ),
    ).toBe(false);
  });

  it("refuses specification versions that are blank or not described, and a configuration that fixes no vocabulary", async () => {
    const valid = configuration(`; ans:selects ${eleven}`);
    expect(
      await conforms(
        valid.replace(
          `dcterms:conformsTo <${NS}spec/core/0.7> `,
          `dcterms:conformsTo [ dcterms:isVersionOf <${NS}spec/core>, <${NS}spec/decision-semantics> ] `,
        ),
      ),
    ).toBe(false);
    expect(
      await conforms(
        valid.replace(
          `dcterms:conformsTo <${NS}spec/core/0.7> `,
          `dcterms:conformsTo <${NS}spec/core/0.7>, <https://example.org/spec/unknown/9> `,
        ),
      ),
    ).toBe(false);
    expect(await conforms(valid.replace(Fixed, ""))).toBe(false);
    expect(
      await conforms(
        valid.replace(Fixed, "; ans:vocabulary <https://example.org/vocab/unknown/1>"),
      ),
    ).toBe(false);
  });

  it("requires exactly one version of each vocabulary a configuration must fix", async () => {
    const selects = `; ans:selects ${eleven} ; ans:parameter <${Test}/alg>`;
    const withPins = (fixed: string) =>
      `${configuration(selects, Test, fixed)}\n${algorithm("alg", "EdDSA")}`;
    expect(await conforms(withPins(pins(Required)))).toBe(true);
    // Only the profile-status vocabulary: nothing a check reads is fixed.
    expect(await conforms(withPins(`; ans:vocabulary <${NS}vocab/profile-statuses/0.1>`))).toBe(
      false,
    );
    for (const missing of Required)
      expect(
        await conforms(withPins(pins(Required.filter((list) => list !== missing)))),
        missing,
      ).toBe(false);
    expect(
      await conforms(
        withPins(pins(Required).replace("<https://w3id.org/jeswr/awp/context/v1>, ", "")),
      ),
    ).toBe(false);
    // Two versions of the action scheme: the two sides could read `use` differently.
    const second = (list: string) => `<${NS}vocab/${list}/0.2> a ans:VocabularyVersion ;
        rdfs:label "Second" ; owl:versionInfo "0.2" ; dcterms:isVersionOf <${NS}${list}> ;
        ans:definedAt <https://example.org/vocab> .`;
    for (const list of ["uses", "checks", "purposes/mortgage"])
      expect(
        await conforms(
          `${withPins(`${pins(Required)}, <${NS}vocab/${list}/0.1>, <${NS}vocab/${list}/0.2>`)}\n${second(list)}`,
        ),
        list,
      ).toBe(false);
    expect(
      await conforms(
        `${withPins(`${pins(Required)}, <${NS}vocab/checks/0.2>`)}\n${second("checks")}`,
      ),
    ).toBe(true);
  });

  it("requires exactly one value for a parameter a selected profile leaves open", async () => {
    const without = configuration(`; ans:selects ${eleven}`, Test, pins(Required));
    // The jws profile leaves the algorithm open, so a configuration that selects it and fixes none is unresolved.
    expect(await conforms(without)).toBe(false);
    expect(await conforms(configuration(`; ans:selects ${eleven}`))).toBe(true);
    // EdDSA and ES256 together.
    expect(
      await conforms(
        `${configuration(`; ans:selects ${eleven} ; ans:parameter <${Test}/other>`)}\n${algorithm("other", "ES256")}`,
      ),
    ).toBe(false);
    // One parameter node with two values.
    expect(
      await conforms(
        `${configuration(`; ans:selects ${eleven}`)}\n<${Test}/alg> <https://schema.org/value> "ES256" .`,
      ),
    ).toBe(false);
    // A value the parameter does not allow.
    expect(
      await conforms(
        `${configuration(`; ans:selects ${eleven} ; ans:parameter <${Test}/alg>`, Test, pins(Required))}\n${algorithm("alg", "none")}`,
      ),
    ).toBe(false);
    expect(
      await conforms(
        `${configuration(`; ans:selects ${eleven} ; ans:parameter <${Test}/alg>`, Test, pins(Required))}\n${algorithm("alg", "ES256")}`,
      ),
    ).toBe(true);
    // A profile that leaves nothing open needs no parameter.
    const dataIntegrity = eleven.replace("authenticity/jws/0.1", "authenticity/data-integrity/0.1");
    expect(
      await conforms(configuration(`; ans:selects ${dataIntegrity}`, Test, pins(Required))),
    ).toBe(true);
    // A parameter that is not described, and a parameter named but never given a value.
    const unknown = `<${Test}/p> a <https://schema.org/PropertyValue> ;
        <https://schema.org/propertyID> <https://example.org/parameter/unknown> ; <https://schema.org/value> "x" .`;
    expect(
      await conforms(
        `${configuration(`; ans:selects ${eleven} ; ans:parameter <${Test}/p>`)}\n${unknown}`,
      ),
    ).toBe(false);
    expect(
      await conforms(configuration(`; ans:selects ${eleven} ; ans:parameter <${Test}/p>`)),
    ).toBe(false);
    // Every published configuration fixes each parameter its profiles leave open, once.
    for (const config of profiles.getSubjects(`${RDF}type`, `${AWP}Configuration`, null))
      for (const selected of objects(profiles, config.value, `${ANS}selects`))
        for (const open of objects(profiles, selected, `${ANS}leavesOpen`))
          expect(
            objects(profiles, config.value, `${ANS}parameter`).filter((value) =>
              objects(profiles, value, "https://schema.org/propertyID").includes(open),
            ),
            `${config.value} ${open}`,
          ).toHaveLength(1);
    expect(objects(profiles, `${NS}profile/authenticity/jws/0.1`, `${ANS}leavesOpen`)).toEqual([
      `${NS}parameter/signature-algorithm`,
    ]);
  });

  /** Everything typed as `type` or as any class below it by rdfs:subClassOf, as SHACL does. */
  function instancesOf(data: ReturnType<typeof parseRdfSync>, type: string) {
    type Node = ReturnType<typeof data.getSubjects>[number];
    // Keyed by term type as well as value, so a blank-node class keeps its identity.
    const key = (node: Node) => `${node.termType} ${node.value}`;
    const classes = new Map<string, Node | string>([[`NamedNode ${type}`, type]]);
    for (const known of classes.values())
      for (const sub of data.getSubjects(`${RDFS}subClassOf`, known, null))
        if (!classes.has(key(sub))) classes.set(key(sub), sub);
    const found = new Map<string, Node>();
    for (const known of classes.values())
      for (const node of data.getSubjects(`${RDF}type`, known, null)) found.set(key(node), node);
    return [...found.values()];
  }

  /** The two rules SHACL Core cannot state (see the header of the shapes file). */
  function identifierProblems(turtle: string): string[] {
    const data = parseRdfSync(turtle);
    const problems: string[] = [];
    for (const type of ["ProfileVersion", "VocabularyVersion"])
      for (const version of instancesOf(data, ANS + type)) {
        const of = objects(data, version.value, `${DCT}isVersionOf`)[0];
        const info = objects(data, version.value, `${OWL}versionInfo`)[0];
        const expected =
          type === "ProfileVersion"
            ? `${of}/${info}`
            : of?.startsWith(NS)
              ? `${of.replace(NS, `${NS}vocab/`)}/${info}`
              : version.value;
        if (version.value !== expected) problems.push(`version IRI ${version.value}`);
      }
    for (const config of instancesOf(data, `${AWP}Configuration`)) {
      const info = objects(data, config.value, `${OWL}versionInfo`)[0];
      if (!config.value.endsWith(`/${info}`)) problems.push(`configuration IRI ${config.value}`);
      const fixed = objects(data, config.value, `${ANS}vocabulary`).map(
        (version) => objects(data, version, `${DCT}isVersionOf`)[0],
      );
      if (new Set(fixed).size !== fixed.length) problems.push(`two versions in ${config.value}`);
      // Each version the configuration selects has the IRI its profile and version give it.
      for (const selected of objects(data, config.value, `${ANS}selects`)) {
        const of = objects(data, selected, `${DCT}isVersionOf`)[0];
        const info = objects(data, selected, `${OWL}versionInfo`)[0];
        if (selected !== `${of}/${info}`) problems.push(`${config.value} selects ${selected}`);
      }
      problems.push(...parameterProblems(data, config.value));
    }
    return problems;
  }

  /** CORE-L-16: every parameter a selected version leaves open has exactly one allowed value. */
  function parameterProblems(data: ReturnType<typeof parseRdfSync>, config: string): string[] {
    const problems: string[] = [];
    const open = new Set(
      objects(data, config, `${ANS}selects`).flatMap((selected) =>
        objects(data, selected, `${ANS}leavesOpen`),
      ),
    );
    for (const parameter of open) {
      // Values are compared as RDF terms: "ndjson"@en is not the allowed "ndjson".
      const values = objects(data, config, `${ANS}parameter`)
        .filter((node) => objects(data, node, "https://schema.org/propertyID").includes(parameter))
        .flatMap((node) => data.getObjects(node, "https://schema.org/value", null));
      const allowed = data.getObjects(parameter, `${ANS}allowedValue`, null);
      if (values.length === 0) problems.push(`${config} leaves ${parameter} open`);
      else if (values.length > 1) problems.push(`${config} fixes ${parameter} twice`);
      else if (!allowed.some((term) => values[0] && term.equals(values[0])))
        problems.push(`${config} fixes ${parameter} to a value it does not allow`);
    }
    return problems;
  }

  it("ties the IRI of a version to what it is a version of (CORE-L-15)", async () => {
    expect(identifierProblems(profilesTtl)).toEqual([]);
    // An unrelated /9 IRI that says it is version 0.1 of pinned-key.
    const stray = (iri: string) => `${prefixes}<${iri}> a ans:ProfileVersion ;
        dcterms:isVersionOf <${NS}profile/identity/pinned-key> ; owl:versionInfo "0.1" ;
        ans:definedAt <https://example.org/spec> .`;
    const nine = "https://example.org/unrelated/9";
    // SHACL refuses it because the profile does not list it as a version.
    expect(await conforms(`${profilesTtl}\n${stray(nine)}`)).toBe(false);
    // Listed by the profile, it gets past SHACL Core, and the identifier check refuses it.
    const listed = `${profilesTtl}\n${stray(nine)}
      <${NS}profile/identity/pinned-key> dcterms:hasVersion <${nine}> .`;
    expect(identifierProblems(listed)).toEqual([`version IRI ${nine}`]);
    expect(
      identifierProblems(`${profilesTtl}\n${stray(`${NS}profile/identity/pinned-key/9`)}`),
    ).toEqual([`version IRI ${NS}profile/identity/pinned-key/9`]);
    // A configuration that selects a /9 version node whose stated version is 0.1. The
    // profile lists the node, so the shapes pass it; the identifier check does not.
    const pinnedNine = `${NS}profile/identity/pinned-key/9`;
    const selectsNine = `${configuration(`; ans:selects ${ten}, <${pinnedNine}>`)}\n${stray(pinnedNine)}
      <${NS}profile/identity/pinned-key> dcterms:hasVersion <${pinnedNine}> .`;
    expect(await conforms(selectsNine)).toBe(true);
    expect(identifierProblems(selectsNine)).toEqual([
      `version IRI ${pinnedNine}`,
      `${Test} selects ${pinnedNine}`,
    ]);
    // Typing the configuration and the version only through subclasses changes nothing.
    const viaSubclasses = `${selectsNine
      .replace(`<${Test}> a awp:Configuration`, `<${Test}> a <${Test}/Kind>`)
      .replace(`<${pinnedNine}> a ans:ProfileVersion`, `<${pinnedNine}> a <${Test}/VersionKind>`)}
      <${Test}/Kind> rdfs:subClassOf awp:Configuration .
      <${Test}/VersionKind> rdfs:subClassOf ans:ProfileVersion .`;
    expect(viaSubclasses).not.toContain(`<${pinnedNine}> a ans:ProfileVersion`);
    expect(identifierProblems(viaSubclasses)).toEqual([
      `version IRI ${pinnedNine}`,
      `${Test} selects ${pinnedNine}`,
    ]);
    expect(identifierProblems(configuration(`; ans:selects ${eleven}`))).toEqual([]);
    // Two versions of a vocabulary the shapes do not list by name.
    const domain = (
      version: string,
    ) => `<https://example.org/vocab/claims/${version}> a ans:VocabularyVersion ;
        rdfs:label "Claims" ; owl:versionInfo "${version}" ; dcterms:isVersionOf <https://example.org/claims> ;
        ans:definedAt <https://example.org/claims.ttl> .`;
    const two = `${configuration(`; ans:selects ${eleven}`, Test, `${pins(Required)}, <https://example.org/vocab/claims/1>, <https://example.org/vocab/claims/2> ; ans:parameter <${Test}/alg>`)}\n${domain("1")}\n${domain("2")}`;
    expect(await conforms(two)).toBe(true);
    expect(identifierProblems(two)).toEqual([`two versions in ${Test}`]);
  });

  it("fixes every parameter that any selected profile version leaves open (CORE-L-16)", async () => {
    // A transport profile, added by someone else, that leaves the framing to the configuration.
    const framed = "https://example.org/profile/transport/framed";
    const framing = "https://example.org/parameter/framing";
    const added = `<${framed}> a ans:LayerProfile, prof:Profile ;
        rdfs:label "Framed" ; dcterms:identifier "framed" ; ans:layer <${NS}layer/transport> ;
        ans:status <${NS}profile-status/sketch> ; prof:isProfileOf <${NS}spec/core/0.7> ;
        dcterms:hasVersion <${framed}/0.1> ; prof:hasResource <${framed}/resource> .
      <${framed}/resource> a prof:ResourceDescriptor ;
        prof:hasRole <${PROF}role/specification> ; prof:hasArtifact <https://example.org/spec> .
      <${framed}/0.1> a ans:ProfileVersion ; dcterms:isVersionOf <${framed}> ;
        owl:versionInfo "0.1" ; ans:leavesOpen <${framing}> ;
        ans:definedAt <https://example.org/spec> .
      <${framing}> a ans:Parameter ; rdfs:label "Framing" ;
        ans:allowedValue "ndjson", "length-prefixed" .`;
    const literal = (name: string, term: string) =>
      `<${Test}/${name}> a <https://schema.org/PropertyValue> ;
        <https://schema.org/propertyID> <${framing}> ; <https://schema.org/value> ${term} .`;
    const value = (name: string, text: string) => literal(name, `"${text}"`);
    const selects = eleven.replace(`<${NS}profile/transport/direct-http/0.1>`, `<${framed}/0.1>`);
    const framedConfiguration = (parameters: string, values: string) =>
      `${configuration(`; ans:selects ${selects}${parameters}`)}\n${added}\n${values}`;
    // No value, a value the parameter does not allow, and two values. The shapes do not know
    // this parameter by name, so they pass all three; the check outside them does not.
    const missing = framedConfiguration("", "");
    expect(await conforms(missing)).toBe(true);
    expect(identifierProblems(missing)).toEqual([`${Test} leaves ${framing} open`]);
    const unsupported = framedConfiguration(`; ans:parameter <${Test}/f>`, value("f", "xml"));
    expect(await conforms(unsupported)).toBe(true);
    expect(identifierProblems(unsupported)).toEqual([
      `${Test} fixes ${framing} to a value it does not allow`,
    ]);
    const twice = framedConfiguration(
      `; ans:parameter <${Test}/f>, <${Test}/g>`,
      `${value("f", "ndjson")}\n${value("g", "length-prefixed")}`,
    );
    expect(await conforms(twice)).toBe(true);
    expect(identifierProblems(twice)).toEqual([`${Test} fixes ${framing} twice`]);
    const once = framedConfiguration(`; ans:parameter <${Test}/f>`, value("f", "ndjson"));
    expect(await conforms(once)).toBe(true);
    expect(identifierProblems(once)).toEqual([]);
    // The same text with a language tag is a different RDF term, so it is not allowed.
    const tagged = framedConfiguration(`; ans:parameter <${Test}/f>`, literal("f", '"ndjson"@en'));
    expect(identifierProblems(tagged)).toEqual([
      `${Test} fixes ${framing} to a value it does not allow`,
    ]);
    // A configuration typed only through a subclass of awp:Configuration is still checked.
    const kind = `${Test}/Kind`;
    const subclassed = `${missing.replace(`<${Test}> a awp:Configuration`, `<${Test}> a <${kind}>`)}
<${kind}> rdfs:subClassOf awp:Configuration .`;
    expect(subclassed).not.toContain(`<${Test}> a awp:Configuration`);
    expect(await conforms(subclassed)).toBe(true);
    expect(identifierProblems(subclassed)).toEqual([`${Test} leaves ${framing} open`]);
    // The same through a class that is a blank node.
    const blank = `${missing.replace(
      `<${Test}> a awp:Configuration`,
      `<${Test}> a _:kind`,
    )}\n_:kind rdfs:subClassOf awp:Configuration .`;
    expect(blank).not.toContain(`<${Test}> a awp:Configuration`);
    expect(await conforms(blank)).toBe(true);
    expect(identifierProblems(blank)).toEqual([`${Test} leaves ${framing} open`]);
    // The same check covers the signature algorithm, which the shapes also state.
    const none = configuration(`; ans:selects ${eleven}`, Test, pins(Required));
    expect(identifierProblems(none)).toEqual([
      `${Test} leaves ${NS}parameter/signature-algorithm open`,
    ]);
    // Every published configuration passes it.
    expect(profiles.countQuads(null, `${RDF}type`, `${AWP}Configuration`, null)).toBe(3);
    expect(identifierProblems(profilesTtl)).toEqual([]);
  });

  it("names the text of each version at a commit, by a path that exists there (CORE-L-15)", async () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const git = (...args: string[]) =>
      spawnSync("git", args, { cwd: root, encoding: "buffer", maxBuffer: 1 << 26 });
    const blob =
      /^https:\/\/github\.com\/jeswr\/solid-sdk\/blob\/([0-9a-f]{40})\/([^#]+)(#[a-z0-9-]+)?$/;
    const versions = ["ProfileVersion", "VocabularyVersion"].flatMap((type) =>
      profiles.getSubjects(`${RDF}type`, ANS + type, null).map((node) => node.value),
    );
    expect(versions).toHaveLength(67);
    let inGit = 0;
    for (const version of versions) {
      const defined = objects(profiles, version, `${ANS}definedAt`);
      expect(defined, version).toHaveLength(1);
      const [, commit, path, anchor] = (defined[0] as string).match(blob) ?? [];
      expect(commit && path, version).toBeTruthy();
      // The path exists in the working tree, and in git at the named commit. A shallow
      // checkout may not hold that commit; then only the working tree is checked.
      expect(existsSync(`${root}${path}`), `${version} ${path}`).toBe(true);
      if (git("cat-file", "-e", `${commit}^{commit}`).status !== 0) continue;
      const shown = git("show", `${commit}:${path}`);
      expect(shown.status, `${version} ${commit}:${path}`).toBe(0);
      inGit++;
      const text = shown.stdout.toString("utf8");
      // A profile version names the section of its own row, and a section of that name is there.
      if (anchor) expect(text, `${version} ${anchor}`).toContain(`\`${anchor.slice(1)}\``);
      // A stated digest is the digest of the bytes at that commit.
      const digest = objects(profiles, version, `${ANS}sha256`);
      if (digest.length)
        expect(digest, version).toEqual([
          digestBytes(new Uint8Array(shown.stdout)).replace("sha-256:", ""),
        ]);
    }
    expect([0, 67]).toContain(inGit);
    // A profile version names the same section its specification resource names.
    for (const version of profiles.getSubjects(`${RDF}type`, `${ANS}ProfileVersion`, null)) {
      const profile = objects(profiles, version.value, `${DCT}isVersionOf`)[0] as string;
      const current = objects(
        profiles,
        `${profile}/resource/specification`,
        `${PROF}hasArtifact`,
      )[0];
      expect(
        objects(profiles, version.value, `${ANS}definedAt`)[0]?.replace(
          /blob\/[0-9a-f]{40}\//,
          "blob/main/",
        ),
      ).toBe(current);
    }
    // A version with no defining text, or two, does not meet the shapes.
    const pinned = `${NS}profile/identity/pinned-key/0.1`;
    expect(
      await conforms(
        `${profilesTtl}\n${prefixes}<${pinned}> ans:definedAt <https://example.org/other> .`,
      ),
    ).toBe(false);
    const without = profilesTtl.replace(/ {4}ans:definedAt <[^>]+> ;\n/, "");
    expect(without).not.toBe(profilesTtl);
    expect(await conforms(without)).toBe(false);
  });

  it("states a digest only for a vocabulary that is a file of its own", () => {
    const files: Record<string, string> = {
      "https://w3id.org/jeswr/awp/context/v1": "context/v1.jsonld",
    };
    const stated = profiles.getSubjects(`${ANS}sha256`, null, null).map((node) => node.value);
    expect(stated).toEqual(Object.keys(files));
    for (const version of stated)
      expect(objects(profiles, version, `${ANS}sha256`), version).toEqual([
        digestBytes(vocab(files[version] as string)).replace("sha-256:", ""),
      ]);
  });

  it("refuses a description of an agent with no claims, or that accepts what it does not implement", async () => {
    const description = (body: string) => `${profilesTtl}\n${prefixes}
      <https://sam.example/agent#description> a awp:ImplementationDescription ${body} .`;
    const core = `dcterms:conformsTo <${NS}spec/core/0.7>`;
    expect(
      await conforms(
        description(
          `; ans:implements <${NS}config/baseline/0.1>, <${NS}config/entry-email/0.1> ; ans:accepts <${NS}config/baseline/0.1> ; ${core}`,
        ),
      ),
    ).toBe(true);
    expect(await conforms(description(""))).toBe(false);
    expect(
      await conforms(
        description(
          `; ans:implements <${NS}config/baseline/0.1> ; ans:accepts <${NS}config/entry-email/0.1> ; ${core}`,
        ),
      ),
    ).toBe(false);
    expect(await conforms(description(`; ans:implements <${NS}config/baseline/0.1>`))).toBe(false);
    expect(
      await conforms(
        description(
          `; ans:implements <${NS}config/baseline/0.1> ; dcterms:conformsTo [ dcterms:isVersionOf <${NS}spec/core> ]`,
        ),
      ),
    ).toBe(false);
  });

  it("expresses what an agent implements and accepts, and the configuration chosen", async () => {
    const description = `${profilesTtl}\n${prefixes}
      <https://sam.example/agent#description> a awp:ImplementationDescription ;
        ans:implements <${NS}config/baseline/0.1>, <${NS}config/entry-email/0.1> ;
        ans:accepts <${NS}config/baseline/0.1> ;
        dcterms:conformsTo <${NS}spec/core/0.7> .`;
    expect((await validate(description)).conforms).toBe(true);
    const unknown = description.replace(
      `ans:accepts <${NS}config/baseline/0.1>`,
      "ans:accepts <https://example.org/config/unknown/0.1>",
    );
    expect((await validate(unknown)).conforms).toBe(false);
    // A message names the chosen configuration by the identifier it is carried as.
    expect(objects(profiles, `${NS}config/baseline/0.1`, `${ANS}carriedAs`)).toEqual([
      `${AWP}config/signed-ed25519/0.1`,
    ]);
  });
});
