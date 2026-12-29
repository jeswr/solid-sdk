// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  httpUrl,
  inStorage,
  JSON_LD_MAX_BYTES,
  parseResource,
  primarySubject,
  readResource,
  serializeTurtle,
  subjectOf,
} from "../../src/apps/home/lib/model/rdf";
import { fixtureFetch, rdf, STORAGE } from "./fixtures";

describe("typed RDF read model", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    "https://foreign.example/context.jsonld",
    [[null, { name: "https://schema.org/name" }, "../context.jsonld"]],
    { "@import": "https://foreign.example/context.jsonld" },
    { scoped: { "@id": "https://schema.org/about", "@context": "/context.jsonld" } },
  ])("rejects remote JSON-LD contexts without any context requests: %j", async (context) => {
    const url = `${STORAGE}item.jsonld`;
    const body = JSON.stringify({
      "@context": context,
      "@id": "#it",
      "https://schema.org/name": "A book",
    });
    const globalFetch = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", globalFetch);
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(body, { headers: { "content-type": "application/ld+json; charset=utf-8" } }),
    );
    await expect(parseResource(body, "application/ld+json", url)).rejects.toThrow();
    await expect(readResource(fetch, url)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("supports inline JSON-LD contexts and fully expanded JSON-LD without network reads", async () => {
    const url = `${STORAGE}item.jsonld`;
    const globalFetch = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", globalFetch);
    for (const document of [
      {
        "@context": [null, { name: "https://schema.org/name" }],
        "@id": "#it",
        name: "A book",
      },
      [{ "@id": `${url}#it`, "https://schema.org/name": [{ "@value": "A book" }] }],
      // A streaming parser could otherwise load the overwritten context before seeing the last key.
      '{"@context":"https://foreign.example/context.jsonld","@context":{"name":"https://schema.org/name"},"@id":"#it","name":"A book"}',
    ]) {
      const body = typeof document === "string" ? document : JSON.stringify(document);
      const dataset = await parseResource(body, "application/ld+json", url);
      expect(subjectOf(dataset, `${url}#it`).name).toBe("A book");
      const fetch = vi.fn<typeof globalThis.fetch>(
        async () => new Response(body, { headers: { "content-type": "application/ld+json" } }),
      );
      expect(subjectOf((await readResource(fetch, url)).dataset, `${url}#it`).name).toBe("A book");
      expect(fetch).toHaveBeenCalledTimes(1);
    }
    expect(globalFetch).not.toHaveBeenCalled();
  });

  // #521 F6 / #551 pattern 3: the JSON-LD branch used to buffer the whole body first.
  it("stops reading a JSON-LD body at the byte cap instead of buffering all of it", async () => {
    const url = `${STORAGE}huge.jsonld`;
    const chunk = new TextEncoder().encode(" ".repeat(1024 * 1024));
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(body, { headers: { "content-type": "application/ld+json" } }),
    );
    await expect(readResource(fetch, url)).rejects.toThrow();
    // An endless body is abandoned just past the cap, not read until memory runs out.
    expect(pulled).toBeGreaterThan(JSON_LD_MAX_BYTES / chunk.byteLength);
    expect(pulled).toBeLessThan(JSON_LD_MAX_BYTES / chunk.byteLength + 4);
    expect(cancelled).toBe(true);
    // An aborted read stops too.
    const controller = new AbortController();
    controller.abort();
    await expect(
      readResource(
        async () =>
          new Response('{"@id":"#it"}', { headers: { "content-type": "application/ld+json" } }),
        url,
        controller.signal,
      ),
    ).rejects.toThrow();
  });

  it("selects #it, #this, then most statements, with deterministic ties", async () => {
    const doc = `${STORAGE}item.ttl`;
    for (const [body, expected] of [
      [
        '<#this> schema:name "This" ; schema:description "more" . <#it> schema:name "It" .',
        `${doc}#it`,
      ],
      [
        '<#this> schema:name "This" . <> schema:name "Doc" ; schema:description "more" .',
        `${doc}#this`,
      ],
      ['<#a> schema:name "A" . <#b> schema:name "B" ; schema:description "more" .', `${doc}#b`],
      ['<#a> schema:name "A" . <#b> schema:name "B" .', `${doc}#a`],
    ])
      expect(primarySubject(await rdf(body as string), `${doc}#fragment`)?.value).toBe(expected);
    expect(primarySubject(await rdf(""), doc)).toBeUndefined();
    expect(primarySubject(await rdf('[] schema:name "Blank" .'), doc)?.termType).toBe("BlankNode");
  });

  it("reads legacy predicates and tolerates malformed term types and lexical dates", async () => {
    const dataset = await rdf(
      '<> a "broken", schema:Book ; schema:name <https://wrong.example/> ; old:name "", " ", "A book" ; dct:modified "nonsense", "2026-01-02" ; schema:url "not an IRI", <https://goodreads.com/book/1> .',
    );
    const node = subjectOf(dataset, DataFactory.namedNode(`${STORAGE}item.ttl`));
    expect(node.types).toEqual([`${NS.SCHEMA}Book`]);
    expect(node.name).toBe("A book");
    expect(node.modified).toBe("2026-01-02");
    expect(node.sourceUrls).toEqual(["https://goodreads.com/book/1"]);
    expect(subjectOf(await rdf(""), `${STORAGE}item.ttl`).name).toBeUndefined();
  });

  it("round-trips RDF through the shared parser and serialiser without rewriting identities or literals", async () => {
    const original = await rdf(
      '<#it> a old:Book ; old:name "http://schema.org/unchanged" ; vcard:hasEmail [ vcard:hasValue <mailto:alice@example.com> ] .',
    );
    const turtle = await serializeTurtle(original);
    const roundTrip = await parseResource(turtle, "text/turtle", `${STORAGE}item.ttl`);
    expect(roundTrip.size).toBe(original.size);
    expect(subjectOf(roundTrip, `${STORAGE}item.ttl#it`).name).toBe("http://schema.org/unchanged");
    expect(turtle).toContain("http://schema.org/Book");
    expect(await serializeTurtle(await rdf(""))).toBe("");
    await expect(parseResource("invalid", "text/turtle", STORAGE)).rejects.toThrow();
  });

  it.each([
    ['"2026-01-02T03:04:05Z"', "2026-01-02T03:04:05.000Z"],
    ["1767312000", "2026-01-02T00:00:00.000Z"],
    ["0", "1970-01-01T00:00:00.000Z"],
    ["-1", "1969-12-31T23:59:59.000Z"],
    ["1.5", "1970-01-01T00:00:01.500Z"],
    ['" 1767312000 "', "2026-01-02T00:00:00.000Z"],
    ['"", " ", "bad", <https://wrong.example/>, "1e100", "1767312000"', "2026-01-02T00:00:00.000Z"],
    ['"bad", "Infinity", "1e100", <https://wrong.example/>', undefined],
  ])("falls back to forgiving POSIX mtime values: %s", async (values, expected) => {
    const dataset = await rdf(`<> dct:modified "invalid" ; <${NS.POSIX}mtime> ${values} .`);
    expect(subjectOf(dataset, `${STORAGE}item.ttl`).modified).toBe(expected);
  });

  it("prefers a valid Dublin Core modification date over POSIX mtime", async () => {
    const dataset = await rdf(
      `<> dct:modified "bad", "2026-01-01" ; <${NS.POSIX}mtime> 1767312000 .`,
    );
    expect(subjectOf(dataset, `${STORAGE}item.ttl`).modified).toBe("2026-01-01");
  });

  it.each([
    ["https://pod.example/alice/a.ttl", true],
    ["https://pod.example/alice", false],
    ["https://pod.example/alice2/a.ttl", false],
    ["https://foreign.example/alice/a.ttl", false],
    ["https://pod.example/alice/../private/a.ttl", false],
    ["https://pod.example/alice/%2fprivate/a.ttl", false],
    ["https://pod.example/alice/%2e/private/a.ttl", false],
    ["https://pod.example/alice/%5Cprivate/a.ttl", false],
    ["https://pod.example/alice/a.ttl?query", false],
    ["https://pod.example/alice/a.ttl#it", true],
    ["javascript:alert(1)", false],
    ["https://user:password@pod.example/alice/a", false],
    ["not a URL", false],
  ])("checks storage scope for %s", (value, expected) =>
    expect(inStorage(value, STORAGE)).toBe(expected));

  it("validates roots and fetches only through the injected transport with revalidation", async () => {
    expect(inStorage(STORAGE, "bad")).toBe(false);
    expect(inStorage(STORAGE, STORAGE.slice(0, -1))).toBe(false);
    expect(httpUrl("http://pod.example/")?.protocol).toBe("http:");
    const fetch = fixtureFetch({ [STORAGE]: '<> schema:name "Root" .' });
    const signal = new AbortController().signal;
    const response = await readResource(fetch, STORAGE, signal);
    expect(response.etag).toBe('"/alice/"');
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.signal).toBe(signal);
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("cache-control")).toBe("no-cache");
    await readResource(fetch, STORAGE);
    expect(() => readResource(fetch, "data:text/plain,not-rdf")).toThrow(TypeError);
    await expect(readResource(fetch, `${STORAGE}missing`)).rejects.toMatchObject({ status: 404 });
  });
});
