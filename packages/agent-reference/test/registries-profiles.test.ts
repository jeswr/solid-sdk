// AUTHORED-BY Claude Fable 5.2 (Brief 60-46)
import { parseRdfSync } from "@jeswr/fetch-rdf";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync } from "fs";
import SHACLValidator from "rdf-validate-shacl";
import { describe, expect, it } from "vitest";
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
    // The overlay states SKOS and Dublin Core only: no rdfs:label, no class other than SKOS.
    for (const quad of registries.match(null, null, null)) {
      expect(quad.predicate.value, quad.subject.value).toMatch(
        /^http:\/\/www\.w3\.org\/2004\/02\/skos\/core#|^http:\/\/purl\.org\/dc\/terms\/source$|^http:\/\/www\.w3\.org\/1999\/02\/22-rdf-syntax-ns#type$/,
      );
      if (quad.predicate.value === `${RDF}type`)
        expect([`${SKOS}Concept`, `${SKOS}ConceptScheme`]).toContain(quad.object.value);
    }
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
    }
    for (const scheme of registries.getSubjects(`${RDF}type`, `${SKOS}ConceptScheme`, null)) {
      expect(objects(registries, scheme.value, `${SKOS}prefLabel`), scheme.value).toHaveLength(1);
      expect(
        registries.countQuads(null, `${SKOS}topConceptOf`, scheme, null),
        scheme.value,
      ).toBeGreaterThan(0);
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
      // The resource with the specification role points into the document the row is in.
      const artifacts = objects(profiles, row.iri, `${PROF}hasResource`).flatMap((resource) =>
        objects(profiles, resource, `${PROF}hasArtifact`),
      );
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
          .map(([layer, profile]) => `${NS}profile/${layer}/${profile}`)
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
        `${layer?.value.replace("/layer/", "/profile/")}/${row[2]}`,
      );
    }
  });

  const configuration = (body: string) =>
    `${profilesTtl}\n${prefixes}<https://example.org/config/test/0.1> a awp:Configuration ;
      rdfs:label "Test" ; dcterms:identifier "test/0.1" ; owl:versionInfo "0.1" ;
      dcterms:conformsTo <${NS}spec/core/0.7> ${body} .`;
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
    .map((profile) => `<${NS}profile/${profile}>`)
    .join(", ");

  it("accepts exactly one profile for each layer", async () => {
    const report = await validate(
      configuration(`; ans:selects ${ten}, <${NS}profile/identity/pinned-key>`),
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
        `; ans:selects ${ten}, <${NS}profile/identity/pinned-key>, <${NS}profile/identity/did>`,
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
            `, <${NS}profile/identity/pinned-key>`,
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
            `; ans:selects ${ten}, <${NS}profile/identity/pinned-key>, <${NS}profile/identity/unknown>`,
          ),
        )
      ).conforms,
    ).toBe(false);
    expect(
      (
        await validate(
          configuration(
            `; ans:selects ${ten}, <${NS}profile/identity/pinned-key>, <${NS}profile/settlement/rdf-order>, <${NS}profile/settlement/x402>`,
          ),
        )
      ).conforms,
    ).toBe(false);
    const withoutCore = configuration(
      `; ans:selects ${ten}, <${NS}profile/identity/pinned-key>`,
    ).replace(`dcterms:conformsTo <${NS}spec/core/0.7> `, "");
    expect((await validate(withoutCore)).conforms).toBe(false);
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
