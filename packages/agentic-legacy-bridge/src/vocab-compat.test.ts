// AUTHORED-BY Claude Opus 5.5
import type { Quad } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  AGENTIC,
  CANONICAL_AGENTIC_NS,
  canonicalAgenticIri,
  LEGACY_AGENTIC_NS,
  legacyAgenticIri,
  writeSpellingAgenticIri,
} from "./vocab.js";
import { normalizeAgenticDataset } from "./vocab-compat.js";

const { namedNode, literal, blankNode, quad, defaultGraph } = DataFactory;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const XSD_BOOLEAN = "http://www.w3.org/2001/XMLSchema#boolean";
const S = "https://alice.example/proposals/p1.ttl#it";

/** Build a store whose agentic terms are spelled with `ns`. */
function record(ns: string, extra: Quad[] = []): Store {
  return new Store([
    quad(namedNode(S), namedNode(RDF_TYPE), namedNode(`${ns}ActionProposal`)),
    quad(namedNode(S), namedNode(`${ns}proposalStatus`), namedNode(`${ns}Pending`)),
    quad(
      namedNode(S),
      namedNode(`${ns}confirmationRequired`),
      literal("true", namedNode(XSD_BOOLEAN)),
    ),
    quad(namedNode(`${ns}someNode`), namedNode(`${ns}note`), literal("hello")),
    ...extra,
  ]);
}

function sorted(store: Store): string[] {
  return store
    .getQuads(null, null, null, null)
    .map(
      (q) =>
        `${q.subject.value} ${q.predicate.value} ${q.object.termType}:${q.object.value} ${q.graph.value}`,
    )
    .sort();
}

describe("agentic namespace helpers (sst-ild.12 phase 1)", () => {
  it("keeps the legacy spelling as the write namespace", () => {
    expect(LEGACY_AGENTIC_NS).toBe("https://w3id.org/jeswr/agentic#");
    expect(CANONICAL_AGENTIC_NS).toBe("https://jeswr.org/ns/agentic#");
    expect(AGENTIC).toBe(LEGACY_AGENTIC_NS);
  });

  it("re-spells only the two exact # bases", () => {
    expect(canonicalAgenticIri(`${LEGACY_AGENTIC_NS}Pending`)).toBe(
      `${CANONICAL_AGENTIC_NS}Pending`,
    );
    expect(legacyAgenticIri(`${CANONICAL_AGENTIC_NS}Pending`)).toBe(`${LEGACY_AGENTIC_NS}Pending`);
    expect(canonicalAgenticIri(`${CANONICAL_AGENTIC_NS}Pending`)).toBe(
      `${CANONICAL_AGENTIC_NS}Pending`,
    );
    expect(legacyAgenticIri(`${LEGACY_AGENTIC_NS}Pending`)).toBe(`${LEGACY_AGENTIC_NS}Pending`);
    expect(writeSpellingAgenticIri(`${CANONICAL_AGENTIC_NS}Pending`)).toBe(`${AGENTIC}Pending`);
    expect(writeSpellingAgenticIri(`${LEGACY_AGENTIC_NS}Pending`)).toBe(`${AGENTIC}Pending`);
    for (const other of [
      "https://w3id.org/jeswr/agentic/patterns/sent-at",
      "https://w3id.org/jeswr/a2a-rdf/v1/protocolHash",
      "https://w3id.org/jeswr/awp#Profile",
      "https://jeswr.org/ns/agentic/patterns/sent-at",
      "https://jeswr.org/ns/a2a#x",
      "urn:agentic:raw:abc",
      "https://evil.example/https://w3id.org/jeswr/agentic#Pending",
    ]) {
      expect(canonicalAgenticIri(other)).toBe(other);
      expect(legacyAgenticIri(other)).toBe(other);
      expect(writeSpellingAgenticIri(other)).toBe(other);
    }
  });
});

describe("normalizeAgenticDataset", () => {
  it("normalises legacy-only, canonical-only and mixed graphs to the same store", () => {
    const legacy = normalizeAgenticDataset(record(LEGACY_AGENTIC_NS));
    const canonical = normalizeAgenticDataset(record(CANONICAL_AGENTIC_NS));
    const mixed = normalizeAgenticDataset(
      new Store([
        quad(namedNode(S), namedNode(RDF_TYPE), namedNode(`${CANONICAL_AGENTIC_NS}ActionProposal`)),
        quad(
          namedNode(S),
          namedNode(`${LEGACY_AGENTIC_NS}proposalStatus`),
          namedNode(`${CANONICAL_AGENTIC_NS}Pending`),
        ),
        quad(
          namedNode(S),
          namedNode(`${CANONICAL_AGENTIC_NS}confirmationRequired`),
          literal("true", namedNode(XSD_BOOLEAN)),
        ),
        quad(
          namedNode(`${CANONICAL_AGENTIC_NS}someNode`),
          namedNode(`${LEGACY_AGENTIC_NS}note`),
          literal("hello"),
        ),
      ]),
    );
    expect(legacy).toBeDefined();
    expect(canonical).toBeDefined();
    expect(mixed).toBeDefined();
    if (!legacy || !canonical || !mixed) return;
    expect(sorted(canonical)).toEqual(sorted(legacy));
    expect(sorted(mixed)).toEqual(sorted(legacy));
    // The result is in the write spelling: no canonical IRI survives.
    expect(sorted(canonical).join("\n")).not.toContain(CANONICAL_AGENTIC_NS);
    expect(legacy.size).toBe(4);
  });

  it("returns a new store and never mutates the input", () => {
    const input = record(CANONICAL_AGENTIC_NS);
    const before = sorted(input);
    const out = normalizeAgenticDataset(input);
    expect(out).not.toBe(input);
    expect(sorted(input)).toEqual(before);
  });

  it("fails closed when one predicate has different objects under the two spellings", () => {
    // legacy proposalStatus Pending + canonical proposalStatus Confirmed
    const store = record(LEGACY_AGENTIC_NS, [
      quad(
        namedNode(S),
        namedNode(`${CANONICAL_AGENTIC_NS}proposalStatus`),
        namedNode(`${CANONICAL_AGENTIC_NS}Confirmed`),
      ),
    ]);
    expect(normalizeAgenticDataset(store)).toBeUndefined();
  });

  it("fails closed on a fail-open boolean read with conflicting values (confirmationRequired)", () => {
    const store = record(LEGACY_AGENTIC_NS, [
      quad(
        namedNode(S),
        namedNode(`${CANONICAL_AGENTIC_NS}confirmationRequired`),
        literal("false", namedNode(XSD_BOOLEAN)),
      ),
    ]);
    expect(normalizeAgenticDataset(store)).toBeUndefined();
  });

  it("fails closed when one spelling's object set is a strict superset of the other's", () => {
    const store = record(LEGACY_AGENTIC_NS, [
      quad(
        namedNode(S),
        namedNode(`${CANONICAL_AGENTIC_NS}proposalStatus`),
        namedNode(`${LEGACY_AGENTIC_NS}Pending`),
      ),
      quad(
        namedNode(S),
        namedNode(`${CANONICAL_AGENTIC_NS}proposalStatus`),
        namedNode(`${LEGACY_AGENTIC_NS}Confirmed`),
      ),
    ]);
    expect(normalizeAgenticDataset(store)).toBeUndefined();
  });

  it("detects a conflict whose subject is itself spelled two ways", () => {
    const store = new Store([
      quad(
        namedNode(`${LEGACY_AGENTIC_NS}node`),
        namedNode(`${LEGACY_AGENTIC_NS}note`),
        literal("a"),
      ),
      quad(
        namedNode(`${CANONICAL_AGENTIC_NS}node`),
        namedNode(`${CANONICAL_AGENTIC_NS}note`),
        literal("b"),
      ),
    ]);
    expect(normalizeAgenticDataset(store)).toBeUndefined();
  });

  it("detects a conflict across named graphs (keyed by subject, stricter)", () => {
    const store = new Store([
      quad(
        namedNode(S),
        namedNode(`${LEGACY_AGENTIC_NS}note`),
        literal("a"),
        namedNode("https://g.example/1"),
      ),
      quad(
        namedNode(S),
        namedNode(`${CANONICAL_AGENTIC_NS}note`),
        literal("b"),
        namedNode("https://g.example/2"),
      ),
    ]);
    expect(normalizeAgenticDataset(store)).toBeUndefined();
  });

  it("distinguishes literals by datatype and language when comparing", () => {
    const typed = new Store([
      quad(
        namedNode(S),
        namedNode(`${LEGACY_AGENTIC_NS}spend`),
        literal("1", namedNode(XSD_BOOLEAN)),
      ),
      quad(namedNode(S), namedNode(`${CANONICAL_AGENTIC_NS}spend`), literal("1")),
    ]);
    expect(normalizeAgenticDataset(typed)).toBeUndefined();
    const lang = new Store([
      quad(namedNode(S), namedNode(`${LEGACY_AGENTIC_NS}note`), literal("hi", "en")),
      quad(namedNode(S), namedNode(`${CANONICAL_AGENTIC_NS}note`), literal("hi", "fr")),
    ]);
    expect(normalizeAgenticDataset(lang)).toBeUndefined();
  });

  it("collapses identical statements under both spellings to one quad", () => {
    const store = record(LEGACY_AGENTIC_NS, [
      quad(
        namedNode(S),
        namedNode(`${CANONICAL_AGENTIC_NS}proposalStatus`),
        namedNode(`${CANONICAL_AGENTIC_NS}Pending`),
      ),
      quad(
        namedNode(S),
        namedNode(`${CANONICAL_AGENTIC_NS}confirmationRequired`),
        literal("true", namedNode(XSD_BOOLEAN)),
      ),
    ]);
    const out = normalizeAgenticDataset(store);
    expect(out).toBeDefined();
    expect(out?.size).toBe(4);
    expect(out?.getObjects(namedNode(S), namedNode(`${AGENTIC}proposalStatus`), null)).toHaveLength(
      1,
    );
  });

  it("accepts mixed spelling of rdf:type objects (they collapse)", () => {
    const store = new Store([
      quad(namedNode(S), namedNode(RDF_TYPE), namedNode(`${LEGACY_AGENTIC_NS}ActionProposal`)),
      quad(namedNode(S), namedNode(RDF_TYPE), namedNode(`${CANONICAL_AGENTIC_NS}ActionProposal`)),
      quad(namedNode(S), namedNode(RDF_TYPE), namedNode("https://schema.org/Action")),
    ]);
    const out = normalizeAgenticDataset(store);
    expect(
      out
        ?.getObjects(namedNode(S), namedNode(RDF_TYPE), null)
        .map((o) => o.value)
        .sort(),
    ).toEqual(["https://schema.org/Action", `${AGENTIC}ActionProposal`]);
  });

  it("leaves literals whose text is an agentic IRI untouched", () => {
    const text = `${CANONICAL_AGENTIC_NS}Pending`;
    const out = normalizeAgenticDataset(
      new Store([quad(namedNode(S), namedNode("https://schema.org/text"), literal(text))]),
    );
    const [obj] = out?.getObjects(namedNode(S), namedNode("https://schema.org/text"), null) ?? [];
    expect(obj?.termType).toBe("Literal");
    expect(obj?.value).toBe(text);
  });

  it("leaves non-agentic w3id.org/jeswr IRIs untouched", () => {
    const hash = "https://w3id.org/jeswr/a2a-rdf/v1/protocolHash";
    const pattern = "https://w3id.org/jeswr/agentic/patterns/sent-at";
    const out = normalizeAgenticDataset(
      new Store([
        quad(namedNode(S), namedNode(hash), literal("sha256:00")),
        quad(namedNode(S), namedNode("http://purl.org/dc/terms/conformsTo"), namedNode(pattern)),
      ]),
    );
    expect(out?.getObjects(namedNode(S), namedNode(hash), null)).toHaveLength(1);
    expect(out?.getObjects(namedNode(S), null, namedNode(pattern))).toHaveLength(0);
    expect(out?.getSubjects(null, namedNode(pattern), null)).toHaveLength(1);
  });

  it("rewrites subject, object and graph positions; leaves blank nodes alone", () => {
    const b = blankNode("b1");
    const out = normalizeAgenticDataset(
      new Store([
        quad(
          namedNode(`${CANONICAL_AGENTIC_NS}subj`),
          namedNode("https://schema.org/about"),
          namedNode(`${CANONICAL_AGENTIC_NS}obj`),
          namedNode(`${CANONICAL_AGENTIC_NS}graph`),
        ),
        quad(b, namedNode(`${CANONICAL_AGENTIC_NS}note`), literal("x"), defaultGraph()),
      ]),
    );
    expect(out).toBeDefined();
    const all = out?.getQuads(null, null, null, null) ?? [];
    const first = all.find((q) => q.predicate.value === "https://schema.org/about");
    expect(first?.subject.value).toBe(`${AGENTIC}subj`);
    expect(first?.object.value).toBe(`${AGENTIC}obj`);
    expect(first?.graph.value).toBe(`${AGENTIC}graph`);
    const second = all.find((q) => q.predicate.value === `${AGENTIC}note`);
    expect(second?.subject.termType).toBe("BlankNode");
    expect(second?.subject.value).toBe(b.value);
  });

  it("accepts an empty dataset", () => {
    expect(normalizeAgenticDataset(new Store())?.size).toBe(0);
  });
});
