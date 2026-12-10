// AUTHORED-BY Claude Opus 5.5
// Pins the int6 pr532 F5/F6/F11 behaviours of the generated model (bead sst-yov8). Each
// expectation is listed under "Exact divergences" in the README.
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  buildComment,
  buildVersion,
  type DocumentComment,
  type DocumentVersion,
  parseDocument,
  readComment,
  readVersion,
} from "../src/index.js";

const url = "https://pod.example/docs/plan.ttl";
const legacy = "https://w3id.org/jeswr/pod-docs#";
const PD = "https://jeswr.org/ns/pod-docs#";
const OA = "http://www.w3.org/ns/oa#";
const DCT = "http://purl.org/dc/terms/";
function graph(body: string) {
  return new Store(
    new Parser({ baseIRI: url }).parse(`
    @prefix pd: <${PD}> . @prefix dct: <${DCT}> . @prefix oa: <${OA}> .
    @prefix schema: <https://schema.org/> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
    ${body}`),
  );
}
/** `base` with every `predicate` value replaced by the triples in `body`. */
function replace(base: Store, predicate: string, body: string): Store {
  const dataset = new Store([...base]);
  for (const quad of [...dataset.match(null, DataFactory.namedNode(predicate))])
    dataset.delete(quad);
  dataset.addQuads([...graph(body)]);
  return dataset;
}
const reply: DocumentComment = {
  url: `${url}/comment.ttl`,
  etag: null,
  text: "hello",
  creator: "https://pod.example/#me",
  created: "2026-11-11T12:00:00.000Z",
  target: url,
  kind: "reply",
  resolved: true,
};
const version: DocumentVersion = {
  url,
  snapshot: `${url}.bin`,
  kind: "named",
  created: "2026-11-11T12:00:00.000Z",
  creator: "https://pod.example/#me",
  name: "Draft",
};

describe("generated alias fallback (F5)", () => {
  it("falls back to a legacy alias when the canonical value is one malformed term", () => {
    const data = parseDocument(
      url,
      graph(`<#it> a pd:Document ; pd:updateLog "oops" ; <${legacy}updateLog> <plan/updates-old/> ;
        schema:wordCount "abc" ; <http://schema.org/wordCount> 5 .`),
    );
    expect(data?.updateLog).toBe("https://pod.example/docs/plan/updates-old/");
    expect(data?.wordCount).toBe(5);
  });
  it("does not fall back when the canonical value is ambiguous (two values)", () => {
    const data = parseDocument(
      url,
      graph(`<#it> a pd:Document ; pd:updateLog <plan/a/>, <plan/b/> ;
        <${legacy}updateLog> <plan/updates-old/> .`),
    );
    expect(data?.updateLog).toBeUndefined();
  });
  it("never falls back for body/format: a present canonical body wins (views.ts bridge)", () => {
    const data = parseDocument(
      url,
      graph(`<#it> a pd:Document ; pd:body "current"@en ; <${legacy}body> "stale" .`),
    );
    expect(data?.body).toBe("current");
  });
});

describe("comment and version divergences from the hand-written model (F6)", () => {
  it("reads a plain-string or two-valued pd:resolved as unresolved", () => {
    const resolved = `${PD}resolved`;
    const read = (value: string) =>
      readComment(
        reply.url,
        replace(buildComment(reply), resolved, `<${reply.url}> pd:resolved ${value} .`),
        null,
      ).resolved;
    expect(read("true")).toBe(true);
    for (const value of [`"true"`, "true, false"]) expect(read(value)).toBe(false);
  });
  it("rejects a comment with two oa:hasTarget values or an xsd:date creation date", () => {
    const base = buildComment(reply);
    expect(() =>
      readComment(
        reply.url,
        replace(base, `${OA}hasTarget`, `<${reply.url}> oa:hasTarget <${url}>, <${url}#x> .`),
        null,
      ),
    ).toThrow("Malformed comment");
    expect(() =>
      readComment(
        reply.url,
        replace(base, `${DCT}created`, `<${reply.url}> dct:created "2026-11-11"^^xsd:date .`),
        null,
      ),
    ).toThrow("Malformed comment");
  });
  it("reads a version with two creators without a creator, and rejects an xsd:date one", () => {
    const base = buildVersion(version);
    const { creator: _dropped, ...rest } = version;
    expect({
      url,
      ...readVersion(
        url,
        replace(
          base,
          `${DCT}creator`,
          `<${url}> dct:creator <https://pod.example/#me>, <https://pod.example/#you> .`,
        ),
      ),
    }).toEqual(rest);
    expect(() =>
      readVersion(
        url,
        replace(base, `${DCT}created`, `<${url}> dct:created "2026-11-11"^^xsd:date .`),
      ),
    ).toThrow("Malformed document version");
  });
});

describe("comment anchor bounds (F11)", () => {
  const root: DocumentComment = {
    ...reply,
    target: `${url}#it`,
    kind: "root",
    resolved: false,
    anchor: { exact: "q", prefix: "", suffix: "", start: "1", end: "2" },
  };
  const anchored = (anchor: NonNullable<DocumentComment["anchor"]>) =>
    readComment(root.url, buildComment({ ...root, anchor }), null);
  it("truncates context to 32 code points and accepts quotes and positions at their limits", () => {
    const read = anchored({
      exact: "x".repeat(10_000),
      prefix: `${"a".repeat(40)}😀`,
      suffix: `😀${"b".repeat(40)}`,
      start: "s".repeat(1_024),
      end: "e".repeat(1_024),
    });
    expect(Array.from(read.anchor?.prefix ?? "")).toHaveLength(32);
    expect(read.anchor?.prefix.endsWith("😀")).toBe(true);
    expect(read.anchor?.suffix.startsWith("😀")).toBe(true);
    expect(Array.from(read.anchor?.suffix ?? "")).toHaveLength(32);
  });
  it.each([
    { exact: "x".repeat(10_001), start: "1", end: "2" },
    { exact: "q", start: "s".repeat(1_025), end: "2" },
    { exact: "q", start: "1", end: "e".repeat(1_025) },
  ])("rejects an over-long quote or position", ({ exact, start, end }) => {
    expect(() => anchored({ exact, prefix: "", suffix: "", start, end })).toThrow(
      "Malformed comment anchor",
    );
  });
});
