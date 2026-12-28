// AUTHORED-BY Claude Opus 5.6
import { DataFactory, Lexer, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { fetchRdf, parseRdf, parseRdfSync, RdfFetchError } from "../src/index.js";
import { createLexer, NUMBER } from "../src/lexer.js";
import { redactText } from "../src/redact.js";

const MIB = 1024 * 1024;
const stream = (text: string) => new Response(text).body as ReadableStream<Uint8Array>;
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );
async function timed<T>(run: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const start = performance.now();
  const result = await run();
  return { result, ms: performance.now() - start };
}

describe("rejecting an unreadable body takes time in proportion to its length", () => {
  // The rejected text is part of n3's message, and both its number pattern and the
  // redaction of that message once took time in proportion to the square of its length.
  const bodies: [string, string][] = [
    ["letters", `<> <http://p> "${"a".repeat(MIB)}`],
    ["digits", `<> <http://p> ${"1".repeat(MIB)}x`],
    ["digits to the end", `<> <http://p> ${"1".repeat(MIB)}`],
    ["a decimal", `<> <http://p> 1.${"1".repeat(MIB)}x`],
    ["scheme-like text", `<> <http://p> ${"a:".repeat(MIB / 2)}`],
  ];
  it.each(bodies)("%s", async (_name, body) => {
    for (const input of [() => body, () => stream(body)]) {
      const { result, ms } = await timed(() => failureOf(parseRdf(input(), "text/turtle")));
      expect(result).toBeInstanceOf(RdfFetchError);
      expect(ms).toBeLessThan(1000);
    }
  });

  it("keeps the body out of the error", async () => {
    const error = (await failureOf(
      parseRdf(`<> <http://p> "${"a".repeat(MIB)}`, "text/turtle"),
    )) as RdfFetchError;
    const cause = error.cause as Error;
    expect(cause.message).toMatch(/^Unexpected "/);
    expect(cause.message.length).toBeLessThan(100);
    expect((cause.stack ?? "").length).toBeLessThan(100_000);
  });
});

describe("redacting long text", () => {
  it("drops the word that the length limit cuts, so no part of a credential is left", () => {
    const secret = "https://alice:hunter2-secret@pod.example/private";
    for (let before = 16 * 1024 - secret.length - 2; before <= 16 * 1024 + 2; before++) {
      const text = redactText(`${"x".repeat(before - 1)} ${secret} tail ${"y ".repeat(50)}`);
      expect(text).not.toContain("hunter2");
      expect(text).not.toContain("alice");
    }
  });

  it.each([
    ["see https://a:b@pod.example/x?t=1#f now", "see https://pod.example/x now"],
    ['"https://pod.example/x?t=1"', '"https://pod.example/x"'],
    ["1+http://a:b@h/x", "1+http://h/x"],
    ["note:https://a:b@h/x", "note:https://h/x"],
    ["did:example:alice?key=secret", "did:example:alice"],
    ["mailto:a@b.example", "mailto:a@b.example"],
    ["at line 4: unexpected token", "at line 4: unexpected token"],
    ["://a:b@h/", "://a:b@h/"],
    ["https://", "https://"],
  ])("%s", (text, expected) => {
    expect(redactText(text)).toBe(expected);
  });
});

describe("number tokens", () => {
  const own = (options: object) => Reflect.get(new Lexer(options), "_number") as RegExp;

  it("reads exactly what n3's own pattern reads", () => {
    const theirs = own({ n3: false });
    const alphabet = ["1", "0", "42", ".", "e", "E", "+", "-", " ", ";", ",", ")", "x", '"', "\n"];
    let seed = 1;
    const next = () => {
      seed = (seed * 48271) % 2147483647;
      return seed;
    };
    let matched = 0;
    for (let round = 0; round < 50_000; round++) {
      let text = "";
      for (let length = next() % 9; length >= 0; length--)
        text += alphabet[next() % alphabet.length];
      const expected = theirs.exec(text);
      const actual = NUMBER.exec(text);
      expect([text, actual?.slice(0, 3)]).toEqual([text, expected?.slice(0, 3)]);
      if (expected) matched++;
    }
    expect(matched).toBeGreaterThan(5000);
  });

  it("is the pattern the lexer uses, except in the line formats, which have no bare numbers", () => {
    const pattern = (format?: string) => Reflect.get(createLexer(format), "_number");
    expect(pattern()).toBe(NUMBER);
    expect(pattern("text/turtle")).toBe(NUMBER);
    expect(pattern("application/trig")).toBe(NUMBER);
    expect(pattern("application/n-triples")).toEqual(own({ lineMode: true }));
    expect(pattern("application/n-quads")).toEqual(own({ lineMode: true }));
  });

  it("keeps long whole numbers and long digit runs in text", async () => {
    const digits = "7".repeat(100_000);
    for (const body of [`<> <http://p> ${digits}, "${digits}", 1.5, 2e3, .5 .`]) {
      const expected = [digits, digits, "1.5", "2e3", ".5"];
      for (const dataset of [
        parseRdfSync(body, { baseIRI: "http://s/" }),
        await parseRdf(stream(body), "text/turtle", { baseIRI: "http://s/" }),
      ])
        expect([...dataset].map((quad) => quad.object.value).sort()).toEqual(expected.sort());
    }
  });
});

describe("JSON-LD context work", () => {
  const terms = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`t${i}`, `http://p/${i}`]));
  const nested = (count: number, nodes: number) =>
    JSON.stringify({
      "@context": terms(count),
      "http://p/x": Array(nodes).fill({ "@context": { a: "http://b/" }, a: 1 }),
    });

  it.each([
    ["nested nodes", nested(6000, 2200)],
    ["a list of contexts", JSON.stringify({ "@context": [terms(6000), ...Array(2200).fill({})] })],
    [
      "scoped contexts",
      JSON.stringify({
        "@context": Object.fromEntries(
          Array.from({ length: 2000 }, (_, i) => [
            `t${i}`,
            { "@id": `http://p/${i}`, "@context": {} },
          ]),
        ),
      }),
    ],
  ])("refuses to copy more terms than maxContextTerms: %s", async (_name, body) => {
    const { result, ms } = await timed(() =>
      failureOf(parseRdf(body, "application/ld+json", { maxContextTerms: 200_000 })),
    );
    expect(result).toMatchObject({ name: "RdfFetchError", code: "PARSE_LIMIT" });
    expect(ms).toBeLessThan(2000);
  });

  it("has a default limit", async () => {
    await expect(parseRdf(nested(6000, 2200), "application/ld+json")).rejects.toMatchObject({
      code: "PARSE_LIMIT",
    });
  });

  it("lets a deadline fire while contexts are applied", async () => {
    const { result, ms } = await timed(() =>
      failureOf(
        parseRdf(nested(6000, 2200), "application/ld+json", {
          maxContextTerms: Number.MAX_SAFE_INTEGER,
          signal: AbortSignal.timeout(100),
        }),
      ),
    );
    expect(result).toMatchObject({ name: "TimeoutError" });
    expect(ms).toBeLessThan(1500);
  });

  it("reads a long collection whose every item carries its own context", async () => {
    // An inbox page: 1,000 activities, each with the 130 or so ActivityStreams terms.
    const context = "https://www.w3.org/ns/activitystreams";
    const load = vi.fn(async () => ({ "@context": { "@vocab": "http://as/", ...terms(130) } }));
    const body = JSON.stringify({
      "@context": context,
      "@id": "http://c/",
      items: Array.from({ length: 1000 }, (_, i) => ({
        "@context": context,
        "@id": `http://a/${i}`,
        name: "x",
      })),
    });
    const dataset = await parseRdf(body, "application/ld+json", { documentLoader: { load } });
    expect(dataset.size).toBe(2000);
  });
});

describe("blank nodes of separate JSON-LD documents", () => {
  const read = (body: object, options = {}) =>
    parseRdf(JSON.stringify(body), "application/ld+json", options);

  it("stay separate when the datasets are combined", async () => {
    const one = await read({ "@id": "_:b0", "http://p/x": "one" });
    const two = await read({ "@id": "_:b0", "http://p/x": "two" });
    const fresh = DataFactory.blankNode().value;
    const next = `n3-${Number(fresh.slice(3)) + 1}`;
    const three = await read([
      { "http://p/x": "three" },
      { "@id": `_:${next}`, "http://p/x": "four" },
    ]);
    const all = new Store([...one, ...two, ...three]);
    expect(new Set([...all].map((quad) => quad.subject.value)).size).toBe(4);
  });

  it("keep their links within one document", async () => {
    const dataset = await read(
      [
        { "@id": "http://s", "http://p/x": { "@id": "_:n" } },
        { "@id": "_:n", "http://p/y": "value" },
      ],
      { factory: DataFactory },
    );
    const [link] = [...dataset].filter((quad) => quad.predicate.value === "http://p/x");
    const [text] = [...dataset].filter((quad) => quad.predicate.value === "http://p/y");
    expect(link?.object.termType).toBe("BlankNode");
    expect(text?.subject.equals(link?.object)).toBe(true);
  });
});

it("a fetched body that cannot be read rejects within the caller's deadline", async () => {
  const { result, ms } = await timed(() =>
    failureOf(
      fetchRdf("https://pod.example/inbox/a", {
        fetch: async () =>
          new Response(`<> <http://p> "${"a".repeat(MIB)}`, {
            headers: { "content-type": "text/turtle" },
          }),
      }),
    ),
  );
  expect(result).toBeInstanceOf(RdfFetchError);
  expect(ms).toBeLessThan(1000);
});
