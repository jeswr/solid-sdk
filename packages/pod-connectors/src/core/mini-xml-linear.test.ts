// AUTHORED-BY Claude Fable 5.2
/**
 * The flat XML reader's start-tag and attribute scans are linear, and read every input exactly
 * as the regular expressions they replaced did. `test/mini-xml-main.ts` holds those
 * expressions unchanged; the differential tests compare the two over generated markup and
 * over the markup in the tests of the three adapters that use the reader.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as main from "../../test/mini-xml-main.js";
import {
  decodeXmlEntities,
  extractBlocks,
  extractElements,
  firstTagText,
  parseAttrs,
} from "./mini-xml.js";

/** Deterministic generator (mulberry32), so a failure names a reproducible case. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pieces chosen to hit every edge of the two patterns: names, quotes, `=`, all `\s` kinds. */
const PIECES = [
  "<",
  ">",
  "/",
  "/>",
  "=",
  '"',
  "'",
  " ",
  "  ",
  "\n",
  "\t",
  "\r",
  "\f",
  "\v",
  " ",
  " ",
  "　",
  "﻿",
  "a",
  "T",
  "x",
  "_",
  ":",
  ".",
  "-",
  "7",
  "é",
  "&amp;",
  "&#x41;",
  "&bogus;",
  "&",
  ";",
  "#",
  "&#",
  "&#x",
  "&#X1F3C3;",
  "&#0;",
  "&#55357;",
  "&#x110000;",
  "&#65;",
  "&lt;",
  "&gt;",
  "&quot;",
  "&apos;",
  "&constructor;",
  "<T",
  "<T>",
  "<T ",
  "<T/>",
  "<T />",
  "</T>",
  "</T >",
  "<Tx>",
  "<T.x",
  "</T.x>",
  "<a",
  "</a>",
  ' a="v"',
  " b='w'",
  ' a = "1"',
  " b\n=\n'2'",
  'a="',
  "b='",
  "a=",
  "a =",
  "= '",
  '__proto__="p"',
  'constructor="c"',
  "x:y.z-0='q'",
  '1a="digit"',
  '-a="dash"',
];

function generated(seed: number, count: number, maxPieces: number): string[] {
  const next = random(seed);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const length = Math.floor(next() * maxPieces);
    let text = "";
    for (let j = 0; j < length; j++) text += PIECES[Math.floor(next() * PIECES.length)];
    out.push(text);
  }
  return out;
}

const TAGS = ["T", "a", "T.x", "Tx", ""];
const LIMITS = [undefined, 0, 1, 2];

/** Own enumerable entries plus the prototype, so a `__proto__` attribute cannot hide a change. */
const shape = (attrs: object) => [Object.entries(attrs), Object.getPrototypeOf(attrs)];

function compare(xml: string, tags: readonly string[]): void {
  expect(decodeXmlEntities(xml)).toBe(main.decodeXmlEntities(xml));
  expect(shape(parseAttrs(xml))).toEqual(shape(main.parseAttrs(xml)));
  for (const tag of tags) {
    expect(firstTagText(xml, tag)).toBe(main.firstTagText(xml, tag));
    for (const limit of LIMITS) {
      expect([...extractBlocks(xml, tag, limit)].map((b) => [shape(b.attrs), b.inner])).toEqual(
        [...main.extractBlocks(xml, tag, limit)].map((b) => [shape(b.attrs), b.inner]),
      );
      expect([...extractElements(xml, tag, limit)].map(shape)).toEqual(
        [...main.extractElements(xml, tag, limit)].map(shape),
      );
    }
  }
}

describe("flat XML reader against the regular expressions it replaced", () => {
  it("reads 30,000 generated inputs identically", { timeout: 120_000 }, () => {
    for (const [seed, count, pieces] of [
      [1, 12_000, 12],
      [2, 12_000, 40],
      [3, 6_000, 120],
    ] as const)
      for (const xml of generated(seed, count, pieces)) compare(xml, TAGS);
  });

  it("reads the markup in the Garmin, Apple Health and Pocket tests identically", () => {
    const tags = [
      ...["trk", "trkpt", "name", "type", "time", "Activity", "Lap", "Id", "Name"],
      ...["TotalTimeSeconds", "DistanceMeters", "Calories", "Workout", "Record", "a", "A", "DT"],
    ];
    for (const file of [
      "garmin/file-adapter.test.ts",
      "garmin/file-adapter-edge.test.ts",
      "apple-health/file-adapter.test.ts",
      "apple-health/file-adapter-edge.test.ts",
      "pocket/file-adapter.test.ts",
      "pocket/ril-export-edge.test.ts",
    ]) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
      expect(source.length).toBeGreaterThan(1000);
      compare(source, tags);
      // Each tag's own text, as the adapters hand it to the attribute reader.
      for (const [tag] of source.matchAll(/<[^<>]{1,2000}>/g))
        expect(shape(parseAttrs(tag))).toEqual(shape(main.parseAttrs(tag)));
    }
  });
});

describe("flat XML reader on hostile input", () => {
  const n = 1_000_000;

  it("steps over text that is not an attribute", () => {
    expect(parseAttrs("")).toEqual({});
    expect(parseAttrs("lone words = and =stray \"quotes\" 'here'")).toEqual({});
    expect(parseAttrs(`a="1" b = '2' c="open d='3' e='open`)).toEqual({ a: "1", b: "2", d: "3" });
    // A name runs to its end before a value is looked for: `1a` and `-a` hold the name `a`.
    expect(parseAttrs(`1a="x" -b='y' a.b:c-d="z"`)).toEqual({ a: "x", b: "y", "a.b:c-d": "z" });
    expect(parseAttrs(`a="first" a='last'`)).toEqual({ a: "last" });
    // A caller can name the attributes it wants; the rest are read past, not kept.
    const only = new Set(["b", "missing"]);
    expect(parseAttrs(`a="1" b="&lt;2" c='3' b='last' xb="4"`, only)).toEqual({ b: "last" });
    expect(parseAttrs(`a="1" c='3'`, only)).toEqual({});
    expect(parseAttrs(`a="it's" b='say "hi"' c=""`)).toEqual({ a: "it's", b: 'say "hi"', c: "" });
  });

  it("reads megabytes of attribute text in linear time", { timeout: 20_000 }, () => {
    for (const chunk of [
      "a".repeat(4 * n),
      "a ".repeat(2 * n),
      "a=".repeat(2 * n),
      "a =  ".repeat(n),
      'a="'.repeat(n),
      "a='".repeat(n),
      `a="'`.repeat(n),
      " ".repeat(4 * n),
      "=".repeat(4 * n),
      `a${" ".repeat(2 * n)}=${" ".repeat(2 * n)}`,
      ":".repeat(4 * n),
      "a.".repeat(2 * n),
    ]) {
      expect(chunk.length).toBeGreaterThanOrEqual(3 * n);
      // A repeated opening quote pairs each quote with the next one.
      const expected = !/^a=["']/.test(chunk) ? {} : { a: chunk[3] === "'" ? "'a=" : "a=" };
      expect(parseAttrs(chunk)).toEqual(expected);
    }
    // Well-formed bulk is still read in full.
    const many = parseAttrs(
      Array.from({ length: 200_000 }, (_, i) => `k${i}="${i}" q${i}='${i}'`).join(" "),
    );
    expect(Object.keys(many).length).toBe(400_000);
    expect(many.q199999).toBe("199999");
  });

  it("decodes megabytes of references in bounded memory and linear time", {
    timeout: 20_000,
  }, () => {
    // 16 MiB of text, 3.3 million references: a decoder that keeps one record per match
    // alive needs several hundred MiB here. The resident-set high-water mark is the proxy.
    const text = "&amp;".repeat(3_355_443);
    const before = process.resourceUsage().maxRSS;
    const decoded = decodeXmlEntities(text);
    const grownMiB = (process.resourceUsage().maxRSS - before) / 1024;
    expect(decoded.length).toBe(3_355_443);
    expect(decoded.startsWith("&&&")).toBe(true);
    expect(grownMiB).toBeLessThan(200);
    for (const hostile of [
      "&".repeat(4 * n),
      "&#".repeat(2 * n),
      "&a".repeat(2 * n),
      `&${"a".repeat(4 * n)}`,
      `&#x${"f".repeat(4 * n)}`,
      `&#${"9".repeat(4 * n)}`,
      "&#x;&#;&;".repeat(n / 2),
    ])
      expect(decodeXmlEntities(hostile)).toBe(hostile);
    expect(decodeXmlEntities(`a&lt;${"b".repeat(n)}&#x41;&nope;&amp;`)).toBe(
      `a<${"b".repeat(n)}A&nope;&`,
    );
    // Exactly a batch of pieces, and one more.
    expect(decodeXmlEntities("&lt;".repeat(2048))).toBe("<".repeat(2048));
    expect(decodeXmlEntities("&lt;".repeat(2049))).toBe("<".repeat(2049));
  });

  it("reads megabytes of unterminated start tags in linear time", { timeout: 20_000 }, () => {
    for (const xml of [
      "<Activity ".repeat(n),
      "<Activity".repeat(n),
      "<Activity\n".repeat(n),
      '<Activity a="'.repeat(n),
      "<Activity/".repeat(n),
      `<Activity ${"a".repeat(4 * n)}`,
      "<".repeat(4 * n),
    ]) {
      expect(xml.length).toBeGreaterThanOrEqual(4 * n);
      expect([...extractBlocks(xml, "Activity")]).toEqual([]);
      expect([...extractElements(xml, "Activity")]).toEqual([]);
      expect(firstTagText(xml, "Activity")).toBeUndefined();
    }
    // One complete tag with megabytes of attribute-less words (the TCX and Apple Health shape).
    const wordy = `<Activity ${"a".repeat(4 * n)} Sport="Running">in</Activity>`;
    expect([...extractBlocks(wordy, "Activity")]).toEqual([
      { attrs: { Sport: "Running" }, inner: "in" },
    ]);
    expect([...extractElements(`${"<Activity ".repeat(n)}>`, "Activity")]).toEqual([{}]);
    // Well-formed bulk: every element is still found.
    const bulk = '<R a="1"/><R b="2"></R><R/>'.repeat(200_000);
    let count = 0;
    for (const _ of extractBlocks(bulk, "R")) count++;
    expect(count).toBe(600_000);
    count = 0;
    for (const _ of extractElements(bulk, "R")) count++;
    expect(count).toBe(600_000);
  });
});
