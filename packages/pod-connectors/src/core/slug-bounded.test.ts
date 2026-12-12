// AUTHORED-BY Claude Fable 5.2
/**
 * `slugify` reads its input in bounded pieces and stops once the slug is full. These tests hold
 * it to the whole-input implementation it replaced (`test/slug-main.ts`) and to the bound.
 */
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as main from "../../test/slug-main.js";
import { recordFragment, slugify } from "./slug.js";

/** A small deterministic generator (mulberry32), so a failure names a reproducible input. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pieces chosen to sit on every rule: separators, accents, marks, compatibility forms, pairs. */
const ATOMS = [
  "a",
  "Z",
  "0",
  "9",
  "m",
  "-",
  "--",
  " ",
  "_",
  ".",
  "!",
  "&a",
  "\n",
  "\t",
  " ",
  "é",
  "é",
  "́",
  "̀ͯ",
  "Ͱ",
  "˿",
  "֑",
  "ְ́",
  "ְ́",
  "゙",
  "ཱི",
  "̈́",
  "Å",
  "Å",
  "K",
  "İ",
  "ı",
  "ß",
  "ẞ",
  "Σ",
  "σ",
  "ς",
  "ΑΣ",
  "ǆ",
  "ﬃ",
  "ﷺ",
  "①",
  "⑳",
  "½",
  "㎏",
  "Ａ",
  "ｚ",
  "０",
  "한",
  "가",
  "が",
  "日本",
  "ø",
  "Ł",
  "𝟘",
  "𝐀",
  "😀",
  "\ud83d",
  "\ude00",
  "\ud800",
  "\udfff",
  "\udc00\ud800",
  "￾",
  "\u0000",
  "‍",
  "ẛ̣",
  "ཱི",
  "ą́",
  "᪰",
  "⃐",
  "︠",
];

function fuzzed(next: () => number): string {
  const parts: string[] = [];
  // A long run in front, of one kind or mixed, so the first letters fall on any piece boundary.
  const lead = Math.floor(next() * 5);
  const run = Math.floor(next() * 2600);
  if (lead === 1) parts.push("!".repeat(run));
  if (lead === 2) parts.push("́".repeat(run));
  if (lead === 3) parts.push("😀".repeat(run >> 1), next() < 0.5 ? "" : "?");
  if (lead === 4) parts.push("֑́".repeat(run >> 1), next() < 0.5 ? "" : "\ud83d");
  const count = Math.floor(next() * 40);
  for (let i = 0; i < count; i++) {
    const roll = next();
    if (roll < 0.7) parts.push(ATOMS[Math.floor(next() * ATOMS.length)] as string);
    else if (roll < 0.8) parts.push(String.fromCharCode(Math.floor(next() * 0x10000)));
    else if (roll < 0.9) parts.push(String.fromCodePoint(Math.floor(next() * 0x110000)));
    else
      parts.push(
        (ATOMS[Math.floor(next() * ATOMS.length)] as string).repeat(1 + Math.floor(next() * 700)),
      );
  }
  return parts.join("");
}

describe("slugify against the whole-input implementation", () => {
  it("agrees on 60,000 fuzzed labels", { timeout: 120_000 }, () => {
    for (const seed of [1, 2, 3]) {
      const next = random(seed);
      for (let i = 0; i < 20_000; i++) {
        const label = fuzzed(next);
        const got = slugify(label);
        if (got !== main.slugify(label)) {
          throw new Error(`seed ${seed} input ${i}: ${JSON.stringify(label.slice(0, 200))}`);
        }
        expect(got).toMatch(/^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/);
        expect(got.length).toBeLessThanOrEqual(48);
      }
    }
  });

  it("agrees on every code point, alone and across a piece boundary", { timeout: 120_000 }, () => {
    const pad = "!".repeat(1023);
    for (let code = 0; code <= 0x10ffff; code++) {
      const char =
        code >= 0xd800 && code <= 0xdfff ? String.fromCharCode(code) : String.fromCodePoint(code);
      const label = `a${char}b`;
      if (slugify(label) !== main.slugify(label)) throw new Error(`U+${code.toString(16)}`);
      // Every 17th code point also with the boundary before it, inside it (a pair) and after it.
      if (code % 17 === 0) {
        for (const lead of [pad, `${pad}a`, `${pad.slice(1)}a`]) {
          const long = `${lead}${char}́b`;
          if (slugify(long) !== main.slugify(long))
            throw new Error(`boundary U+${code.toString(16)}`);
        }
      }
    }
  });

  it("agrees where the cut and the piece boundary fall on separators, marks and pairs", () => {
    const cases: string[] = [];
    for (let n = 40; n <= 52; n++) {
      cases.push("x".repeat(n), `${"x".repeat(n)}-y`, `${"x".repeat(n)}--`, `${"ab-".repeat(n)}`);
      cases.push(`!!${"x".repeat(n)}!!${"y".repeat(n)}`, `${"é".repeat(n)} z`);
    }
    for (let n = 1018; n <= 1030; n++) {
      cases.push(`${"!".repeat(n)}Café Crème`, `${"😀".repeat(n >> 1)}a😀b`);
      cases.push(`${"a".repeat(10)}${"́".repeat(n)}b`, `${"-".repeat(n)}𝟘𝟙`);
      cases.push(`${"!".repeat(n)}\ud83d`, `${"!".repeat(n)}\ud83da`, `${"!".repeat(n)}\ude00a`);
      // A lone high surrogate before a real pair, and a lone low one after a pair.
      cases.push(
        `${"!".repeat(n)}\ud83d\ud835\udc00`,
        `${"!".repeat(n)}\ud835\udc00\udc00\ud835\udfd8`,
      );
      cases.push(`${" ".repeat(n)}a${" ".repeat(n)}b${" ".repeat(3 * n)}`);
    }
    cases.push(
      "",
      "-",
      "a",
      "\ud83d",
      "!".repeat(5000),
      `${"!".repeat(5000)}a`,
      `a${"!".repeat(5000)}`,
    );
    for (const label of cases) expect(slugify(label)).toBe(main.slugify(label));
    expect(slugify(`${"!".repeat(3000)}The Matrix: Reloaded!`)).toBe("the-matrix-reloaded");
    expect(slugify(`${"x".repeat(47)}!y`)).toBe("x".repeat(47));
    expect(slugify(`${"x".repeat(46)}!yz`)).toBe(`${"x".repeat(46)}-y`);
  });
});

describe("slugify bounds its work", () => {
  afterEach(() => vi.restoreAllMocks());

  /** The lengths of every string `normalize` is asked to fold while `work` runs. */
  function folded(work: () => void): number[] {
    const lengths: number[] = [];
    const normalize = String.prototype.normalize;
    vi.spyOn(String.prototype, "normalize").mockImplementation(function (this: string, form) {
      lengths.push(this.length);
      return normalize.call(this, form);
    });
    work();
    vi.restoreAllMocks();
    return lengths;
  }
  const total = (lengths: number[]) => lengths.reduce((sum, length) => sum + length, 0);

  it("never folds more than one piece at a time", () => {
    const label = "&a".repeat(1 << 20);
    const expected = main.slugify("&a".repeat(64));
    const lengths = folded(() => expect(slugify(label)).toBe(expected));
    expect(Math.max(...lengths)).toBeLessThanOrEqual(1025);
    expect(total(lengths)).toBeLessThanOrEqual(2048);
  });

  it("stops reading once 48 characters are kept", () => {
    const label = `${"!".repeat(3000)}${"Long Title ".repeat(8)}${"?".repeat(4 << 20)}`;
    const expected = main.slugify(label.slice(0, 3100));
    const lengths = folded(() => expect(slugify(label)).toBe(expected));
    expect(total(lengths)).toBeLessThanOrEqual(4096);
  });

  it("reads a label that never fills the slug to its end, a piece at a time", () => {
    const label = `${"!".repeat(1 << 20)}😀tail`;
    const lengths = folded(() => expect(slugify(label)).toBe("tail"));
    expect(total(lengths)).toBe(label.length);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(1025);
  });

  /** Peak resident-set growth while `work` runs, sampled every 2 ms from a worker. */
  async function peakGrowthMiB(work: () => void): Promise<number> {
    const peak = new Float64Array(new SharedArrayBuffer(8));
    const sampler = new Worker(
      `const { workerData } = require("node:worker_threads");
       setInterval(() => {
         const rss = process.memoryUsage.rss();
         if (rss > workerData[0]) workerData[0] = rss;
       }, 2);`,
      { eval: true, workerData: peak },
    );
    try {
      await new Promise((resolve) => sampler.once("online", resolve));
      const before = process.memoryUsage.rss();
      peak[0] = before;
      work();
      return (Math.max(peak[0] as number, process.memoryUsage.rss()) - before) / (1024 * 1024);
    } finally {
      await sampler.terminate();
    }
  }

  it.each([
    ["punctuation and letters", "&a"],
    ["punctuation only", "!?"],
    ["combining accents", "́"],
  ])(
    "slugs a 16 MiB label of %s without multiplying its size",
    { timeout: 120_000 },
    async (_name, unit) => {
      const label = unit.repeat((16 << 20) / unit.length);
      let fragment = "";
      const grown = await peakGrowthMiB(() => {
        fragment = recordFragment(label, "key");
      });
      expect(fragment).toMatch(unit === "&a" ? /^a(?:-a){23}-[0-9a-f]{8}$/ : /^[0-9a-f]{8}$/);
      // The whole-input version grew by 558 MiB on the first shape (the other two pin the bound).
      expect(grown).toBeLessThan(96);
    },
  );
});
