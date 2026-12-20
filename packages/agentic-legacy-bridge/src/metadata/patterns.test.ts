// AUTHORED-BY Claude Fable 5
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  hashPatternDocument,
  KNOWN_PATTERN_HASHES,
  KNOWN_PATTERNS,
  knownPatternByHash,
  knownPatternHash,
  PROPOSE_TIMES_PATTERN_HASH,
  PROPOSE_TIMES_PATTERN_IRI,
  PROPOSE_TIMES_PATTERN_TURTLE,
  SENT_AT_PATTERN_HASH,
  SENT_AT_PATTERN_IRI,
  SENT_AT_PATTERN_TURTLE,
  verifyPatternDocument,
} from "./patterns.js";

describe("pattern hashes (Rule 3 — content addressing)", () => {
  it("the committed sent-at hash matches a recompute from the shape text", async () => {
    expect(await hashPatternDocument(SENT_AT_PATTERN_TURTLE)).toBe(SENT_AT_PATTERN_HASH);
  });
  it("the committed propose-times hash matches a recompute", async () => {
    expect(await hashPatternDocument(PROPOSE_TIMES_PATTERN_TURTLE)).toBe(
      PROPOSE_TIMES_PATTERN_HASH,
    );
  });
  it("hashes have the a2a-rdf sha256:<64 lowercase hex> shape", () => {
    for (const hash of [SENT_AT_PATTERN_HASH, PROPOSE_TIMES_PATTERN_HASH]) {
      expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
    expect(SENT_AT_PATTERN_HASH).not.toBe(PROPOSE_TIMES_PATTERN_HASH);
  });
  it("the hash pins the GRAPH, not the serialisation (RDFC-1.0 invariance)", async () => {
    // Same triples, different prose: comments + blank lines + spacing changes.
    const reformatted = `${SENT_AT_PATTERN_TURTLE}\n# a comment that is not a triple\n`;
    expect(await hashPatternDocument(reformatted)).toBe(SENT_AT_PATTERN_HASH);
  });
  it("a changed GRAPH changes the hash", async () => {
    const tampered = SENT_AT_PATTERN_TURTLE.replace('"sent-at"', '"sent-at-tampered"');
    expect(await hashPatternDocument(tampered)).not.toBe(SENT_AT_PATTERN_HASH);
  });
});

describe("verifyPatternDocument (fail-closed)", () => {
  it("accepts the genuine document", async () => {
    expect(await verifyPatternDocument(SENT_AT_PATTERN_TURTLE, SENT_AT_PATTERN_HASH)).toBe(true);
  });
  it("rejects a mismatched hash", async () => {
    expect(await verifyPatternDocument(SENT_AT_PATTERN_TURTLE, PROPOSE_TIMES_PATTERN_HASH)).toBe(
      false,
    );
  });
  it("never throws: malformed Turtle / malformed hash → false", async () => {
    expect(await verifyPatternDocument("not turtle at all <<<", SENT_AT_PATTERN_HASH)).toBe(false);
    expect(await verifyPatternDocument(SENT_AT_PATTERN_TURTLE, "sha256:nothex")).toBe(false);
    expect(await verifyPatternDocument(SENT_AT_PATTERN_TURTLE, "md5:abc")).toBe(false);
  });
});

describe("knownPatternHash (the pre-cached shape table)", () => {
  it("ships both patterns pre-cached", () => {
    expect(knownPatternHash(SENT_AT_PATTERN_IRI)).toBe(SENT_AT_PATTERN_HASH);
    expect(knownPatternHash(PROPOSE_TIMES_PATTERN_IRI)).toBe(PROPOSE_TIMES_PATTERN_HASH);
    expect(KNOWN_PATTERN_HASHES.size).toBe(2);
  });
  it("returns undefined for an unknown pattern", () => {
    expect(knownPatternHash("https://evil.example/patterns/fake")).toBeUndefined();
  });
});

describe("KNOWN_PATTERNS — the versioned registry (sst-ild.12 phase 1)", () => {
  const SentAtLiteral = "sha256:1e0271727a8bb1d3f9ccd4cd4553c36c2490b70e31cc1aac193a3a440d27e45e";
  const ProposeTimesLiteral =
    "sha256:34f2e9a3395d6732adab7ea62c266fa5e03025b71ab1c685f3266d22f90be489";

  it("pins both committed hashes to the literal values in PROTOCOL.md", () => {
    expect(SENT_AT_PATTERN_HASH).toBe(SentAtLiteral);
    expect(PROPOSE_TIMES_PATTERN_HASH).toBe(ProposeTimesLiteral);
    const protocol = readFileSync(new URL("../../PROTOCOL.md", import.meta.url), "utf8");
    expect(protocol).toContain(`\`${SENT_AT_PATTERN_IRI}\` | \`${SentAtLiteral}\``);
    expect(protocol).toContain(`\`${PROPOSE_TIMES_PATTERN_IRI}\` | \`${ProposeTimesLiteral}\``);
  });

  it("keeps the generation-1 IRIs on the legacy w3id home", () => {
    expect(SENT_AT_PATTERN_IRI).toBe("https://w3id.org/jeswr/agentic/patterns/sent-at");
    expect(PROPOSE_TIMES_PATTERN_IRI).toBe("https://w3id.org/jeswr/agentic/patterns/propose-times");
    expect(KNOWN_PATTERNS).toEqual([
      { iri: SENT_AT_PATTERN_IRI, hash: SentAtLiteral, name: "sent-at", generation: 1 },
      {
        iri: PROPOSE_TIMES_PATTERN_IRI,
        hash: ProposeTimesLiteral,
        name: "propose-times",
        generation: 1,
      },
    ]);
    expect(Object.isFrozen(KNOWN_PATTERNS)).toBe(true);
    for (const pattern of KNOWN_PATTERNS) expect(Object.isFrozen(pattern)).toBe(true);
  });

  it("derives KNOWN_PATTERN_HASHES and knownPatternHash from KNOWN_PATTERNS", () => {
    expect([...KNOWN_PATTERN_HASHES]).toEqual(KNOWN_PATTERNS.map((p) => [p.iri, p.hash]));
    for (const pattern of KNOWN_PATTERNS) expect(knownPatternHash(pattern.iri)).toBe(pattern.hash);
  });

  it("knownPatternByHash round-trips and refuses an unknown hash", () => {
    for (const pattern of KNOWN_PATTERNS) expect(knownPatternByHash(pattern.hash)).toBe(pattern);
    expect(knownPatternByHash(`sha256:${"0".repeat(64)}`)).toBeUndefined();
    expect(knownPatternByHash("")).toBeUndefined();
    expect(knownPatternByHash(SENT_AT_PATTERN_IRI)).toBeUndefined();
    expect(knownPatternByHash(SentAtLiteral.toUpperCase())).toBeUndefined();
  });

  it("never normalises before hashing: a canonical-respelled document is a different document", async () => {
    const respelled = SENT_AT_PATTERN_TURTLE.split("https://w3id.org/jeswr/agentic#").join(
      "https://jeswr.org/ns/agentic#",
    );
    expect(respelled).not.toBe(SENT_AT_PATTERN_TURTLE);
    const hash = await hashPatternDocument(respelled);
    expect(hash).not.toBe(SENT_AT_PATTERN_HASH);
    expect(await verifyPatternDocument(respelled, SENT_AT_PATTERN_HASH)).toBe(false);
    expect(knownPatternByHash(hash)).toBeUndefined();
    // The legacy document still verifies byte-for-byte.
    expect(await verifyPatternDocument(SENT_AT_PATTERN_TURTLE, SENT_AT_PATTERN_HASH)).toBe(true);
    expect(
      await verifyPatternDocument(PROPOSE_TIMES_PATTERN_TURTLE, PROPOSE_TIMES_PATTERN_HASH),
    ).toBe(true);
  });
});
