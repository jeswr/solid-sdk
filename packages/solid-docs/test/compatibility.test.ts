// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  buildComment,
  buildDocument,
  buildVersion,
  type DocumentComment,
  DocumentDoc,
  type DocumentVersion,
  parseDocument,
  RevisionDoc,
  readComment,
  readVersion,
  revisionSubject,
  setCommentAnchor,
  setCommentResolution,
  setCommentText,
} from "../src/index.js";

const url = "https://pod.example/docs/plan.ttl";
const legacy = "https://w3id.org/jeswr/pod-docs#";
function graph(body: string) {
  return new Store(
    new Parser({ baseIRI: url }).parse(`
    @prefix pd: <https://jeswr.org/ns/pod-docs#> .
    @prefix dct: <http://purl.org/dc/terms/> .
    @prefix prov: <http://www.w3.org/ns/prov#> .
    @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
    @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
    ${body}`),
  );
}

describe("Exact divergences", () => {
  const root: DocumentComment = {
    url: `${url}/root.ttl`,
    etag: null,
    text: "Review",
    creator: "https://pod.example/#me",
    created: "2026-11-11T12:00:00.000Z",
    target: `${url}#it`,
    kind: "root",
    resolved: true,
    anchor: { exact: "quote", prefix: "", suffix: "", start: "1", end: "2" },
  };
  it("keeps old roots and replies unchanged and round trips mentions as WebID sets", () => {
    const webId = "https://other.example/profile#me";
    for (const entry of [
      root,
      { ...root, kind: "reply" as const, target: root.url, anchor: undefined },
    ]) {
      const dataset = buildComment(entry);
      expect(readComment(entry.url, dataset, null)).toEqual(entry);
      dataset.addQuads([...graph(`<${entry.url}> <http://schema.org/mentions> <${webId}> .`)]);
      const parsed = readComment(entry.url, dataset, null);
      expect(parsed.mentions).toEqual([webId]);
      const rebuilt = buildComment({ ...parsed, mentions: [webId, webId, entry.creator] });
      expect(rebuilt.getQuads(null, "https://schema.org/mentions", null, null)).toHaveLength(2);
      expect(new Set(readComment(entry.url, rebuilt, null).mentions)).toEqual(
        new Set([webId, entry.creator]),
      );
    }
  });
  it("writes PROV alongside old resolution fields and timestamps edits without losing mentions", () => {
    const now = new Date(root.created);
    const dataset = buildComment({ ...root, resolved: false, mentions: [root.creator] });
    setCommentResolution(root.url, dataset, true, root.creator, now);
    const prov = "http://www.w3.org/ns/prov#";
    expect(dataset.getQuads(root.url, `${prov}wasInvalidatedBy`, root.creator, null)).toHaveLength(
      1,
    );
    dataset.removeQuads(
      dataset.getQuads(root.url, "https://jeswr.org/ns/pod-docs#resolved", null, null),
    );
    expect(readComment(root.url, dataset, null).resolved).toBe(true);
    setCommentText(root.url, dataset, "Fixed", now);
    expect(
      dataset.getQuads(root.url, "http://purl.org/dc/terms/modified", null, null)[0]?.object.value,
    ).toBe(root.created);
    setCommentResolution(root.url, dataset, false, root.creator, now);
    expect([...dataset].filter((q) => q.predicate.value.startsWith(prov))).toHaveLength(0);
    expect(readComment(root.url, dataset, null)).toMatchObject({
      text: "Fixed",
      resolved: false,
      mentions: [root.creator],
    });
  });
  it("refreshes a root selector without replacing other annotation properties", () => {
    const data = buildComment({ ...root, mentions: [root.creator] });
    const anchor = { exact: "updated", prefix: "abc", suffix: "def", start: "one", end: "two" };
    setCommentAnchor(root.url, data, anchor);
    expect(readComment(root.url, data, null)).toEqual({
      ...root,
      anchor,
      mentions: [root.creator],
    });
    const reply = buildComment({ ...root, kind: "reply", anchor: undefined });
    expect(() => setCommentAnchor(root.url, reply, anchor)).toThrow("anchor");
  });
  it("preserves resolution when rebuilding comments", () => {
    expect(readComment(root.url, buildComment(root), null)).toEqual(root);
  });
  it("requires an anchor on roots only", () => {
    expect(() => buildComment({ ...root, anchor: undefined })).toThrow("anchor");
    expect(() => buildComment({ ...root, kind: "reply" })).toThrow("anchor");
  });
  it("reads the first literal of a language-tagged, duplicated or differently-typed scalar, and still drops non-literals and non-dates", () => {
    const data = parseDocument(
      url,
      graph(`<#it> a pd:Document ; dct:title "one", "two" ;
      pd:body "bonjour"@fr ; pd:format 7 ; dct:creator "not an IRI" ;
      <https://schema.org/wordCount> -1 ; dct:created "2026-01-01"^^xsd:date ;
      dct:modified "not a date" .`),
    );
    expect(data?.title).toMatch(/^(one|two)$/);
    expect(data).toMatchObject({ body: "bonjour", format: "7" });
    expect(data?.creator).toBeUndefined();
    expect(data?.wordCount).toBeUndefined();
    expect(data?.created).toBe("2026-01-01T00:00:00.000Z");
    expect(data?.modified).toBeUndefined();
    const nonLiteral = parseDocument(
      url,
      graph(`<#it> a pd:Document ; dct:title <#x> ; pd:body <#y> .`),
    );
    expect(nonLiteral).toMatchObject({ title: "", body: "" });
  });
  it("keeps content a metadata-only save would otherwise erase when read from another tool's literals", () => {
    const data = parseDocument(
      url,
      graph(`<#it> a pd:Document ; dct:title "Trip"@en ; pd:body "<p>précieux</p>"@fr ;
      dct:created "2024-01-01"^^xsd:date ; pd:currentRevision <#rev-0> .
      <#rev-0> a prov:Entity ; pd:body "<p>v0</p>"@fr ; pd:format "text/html"@en ;
      prov:generatedAtTime "2024-01-01T00:00:00Z"^^xsd:dateTime .`),
    );
    expect(data).toMatchObject({
      title: "Trip",
      body: "<p>précieux</p>",
      created: "2024-01-01T00:00:00.000Z",
    });
    expect(data?.revisions[0]).toMatchObject({ body: "<p>v0</p>", format: "text/html" });
    if (!data) throw new Error("unreachable");
    const saved = parseDocument(
      url,
      buildDocument(url, { ...data, priorRevisions: data.revisions, title: "Renamed" }),
    );
    expect(saved).toMatchObject({
      title: "Renamed",
      body: "<p>précieux</p>",
      created: "2024-01-01T00:00:00.000Z",
    });
    expect(saved?.revisions.map((revision) => revision.body)).toContain("<p>v0</p>");
  });
  it("does not fall back to legacy content when the canonical value is present but not a plain string", () => {
    const data = parseDocument(
      url,
      graph(`<#it> a pd:Document ; pd:body "a"@en ; <${legacy}body> "stale" .`),
    );
    expect(data?.body).toBe("a");
    const legacyOnly = parseDocument(url, graph(`<#it> a pd:Document ; <${legacy}body> "kept" .`));
    expect(legacyOnly?.body).toBe("kept");
  });
  it("drops a language-tagged revision label, so that revision reads as automatic", () => {
    const data = parseDocument(
      url,
      graph(`<#it> a pd:Document ; pd:currentRevision <#rev-3> .
      <#rev-3> a prov:Entity ; rdfs:label "Final"@en ; pd:body "x" .`),
    );
    expect(data?.revisions[0]?.label).toBeUndefined();
  });
  it("drops malformed dateTimes and uses the existing sparse-revision epoch default", () => {
    const data = parseDocument(
      url,
      graph(`<#it> a pd:Document ;
      dct:modified "not a date"^^xsd:dateTime ; pd:currentRevision <#rev-0> .
      <#rev-0> a prov:Entity ; prov:generatedAtTime "2026-02-30T00:00:00Z"^^xsd:dateTime .`),
    );
    expect(data?.modified).toBeUndefined();
    expect(data?.revisions[0]?.generatedAt).toBe(new Date(0).toISOString());
  });
  it("reads a well-formed duplicated created/generatedAt tolerantly and drops malformed or non-date values", () => {
    const data = parseDocument(
      url,
      graph(`<#it> a pd:Document ; dct:created "2024-03-01T00:00:00Z"^^xsd:dateTime,
        "2024-01-01T00:00:00Z"^^xsd:dateTime ; dct:modified 5 ; pd:currentRevision <#rev-0> .
      <#rev-0> a prov:Entity ; prov:generatedAtTime "2024-02-01T00:00:00Z"^^xsd:dateTime,
        "2024-04-01T00:00:00Z"^^xsd:dateTime .`),
    );
    expect(data?.created).toBe("2024-01-01T00:00:00.000Z");
    expect(data?.modified).toBeUndefined();
    expect(data?.revisions[0]?.generatedAt).toBe("2024-02-01T00:00:00.000Z");
    const mixed = parseDocument(
      url,
      graph(`<#it> a pd:Document ; dct:created "garbage"^^xsd:dateTime,
        "2024-05-01T00:00:00Z"^^xsd:dateTime ; dct:modified 20010505 .`),
    );
    expect(mixed?.created).toBe("2024-05-01T00:00:00.000Z");
    expect(mixed?.modified).toBeUndefined();
  });
  it("reads an empty pd:format literal as the default format", () => {
    const data = parseDocument(url, graph(`<#it> a pd:Document ; pd:format "" .`));
    expect(data?.format).toBe("text/html");
  });
  it("drops an invalid supplied creation date instead of throwing during the write", () => {
    expect(
      parseDocument(url, buildDocument(url, { title: "x", created: "not a date" }))?.created,
    ).toBeUndefined();
  });
  it("mark migrates the legacy document class while retaining other types and content", () => {
    const dataset = graph(
      `<#it> a <${legacy}Document>, <https://example.org/Other> ; <${legacy}body> "keep" .`,
    );
    const view = new DocumentDoc(`${url}#it`, dataset, DataFactory).mark();
    expect(view.types.has(`${legacy}Document`)).toBe(false);
    expect(view.types.has("https://jeswr.org/ns/pod-docs#Document")).toBe(true);
    expect(view.types.has("https://example.org/Other")).toBe(true);
    expect(view.body).toBe("keep");
  });
  it("recognises document subclasses declared in the data graph", () => {
    expect(
      parseDocument(
        url,
        graph(`<#Custom> rdfs:subClassOf pd:Document .
      <#it> a <#Custom> ; dct:title "Subclass" .`),
      )?.title,
    ).toBe("Subclass");
  });
  it("rejects unsafe or relative document and revision subjects", () => {
    expect(() => buildDocument("relative.ttl", { title: "x" })).toThrow(TypeError);
    expect(() => revisionSubject("relative.ttl", 0)).toThrow(TypeError);
    expect(() => new DocumentDoc(DataFactory.blankNode(), new Store(), DataFactory)).toThrow(
      TypeError,
    );
    expect(() => new RevisionDoc("https://pod.example/a b", new Store(), DataFactory)).toThrow(
      TypeError,
    );
    expect(parseDocument("relative.ttl", graph(`<#it> a pd:Document .`))).toBeUndefined();
  });
  it("drops unsafe field IRI writes", () => {
    expect(
      parseDocument(url, buildDocument(url, { title: "x", creator: "https://pod.example/a b" }))
        ?.creator,
    ).toBeUndefined();
  });
  it("drops a nonliteral version label instead of exposing its IRI as text", () => {
    const dataset = graph(`<${url}> dct:created "2026-11-11T12:00:00Z"^^xsd:dateTime ;
      pd:snapshot <snapshot.bin> ; pd:versionKind "named" ;
      rdfs:label <https://example.org/not-a-literal> .`);
    expect(readVersion(url, dataset).name).toBeUndefined();
  });
  it("drops a mistyped comment or version scalar instead of using its lexical text", () => {
    const comment: DocumentComment = {
      url: `${url}/comment.ttl`,
      etag: null,
      text: "hello",
      creator: "https://pod.example/#me",
      created: "2026-11-11T12:00:00.000Z",
      target: url,
      kind: "reply",
      resolved: false,
    };
    const dataset = buildComment(comment);
    const node = DataFactory.namedNode(comment.url);
    const predicate = DataFactory.namedNode("http://www.w3.org/ns/oa#bodyValue");
    for (const quad of [...dataset.match(node, predicate)]) dataset.delete(quad);
    dataset.addQuads([...graph(`<${comment.url}> <${predicate.value}> "hello"@en .`)]);
    expect(() => readComment(comment.url, dataset, null)).toThrow("Malformed comment");
    const version = graph(`<${url}> <https://jeswr.org/ns/pod-docs#snapshot> <snapshot.bin> ;
      dct:created "2026-11-11T12:00:00Z"^^xsd:dateTime ; pd:versionKind "named"@en .`);
    expect(() => readVersion(url, version)).toThrow("Malformed document version");
  });
  it("recognises annotation and quote types among additional RDF types", () => {
    const comment: DocumentComment = {
      url: `${url}/comment.ttl`,
      etag: null,
      text: "hello",
      creator: "https://pod.example/#me",
      created: "2026-11-11T12:00:00.000Z",
      target: `${url}#it`,
      kind: "root",
      resolved: false,
      anchor: { exact: "q", prefix: "", suffix: "", start: "1", end: "2" },
    };
    const extras = graph(`<${comment.url}> a <https://example.org/Extra> .
      <${comment.url}#quote> a <https://example.org/Extra> .`);
    const dataset = new Store([...extras, ...buildComment(comment)]);
    expect(readComment(comment.url, dataset, null)).toEqual(comment);
  });
});

describe("compatibility policies retained outside the generated projection", () => {
  it.each([
    DocumentDoc,
    RevisionDoc,
  ])("keeps shared legacy content canonical-first and clears only its own subject", (View) => {
    const dataset = graph(`<#it> pd:body "current" ; <${legacy}body> "old" ; <${legacy}format> "" .
      <#other> <${legacy}body> "keep" .`);
    const view = new View(`${url}#it`, dataset, DataFactory);
    expect(view.body).toBe("current");
    expect(view.format).toBe("");
    view.body = "replacement";
    view.format = undefined;
    expect(view.body).toBe("replacement");
    expect([...dataset].filter((q) => q.subject.value === `${url}#it`)).toHaveLength(1);
    expect(
      [...dataset].some((q) => q.subject.value === `${url}#other` && q.object.value === "keep"),
    ).toBe(true);
  });
  it("preserves editor control characters and IRI lexical spelling", () => {
    const data = parseDocument(
      url,
      buildDocument(url, {
        title: "a\u0000b",
        body: "text\u0001",
        creator: "https://POD.example:443/profile#me",
      }),
    );
    expect(data?.title).toBe("a\u0000b");
    expect(data?.body).toBe("text\u0001");
    expect(data?.creator).toBe("https://POD.example:443/profile#me");
  });
  it("round-trips conditional anchored comments and edits without typing the target node", () => {
    const comment: DocumentComment = {
      url: `${url}/comment.ttl`,
      etag: '"c"',
      text: "hello",
      creator: "https://pod.example/#me",
      created: "2026-11-11T12:00:00.000Z",
      target: `${url}#it`,
      kind: "root",
      resolved: false,
      anchor: { exact: "quote", prefix: "before", suffix: "after", start: "1", end: "2" },
    };
    const dataset = buildComment(comment);
    expect(readComment(comment.url, dataset, comment.etag)).toEqual(comment);
    expect([...dataset].filter((q) => q.subject.value === `${comment.url}#target`)).toHaveLength(2);
    setCommentResolution(comment.url, dataset, true, comment.creator, new Date(comment.created));
    setCommentText(comment.url, dataset, "changed");
    expect(readComment(comment.url, dataset, comment.etag)).toMatchObject({
      text: "changed",
      resolved: true,
    });
    setCommentResolution(comment.url, dataset, false, comment.creator, new Date(comment.created));
    expect(
      [...dataset].some(
        (q) => q.predicate.value.endsWith("resolvedBy") || q.predicate.value.endsWith("resolvedAt"),
      ),
    ).toBe(false);
  });
  it("isolates version metadata with a mistyped optional creator", () => {
    const dataset = graph(`<${url}> dct:created "2026-11-11T12:00:00Z"^^xsd:dateTime ;
      pd:snapshot <snapshot.bin> ; pd:versionKind "named" ; dct:creator "literal" .`);
    expect(() => readVersion(url, dataset)).toThrow();
  });
  it("round-trips historical version metadata without asserting a new RDF type", () => {
    const version: DocumentVersion = {
      url,
      snapshot: `${url}.bin`,
      kind: "named",
      created: "2026-11-11T12:00:00.000Z",
      creator: "https://pod.example/#me",
      name: "Draft",
    };
    const dataset = buildVersion(version);
    expect({ url, ...readVersion(url, dataset) }).toEqual(version);
    expect([...dataset].some((q) => q.predicate.value.endsWith("#type"))).toBe(false);
  });
});
