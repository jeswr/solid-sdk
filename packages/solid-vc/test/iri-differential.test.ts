// AUTHORED-BY Codex GPT-6.1-Sol
import { escapeIri, safeHttpIri as sharedSafeHttpIri } from "@jeswr/rdf-serialize";
import { describe, expect, it } from "vitest";
import { safeHttpIri } from "../src/iri.js";

// Frozen from 0d884208, retained only as a differential oracle.
function hasUrlStripDivergence(value: string): boolean {
  if (value.length === 0) return false;
  if (value.charCodeAt(0) <= 0x20 || value.charCodeAt(value.length - 1) <= 0x20) {
    return true;
  }
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === 0x09 || c === 0x0a || c === 0x0d) return true;
  }
  return false;
}

function legacySafeHttpIri(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  if (hasUrlStripDivergence(value)) return undefined;
  const escaped = escapeIri(value);
  let u: URL;
  try {
    u = new URL(escaped);
  } catch {
    return undefined;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
  if (!/^https?:\/\/[^/?#]/i.test(escaped) || u.host === "") return undefined;
  return escaped;
}

// Same adversarial corpus for each historical copy; fixtures never dereference IRIs.
const corpus: Array<string | undefined> = [
  undefined,
  "",
  "relative",
  "/path",
  "../path",
  "//example.org/path",
  "#fragment",
  "urn:uuid:abc",
  "did:example:123",
  "mailto:a@example.org",
  "ftp://example.org/path",
  "file:///tmp/example",
  "javascript:alert(1)",
  "data:text/plain,example",
  "http://example.org/path",
  "HTTPS://Example.ORG:443/a/../b#me",
  "https://example.org",
  "http://example.org:80",
  "https://example.org#me",
  "https://user:password@example.org/path",
  "https://user%40name@example.org/path",
  "https://例え.テスト/é/😀",
  "https://xn--r8jz45g.xn--zckzah/path",
  "https://example.org/%2f/%3E/%09?x=%20#%0a",
  "https://example.org/%not-hex",
  "https:example.org",
  "http:example.org/path",
  "https:/example.org/path",
  "https:///example.org/path",
  "http:////example.org/path",
  "https://?query",
  "https://#fragment",
  "https://",
  "https://[invalid]/path",
  "https://example.org:99999/path",
  "https://example.org/path> . <https://evil.example/s> <https://evil.example/p> <https://evil.example/o",
];
const forbidden = [
  ...Array.from({ length: 0x21 }, (_, code) => String.fromCharCode(code)),
  ...'<>{}|^`\\"',
];
for (const char of forbidden) {
  corpus.push(
    `${char}https://example.org/path`,
    `https://example.org/path${char}`,
    `ht${char}tps://example.org/path`,
    `https://exa${char}mple.org/path`,
    `https://example.org/a${char}b`,
    `https://example.org/path?q=a${char}b`,
    `https://example.org/path#a${char}b`,
    `urn:example:a${char}b`,
  );
}

describe("safeHttpIri differential: preserve the VC strip-divergence restriction", () => {
  it.each(corpus)("compares historical and shared results for %j", (value) => {
    const old = legacySafeHttpIri(value);
    const shared = sharedSafeHttpIri(value);
    expect(safeHttpIri(value)).toBe(old);
    if (old !== undefined) expect(shared).toBe(old);
    if (old === undefined && shared !== undefined) {
      // QUESTIONS.md Q1: the canonical guard escapes these; VC must still drop them.
      expect(value).toMatch(/[\t\n\r]/);
    }
  });
  it.each(["\t", "\n", "\r"])("records the shared-only acceptance of embedded %j", (char) => {
    const value = `https://example.org/a${char}b`;
    expect(legacySafeHttpIri(value)).toBeUndefined();
    expect(sharedSafeHttpIri(value)).toBe(escapeIri(value));
    expect(safeHttpIri(value)).toBeUndefined();
  });
});

// Very long inputs (AUTHORED-BY Claude Opus 5.5). Expected values are spelled out
// independently of escapeIri so the check does not depend on the code under test.
const LONG_N = 100_000;
const LONG_PATH = `https://example.org/${"a".repeat(LONG_N)}`;
const LONG_PERCENT = `https://example.org/${"%41".repeat(LONG_N)}`;
const LONG_USERINFO = `https://${"u".repeat(LONG_N)}:${"p".repeat(LONG_N)}@example.org/a`;
const LONG_INJECTION = `${LONG_PATH}> . <https://evil.example/s> <https://evil.example/p> <https://evil.example/o`;
const LONG_INJECTION_ESCAPED = `${LONG_PATH}%3E%20.%20%3Chttps://evil.example/s%3E%20%3Chttps://evil.example/p%3E%20%3Chttps://evil.example/o`;
const LONG_FORBIDDEN = `https://example.org/${'<> "{}|^`\\'.repeat(LONG_N / 10)}`;
const LONG_FORBIDDEN_ESCAPED = `https://example.org/${"%3C%3E%20%22%7B%7D%7C%5E%60%5C".repeat(LONG_N / 10)}`;
const LONG_TRAILING_SPACE = `${LONG_PATH} `;
const LONG_EMBEDDED_TAB = `${LONG_PATH}\tb`;
const LONG_EMBEDDED_C0 = `${LONG_PATH}\u0001b`;
const LONG_URN = `urn:example:${"a".repeat(LONG_N)}`;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the IRIREF-forbidden set is the point.
const RAW_FORBIDDEN = /[\u0000- <>"{}|^`\\]/;

describe("very long input", () => {
  it("matches the historical VC guard on long inputs", () => {
    for (const v of [
      LONG_PATH,
      LONG_PERCENT,
      LONG_USERINFO,
      LONG_INJECTION,
      LONG_FORBIDDEN,
      LONG_TRAILING_SPACE,
      LONG_EMBEDDED_TAB,
      LONG_EMBEDDED_C0,
      LONG_URN,
    ]) {
      expect(safeHttpIri(v)).toBe(legacySafeHttpIri(v));
      const out = safeHttpIri(v);
      if (out !== undefined) expect(RAW_FORBIDDEN.test(out)).toBe(false);
    }
    expect(safeHttpIri(LONG_PATH)).toBe(LONG_PATH);
    expect(safeHttpIri(LONG_INJECTION)).toBe(LONG_INJECTION_ESCAPED);
    expect(safeHttpIri(LONG_FORBIDDEN)).toBe(LONG_FORBIDDEN_ESCAPED);
    expect(sharedSafeHttpIri(LONG_EMBEDDED_TAB)).toBeDefined();
    expect(safeHttpIri(LONG_EMBEDDED_TAB)).toBeUndefined();
    expect(safeHttpIri(LONG_TRAILING_SPACE)).toBeUndefined();
  });
});
