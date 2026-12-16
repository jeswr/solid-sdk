// AUTHORED-BY Claude Opus 5.5
import { vocab } from "@jeswr/agentic-legacy-bridge";
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import { readInboundContext, readInterpretations } from "./interpretations.js";

const { namedNode, literal, quad } = DataFactory;
const LEGACY = "https://w3id.org/jeswr/agentic#";
const CANONICAL = "https://jeswr.org/ns/agentic#";
const ANCHOR = "urn:agentic:raw:abc123";
const NODE = "https://pod.example/inbox/m.ttl#interp-1";

/** An inbound-message graph whose agentic terms are spelled with `ns`. */
function graph(ns: string, securityBearing = "false"): Store {
  const agentic = (local: string) => namedNode(`${ns}${local}`);
  return new Store([
    quad(namedNode(ANCHOR), namedNode(vocab.RDF_TYPE), agentic("RawInboundMessage")),
    quad(namedNode(ANCHOR), agentic("channel"), literal("email")),
    quad(namedNode(NODE), namedNode(vocab.RDF_TYPE), agentic("Interpretation")),
    quad(namedNode(NODE), agentic("confidence"), literal("1")),
    quad(namedNode(NODE), agentic("calibration"), agentic("Calibrated")),
    quad(namedNode(NODE), agentic("interpretationMethod"), agentic("Deterministic")),
    quad(namedNode(NODE), agentic("assertsSubject"), namedNode(ANCHOR)),
    quad(namedNode(NODE), agentic("assertsPredicate"), namedNode(vocab.SCHEMA_START_TIME)),
    quad(namedNode(NODE), agentic("assertsObject"), literal("2026-07-08T14:00:00Z")),
    quad(namedNode(NODE), agentic("securityBearing"), literal(securityBearing)),
  ]);
}

describe("readInterpretations / readInboundContext dual-read (sst-ild.12 phase 1)", () => {
  it("reads a canonical-spelled graph equal to the legacy one, in the write spelling", () => {
    const legacy = readInterpretations(graph(LEGACY));
    expect(legacy).toHaveLength(1);
    expect(legacy[0]?.calibration).toBe(vocab.AGENTIC_CALIBRATED);
    expect(legacy[0]?.method).toBe(vocab.AGENTIC_DETERMINISTIC);
    expect(readInterpretations(graph(CANONICAL))).toEqual(legacy);
    expect(readInboundContext(graph(CANONICAL))).toEqual(readInboundContext(graph(LEGACY)));
    expect(readInboundContext(graph(CANONICAL))).toEqual({ rawAnchor: ANCHOR, channel: "email" });
  });

  it("reads a canonical-only securityBearing flag (no fail-open)", () => {
    const store = graph(LEGACY);
    store.removeQuads(
      store.getQuads(namedNode(NODE), namedNode(vocab.AGENTIC_SECURITY_BEARING), null, null),
    );
    store.addQuad(namedNode(NODE), namedNode(`${CANONICAL}securityBearing`), literal("true"));
    expect(readInterpretations(store)[0]?.securityBearing).toBe(true);
  });

  it("yields nothing from a graph whose securityBearing conflicts across spellings", () => {
    const store = graph(LEGACY, "true");
    store.addQuad(namedNode(NODE), namedNode(`${CANONICAL}securityBearing`), literal("false"));
    expect(readInterpretations(store)).toEqual([]);
    expect(readInboundContext(store)).toEqual({});
  });
});
