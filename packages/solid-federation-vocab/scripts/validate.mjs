// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
//
// Validate the vocabulary sources:
//   1. parse every *.ttl with n3.Parser → confirm well-formed Turtle, count quads,
//      and assert every term carries the required rdfs:label / rdfs:comment /
//      rdfs:isDefinedBy.
//   2. parse + expand every *context*.jsonld with the `jsonld` library → confirm
//      the @context is a valid, processable JSON-LD context.
//
// This is the repo's test gate. RDF here goes through n3 / jsonld — never a
// bespoke parser (suite house rule).

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import jsonld from "jsonld";
import { Parser } from "n3";
import { validateSectorFixtures } from "./shacl-fixtures.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const OWL_ONTOLOGY = "http://www.w3.org/2002/07/owl#Ontology";

let failures = 0;
const fail = (msg) => {
  console.error(`  ✗ ${msg}`);
  failures += 1;
};
const ok = (msg) => console.log(`  ✓ ${msg}`);

const ttlFiles = readdirSync(ROOT).filter((f) => f.endsWith(".ttl"));
if (ttlFiles.length === 0) fail("no .ttl files found");

for (const file of ttlFiles) {
  console.log(`\nTurtle: ${file}`);
  const ttl = readFileSync(join(ROOT, file), "utf8");
  let quads;
  try {
    quads = new Parser({ baseIRI: `https://jeswr.org/ns/${file}` }).parse(ttl);
  } catch (err) {
    fail(`parse error: ${err.message}`);
    continue;
  }
  ok(`well-formed Turtle (${quads.length} quads)`);

  // SHACL profile sidecars (*.shacl.ttl) at ROOT are parsed for well-formedness
  // (real value) but NOT held to the term-hygiene rule below — their sh:NodeShapes
  // carry only rdfs:label, exactly like the sector .shacl.ttl sidecars, which this
  // gate never term-checks. Skip the label/comment/isDefinedBy + ontology-node
  // loop for them (mirrors the sectors/ convention).
  if (file.endsWith(".shacl.ttl") || file === "legacy-w3id-alignments.ttl") {
    ok("Profile or Mode-A sidecar — parsed without ontology term-hygiene checks");
    continue;
  }

  // Subjects that are typed but NOT the ontology node must have label + comment
  // + isDefinedBy. Re-used terms (isDefinedBy pointing elsewhere) still get a
  // label/comment restatement here, so the same assertion holds.
  const subjects = new Map(); // subject IRI -> { types:Set, preds:Set }
  for (const q of quads) {
    if (q.subject.termType !== "NamedNode") continue;
    const s = subjects.get(q.subject.value) ?? { types: new Set(), preds: new Set() };
    s.preds.add(q.predicate.value);
    if (q.predicate.value === RDF_TYPE) s.types.add(q.object.value);
    subjects.set(q.subject.value, s);
  }

  let termCount = 0;
  for (const [iri, info] of subjects) {
    if (info.types.has(OWL_ONTOLOGY)) continue; // ontology node — checked separately
    if (info.types.size === 0 && !iri.startsWith("https://jeswr.org/ns/")) continue;
    termCount += 1;
    for (const required of [`${RDFS}label`, `${RDFS}comment`, `${RDFS}isDefinedBy`]) {
      if (!info.preds.has(required)) {
        fail(`${iri} is missing <${required}>`);
      }
    }
  }
  if (termCount > 0)
    ok(`${termCount} term(s) each carry rdfs:label + rdfs:comment + rdfs:isDefinedBy`);

  // Ontology node sanity.
  const ontology = [...subjects].find(([, i]) => i.types.has(OWL_ONTOLOGY));
  if (!ontology) fail("no owl:Ontology node");
  else ok(`ontology node: ${ontology[0]}`);
}

const ctxFiles = readdirSync(ROOT).filter(
  (f) => f.endsWith("context.jsonld") || f === "context.jsonld",
);
if (ctxFiles.length === 0) fail("no *context.jsonld files found");

for (const file of ctxFiles) {
  console.log(`\nJSON-LD context: ${file}`);
  let doc;
  try {
    doc = JSON.parse(readFileSync(join(ROOT, file), "utf8"));
  } catch (err) {
    fail(`invalid JSON: ${err.message}`);
    continue;
  }
  if (!doc["@context"]) {
    fail("no @context key");
    continue;
  }
  // An id-only instance may expand to zero nodes without an error.
  const example = {
    "context.jsonld": ["App", "https://jeswr.org/ns/fed#App"],
    "fedcon-context.jsonld": ["Admission", "https://jeswr.org/fedcon#Admission"],
    "fedreg-context.jsonld": ["Registry", "https://jeswr.org/ns/fedreg#Registry"],
    "task-context.jsonld": ["Task", "http://www.w3.org/2005/01/wf/flow#Task"],
  }[file];
  if (!example) {
    fail(`Missing expansion example for ${file}`);
    continue;
  }
  try {
    const [type, expected] = example;
    const instance = { "@context": doc["@context"], id: "https://example.org/x", type };
    if (doc["@context"].title) instance.title = "sample";
    const expanded = await jsonld.expand(instance);
    if (
      expanded.length !== 1 ||
      expanded[0]["@id"] !== instance.id ||
      expanded[0]["@type"]?.[0] !== expected
    )
      fail(`Expected one ${expected} node with its original identifier`);
    else ok(`${type} expands to ${expected}`);
  } catch (err) {
    fail(`context expansion failed: ${err.message}`);
  }
}

// Check generated identity terms alongside the standard id keyword alias.
{
  const context = JSON.parse(
    readFileSync(join(ROOT, "docs/sectors/identity-context.jsonld"), "utf8"),
  );
  const ns = "https://jeswr.org/ns/sectors/identity#";
  const [node] = await jsonld.expand({
    ...context,
    id: "urn:example:name",
    type: "LegalName",
    additionalName: "Ash",
  });
  if (
    node?.["@id"] !== "urn:example:name" ||
    node["@type"]?.[0] !== ns + "LegalName" ||
    node[ns + "additionalName"]?.[0]?.["@value"] !== "Ash"
  )
    fail("Identity context lost the subject, class or additional name");
  else ok("Identity terms and the id alias expand together");
}

// Exercise the README's actual federation terms offline, using its client_id as the base.
{
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  const example = JSON.parse(readme.split("```json")[1].split("```")[0]);
  const context = JSON.parse(readFileSync(join(ROOT, "context.jsonld"), "utf8"));
  const [node] = await jsonld.expand({ ...example, ...context }, { base: example.client_id });
  const access = node?.["https://jeswr.org/ns/fed#access"]?.map((item) => item["@id"]) ?? [];
  const acl = "http://www.w3.org/ns/auth/acl#";
  if (access.length !== 2 || !access.includes(acl + "Read") || !access.includes(acl + "Write"))
    fail("README access modes must expand to the ACL Read and Write IRIs");
  else ok("README access modes expand to ACL IRIs");
}

{
  const index = readFileSync(join(ROOT, "docs/index.html"), "utf8");
  for (const route of ["health/diet", "environment"]) {
    for (const suffix of [".ttl", "-context.jsonld", ".html"]) {
      if (!index.includes(`href="sectors/${route}${suffix}"`))
        fail(`Missing sector link for ${route}${suffix}`);
    }
  }
  const core = readFileSync(join(ROOT, "docs/core.html"), "utf8");
  if (!core.includes('href="http://purl.org/nemo/gufo#"'))
    fail("Core must link to its gUFO import");
}

// -----------------------------------------------------------------------------
// Composed-context check: fedreg + fedcon are BOTH @protected and are designed to
// compose (a fedcon:Admission uses fedcon: terms AND reuses fedreg:assertedBy /
// fedreg:asserted). Expanding an Admission through the composed [fedreg, fedcon]
// context proves there is no protected-term-redefinition clash — the regression
// guard for the ConceptProposed alias (fedcon:Proposed is aliased ConceptProposed
// precisely so it does not collide with the @protected fedreg:Proposed).
// -----------------------------------------------------------------------------
{
  console.log("\nJSON-LD composed context: fedreg-context.jsonld + fedcon-context.jsonld");
  try {
    const fedreg = JSON.parse(readFileSync(join(ROOT, "fedreg-context.jsonld"), "utf8"))[
      "@context"
    ];
    const fedcon = JSON.parse(readFileSync(join(ROOT, "fedcon-context.jsonld"), "utf8"))[
      "@context"
    ];
    const admission = {
      "@context": [fedreg, fedcon],
      id: "https://registry.example/admissions/x",
      type: "Admission", // fedcon:Admission
      concept: "urn:concept:mb2example",
      conceptStatus: "ConceptProposed", // the disambiguated fedcon:Proposed alias
      assertedBy: "https://registry.example/card#me", // reused fedreg: term
      asserted: "2026-07-06T00:00:00Z", // reused fedreg: term
    };
    const expanded = await jsonld.expand(admission);
    const [node] = expanded;
    const statusIri = node?.["https://jeswr.org/fedcon#conceptStatus"]?.[0]?.["@id"];
    const assertedByIri = node?.["https://jeswr.org/ns/fedreg#assertedBy"]?.[0]?.["@id"];
    if (statusIri !== "https://jeswr.org/fedcon#Proposed")
      fail(`ConceptProposed did not expand to fedcon:Proposed (got ${statusIri})`);
    else if (assertedByIri !== "https://registry.example/card#me")
      fail(
        `reused fedreg:assertedBy did not expand in the composed context (got ${assertedByIri})`,
      );
    else ok("fedreg + fedcon @protected contexts compose + expand (no protected-term clash)");
  } catch (err) {
    fail(`composed fedreg+fedcon context expansion failed: ${err.message}`);
  }
}

// The widened OWL range must not turn existing compact dateTime strings into
// xsd:string values. Explicitly typed all-day value objects must still win.
console.log("\nJSON-LD: temporal context compatibility");
for (const [file, ns, properties] of [
  ["core-context.jsonld", "https://jeswr.org/ns/core#", ["validFrom", "validUntil"]],
  [
    "sectors/scheduling-context.jsonld",
    "https://jeswr.org/ns/sectors/scheduling#",
    ["startTime", "endTime", "dueTime", "until"],
  ],
]) {
  const context = JSON.parse(readFileSync(join(ROOT, "docs", file), "utf8"))["@context"];
  for (const property of properties) {
    for (const [value, datatype] of [
      ["2026-11-01T09:00:00Z", "dateTime"],
      [{ "@value": "2026-11-01", "@type": "xsd:date" }, "date"],
    ]) {
      try {
        const [expanded] = await jsonld.expand({
          "@context": context,
          id: "https://example.org/temporal",
          [property]: value,
        });
        const actual = expanded?.[`${ns}${property}`]?.[0]?.["@type"];
        if (actual !== `http://www.w3.org/2001/XMLSchema#${datatype}`)
          fail(`${file}: ${property} expected xsd:${datatype}, got ${actual}`);
        else ok(`${file}: ${property} preserves xsd:${datatype}`);
      } catch (err) {
        fail(`${file}: ${property} expansion failed: ${err.message}`);
      }
    }
  }
}

// Exercise every constrained sector, including advisory Warning/Info constraints.
console.log("\nSHACL: sector fixture gate");
try {
  await validateSectorFixtures(ROOT);
} catch (error) {
  fail(error.message);
}

console.log("");
if (failures > 0) {
  console.error(`VALIDATION FAILED — ${failures} problem(s).`);
  process.exit(1);
}
console.log("VALIDATION PASSED — all Turtle well-formed, all contexts expand.");
