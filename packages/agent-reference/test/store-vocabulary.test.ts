// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (store/v1.1)
import { parseRdf, parseRdfSync } from "@jeswr/fetch-rdf";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
import { expect, it } from "vitest";
import { digestBytes } from "../src/core/canonical.js";
import { readDocument } from "../src/wire/document.js";
import {
  REJECTION_CONTEXT,
  REJECTION_CONTEXT_SHA256,
  STORE_CONTEXT,
  STORE_CONTEXT_SHA256,
  STORE_CONTEXT_V1,
  storeDocumentLoader,
} from "../src/wire/store-contexts.js";

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const rdfs = "http://www.w3.org/2000/01/rdf-schema#";
const sh = "http://www.w3.org/ns/shacl#";
const read = (file: string) => readFileSync(new URL("../vocab/" + file, import.meta.url), "utf8");

it("defines the store classes, properties and context terms", () => {
  const ontology = parseRdfSync(read("answerable-stores.ttl"));
  const existing = parseRdfSync(read("answerable.ttl"));
  const shapes = parseRdfSync(read("answerable-stores.shacl.ttl"));
  expect(ontology.size).toBeGreaterThan(0);
  expect(
    ontology.countQuads(
      "https://w3id.org/jeswr/awp#approval-decision/timeout",
      rdf + "type",
      "http://www.w3.org/2002/07/owl#NamedIndividual",
      null,
    ),
  ).toBe(1);
  const reused = new Set([
    "http://www.w3.org/ns/prov#generatedAtTime",
    "http://www.w3.org/ns/prov#wasAttributedTo",
    "http://www.w3.org/ns/odrl/2/action",
    "http://www.w3.org/ns/odrl/2/hasPolicy",
    "http://www.w3.org/2000/01/rdf-schema#label",
    "https://w3id.org/security#controller",
    "https://www.w3.org/2018/credentials#validUntil",
    "http://www.w3.org/ns/prov#wasDerivedFrom",
    "https://schema.org/ItemList",
    "https://schema.org/PropertyValue",
    "https://schema.org/itemListElement",
    "https://schema.org/name",
    "https://schema.org/position",
    "https://schema.org/propertyID",
    "https://schema.org/value",
  ]);
  const defined = (iri: string) =>
    reused.has(iri) ||
    ontology.countQuads(iri, null, null, null) + existing.countQuads(iri, null, null, null) > 0;
  for (const term of ontology.getSubjects(rdf + "type", null, null)) {
    expect(ontology.countQuads(term, rdfs + "label", null, null), term.value).toBe(1);
    expect(ontology.countQuads(term, rdfs + "comment", null, null), term.value).toBe(1);
    if (ontology.countQuads(term, rdf + "type", rdf + "Property", null)) {
      expect(ontology.countQuads(term, rdfs + "domain", null, null), term.value).toBe(1);
      expect(ontology.countQuads(term, rdfs + "range", null, null), term.value).toBe(1);
    }
    if (ontology.countQuads(term, rdf + "type", "http://www.w3.org/2002/07/owl#Class", null))
      expect(shapes.countQuads(null, sh + "targetClass", term, null), term.value).toBe(1);
  }
  for (const path of shapes.getObjects(null, sh + "path", null))
    expect(defined(path.value), path.value).toBe(true);
  const context = JSON.parse(read("context/store-v1.jsonld"))["@context"];
  expect(context).toMatchObject({ "@version": 1.1, "@protected": true });
  expect(context).not.toHaveProperty("@base");
  expect(context).not.toHaveProperty("@vocab");
  for (const [key, value] of Object.entries(context)) {
    const iri = typeof value === "string" ? value : (value as { "@id"?: string })?.["@id"];
    if (iri && !iri.startsWith("@")) expect(defined(iri), key).toBe(true);
  }
});

it("pins the display context separately and refuses it on the wire", async () => {
  const bytes = read("context/store-v1.1.jsonld");
  expect(digestBytes(bytes)).toBe("sha-256:" + STORE_CONTEXT_SHA256);
  expect(await storeDocumentLoader.load(STORE_CONTEXT)).toEqual(JSON.parse(bytes));
  await expect(storeDocumentLoader.load("https://unbundled.example/")).rejects.toThrow(
    "context-not-accepted",
  );
  await expect(
    readDocument(
      JSON.stringify({ "@context": STORE_CONTEXT, "@id": "urn:message" }),
      "application/ld+json",
    ),
  ).resolves.toMatchObject({ ok: false, detail: "context-not-accepted" });
});

// A JSON object with a repeated key parses to its last value, silently. Count the raw keys.
function topLevelContextKeys(bytes: string): string[] {
  // store/v1 is one object; store/v1.1 is [base IRI, object].
  const at = Array.isArray(JSON.parse(bytes)["@context"]) ? 3 : 2;
  const keys: string[] = [];
  let depth = 0;
  let inContext = false;
  for (let i = 0; i < bytes.length; i++) {
    const char = bytes[i];
    if (char === '"') {
      const end = bytes.indexOf('"', i + 1);
      const token = bytes.slice(i + 1, end);
      const after = bytes.slice(end + 1).match(/^\s*:/);
      if (after && depth === 1 && token === "@context") inContext = true;
      else if (after && inContext && depth === at) keys.push(token);
      i = end;
    } else if (char === "{" || char === "[") depth++;
    else if (char === "}" || char === "]") {
      depth--;
      if (depth < 2) inContext = false;
    }
  }
  return keys;
}

it.each([
  "context/store-v1.jsonld",
  "context/store-v1.1.jsonld",
  "context/store-v1.2.jsonld",
  "context/store-v1.3.jsonld",
])("defines each term of %s once", (file) => {
  const keys = topLevelContextKeys(read(file));
  expect(keys.length).toBeGreaterThan(0);
  expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
});

it("keeps store/v1 byte-identical for views written before store/v1.1", async () => {
  // The digest store/v1 was published under before gate attribution was added.
  expect(digestBytes(read("context/store-v1.jsonld"))).toBe(
    "sha-256:aaf66ff803817027047e6168c1e403ff9ba72666bf507fe594a07b577a638e2c",
  );
  expect(await storeDocumentLoader.load(STORE_CONTEXT_V1)).toEqual(
    JSON.parse(read("context/store-v1.jsonld")),
  );
  const v11 = read("context/store-v1.1.jsonld");
  expect(digestBytes(v11)).toBe("sha-256:" + STORE_CONTEXT_SHA256);
  expect(await storeDocumentLoader.load(STORE_CONTEXT)).toEqual(JSON.parse(v11));
  // Every term store/v1.1 adds is defined by the vocabulary and none redefines a v1 term.
  const ontology = parseRdfSync(read("answerable-stores.ttl"));
  const [base, added] = JSON.parse(v11)["@context"];
  expect(base).toBe(STORE_CONTEXT_V1);
  const v1 = JSON.parse(read("context/store-v1.jsonld"))["@context"];
  for (const [key, value] of Object.entries(added as Record<string, unknown>)) {
    if (key.startsWith("@")) continue;
    expect(v1, key).not.toHaveProperty(key);
    const iri = typeof value === "string" ? value : (value as { "@id": string })["@id"];
    expect(ontology.countQuads(iri, null, null, null), key).toBeGreaterThan(0);
  }
});

it("pins the rejection extension to store/v1.1 and the typed store vocabulary", async () => {
  const bytes = read("context/store-v1.2.jsonld");
  expect(digestBytes(bytes)).toBe(
    "sha-256:35d6777b0d9576bf507e588aa0e3c5fdcd52a6a6e0ed1aeb1b62f704d1657fc1",
  );
  expect(digestBytes(bytes)).toBe("sha-256:" + REJECTION_CONTEXT_SHA256);
  expect(await storeDocumentLoader.load(REJECTION_CONTEXT)).toEqual(JSON.parse(bytes));
  const [base, terms] = JSON.parse(bytes)["@context"];
  expect(base).toBe(STORE_CONTEXT);
  const ontology = parseRdfSync(read("answerable-stores.ttl"));
  for (const [key, term] of Object.entries(terms)) {
    if (key.startsWith("@")) continue;
    const { "@id": iri, "@type": datatype } = term as { "@id": string; "@type": string };
    expect(ontology.countQuads(iri, rdfs + "range", datatype, null), key).toBe(1);
  }
});

it("reads committed views written under store/v1 to the same RDF as their Turtle", async () => {
  // Copied from a linked table written before store/v1.1; CI shards regenerate the tables.
  const { views } = JSON.parse(
    readFileSync(new URL("./fixtures/legacy/store-v1-views.json", import.meta.url), "utf8"),
  ) as { views: Record<string, { context: unknown; jsonld: string; turtle: string }> };
  expect(Object.keys(views).length).toBeGreaterThan(0);
  for (const view of Object.values(views)) {
    expect(view.context).toBe(STORE_CONTEXT_V1);
    const fromJson = await parseRdf(view.jsonld, "application/ld+json", {
      documentLoader: storeDocumentLoader,
    });
    const fromTurtle = await parseRdf(view.turtle, "text/turtle");
    expect(fromJson.size).toBeGreaterThan(0);
    expect(fromJson.size).toBe(fromTurtle.size);
  }
});
