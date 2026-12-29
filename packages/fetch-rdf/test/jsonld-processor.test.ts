// AUTHORED-BY Codex GPT-6.1-Sol
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import { parseRdf } from "../src/index.js";

const read = (value: unknown, options = {}) =>
  parseRdf(JSON.stringify(value), "application/ld+json", options);
describe("recommendation processor", () => {
  it("treats prototype keys as terms", async () => {
    const data = JSON.parse(
      '{"@context":{"@vocab":"urn:","__proto__":"urn:proto","constructor":"urn:ctor"},"@id":"urn:s","__proto__":"a","constructor":"b","toString":"c"}',
    );
    expect([...(await read(data))].map((q) => q.predicate.value)).toEqual([
      "urn:proto",
      "urn:ctor",
      "urn:toString",
    ]);
  });
  it("keeps property indexes on each graph in an array", async () => {
    const ds = await read({
      "@context": {
        "@vocab": "urn:",
        g: { "@id": "urn:g", "@container": ["@graph", "@index"], "@index": "key" },
      },
      "@id": "urn:s",
      g: { a: [{ x: 1 }, { x: 2 }] },
    });
    expect(ds.size).toBe(6);
    expect(
      [...ds].filter((q) => q.predicate.value === "urn:key").map((q) => q.object.value),
    ).toEqual(["a", "a"]);
  });
  it("uses the last duplicate JSON key", async () => {
    const ds = await parseRdf('{"@id":"urn:s","urn:p":1,"urn:p":2}', "application/ld+json");
    expect([...ds].map((q) => q.object.value)).toEqual(["2"]);
  });
  it("yields during expansion and emission and stops after abort", async () => {
    const factory = { ...DataFactory };
    const quad = vi.spyOn(factory, "quad");
    const controller = new AbortController();
    const reason = new Error("deadline");
    const body = Array.from({ length: 40000 }, (_, i) => ({ "@id": `urn:${i}`, "@type": "urn:T" }));
    const timer = setTimeout(() => controller.abort(reason), 5);
    await expect(read(body, { factory, signal: controller.signal })).rejects.toBe(reason);
    clearTimeout(timer);
    const count = quad.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(quad).toHaveBeenCalledTimes(count);
  });
});

it("checks expanded allocation before starting later context work", async () => {
  const load = vi.fn(async () => {
    throw new Error("later context");
  });
  await expect(
    read(
      {
        "@context": { "@vocab": `urn:${"x".repeat(1000)}` },
        a: "value",
        z: { "@context": "https://context.example/late" },
      },
      { maxTotalTermLength: 500, documentLoader: { load } },
    ),
  ).rejects.toMatchObject({ code: "PARSE_LIMIT" });
  expect(load).not.toHaveBeenCalled();
});

it("does constant context work for repeated types and linear expansion work", async () => {
  const { ContextParser } = await import("jsonld-context-parser");
  const { expandJsonLd } = await import("../src/jsonld-expand.js");
  const parse = vi.spyOn(ContextParser.prototype, "parse");
  const context = { "@vocab": "urn:", T: { "@id": "urn:T", "@context": { x: "urn:scoped" } } };
  const work: number[] = [],
    copies: number[] = [];
  try {
    for (const length of [100, 1000]) {
      parse.mockClear();
      let steps = 0;
      await expandJsonLd(
        {
          "@context": context,
          "@graph": Array.from({ length }, (_, i) => ({ "@id": `urn:${i}`, "@type": "T", x: 1 })),
        },
        {},
        new AbortController().signal,
        () => {
          steps++;
        },
      );
      work.push(steps);
      copies.push(parse.mock.calls.length);
    }
    expect(copies[1]).toBe(copies[0]);
    expect(work[1]).toBeLessThanOrEqual((work[0] as number) * 10);
  } finally {
    parse.mockRestore();
  }
});

it.each([
  [{ "@included": { "@id": "urn:included", "urn:p": 1 } }, 1],
  [{ "@context": { r: { "@reverse": "urn:r" } }, "@id": "urn:s", r: { "@id": "urn:o" } }, 1],
  [{ "@id": "urn:s", "urn:p": { "@list": [{ "@list": [1] }] } }, 5],
  [{ "@context": { "@vocab": "urn:", details: "@nest" }, "@id": "urn:s", details: { p: 1 } }, 1],
  [{ "@context": { "@vocab": "urn:", p: null }, "@id": "urn:s", p: 1, q: null }, 0],
  [{ "@id": "urn:s", "_:predicate": { "@id": "urn:o", "urn:p": 1 } }, 1],
  [{ "@id": "urn:bad space", "urn:p": { "@id": "urn:o", "urn:p": 1 } }, 1],
  [{ "@id": "urn:s", "urn:p": { "@id": "relative" } }, 0],
  [{ "@id": "urn:s", "urn:p": { "@value": "a", "@language": "bad_tag" } }, 0],
  [
    {
      "@context": { "@vocab": "urn:", "@language": "en", "@direction": "rtl" },
      "@id": "urn:s",
      p: "text",
    },
    1,
  ],
  [
    {
      "@context": { "@base": "https://example.org/", ex: { "@id": "urn:", "@prefix": true } },
      "@id": "s",
      "ex:p": { "@id": "o" },
    },
    1,
  ],
  [{ "@id": "urn:s", "urn:p": [1, 1e21, 1.5, -0] }, 4],
  [{ "@id": "urn:s", "urn:p": [[1], [2, null]] }, 2],
  [{ "@id": "urn:s", "urn:p": { "@value": { b: 1, a: null }, "@type": "@json" } }, 1],
])("expands additional recommendation constructs: %j", async (doc, count) => {
  expect((await read(doc)).size).toBe(count);
});

it.each([
  { "@id": [] },
  { "@type": 5 },
  { "@index": 5 },
  { "@language": 5 },
  { "@direction": "up" },
  { "@reverse": 5 },
  { "@nest": 5 },
  { "@nest": { "@value": 1 } },
  { "@id": "urn:s", "urn:p": { "@value": {}, "@type": "urn:T" } },
  { "@id": "urn:s", "urn:p": { "@value": "x", "@type": "relative" } },
  { "@id": "urn:s", "urn:p": { "@list": [], "urn:q": 1 } },
  { "@id": "urn:s", "urn:p": { "@set": [], "urn:q": 1 } },
  {
    "@context": { "@vocab": "urn:", labels: { "@id": "urn:p", "@container": "@language" } },
    labels: { en: 1 },
  },
  { "@context": { "@vocab": "urn:", r: { "@reverse": "urn:r" } }, r: 1 },
  { "@reverse": { "urn:p": 1 } },
  { "@context": { id: "@id" }, "@id": "urn:a", id: "urn:b" },
])("rejects malformed documents with plain errors: %j", async (doc) => {
  const error = await read(doc).catch((error) => error);
  expect(error).toBeInstanceOf(Error);
  expect(error.cause).not.toBeInstanceOf(TypeError);
});

it("supports imports and protects definitions", async () => {
  const documentLoader = {
    load: vi.fn(async () => ({
      "@context": { "@vocab": "urn:", p: { "@id": "urn:p", "@protected": true } },
    })),
  };
  expect(
    (
      await read(
        { "@context": { "@import": "https://context.example/import" }, "@id": "urn:s", p: 1 },
        { documentLoader },
      )
    ).size,
  ).toBe(1);
  await expect(
    read(
      { "@context": [{ "@import": "https://context.example/import" }, { p: "urn:other" }], p: 1 },
      { documentLoader },
    ),
  ).rejects.toBeInstanceOf(Error);
});

it("yields during output and keeps its factory idle after failure", async () => {
  const controller = new AbortController(),
    factory = { ...DataFactory };
  let calls = 0;
  const quad = vi.spyOn(factory, "quad").mockImplementation((...args) => {
    if (++calls === 1) setTimeout(() => controller.abort(), 0);
    return Reflect.apply(DataFactory.quad, DataFactory, args);
  });
  await expect(
    read(
      Array.from({ length: 20000 }, (_, i) => ({ "@id": `urn:${i}`, "urn:p": i })),
      { factory, signal: controller.signal },
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(calls).toBeGreaterThan(0);
  expect(calls).toBeLessThan(20000);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(quad).toHaveBeenCalledTimes(calls);
});
it("keeps implicit IRI mappings, @type set containers and the active map base", async () => {
  expect((await read({ "@context": { "urn:p": { "@type": "@id" } }, "urn:p": "urn:o" })).size).toBe(
    1,
  );
  expect(
    (
      await read({
        "@context": { "@version": 1.1, "@type": { "@container": "@set" } },
        "@type": ["urn:T"],
      })
    ).size,
  ).toBe(1);
  const ds = await read({
    "@context": {
      "@base": "https://outer/",
      "@vocab": "urn:",
      p: { "@id": "urn:p", "@container": "@id", "@context": { "@base": "https://inner/" } },
    },
    p: { node: { x: 1, q: { "@id": "next" } } },
  });
  expect([...ds].some((q) => q.object.value === "https://outer/node")).toBe(true);
  expect([...ds].some((q) => q.object.value === "https://inner/next")).toBe(true);
});
it("drops null entries inside language-map arrays", async () => {
  const ds = await read({
    "@context": { "@vocab": "urn:", p: { "@id": "urn:p", "@container": "@language" } },
    p: { en: ["a", null], "@none": [null, "b"] },
  });
  expect(ds.size).toBe(2);
});
it.each([
  {
    "@context": { "@vocab": "urn:", p: { "@id": "urn:p", "@container": "@id" } },
    p: { key: { "@value": 1 } },
  },
])("rejects malformed map entries: %j", async (doc) => {
  await expect(read(doc)).rejects.toBeInstanceOf(Error);
});
it.each(["urn:path[bad]", "https://[broken]/"])("drops malformed IRIs: %s", async (id) => {
  expect((await read({ "@id": "urn:s", "urn:p": { "@id": id } })).size).toBe(0);
});
it.each([
  "a",
  "e",
  "abcdefghij",
  "x",
  "en-a",
  "en-abcdefghi",
])("keeps Turtle language tags: %s", async (language) => {
  expect(
    (await read({ "@id": "urn:s", "urn:p": { "@value": "x", "@language": language } })).size,
  ).toBe(1);
});
it("uses the active property datatype for a scalar through a set wrapper", async () => {
  const ds = await read({
    "@context": {
      "@vocab": "urn:",
      T: { "@id": "urn:T", "@context": {} },
      a: { "@id": "urn:a", "@context": { a: { "@id": "urn:inner", "@type": "urn:datatype" } } },
    },
    "@type": "T",
    a: { "@set": [1] },
  });
  expect([...ds].find((q) => q.predicate.value === "urn:a")?.object).toMatchObject({
    datatype: { value: "urn:datatype" },
  });
});
it("caches distinct scoped definitions separately after reverting a context", async () => {
  const ds = await read({
    "@context": {
      "@vocab": "urn:",
      p: { "@id": "urn:p", "@context": { x: "urn:root" } },
      T: { "@id": "urn:T", "@context": { p: { "@id": "urn:p", "@context": { x: "urn:scoped" } } } },
    },
    "@type": "T",
    p: { x: 1 },
    q: { p: { x: 2 } },
  });
  expect([...ds].filter((q) => q.object.value === "1").map((q) => q.predicate.value)).toEqual([
    "urn:scoped",
  ]);
  expect([...ds].filter((q) => q.object.value === "2").map((q) => q.predicate.value)).toEqual([
    "urn:root",
  ]);
});
it("infers a term IRI from the vocabulary and expands type-map keys in their map context", async () => {
  const ds = await read({
    "@context": { "@vocab": "urn:", d: { "@context": { a: { "@container": "@language" } } } },
    d: { "@set": [{ b: { a: { en: "text" } } }] },
  });
  expect([...ds].some((q) => q.predicate.value === "urn:a" && q.object.value === "text")).toBe(
    true,
  );
  const typed = await read({
    "@context": {
      "@vocab": "urn:",
      T: { "@context": { "@vocab": "urn:scoped:", p: { "@container": "@type" } } },
    },
    "@type": "T",
    p: { key: {} },
  });
  expect([...typed].some((q) => q.object.value === "urn:key")).toBe(true);
});
it("constructs quads in document order, including links before their node contents", async () => {
  const factory = { ...DataFactory };
  const quad = vi.spyOn(factory, "quad");
  await read(
    {
      "@id": "urn:s",
      "urn:first": 1,
      "urn:child": { "@id": "urn:child", "urn:inside": 2 },
      "urn:last": 3,
    },
    { factory },
  );
  expect(quad.mock.calls.map((call) => call[1].value)).toEqual([
    "urn:first",
    "urn:child",
    "urn:inside",
    "urn:last",
  ]);
});
it.each([
  { "@version": 1 },
  { "@version": 2 },
  { "@version": null },
  { "@propagate": null },
])("rejects invalid context control values: %j", async (context) => {
  await expect(read({ "@context": context, "urn:p": 1 })).rejects.toBeInstanceOf(Error);
});
it.each(["", "en_US"])("drops non-Turtle language tags: %s", async (language) => {
  expect(
    (await read({ "@id": "urn:s", "urn:p": { "@value": "x", "@language": language } })).size,
  ).toBe(0);
});
it.each([
  "en-abcde-abcde",
  "en-a-foo-a-bar",
])("keeps Turtle language tag combinations: %s", async (language) => {
  expect(
    (await read({ "@id": "urn:s", "urn:p": { "@value": "x", "@language": language } })).size,
  ).toBe(1);
});
it.each([
  "x-abcde-abcde",
  "en-a-foo-b-foo",
  "i-klingon",
])("keeps well-formed language tags: %s", async (language) => {
  expect(
    (await read({ "@id": "urn:s", "urn:p": { "@value": "x", "@language": language } })).size,
  ).toBe(1);
});

it.each([
  [
    {
      "@context": {
        e: {
          "@id": "https://v.example/e",
          "@context": { e: { "@id": "https://w.example/e" }, "@propagate": false },
        },
      },
      e: { e: {} },
    },
    "https://v.example/e",
    "https://w.example/e",
  ],
  [
    {
      "@context": {
        type: "@type",
        a: { "@id": "https://v.example/a", "@context": { a: { "@id": "https://w.example/a" } } },
        T: { "@id": "https://v.example/T", "@context": {} },
      },
      type: "T",
      a: { a: {} },
    },
    "https://v.example/a",
    "https://w.example/a",
  ],
])("applies a property scope only when entering its value: %j", async (doc, outer, inner) => {
  const ds = await read(doc);
  const link = [...ds].find((q) => q.predicate.value === outer);
  const nested = [...ds].find((q) => q.predicate.value === inner);
  expect(nested).toBeDefined();
  expect(link).toBeDefined();
  expect(nested?.subject.equals(link?.object)).toBe(true);
});

it.each([
  "urn:path\ufdd0",
  "urn:x%GG",
  "https://a.example/%zz",
  "http://a.example:80x/",
  "https://a.example/^",
])("keeps main's IRI spelling in all term positions: %s", async (iri) => {
  const ds = await read([
    { "@id": iri, [iri]: { "@value": "x", "@type": iri } },
    { "@id": "urn:s", "urn:p": { "@id": iri } },
  ]);
  expect(ds.size).toBe(2);
  const typed = [...ds].find((q) => q.predicate.value === iri);
  expect(typed?.subject.value).toBe(iri);
  expect(typed?.object).toMatchObject({ datatype: { value: iri } });
  expect([...ds].find((q) => q.predicate.value === "urn:p")?.object.value).toBe(iri);
});

it("emits each index-map occurrence and deduplicates the returned dataset", async () => {
  const factory = { ...DataFactory };
  const quad = vi.spyOn(factory, "quad");
  const ds = await read(
    {
      "@context": { "@vocab": "urn:", p: { "@id": "urn:p", "@container": "@index" } },
      "@id": "urn:s",
      p: { a: { "@id": "urn:o", q: 1 }, b: { "@id": "urn:o", q: 1 } },
    },
    { factory },
  );
  expect(ds.size).toBe(2);
  expect(quad.mock.calls.map((call) => [call[0].value, call[1].value, call[2].value])).toEqual([
    ["urn:s", "urn:p", "urn:o"],
    ["urn:o", "urn:q", "1"],
    ["urn:s", "urn:p", "urn:o"],
    ["urn:o", "urn:q", "1"],
  ]);
});

const inputs = {
  string: (body: string) => body,
  stream: (body: string) => new Response(body).body as ReadableStream<Uint8Array>,
};
it.each(
  Object.entries(inputs),
)("keeps malformed JSON body text out of every error cause: %s", async (_kind, input) => {
  const secret = "hunter2";
  const failure = await parseRdf(input(`{"secret": ${secret}}`), "application/ld+json").catch(
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(Error);
  const seen = new Set<object>();
  const inspect = (value: unknown): void => {
    if (typeof value === "string") {
      expect(value).not.toContain(secret);
      return;
    }
    if (value === null || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    for (const key of Object.getOwnPropertyNames(value)) inspect(Reflect.get(value, key));
  };
  inspect(failure);
});
it.each(
  Object.entries(inputs),
)("keeps empty and whitespace-only JSON-LD compatible with main: %s", async (_kind, input) => {
  for (const body of ["", " ", "\t\r\n "])
    expect((await parseRdf(input(body), "application/ld+json")).size).toBe(0);
});
it.each([
  { "@id": "relative", "urn:p": { "@list": [{ "@id": "urn:o", "urn:q": 1 }] } },
  { "@id": "urn:s", "_:p": { "@list": [{ "@id": "urn:o", "urn:q": 1 }] } },
])("drops list cells beneath an invalid subject or predicate but keeps nested node statements: %j", async (doc) => {
  const ds = await read(doc);
  expect([...ds].map((q) => [q.subject.value, q.predicate.value, q.object.value])).toEqual([
    ["urn:o", "urn:q", "1"],
  ]);
});
it("drops a null type-map key without losing the node's RDF statements", async () => {
  const ds = await read({
    "@context": { "@vocab": "urn:", x: null, p: { "@id": "urn:p", "@container": "@type" } },
    "@id": "urn:s",
    p: { x: { "@id": "urn:o", "urn:q": 1 } },
  });
  expect([...ds].map((q) => [q.subject.value, q.predicate.value, q.object.value])).toEqual([
    ["urn:s", "urn:p", "urn:o"],
    ["urn:o", "urn:q", "1"],
  ]);
});
it("does not construct list vocabulary for a discarded containing statement", async () => {
  for (const values of [[], [{}]])
    expect(
      (await read({ "@id": "relative", "a:": { "@list": values } }, { maxTermLength: 2 })).size,
    ).toBe(0);
});
it("does not expand invalid data beneath an ignored @none keyword", async () => {
  const ds = await read({ "@id": "urn:s", "urn:p": { "@none": { "@id": 0 } } });
  expect(ds.size).toBe(1);
  expect([...ds][0]?.predicate.value).toBe("urn:p");
});
it.each(
  Object.entries(inputs),
)("does not treat non-JSON whitespace as an empty body: %s", async (_kind, input) => {
  await expect(parseRdf(input("\u00a0"), "application/ld+json")).rejects.toBeInstanceOf(Error);
});

describe.each(Object.entries(inputs))("JSON-LD base direction: %s", (_kind, input) => {
  it.each([
    [
      "value object",
      (language: string | undefined) => ({
        "urn:p": {
          "@value": "v",
          "@direction": "rtl",
          ...(language ? { "@language": language } : {}),
        },
      }),
    ],
    [
      "term",
      (language: string | undefined) => ({
        "@context": {
          p: {
            "@id": "urn:p",
            "@direction": "rtl",
            ...(language ? { "@language": language } : {}),
          },
        },
        p: "v",
      }),
    ],
    [
      "context",
      (language: string | undefined) => ({
        "@context": { "@direction": "rtl", ...(language ? { "@language": language } : {}) },
        "urn:p": "v",
      }),
    ],
    [
      "language map",
      (language: string | undefined) => ({
        "@context": { p: { "@id": "urn:p", "@container": "@language", "@direction": "rtl" } },
        p: { [language ?? "@none"]: "v" },
      }),
    ],
  ] as const)("preserves direction from a %s", async (_source, document) => {
    for (const language of [undefined, "EN"]) {
      const factory = { ...DataFactory };
      const literal = vi.spyOn(factory, "literal");
      const ds = await parseRdf(input(JSON.stringify(document(language))), "application/ld+json", {
        factory,
      });
      expect(ds.size).toBe(1);
      expect([...ds][0]?.object).toMatchObject({
        termType: "Literal",
        value: "v",
        ...(language ? { language: language.toLowerCase() } : {}),
        direction: "rtl",
        datatype: { value: "http://www.w3.org/1999/02/22-rdf-syntax-ns#dirLangString" },
      });
      expect(literal).toHaveBeenCalledWith("v", {
        language: language?.toLowerCase() ?? "",
        direction: "rtl",
      });
    }
  });

  it.each([
    ["value object", { "urn:p": { "@value": "v", "@language": "en", "@direction": null } }],
    ["context", { "@context": { "@direction": null }, "urn:p": "v" }],
    ["term", { "@context": { p: { "@id": "urn:p", "@direction": null } }, p: "v" }],
    [
      "language map",
      {
        "@context": { p: { "@id": "urn:p", "@container": "@language", "@direction": null } },
        p: { en: "v" },
      },
    ],
  ])("allows null to switch direction off in a %s", async (_source, document) => {
    const ds = await parseRdf(
      input(
        JSON.stringify({
          ...document,
          "@context": [
            { "@language": "en", "@direction": "rtl" },
            "@context" in document ? document["@context"] : {},
          ],
        }),
      ),
      "application/ld+json",
    );
    expect(ds.size).toBe(1);
    expect([...ds][0]?.object).toMatchObject({
      value: "v",
      language: "en",
      direction: "",
      datatype: { value: "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString" },
    });
  });

  it("matches main by omitting a context-only direction from language maps", async () => {
    const ds = await parseRdf(
      input(
        JSON.stringify({
          "@context": {
            "@language": "ar",
            "@direction": "rtl",
            p: { "@id": "urn:p", "@container": "@language" },
          },
          p: { en: "v", "@none": "w" },
        }),
      ),
      "application/ld+json",
    );
    expect(ds.size).toBe(2);
    for (const q of ds) expect(q.object).toHaveProperty("direction", "");
  });

  it("keeps numbers and booleans undirected", async () => {
    const ds = await parseRdf(
      input(
        JSON.stringify({
          "@context": { "@direction": "rtl", p: { "@id": "urn:p", "@direction": "ltr" } },
          p: [3, true],
          "urn:q": [3, true],
        }),
      ),
      "application/ld+json",
    );
    expect(ds.size).toBe(4);
    for (const q of ds) expect(q.object).toMatchObject({ language: "", direction: "" });
  });
});
