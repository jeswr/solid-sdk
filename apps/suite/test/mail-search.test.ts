// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  asksForPutAway,
  dateRange,
  evaluateQuery,
  excerpt,
  hasFilter,
  type MessageSummary,
  parseQuery,
  type SearchQuery,
  SearchQueryError,
  type SearchQueryErrorCode,
  type SearchTerm,
  serialiseQuery,
  wantedWords,
  withDateRange,
  withFilter,
} from "../src/apps/mail/lib/search";

const message: MessageSummary = Object.freeze({
  from: "Mira Vale <mira@example.org>",
  to: Object.freeze(["noel@example.org", "Kit Fen <kit@example.org>"]),
  subject: "Fictional garden club: spring plans",
  body: 'Meet by the café. Bring the "blue folder" and C:\\maps.',
  folders: Object.freeze(["inbox", "Inbox", "label:Garden%20club", "Garden club"]),
  hasAttachment: true,
  unread: true,
  starred: false,
  dateSent: Date.parse("2026-04-03T12:00:00Z"),
});

const term = (field: SearchTerm["field"], value: string): SearchTerm => ({
  type: "term",
  field,
  value,
});

function fails(action: () => unknown, code: SearchQueryErrorCode): void {
  expect(action).toThrow(SearchQueryError);
  expect(action).toThrow(expect.objectContaining({ code, name: "SearchQueryError" }));
  expect(action).toThrow(`Mail search: ${code}`);
}

function matches(query: string, summary: MessageSummary = message): boolean {
  return evaluateQuery(parseQuery(query), summary);
}

describe("mail query grammar", () => {
  it("parses each listed operator into the canonical AST", () => {
    expect(
      parseQuery(
        'from:mira@example.org to: kit@example.org subject:"garden club" has:attachment is:unread before: 2026-05-01 after:2026-01-01',
      ),
    ).toEqual({
      type: "or",
      clauses: [
        {
          type: "and",
          terms: [
            term("from", "mira@example.org"),
            term("to", "kit@example.org"),
            term("subject", "garden club"),
            term("has", "attachment"),
            term("is", "unread"),
            term("before", "2026-05-01"),
            term("after", "2026-01-01"),
          ],
        },
      ],
    });
  });

  it("gives adjacent terms AND precedence over OR, and negates single terms", () => {
    expect(
      parseQuery('mira -subject:summer OR "blue folder" -has:attachment OR -is:unread'),
    ).toEqual({
      type: "or",
      clauses: [
        {
          type: "and",
          terms: [term("text", "mira"), { type: "not", term: term("subject", "summer") }],
        },
        {
          type: "and",
          terms: [term("text", "blue folder"), { type: "not", term: term("has", "attachment") }],
        },
        { type: "and", terms: [{ type: "not", term: term("is", "unread") }] },
      ],
    });
    expect(matches("missing OR garden club")).toBe(true);
    expect(matches("garden missing OR absent")).toBe(false);
    expect(matches("missing -absent OR garden -absent")).toBe(true);
    expect(matches("garden -club OR absent")).toBe(false);
    expect(matches("-missing")).toBe(true);
    expect(matches("-garden")).toBe(false);
    expect(matches('-"garden club"')).toBe(false);
  });

  it("treats empty/whitespace queries as match all and preserves phrase whitespace", () => {
    for (const query of ["", " \t\r\n\u2003 "]) {
      const ast = parseQuery(query);
      expect(ast).toEqual({ type: "or", clauses: [{ type: "and", terms: [] }] });
      expect(serialiseQuery(ast)).toBe("");
      expect(evaluateQuery(ast, message)).toBe(true);
    }
    expect(parseQuery(' \n " two  spaces "\t')).toEqual({
      type: "or",
      clauses: [{ type: "and", terms: [term("text", " two  spaces ")] }],
    });
  });

  it("supports escaped quotes/backslashes and literal reserved syntax inside quotes", () => {
    expect(matches('"\\"blue folder\\""')).toBe(true);
    expect(matches('"C:\\\\maps"')).toBe(true);
    const query = '"OR" "AND" "NOT" "-negated" "from:literal" "(x){y}|*[]"';
    expect(parseQuery(query).clauses[0]?.terms).toEqual([
      term("text", "OR"),
      term("text", "AND"),
      term("text", "NOT"),
      term("text", "-negated"),
      term("text", "from:literal"),
      term("text", "(x){y}|*[]"),
    ]);
    expect(matches('subject:"spring plans"')).toBe(true);
    expect(parseQuery("or and not").clauses[0]?.terms).toHaveLength(3);
  });

  // Each of these used to end in "Mail search: unsupported-syntax at 3" in place of results.
  it.each<[string, SearchTerm[]]>([
    ["(launch)", [term("text", "launch")]],
    ["meeting: 10:30", [term("text", "meeting"), term("text", "10:30")]],
    ["https://example.org/a?b=1&c=(2)", [term("text", "https://example.org/a?b=1&c=(2")]],
    ["foo* [bar] {baz} | qux", ["foo", "bar", "baz", "|", "qux"].map((w) => term("text", w))],
    ["+foo a\\b", [term("text", "+foo"), term("text", "a\\b")]],
    ['a"b" "x"y', [term("text", 'a"b'), term("text", "x"), term("text", "y")]],
    ['"unfinished phrase', [term("text", "unfinished phrase")]],
    ['from:"unfinished phrase', [term("from", "unfinished phrase")]],
    ['"odd\\q" "end\\', [term("text", "odd\\q"), term("text", "end")]],
    ["“garden club”", [term("text", "garden club")]],
    ["x\u0000y", [term("text", "x"), term("text", "y")]],
    ["OR foo OR", [term("text", "foo")]],
    ["foo AND bar", [term("text", "foo"), term("text", "bar")]],
    ["foo - bar --", [term("text", "foo"), term("text", "bar")]],
    ['"" foo "  "', [term("text", "foo")]],
    ["text:foo unknown:bad", [term("text", "text:foo"), term("text", "unknown:bad")]],
    ["from: ", [term("text", "from")]],
    ["has:drive is:Lost", [term("text", "has:drive"), term("text", "is:Lost")]],
    ["in: total label: it", ["in", "total", "label", "it"].map((w) => term("text", w))],
    [
      "before:2026-02-29 after:10000-01-01 before:noon after:0000-01-01",
      ["before:2026-02-29", "after:10000-01-01", "before:noon", "after:0000-01-01"].map((w) =>
        term("text", w),
      ),
    ],
    // Punctuation alone looks for exactly that, not for all mail.
    ["?!", [term("text", "?!")]],
    ["OR", [term("text", "OR")]],
    ["-", [term("text", "-")]],
  ])("reads %j as words, never as an error", (query, terms) => {
    expect(parseQuery(query)).toEqual({ type: "or", clauses: [{ type: "and", terms }] });
    expect(() => evaluateQuery(parseQuery(query), message)).not.toThrow();
  });

  it("reads operators in any case, NOT, cc: and other ways to write a day", () => {
    expect(
      parseQuery(
        "FROM:Mira Is:READ IS:starred in:Sent label:Travel cc:kit after:2026/1/2 before:2026-3-04",
      ).clauses[0]?.terms,
    ).toEqual([
      term("from", "Mira"),
      term("is", "read"),
      term("is", "starred"),
      term("in", "Sent"),
      term("label", "Travel"),
      term("to", "kit"),
      term("after", "2026-01-02"),
      term("before", "2026-03-04"),
    ]);
    expect(parseQuery("foo NOT bar NOT from:x NOT OR baz").clauses).toEqual([
      {
        type: "and",
        terms: [
          term("text", "foo"),
          { type: "not", term: term("text", "bar") },
          { type: "not", term: term("from", "x") },
        ],
      },
      { type: "and", terms: [term("text", "baz")] },
    ]);
  });

  it("reads anything at all without an error", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 60 }), (query) => {
        evaluateQuery(parseQuery(query), message);
      }),
      { numRuns: 500, seed: 261224 },
    );
  });

  it("rejects non-string queries without coercion or input disclosure", () => {
    for (const query of [null, undefined, 12, {}, ["from:mira"]]) {
      fails(() => parseQuery(query as string), "invalid-query");
    }
  });
});

describe("mail summary evaluation", () => {
  it.each([
    ["from:MIRA", true],
    ["from:noel", false],
    ["to:KIT", true],
    ["to:mira", false],
    ['to:"Kit Fen"', true],
    ["subject:SPRING", true],
    ["subject:café", false],
    ["has:attachment", true],
    ["is:unread", true],
    ['"garden club"', true],
    ['"club garden"', false],
    ["MIRA", true],
    ["noel", true],
    ["spring", true],
    ["café", true],
    ["cafe", true],
    ["subject:CLÚB", true],
    ["is:read", false],
    ["-is:read", true],
    ["is:starred", false],
    ["in:inbox", true],
    ["in:sent", false],
    ["label:garden-club", true],
    ['label:"GARDEN club"', true],
    ["label:garden", false],
    ['"plans Meet"', false],
    ["absent", false],
  ])("evaluates %j as %j", (query, result) => {
    expect(matches(query as string)).toBe(result);
  });

  it("uses explicit flags, handles empty fields/recipients, and never mutates inputs", () => {
    const empty: MessageSummary = Object.freeze({
      ...message,
      from: "",
      to: Object.freeze([]),
      subject: "",
      body: "",
      folders: Object.freeze([]),
      hasAttachment: false,
      unread: false,
    });
    expect(matches("has:attachment", empty)).toBe(false);
    expect(matches("is:unread", empty)).toBe(false);
    expect(matches("-has:attachment -is:unread", empty)).toBe(true);
    expect(matches("to:kit", empty)).toBe(false);
    expect(matches("any", empty)).toBe(false);
    const ast = parseQuery("garden -subject:summer");
    Object.freeze(ast.clauses[0]?.terms);
    Object.freeze(ast.clauses[0]);
    Object.freeze(ast.clauses);
    Object.freeze(ast);
    expect(evaluateQuery(ast, message)).toBe(true);
    expect(serialiseQuery(ast)).toBe('"garden" -subject:"summer"');
  });

  it("compares strict UTC midnight boundaries at millisecond precision", () => {
    const midnight = Date.parse("2026-04-03T00:00:00Z");
    for (const [offset, before, after] of [
      [-1, true, false],
      [0, false, false],
      [1, false, true],
    ] as const) {
      const summary = { ...message, dateSent: midnight + offset };
      expect(matches("before:2026-04-03", summary)).toBe(before);
      expect(matches("after:2026-04-03", summary)).toBe(after);
    }
    expect(matches("after:2026-04-01 before:2026-04-04")).toBe(true);
    expect(matches("after:2026-04-04 before:2026-04-01")).toBe(false);
    expect(matches("-before:2026-04-03")).toBe(true);
    expect(matches("after:2026-04-04")).toBe(false);
  });

  it("accepts Gregorian leap years and the complete supported UTC range", () => {
    for (const date of ["0001-01-01", "0099-12-31", "2000-02-29", "2024-02-29", "9999-12-31"]) {
      const summary = { ...message, dateSent: Date.parse(`${date}T12:00:00Z`) };
      expect(matches(`after:${date}`, summary)).toBe(true);
      expect(matches(`before:${date}`, summary)).toBe(false);
    }
    expect(matches("", { ...message, dateSent: -62_135_596_800_000 })).toBe(true);
    expect(matches("", { ...message, dateSent: 253_402_300_799_999 })).toBe(true);
  });

  it("rejects incomplete or mistyped summaries before short-circuiting", () => {
    const invalid: unknown[] = [
      null,
      undefined,
      {},
      { ...message, from: null },
      { ...message, to: null },
      { ...message, to: Array(1) },
      { ...message, to: [1] },
      { ...message, subject: null },
      { ...message, body: undefined },
      { ...message, folders: null },
      { ...message, folders: [1] },
      { ...message, starred: 1 },
      { ...message, hasAttachment: 1 },
      { ...message, unread: "false" },
    ];
    for (const dateSent of [
      NaN,
      Infinity,
      0.5,
      "2026-04-03",
      new Date(),
      -62_135_596_800_001,
      253_402_300_800_000,
    ]) {
      invalid.push({ ...message, dateSent });
    }
    for (const summary of invalid) {
      fails(() => evaluateQuery(parseQuery(""), summary as MessageSummary), "invalid-message");
    }
  });
});

describe("what a search shows", () => {
  it("shows the text around the first match, whatever its accents and spaces", () => {
    const long = `${"Straße naïve words. ".repeat(20)}The boiler\n  code is 4417, says Muñoz. ${"More. ".repeat(50)}`;
    const found = excerpt(long, ["absent", "BOILER code"]) as string;
    expect(found).toMatch(/^…\S.*The boiler code is 4417, says Muñoz\. More\./);
    expect(found.indexOf("boiler")).toBeLessThan(20); // In view on a narrow row.
    expect(found.length).toBeLessThanOrEqual(141);
    expect(excerpt(long, ["munoz"])).toContain("says Muñoz");
    expect(excerpt("Short and sweet", ["sweet"])).toBe("Short and sweet");
    expect(excerpt(long, ["absent"])).toBeUndefined();
    expect(excerpt(long, [])).toBeUndefined();
    // One long word has no space to start at.
    expect(excerpt(`${"x".repeat(200)}needle`, ["needle"])).toBe(`…${"x".repeat(12)}needle`);
  });
  it("says which words to look for, and whether Trash or Spam is asked for", () => {
    expect(wantedWords(parseQuery('rota -draft from:mira OR "blue folder"'))).toEqual([
      "rota",
      "blue folder",
    ]);
    expect(asksForPutAway(parseQuery("in:Trash rota"))).toBe(true);
    expect(asksForPutAway(parseQuery("rota OR in:spam"))).toBe(true);
    expect(asksForPutAway(parseQuery("-in:trash in:inbox trash"))).toBe(false);
  });
});

describe("search filters", () => {
  it("adds and removes a filter without touching the rest of the query", () => {
    expect(withFilter('rota "is:unread soon"', "is:unread", true)).toBe(
      'rota "is:unread soon" is:unread',
    );
    expect(hasFilter('rota "is:unread soon"', "is:unread")).toBe(false);
    expect(hasFilter("rota Is: Unread", "is:unread")).toBe(true);
    expect(withFilter("rota IS:unread from:mira", "is:unread", false)).toBe("rota from:mira");
    expect(withFilter("is:unread", "is:unread", true)).toBe("is:unread");
    expect(withFilter("", "is:unread", false)).toBe("");
  });
  it("filters every side of an OR", () => {
    const query = withFilter("rota OR from:mira", "is:unread", true);
    expect(query).toBe("rota is:unread OR from:mira is:unread");
    expect(withFilter(query, "is:unread", false)).toBe("rota OR from:mira");
    // The side that asked only for the filter goes with it.
    expect(withFilter("rota OR is:unread", "is:unread", false)).toBe("rota");
    expect(withDateRange("a OR b", { first: "2026-02-01" })).toBe(
      "a after:2026-02-01 OR b after:2026-02-01",
    );
  });
  it("reads and writes a range of days, with the last day included", () => {
    expect(dateRange("rota")).toEqual({});
    const query = withDateRange("rota before: 2020-01-01", {
      first: "2026-02-01",
      last: "2026-02-28",
    });
    expect(query).toBe("rota after:2026-02-01 before:2026-03-01");
    expect(dateRange(query)).toEqual({ first: "2026-02-01", last: "2026-02-28" });
    expect(dateRange("after:noon before:2026-99-99")).toEqual({});
    expect(withDateRange(query, {})).toBe("rota");
  });
});

describe("mail query serialisation", () => {
  it("round-trips every term, quoted syntax, escapes, whitespace and negation", () => {
    const queries = [
      "",
      'from: Mira to:"Kit Fen" subject:"Garden Club" has:attachment is:unread',
      'before:2000-02-29 after:0001-01-01 -subject:summer OR "OR"',
      '"-x" "(literal)" "from:literal" "\\"quotes\\"" "C:\\\\maps"',
      '-" two  spaces " OR "line\nbreak"',
    ];
    for (const query of queries) {
      const ast = parseQuery(query);
      const serialised = serialiseQuery(ast);
      expect(parseQuery(serialised)).toEqual(ast);
      expect(serialiseQuery(parseQuery(serialised))).toBe(serialised);
      expect(evaluateQuery(parseQuery(serialised), message)).toBe(evaluateQuery(ast, message));
    }
    expect(serialiseQuery(parseQuery("foo OR -from:mira"))).toBe('"foo" OR -from:"mira"');
  });

  it("round-trips generated literal text without converting it to syntax", () => {
    const literal = fc.string({ minLength: 1, maxLength: 40 }).filter(
      (value) =>
        // biome-ignore lint/suspicious/noControlCharactersInRegex: generate only supported literal text
        value.trim() !== "" && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value),
    );
    fc.assert(
      fc.property(literal, literal, (a, b) => {
        const ast: SearchQuery = {
          type: "or",
          clauses: [
            { type: "and", terms: [term("text", a), { type: "not", term: term("subject", b) }] },
            { type: "and", terms: [term("from", b)] },
          ],
        };
        const reparsed = parseQuery(serialiseQuery(ast));
        expect(reparsed).toEqual(ast);
        expect(evaluateQuery(reparsed, message)).toBe(evaluateQuery(ast, message));
      }),
      { numRuns: 250, seed: 260426 },
    );
  });

  it("rejects unrepresentable ASTs, including invalid nodes hidden behind a match", () => {
    const invalid: unknown[] = [
      null,
      {},
      { type: "and", clauses: [] },
      { type: "or", clauses: null },
      { type: "or", clauses: [] },
      { type: "or", clauses: Array(1) },
    ];
    for (const clause of [null, {}, { type: "and", terms: null }]) {
      invalid.push({ type: "or", clauses: [clause] });
    }
    invalid.push({
      type: "or",
      clauses: [
        { type: "and", terms: [] },
        { type: "and", terms: [] },
      ],
    });
    invalid.push({ type: "or", clauses: [{ type: "and", terms: Array(1) }] });
    for (const node of [
      null,
      {},
      { type: "or" },
      { type: "term", field: "text", value: 1 },
      { type: "term", field: "text", value: "\u0000" },
      { type: "not", term: null },
      { type: "not", term: { type: "not", term: term("text", "x") } },
    ]) {
      invalid.push({
        type: "or",
        clauses: [{ type: "and", terms: [term("text", "garden"), node] }],
      });
    }
    for (const ast of invalid) {
      fails(() => serialiseQuery(ast as SearchQuery), "invalid-ast");
      fails(() => evaluateQuery(ast as SearchQuery, message), "invalid-ast");
    }
    for (const [node, code] of [
      [{ type: "term", field: "cc", value: "kit" }, "unsupported-syntax"],
      [term("has", "drive"), "unsupported-syntax"],
      [term("text", ""), "missing-value"],
      [term("before", "2026-02-29"), "invalid-date"],
    ] as const) {
      const ast = { type: "or", clauses: [{ type: "and", terms: [node] }] } as SearchQuery;
      fails(() => serialiseQuery(ast), code);
      fails(() => evaluateQuery(ast, message), code);
    }
  });
});
