// AUTHORED-BY Claude Fable 5.2 (Brief 60-46)
import { parseRdfSync } from "@jeswr/fetch-rdf";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { spawnSync } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync } from "fs";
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
function profileRows(): {
  file: string;
  id: string;
  name: string;
  status: string;
  iri: string;
  proposed: boolean;
}[] {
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
      // A table headed "Proposed profile" lists profiles that are described but not selectable.
      const proposed = header[0] === "Proposed profile";
      if (
        (header[0] !== "Profile" && !proposed) ||
        header[2] !== "Status" ||
        /^-+$/.test(cells[0] ?? "")
      )
        continue;
      const iri = header.indexOf("IRI");
      rows.push({
        file,
        id: (cells[0] ?? "").replaceAll("`", ""),
        name: cells[1] ?? "",
        status: (cells[2] ?? "").toLowerCase(),
        iri: (cells[iri] ?? "").replaceAll("`", ""),
        proposed,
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
    expect(rows.length).toBe(53);
    // One row is proposed, and the Turtle marks exactly the proposed rows as proposed.
    const proposed = rows.filter((row) => row.proposed).map((row) => row.iri);
    expect(proposed).toEqual([`${NS}profile/settlement/x402-onchain`]);
    expect(
      profiles.getSubjects(`${RDF}type`, `${ANS}ProposedProfile`, null).map((node) => node.value),
    ).toEqual(proposed);
    // A proposed profile is not yet a profile of any Answerable document.
    for (const iri of proposed)
      expect(
        objects(profiles, iri, `${PROF}isProfileOf`).filter((of) => of.startsWith(`${NS}spec/`)),
        iri,
      ).toEqual([]);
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

  it("accepts version 0.2 of the checks only with version 0.2 of the reason codes and its own list", async () => {
    const list = (name: string, version: string) => `<${NS}vocab/${name}/${version}>`;
    const fixing = (reasons: string, reference = list("reason-codes/reference", "0.1")) =>
      configuration(
        `; ans:vocabulary ${[list("checks", "0.2"), reference].filter(Boolean).join(", ")} ; ans:selects ${ten}, <${NS}profile/identity/pinned-key/0.1>`,
        Test,
        Fixed.replace(list("reason-codes", "0.1"), list("reason-codes", reasons)),
      );
    expect((await validate(fixing("0.2"))).conforms).toBe(true);
    expect((await validate(fixing("0.1"))).conforms).toBe(false);
    expect((await validate(fixing("0.2", ""))).conforms).toBe(false);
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
    const second = (list: string) => `<${NS}vocab/${list}/0.9> a ans:VocabularyVersion ;
        rdfs:label "Second" ; owl:versionInfo "0.9" ; dcterms:isVersionOf <${NS}${list}> ;
        ans:definedAt <https://example.org/vocab> .`;
    for (const list of ["uses", "checks", "purposes/mortgage"])
      expect(
        await conforms(
          `${withPins(`${pins(Required)}, <${NS}vocab/${list}/0.1>, <${NS}vocab/${list}/0.9>`)}\n${second(list)}`,
        ),
        list,
      ).toBe(false);
    expect(
      await conforms(
        `${withPins(`${pins(Required)}, <${NS}vocab/checks/0.9>`)}\n${second("checks")}`,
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

  /** The commits that have published versions. A pin names one of these and no other. */
  const Publishing = [
    "bb5b3766e003942b028640c4c4b5c66c4033e3ce",
    "1ad04db61a438067feb01de0bc73560748071479",
    "653b88c050d21483f44ec40491bac8f1fccc0e41",
  ];
  /**
   * The commit that published each version, where it is not the first publishing commit.
   * Every version in the frozen list below was published at the first one; a version
   * published later gets an entry here, so a version cannot be repinned to a later commit.
   */
  const PublishedAt: Record<string, string> = {
    [`${NS}profile/settlement/x402-onchain/0.1`]: "1ad04db61a438067feb01de0bc73560748071479",
    [`${NS}vocab/reason-codes/0.2`]: "653b88c050d21483f44ec40491bac8f1fccc0e41",
    [`${NS}vocab/checks/0.2`]: "653b88c050d21483f44ec40491bac8f1fccc0e41",
  };
  const Docs = "docs/specs/agent/";
  const Vocab = "packages/agent-reference/vocab/";
  /**
   * Each published version and the text that defines it, as a path at its publishing commit.
   * This list is frozen: a pin changes only together with this list.
   */
  const Pinned: Record<string, string> = {
    [`${NS}profile/identity/pinned-key/0.1`]: `${Docs}12-identity.md#pinned-key`,
    [`${NS}profile/identity/webid/0.1`]: `${Docs}12-identity.md#webid`,
    [`${NS}profile/identity/did/0.1`]: `${Docs}12-identity.md#did`,
    [`${NS}profile/identity/email-endpoint/0.1`]: `${Docs}12-identity.md#email-endpoint`,
    [`${NS}profile/identity/anonymous/0.1`]: `${Docs}12-identity.md#anonymous`,
    [`${NS}profile/meaning/fixed-vocabulary/0.1`]: `${Docs}13-shared-meaning.md#fixed-vocabulary`,
    [`${NS}profile/meaning/registry-lookup/0.1`]: `${Docs}13-shared-meaning.md#registry-lookup`,
    [`${NS}profile/meaning/negotiated/0.1`]: `${Docs}13-shared-meaning.md#negotiated`,
    [`${NS}profile/meaning/plain-language-upgrade/0.1`]: `${Docs}13-shared-meaning.md#plain-language-upgrade`,
    [`${NS}profile/authority/mandate-signed/0.1`]: `${Docs}14-delegated-authority.md#mandate-signed`,
    [`${NS}profile/authority/mandate-credential/0.1`]: `${Docs}14-delegated-authority.md#mandate-credential`,
    [`${NS}profile/authority/authorization-server/0.1`]: `${Docs}14-delegated-authority.md#authorization-server`,
    [`${NS}profile/authority/agent-registry/0.1`]: `${Docs}14-delegated-authority.md#agent-registry`,
    [`${NS}profile/authenticity/jws/0.1`]: `${Docs}15-authenticity.md#jws`,
    [`${NS}profile/authenticity/data-integrity/0.1`]: `${Docs}15-authenticity.md#data-integrity`,
    [`${NS}profile/authenticity/origin-hosted/0.1`]: `${Docs}15-authenticity.md#origin-hosted`,
    [`${NS}profile/authenticity/selective-disclosure/0.1`]: `${Docs}15-authenticity.md#selective-disclosure`,
    [`${NS}profile/authenticity/zk-query-proof/0.1`]: `${Docs}15-authenticity.md#zk-query-proof`,
    [`${NS}profile/trust/register-chain/0.1`]: `${Docs}16-trust-framework.md#register-chain`,
    [`${NS}profile/trust/pinned-list/0.1`]: `${Docs}16-trust-framework.md#pinned-list`,
    [`${NS}profile/trust/federation/0.1`]: `${Docs}16-trust-framework.md#federation`,
    [`${NS}profile/trust/trusted-index/0.1`]: `${Docs}16-trust-framework.md#trusted-index`,
    [`${NS}profile/trust/reputation/0.1`]: `${Docs}16-trust-framework.md#reputation`,
    [`${NS}profile/reliance/precedence-rules/0.1`]: `${Docs}16b-reliance.md#precedence-rules`,
    [`${NS}profile/reliance/stated-confidence/0.1`]: `${Docs}16b-reliance.md#stated-confidence`,
    [`${NS}profile/reliance/corroboration/0.1`]: `${Docs}16b-reliance.md#corroboration`,
    [`${NS}profile/reliance/quality-certificate/0.1`]: `${Docs}16b-reliance.md#quality-certificate`,
    [`${NS}profile/usage-control/odrl-rules/0.1`]: `${Docs}17-usage-control.md#odrl-rules`,
    [`${NS}profile/usage-control/odrl-model-tighten/0.1`]: `${Docs}17-usage-control.md#odrl-model-tighten`,
    [`${NS}profile/usage-control/human-approval/0.1`]: `${Docs}17-usage-control.md#human-approval`,
    [`${NS}profile/usage-control/solid-access-control/0.1`]: `${Docs}17-usage-control.md#solid-access-control`,
    [`${NS}profile/commitments/signed-offer-acceptance/0.1`]: `${Docs}18-commitments.md#signed-offer-acceptance`,
    [`${NS}profile/commitments/agreement-credential/0.1`]: `${Docs}18-commitments.md#agreement-credential`,
    [`${NS}profile/accountability/local-ledger/0.1`]: `${Docs}19-accountability.md#local-ledger`,
    [`${NS}profile/accountability/pod-mirror/0.1`]: `${Docs}19-accountability.md#pod-mirror`,
    [`${NS}profile/accountability/regulator-claim/0.1`]: `${Docs}19-accountability.md#regulator-claim`,
    [`${NS}profile/accountability/vendor-fault/0.1`]: `${Docs}19-accountability.md#vendor-fault`,
    [`${NS}profile/accountability/reputation-post/0.1`]: `${Docs}19-accountability.md#reputation-post`,
    [`${NS}profile/transport/direct-http/0.1`]: `${Docs}10-transport.md#direct-http`,
    [`${NS}profile/transport/a2a/0.1`]: `${Docs}10-transport.md#a2a`,
    [`${NS}profile/transport/mcp/0.1`]: `${Docs}10-transport.md#mcp`,
    [`${NS}profile/transport/email/0.1`]: `${Docs}10-transport.md#email`,
    [`${NS}profile/transport/solid-inbox/0.1`]: `${Docs}10-transport.md#solid-inbox`,
    [`${NS}profile/data-access/by-value/0.1`]: `${Docs}11-data-access.md#by-value`,
    [`${NS}profile/data-access/by-reference-solid/0.1`]: `${Docs}11-data-access.md#by-reference-solid`,
    [`${NS}profile/data-access/by-query/0.1`]: `${Docs}11-data-access.md#by-query`,
    [`${NS}profile/data-access/aggregate-mpc/0.1`]: `${Docs}11-data-access.md#aggregate-mpc`,
    [`${NS}profile/settlement/rdf-order/0.1`]: `${Docs}18-commitments.md#rdf-order`,
    [`${NS}profile/settlement/x402/0.1`]: `${Docs}18-commitments.md#x402`,
    [`${NS}profile/settlement/x402-onchain/0.1`]: `${Docs}18-commitments.md#x402-onchain`,
    [`${NS}profile/settlement/mpp/0.1`]: `${Docs}18-commitments.md#mpp`,
    [`${NS}profile/settlement/ap2/0.1`]: `${Docs}18-commitments.md#ap2`,
    [`${NS}profile/settlement/acp/0.1`]: `${Docs}18-commitments.md#acp`,
    "https://w3id.org/jeswr/awp/context/v1": `${Vocab}context/v1.jsonld`,
    [`${NS}vocab/reason-codes/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/reason-codes/0.2`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/reason-codes/reference/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/results/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/verdicts/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/outcomes/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/message-kinds/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/checks/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/checks/0.2`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/assurances/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/methods/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/uses/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/purposes/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/purposes/mortgage/0.1`]: `${Vocab}answerable-registries.ttl`,
    [`${NS}vocab/layers/0.1`]: `${Vocab}answerable-profiles.ttl`,
    [`${NS}vocab/profile-statuses/0.1`]: `${Vocab}answerable-profiles.ttl`,
  };
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: root, encoding: "buffer", maxBuffer: 1 << 26 });
  type Show = (commit: string, path: string) => Uint8Array | undefined;
  const show: Show = (commit, path) => {
    const shown = git("show", `${commit}:${path}`);
    return shown.status === 0 ? new Uint8Array(shown.stdout) : undefined;
  };
  const held = (commit: string) => git("cat-file", "-e", `${commit}^{commit}`).status === 0;

  /** The anchors GitHub gives the headings of a markdown file. Only heading lines count. */
  function headingAnchors(markdown: string): string[] {
    const anchors: string[] = [];
    let fenced = false;
    for (const line of markdown.split("\n")) {
      if (line.startsWith("```")) fenced = !fenced;
      const heading = fenced ? undefined : line.match(/^#{1,6} +(.*?)\s*$/);
      if (heading?.[1] !== undefined)
        anchors.push(
          heading[1]
            .toLowerCase()
            .replace(/[^\p{L}\p{N} _-]/gu, "")
            .replaceAll(" ", "-"),
        );
    }
    return anchors;
  }

  /** The file a version of a vocabulary is defined in, by what it is a version of. */
  function vocabularyFile(of: string | undefined): string {
    if (of === "https://w3id.org/jeswr/awp") return `${Vocab}context/v1.jsonld`;
    if (of === `${NS}layers` || of === `${NS}profile-statuses`)
      return `${Vocab}answerable-profiles.ttl`;
    return `${Vocab}answerable-registries.ttl`;
  }

  /**
   * What is wrong with the pins of a description (CORE-L-15). The commit, the frozen list
   * and the kind of file are always checked. The path, the heading and the digest are read
   * from git at the named commit, so they are checked only when `present` says the
   * checkout holds that commit. Nothing is read from the working tree.
   */
  function pinProblems(
    turtle: string,
    present: (commit: string) => boolean = held,
    read: Show = show,
    publishing: readonly string[] = Publishing,
  ): string[] {
    const data = parseRdfSync(turtle);
    const problems: string[] = [];
    const blob =
      /^https:\/\/github\.com\/jeswr\/solid-sdk\/blob\/([0-9a-f]{40})\/([^#]+)(?:#(.+))?$/;
    for (const type of ["ProfileVersion", "VocabularyVersion"])
      for (const node of data.getSubjects(`${RDF}type`, ANS + type, null)) {
        const version = node.value;
        const defined = objects(data, version, `${ANS}definedAt`);
        const [, commit, path, anchor] = defined[0]?.match(blob) ?? [];
        if (defined.length !== 1 || !commit || !path) {
          problems.push(`${version} has no single immutable link`);
          continue;
        }
        if (!publishing.includes(commit)) {
          problems.push(`${version} names a commit that published nothing`);
          continue;
        }
        const at = PublishedAt[version] ?? publishing[0];
        if (`${commit}/${path}${anchor ? `#${anchor}` : ""}` !== `${at}/${Pinned[version]}`)
          problems.push(`${version} is not pinned where the frozen list says`);
        if (type === "ProfileVersion") {
          if (!path.startsWith(Docs) || !anchor) problems.push(`${version} names no section`);
        } else if (
          path !== vocabularyFile(objects(data, version, `${DCT}isVersionOf`)[0]) ||
          anchor
        )
          problems.push(`${version} names the wrong file`);
        if (!present(commit)) continue;
        const bytes = read(commit, path);
        if (!bytes) {
          problems.push(`${version} names a path that is not at its commit`);
          continue;
        }
        if (anchor && !headingAnchors(new TextDecoder().decode(bytes)).includes(anchor))
          problems.push(`${version} names a section that is not a heading at its commit`);
        const digest = objects(data, version, `${ANS}sha256`);
        if (digest.length && digest[0] !== digestBytes(bytes).replace("sha-256:", ""))
          problems.push(`${version} states a digest that is not of the bytes at its commit`);
      }
    return problems;
  }

  it("pins each version to a publishing commit and to the frozen list (CORE-L-15)", () => {
    const versions = ["ProfileVersion", "VocabularyVersion"].flatMap((type) =>
      profiles.getSubjects(`${RDF}type`, ANS + type, null).map((node) => node.value),
    );
    expect(versions.sort()).toEqual(Object.keys(Pinned).sort());
    expect(versions).toHaveLength(70);
    expect(pinProblems(profilesTtl)).toEqual([]);
    // The same answer whether or not this checkout holds the commit.
    expect(pinProblems(profilesTtl, () => false)).toEqual([]);

    const commit = Publishing[0] as string;
    const pinned = `${NS}profile/identity/pinned-key/0.1`;
    const reasons = `${NS}vocab/reason-codes/0.1`;
    // A commit that does not exist, in every pin. No git lookup is needed to refuse it.
    const bogus = profilesTtl.replaceAll(commit, "0123456789abcdef0123456789abcdef01234567");
    const refused = pinProblems(bogus, () => false);
    expect(refused).toHaveLength(67);
    expect(refused).toContain(`${pinned} names a commit that published nothing`);
    // A link that can move.
    expect(
      pinProblems(
        profilesTtl.replace(
          `blob/${commit}/${Docs}12-identity.md#pinned-key`,
          `blob/main/${Docs}12-identity.md#pinned-key`,
        ),
        () => false,
      ),
    ).toEqual([`${pinned} has no single immutable link`]);
    // The reason codes pointed at a file that exists but does not define them.
    const registries = `<https://github.com/jeswr/solid-sdk/blob/${commit}/${Vocab}answerable-registries.ttl>`;
    const wrongFile = profilesTtl.replace(
      `rdfs:label "Answerable Core reason codes, version 0.1" ;\n    ans:definedAt ${registries}`,
      `rdfs:label "Answerable Core reason codes, version 0.1" ;\n    ans:definedAt ${registries.replace("answerable-registries.ttl", "answerable-profiles.ttl")}`,
    );
    expect(wrongFile).not.toBe(profilesTtl);
    expect(pinProblems(wrongFile, () => false)).toEqual([
      `${reasons} is not pinned where the frozen list says`,
      `${reasons} names the wrong file`,
    ]);
    // A profile pointed at another profile's section.
    const wrongSection = profilesTtl.replace(
      `${commit}/${Docs}12-identity.md#pinned-key>`,
      `${commit}/${Docs}12-identity.md#webid>`,
    );
    expect(pinProblems(wrongSection, () => false)).toEqual([
      `${pinned} is not pinned where the frozen list says`,
    ]);
    // A version repinned to a later publishing commit, at the same path and section.
    const later = "fedcba9876543210fedcba9876543210fedcba98";
    const repinned = profilesTtl.replace(
      `${commit}/${Docs}12-identity.md#pinned-key>`,
      `${later}/${Docs}12-identity.md#pinned-key>`,
    );
    expect(repinned).not.toBe(profilesTtl);
    expect(pinProblems(repinned, () => false, show, [...Publishing, later])).toEqual([
      `${pinned} is not pinned where the frozen list says`,
    ]);
    // The same with the second real publishing commit, and the other way round: the version
    // that commit published cannot be moved back to the first.
    const second = Publishing[1] as string;
    expect(
      pinProblems(
        profilesTtl.replace(
          `${commit}/${Docs}12-identity.md#pinned-key>`,
          `${second}/${Docs}12-identity.md#pinned-key>`,
        ),
        () => false,
      ),
    ).toEqual([`${pinned} is not pinned where the frozen list says`]);
    const onchain = `${NS}profile/settlement/x402-onchain/0.1`;
    const movedBack = profilesTtl.replace(
      `${second}/${Docs}18-commitments.md#x402-onchain>`,
      `${commit}/${Docs}18-commitments.md#x402-onchain>`,
    );
    expect(movedBack).not.toBe(profilesTtl);
    expect(pinProblems(movedBack, () => false)).toEqual([
      `${onchain} is not pinned where the frozen list says`,
    ]);
    // Read from git, the section is a heading at the second commit and is absent at the first.
    if (held(commit) && held(second))
      expect(pinProblems(movedBack)).toEqual([
        `${onchain} is not pinned where the frozen list says`,
        `${onchain} names a section that is not a heading at its commit`,
      ]);
  });

  it("reads the path, the heading and the digest from the pinned commit when it is held", () => {
    // Against a stand-in for git: these checks do not depend on what this checkout holds.
    const section = "### `pinned-key`\n\nText.\n";
    const table = "| `pinned-key` | Web address with a pinned key |\n";
    const fenced = "```\n### `pinned-key`\n```\n";
    expect(headingAnchors(section)).toEqual(["pinned-key"]);
    expect(headingAnchors(table)).toEqual([]);
    expect(headingAnchors(fenced)).toEqual([]);
    expect(headingAnchors("## 8.5 Describing & choosing, in RDF\n")).toEqual([
      "85-describing--choosing-in-rdf",
    ]);
    const pinned = `${NS}profile/identity/pinned-key/0.1`;
    const context = "https://w3id.org/jeswr/awp/context/v1";
    // Bytes made up for the stand-in, with the stated digest changed to theirs, so nothing is
    // read from the working tree.
    const contextBytes = new TextEncoder().encode('{"@context": {}}\n');
    const stated = objects(profiles, context, `${ANS}sha256`)[0] as string;
    const described = profilesTtl.replace(
      `"${stated}"`,
      `"${digestBytes(contextBytes).replace("sha-256:", "")}"`,
    );
    expect(described).not.toBe(profilesTtl);
    const only = (version: string, problems: string[]) =>
      problems.filter((problem) => problem.startsWith(`${version} `));
    const reading =
      (identity: string | undefined, bytes: Uint8Array | undefined): Show =>
      (_commit, path) =>
        path === `${Docs}12-identity.md`
          ? identity === undefined
            ? undefined
            : new TextEncoder().encode(identity)
          : path === `${Vocab}context/v1.jsonld`
            ? bytes
            : new Uint8Array();
    const all = () => true;
    expect(only(pinned, pinProblems(described, all, reading(section, contextBytes)))).toEqual([]);
    expect(only(context, pinProblems(described, all, reading(section, contextBytes)))).toEqual([]);
    // The slug in a table row, with no heading of that name.
    expect(only(pinned, pinProblems(described, all, reading(table, contextBytes)))).toEqual([
      `${pinned} names a section that is not a heading at its commit`,
    ]);
    // The path is not at the commit.
    expect(only(pinned, pinProblems(described, all, reading(undefined, contextBytes)))).toEqual([
      `${pinned} names a path that is not at its commit`,
    ]);
    // Other bytes than the digest states.
    expect(
      only(context, pinProblems(described, all, reading(section, new Uint8Array([1])))),
    ).toEqual([`${context} states a digest that is not of the bytes at its commit`]);
    // With the commit not held, none of the three is looked at.
    expect(pinProblems(described, () => false, reading(undefined, undefined))).toEqual([]);
    // In a checkout that holds a publishing commit, the real blobs are read.
    const heldHere = Publishing.filter(held);
    if (heldHere.length)
      expect(pinProblems(profilesTtl, (commit) => heldHere.includes(commit))).toEqual([]);
  });

  it("requires exactly one pin for a version of a profile and of a vocabulary", async () => {
    expect(await conforms(profilesTtl)).toBe(true);
    for (const [version, label] of [
      [`${NS}profile/identity/pinned-key/0.1`, "Version 0.1 of pinned-key"],
      [`${NS}vocab/reason-codes/0.1`, "Answerable Core reason codes, version 0.1"],
      ["https://w3id.org/jeswr/awp/context/v1", "The Answerable message context, version 1"],
    ] as const) {
      // Two pins.
      const doubled = await validate(
        `${profilesTtl}\n${prefixes}<${version}> ans:definedAt <https://example.org/other> .`,
      );
      expect(doubled.conforms, version).toBe(false);
      expect(doubled.results.map((result) => result.focusNode?.value)).toEqual([version]);
      // No pin.
      const at = profilesTtl.indexOf(`rdfs:label "${label}" ;`);
      expect(at, version).toBeGreaterThan(0);
      const rest = profilesTtl.slice(at);
      const without = profilesTtl.slice(0, at) + rest.replace(/ {4}ans:definedAt <[^>]+> ;\n/, "");
      expect(parseRdfSync(without).countQuads(version, `${ANS}definedAt`, null, null)).toBe(0);
      expect(parseRdfSync(without).countQuads(null, `${ANS}definedAt`, null, null)).toBe(69);
      const missing = await validate(without);
      expect(missing.conforms, version).toBe(false);
      expect(missing.results.map((result) => result.focusNode?.value)).toEqual([version]);
    }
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

  it("refuses a configuration that selects a version of a proposed profile (CORE-L-5)", async () => {
    const onchain = `${NS}profile/settlement/x402-onchain/0.1`;
    const depth = `<${Test}/depth> a <https://schema.org/PropertyValue> ;
        <https://schema.org/propertyID> <${NS}parameter/min-confirmations> ;
        <https://schema.org/value> "6" .`;
    // A settlement profile of the layer may be selected.
    const defined = configuration(`; ans:selects ${eleven}, <${NS}profile/settlement/x402/0.1>`);
    expect(await conforms(defined)).toBe(true);
    expect(identifierProblems(defined)).toEqual([]);
    // The proposed one may not, although its parameter is fixed and nothing else is wrong.
    const selected = `${configuration(`; ans:selects ${eleven}, <${onchain}> ; ans:parameter <${Test}/depth>`)}\n${depth}`;
    expect(identifierProblems(selected)).toEqual([]);
    const report = await validate(selected);
    expect(report.conforms).toBe(false);
    expect(report.results.map((result) => result.focusNode?.value)).toEqual([Test]);
    expect(report.results.map((result) => result.value?.value)).toEqual([
      `${NS}profile/settlement/x402-onchain`,
    ]);
    // The rule follows the mark, not the name: without the mark the same selection passes.
    const unmarked = selected.replace(
      "a ans:LayerProfile, ans:ProposedProfile, prof:Profile",
      "a ans:LayerProfile, prof:Profile",
    );
    expect(unmarked).not.toBe(selected);
    expect(await conforms(unmarked)).toBe(true);
    // Its parameter is described, with the values the section allows, and the version leaves it open.
    expect(
      objects(profiles, `${NS}parameter/min-confirmations`, `${ANS}allowedValue`).sort(),
    ).toEqual(["1", "12", "3", "32", "6"]);
    expect(objects(profiles, onchain, `${ANS}leavesOpen`)).toEqual([
      `${NS}parameter/min-confirmations`,
    ]);
    const section = spec("18-commitments.md");
    expect(section.slice(section.indexOf("**Depth.**"))).toContain("values are 1, 3, 6, 12 and 32");
    // No published configuration selects it.
    expect(profiles.countQuads(null, `${ANS}selects`, onchain, null)).toBe(0);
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
