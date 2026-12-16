// AUTHORED-BY Codex GPT-6.1-Sol
import {
  escapeIri as sharedEscapeIri,
  safeHttpIri as sharedSafeHttpIri,
} from "@jeswr/rdf-serialize";
import { describe, expect, it } from "vitest";
import { escapeIri, safeHttpIri, safeSubjectBaseIri } from "./iri.js";

// Frozen outputs of the original implementation at 0d884208, captured before migration.
// Keep these values: the differential must survive removal of the old guard logic.
const legacyHttpCases = [
  ["", undefined],
  ["https://example.org/a", "https://example.org/a"],
  ["http://example.org", "http://example.org/"],
  ["HTTPS://EXAMPLE.org:443/a/../b", "https://example.org/b"],
  ["https://EXAMPLE.org:443", "https://example.org/"],
  ["https://example.org/%2e%2e/a", "https://example.org/a"],
  ["https://example.org/a%2Fb%5Cc%3Ed", "https://example.org/a%2Fb%5Cc%3Ed"],
  ["https://example.org/%", "https://example.org/%"],
  ["https://example.org/%zz", "https://example.org/%zz"],
  [
    "https://bücher.example/日本語/🎨",
    "https://xn--bcher-kva.example/%E6%97%A5%E6%9C%AC%E8%AA%9E/%F0%9F%8E%A8",
  ],
  ["https://xn--bcher-kva.example/", "https://xn--bcher-kva.example/"],
  ["https://user:pass@example.org/a", "https://user:pass@example.org/a"],
  ["https://user%40name:p%3Ass@example.org/a", "https://user%40name:p%3Ass@example.org/a"],
  ["https://user@evil.example@example.org/a", "https://user%40evil.example@example.org/a"],
  ["https://[::1]/a", "https://[::1]/a"],
  ["https://example.org:65536/a", undefined],
  ["https://%65xample.org/a", "https://example.org/a"],
  ["javascript:alert(1)", undefined],
  ["data:text/plain,x", undefined],
  ["file:///tmp/a", undefined],
  ["ftp://example.org/a", undefined],
  ["mailto:a@example.org", undefined],
  ["tel:+123456789", undefined],
  ["urn:example:record:1", undefined],
  ["did:example:123", undefined],
  ["/relative/path", undefined],
  ["relative/path", undefined],
  ["//example.org/a", undefined],
  ["#fragment", undefined],
  ["?query", undefined],
  ["https:example.org", "https://example.org/"],
  ["https:/example.org", "https://example.org/"],
  ["https:///example.org", "https://example.org/"],
  ["http:////example.org", "http://example.org/"],
  ["https://?x", undefined],
  ["https://", undefined],
  ["https://example.org/a\\b", "https://example.org/a/b"],
  ["https:\\example.org\\a", "https://example.org/a"],
  ["https://exa\tmple.org/a", "https://example.org/a"],
  ["https://example.org/a\tb", "https://example.org/ab"],
  ["https://example.org/a\nb", "https://example.org/ab"],
  ["https://example.org/a\rb", "https://example.org/ab"],
  [" https://example.org/a", "https://example.org/a"],
  ["https://example.org/a ", "https://example.org/a"],
  ["\u0000https://example.org/a", "https://example.org/a"],
  ["https://example.org/a\u001f", "https://example.org/a"],
  [
    "https://example.org/a> . <https://evil.example/s> <https://evil.example/p> <https://evil.example/o",
    "https://example.org/a%3E%20.%20%3Chttps://evil.example/s%3E%20%3Chttps://evil.example/p%3E%20%3Chttps://evil.example/o",
  ],
  ["https://example.org/a?x=one two#three four", "https://example.org/a?x=one%20two#three%20four"],
  [
    "https://example.org/a\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f b",
    "https://example.org/a%00%01%02%03%04%05%06%07%08%0B%0C%0E%0F%10%11%12%13%14%15%16%17%18%19%1A%1B%1C%1D%1E%1F%20b",
  ],
  [
    "\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f https://example.org/a",
    "https://example.org/a",
  ],
  [
    "https://example.org/a\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f ",
    "https://example.org/a",
  ],
  ["https://example.org/a<b", "https://example.org/a%3Cb"],
  ["https://example.org/a?x=<b", "https://example.org/a?x=%3Cb"],
  ["https://example.org/a#x<b", "https://example.org/a#x%3Cb"],
  ["https://user<name@example.org/a", "https://user%3Cname@example.org/a"],
  ["https://exa<mple.org/a", undefined],
  ["https://example.org/a>b", "https://example.org/a%3Eb"],
  ["https://example.org/a?x=>b", "https://example.org/a?x=%3Eb"],
  ["https://example.org/a#x>b", "https://example.org/a#x%3Eb"],
  ["https://user>name@example.org/a", "https://user%3Ename@example.org/a"],
  ["https://exa>mple.org/a", undefined],
  ['https://example.org/a"b', "https://example.org/a%22b"],
  ['https://example.org/a?x="b', "https://example.org/a?x=%22b"],
  ['https://example.org/a#x"b', "https://example.org/a#x%22b"],
  ['https://user"name@example.org/a', "https://user%22name@example.org/a"],
  ['https://exa"mple.org/a', 'https://exa"mple.org/a'],
  ["https://example.org/a{b", "https://example.org/a%7Bb"],
  ["https://example.org/a?x={b", "https://example.org/a?x={b"],
  ["https://example.org/a#x{b", "https://example.org/a#x{b"],
  ["https://user{name@example.org/a", "https://user%7Bname@example.org/a"],
  ["https://exa{mple.org/a", "https://exa{mple.org/a"],
  ["https://example.org/a}b", "https://example.org/a%7Db"],
  ["https://example.org/a?x=}b", "https://example.org/a?x=}b"],
  ["https://example.org/a#x}b", "https://example.org/a#x}b"],
  ["https://user}name@example.org/a", "https://user%7Dname@example.org/a"],
  ["https://exa}mple.org/a", "https://exa}mple.org/a"],
  ["https://example.org/a|b", "https://example.org/a%7Cb"],
  ["https://example.org/a?x=|b", "https://example.org/a?x=%7Cb"],
  ["https://example.org/a#x|b", "https://example.org/a#x%7Cb"],
  ["https://user|name@example.org/a", "https://user%7Cname@example.org/a"],
  ["https://exa|mple.org/a", undefined],
  ["https://example.org/a\\b", "https://example.org/a/b"],
  ["https://example.org/a?x=\\b", "https://example.org/a?x=\\b"],
  ["https://example.org/a#x\\b", "https://example.org/a#x\\b"],
  ["https://user\\name@example.org/a", "https://user/name@example.org/a"],
  ["https://exa\\mple.org/a", "https://exa/mple.org/a"],
  ["https://example.org/a^b", "https://example.org/a%5Eb"],
  ["https://example.org/a?x=^b", "https://example.org/a?x=%5Eb"],
  ["https://example.org/a#x^b", "https://example.org/a#x%5Eb"],
  ["https://user^name@example.org/a", "https://user%5Ename@example.org/a"],
  ["https://exa^mple.org/a", undefined],
  ["https://example.org/a`b", "https://example.org/a%60b"],
  ["https://example.org/a?x=`b", "https://example.org/a?x=%60b"],
  ["https://example.org/a#x`b", "https://example.org/a#x%60b"],
  ["https://user`name@example.org/a", "https://user%60name@example.org/a"],
  ["https://exa`mple.org/a", "https://exa%60mple.org/a"],
] as const;

// Shared acceptances that must retain the legacy rejection after migration.
const compatibilityRejections: readonly string[] = [];

describe("IRI guard differential against rdf-serialize", () => {
  it("adopts shared behavior without accepting any legacy rejection", () => {
    for (const [value, legacy] of legacyHttpCases) {
      expect(safeHttpIri(value), JSON.stringify(value)).toBe(
        legacy === undefined ? undefined : sharedSafeHttpIri(value),
      );
      const shared = sharedSafeHttpIri(value);
      if (shared !== undefined && legacy === undefined) {
        expect(compatibilityRejections).toContain(value);
      }
    }
  });

  it("keeps the lexical escaper identical to the old copy", () => {
    const legacyEscapeCases = [
      ["", ""],
      ["https://example.org/a", "https://example.org/a"],
      ["http://example.org", "http://example.org"],
      ["HTTPS://EXAMPLE.org:443/a/../b", "HTTPS://EXAMPLE.org:443/a/../b"],
      ["https://EXAMPLE.org:443", "https://EXAMPLE.org:443"],
      ["https://example.org/%2e%2e/a", "https://example.org/%2e%2e/a"],
      ["https://example.org/a%2Fb%5Cc%3Ed", "https://example.org/a%2Fb%5Cc%3Ed"],
      ["https://example.org/%", "https://example.org/%"],
      ["https://example.org/%zz", "https://example.org/%zz"],
      ["https://bücher.example/日本語/🎨", "https://bücher.example/日本語/🎨"],
      ["https://xn--bcher-kva.example/", "https://xn--bcher-kva.example/"],
      ["https://user:pass@example.org/a", "https://user:pass@example.org/a"],
      ["https://user%40name:p%3Ass@example.org/a", "https://user%40name:p%3Ass@example.org/a"],
      ["https://user@evil.example@example.org/a", "https://user@evil.example@example.org/a"],
      ["https://[::1]/a", "https://[::1]/a"],
      ["https://example.org:65536/a", "https://example.org:65536/a"],
      ["https://%65xample.org/a", "https://%65xample.org/a"],
      ["javascript:alert(1)", "javascript:alert(1)"],
      ["data:text/plain,x", "data:text/plain,x"],
      ["file:///tmp/a", "file:///tmp/a"],
      ["ftp://example.org/a", "ftp://example.org/a"],
      ["mailto:a@example.org", "mailto:a@example.org"],
      ["tel:+123456789", "tel:+123456789"],
      ["urn:example:record:1", "urn:example:record:1"],
      ["did:example:123", "did:example:123"],
      ["/relative/path", "/relative/path"],
      ["relative/path", "relative/path"],
      ["//example.org/a", "//example.org/a"],
      ["#fragment", "#fragment"],
      ["?query", "?query"],
      ["https:example.org", "https:example.org"],
      ["https:/example.org", "https:/example.org"],
      ["https:///example.org", "https:///example.org"],
      ["http:////example.org", "http:////example.org"],
      ["https://?x", "https://?x"],
      ["https://", "https://"],
      ["https://example.org/a\\b", "https://example.org/a%5Cb"],
      ["https:\\example.org\\a", "https:%5Cexample.org%5Ca"],
      ["https://exa\tmple.org/a", "https://exa%09mple.org/a"],
      ["https://example.org/a\tb", "https://example.org/a%09b"],
      ["https://example.org/a\nb", "https://example.org/a%0Ab"],
      ["https://example.org/a\rb", "https://example.org/a%0Db"],
      [" https://example.org/a", "%20https://example.org/a"],
      ["https://example.org/a ", "https://example.org/a%20"],
      ["\u0000https://example.org/a", "%00https://example.org/a"],
      ["https://example.org/a\u001f", "https://example.org/a%1F"],
      [
        "https://example.org/a> . <https://evil.example/s> <https://evil.example/p> <https://evil.example/o",
        "https://example.org/a%3E%20.%20%3Chttps://evil.example/s%3E%20%3Chttps://evil.example/p%3E%20%3Chttps://evil.example/o",
      ],
      [
        "https://example.org/a?x=one two#three four",
        "https://example.org/a?x=one%20two#three%20four",
      ],
      [
        "https://example.org/a\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f b",
        "https://example.org/a%00%01%02%03%04%05%06%07%08%09%0A%0B%0C%0D%0E%0F%10%11%12%13%14%15%16%17%18%19%1A%1B%1C%1D%1E%1F%20b",
      ],
      [
        "\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f https://example.org/a",
        "%00%01%02%03%04%05%06%07%08%09%0A%0B%0C%0D%0E%0F%10%11%12%13%14%15%16%17%18%19%1A%1B%1C%1D%1E%1F%20https://example.org/a",
      ],
      [
        "https://example.org/a\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f ",
        "https://example.org/a%00%01%02%03%04%05%06%07%08%09%0A%0B%0C%0D%0E%0F%10%11%12%13%14%15%16%17%18%19%1A%1B%1C%1D%1E%1F%20",
      ],
      ["https://example.org/a<b", "https://example.org/a%3Cb"],
      ["https://example.org/a?x=<b", "https://example.org/a?x=%3Cb"],
      ["https://example.org/a#x<b", "https://example.org/a#x%3Cb"],
      ["https://user<name@example.org/a", "https://user%3Cname@example.org/a"],
      ["https://exa<mple.org/a", "https://exa%3Cmple.org/a"],
      ["https://example.org/a>b", "https://example.org/a%3Eb"],
      ["https://example.org/a?x=>b", "https://example.org/a?x=%3Eb"],
      ["https://example.org/a#x>b", "https://example.org/a#x%3Eb"],
      ["https://user>name@example.org/a", "https://user%3Ename@example.org/a"],
      ["https://exa>mple.org/a", "https://exa%3Emple.org/a"],
      ['https://example.org/a"b', "https://example.org/a%22b"],
      ['https://example.org/a?x="b', "https://example.org/a?x=%22b"],
      ['https://example.org/a#x"b', "https://example.org/a#x%22b"],
      ['https://user"name@example.org/a', "https://user%22name@example.org/a"],
      ['https://exa"mple.org/a', "https://exa%22mple.org/a"],
      ["https://example.org/a{b", "https://example.org/a%7Bb"],
      ["https://example.org/a?x={b", "https://example.org/a?x=%7Bb"],
      ["https://example.org/a#x{b", "https://example.org/a#x%7Bb"],
      ["https://user{name@example.org/a", "https://user%7Bname@example.org/a"],
      ["https://exa{mple.org/a", "https://exa%7Bmple.org/a"],
      ["https://example.org/a}b", "https://example.org/a%7Db"],
      ["https://example.org/a?x=}b", "https://example.org/a?x=%7Db"],
      ["https://example.org/a#x}b", "https://example.org/a#x%7Db"],
      ["https://user}name@example.org/a", "https://user%7Dname@example.org/a"],
      ["https://exa}mple.org/a", "https://exa%7Dmple.org/a"],
      ["https://example.org/a|b", "https://example.org/a%7Cb"],
      ["https://example.org/a?x=|b", "https://example.org/a?x=%7Cb"],
      ["https://example.org/a#x|b", "https://example.org/a#x%7Cb"],
      ["https://user|name@example.org/a", "https://user%7Cname@example.org/a"],
      ["https://exa|mple.org/a", "https://exa%7Cmple.org/a"],
      ["https://example.org/a\\b", "https://example.org/a%5Cb"],
      ["https://example.org/a?x=\\b", "https://example.org/a?x=%5Cb"],
      ["https://example.org/a#x\\b", "https://example.org/a#x%5Cb"],
      ["https://user\\name@example.org/a", "https://user%5Cname@example.org/a"],
      ["https://exa\\mple.org/a", "https://exa%5Cmple.org/a"],
      ["https://example.org/a^b", "https://example.org/a%5Eb"],
      ["https://example.org/a?x=^b", "https://example.org/a?x=%5Eb"],
      ["https://example.org/a#x^b", "https://example.org/a#x%5Eb"],
      ["https://user^name@example.org/a", "https://user%5Ename@example.org/a"],
      ["https://exa^mple.org/a", "https://exa%5Emple.org/a"],
      ["https://example.org/a`b", "https://example.org/a%60b"],
      ["https://example.org/a?x=`b", "https://example.org/a?x=%60b"],
      ["https://example.org/a#x`b", "https://example.org/a#x%60b"],
      ["https://user`name@example.org/a", "https://user%60name@example.org/a"],
      ["https://exa`mple.org/a", "https://exa%60mple.org/a"],
    ] as const;
    for (const [value, legacy] of legacyEscapeCases) {
      expect(escapeIri(value)).toBe(legacy);
      expect(sharedEscapeIri(value)).toBe(legacy);
    }
  });
});

// The subject guard additionally rejected embedded C0 controls. Preserve that policy.
const legacySubjectCases = [
  ["", undefined],
  ["https://example.org/a", "https://example.org/a"],
  ["http://example.org", "http://example.org"],
  ["HTTPS://EXAMPLE.org:443/a/../b", "HTTPS://EXAMPLE.org:443/a/../b"],
  ["https://EXAMPLE.org:443", "https://EXAMPLE.org:443"],
  ["https://example.org/%2e%2e/a", "https://example.org/%2e%2e/a"],
  ["https://example.org/a%2Fb%5Cc%3Ed", "https://example.org/a%2Fb%5Cc%3Ed"],
  ["https://example.org/%", "https://example.org/%"],
  ["https://example.org/%zz", "https://example.org/%zz"],
  ["https://bücher.example/日本語/🎨", "https://bücher.example/日本語/🎨"],
  ["https://xn--bcher-kva.example/", "https://xn--bcher-kva.example/"],
  ["https://user:pass@example.org/a", "https://user:pass@example.org/a"],
  ["https://user%40name:p%3Ass@example.org/a", "https://user%40name:p%3Ass@example.org/a"],
  ["https://user@evil.example@example.org/a", "https://user@evil.example@example.org/a"],
  ["https://[::1]/a", "https://[::1]/a"],
  ["https://example.org:65536/a", undefined],
  ["https://%65xample.org/a", "https://%65xample.org/a"],
  ["javascript:alert(1)", undefined],
  ["data:text/plain,x", undefined],
  ["file:///tmp/a", undefined],
  ["ftp://example.org/a", undefined],
  ["mailto:a@example.org", undefined],
  ["tel:+123456789", undefined],
  ["urn:example:record:1", undefined],
  ["did:example:123", undefined],
  ["/relative/path", undefined],
  ["relative/path", undefined],
  ["//example.org/a", undefined],
  ["#fragment", undefined],
  ["?query", undefined],
  ["https:example.org", "https:example.org"],
  ["https:/example.org", "https:/example.org"],
  ["https:///example.org", "https:///example.org"],
  ["http:////example.org", "http:////example.org"],
  ["https://?x", undefined],
  ["https://", undefined],
  ["https://example.org/a\\b", "https://example.org/a%5Cb"],
  ["https:\\example.org\\a", undefined],
  ["https://exa\tmple.org/a", undefined],
  ["https://example.org/a\tb", undefined],
  ["https://example.org/a\nb", undefined],
  ["https://example.org/a\rb", undefined],
  [" https://example.org/a", undefined],
  ["https://example.org/a ", undefined],
  ["\u0000https://example.org/a", undefined],
  ["https://example.org/a\u001f", undefined],
  [
    "https://example.org/a> . <https://evil.example/s> <https://evil.example/p> <https://evil.example/o",
    "https://example.org/a%3E%20.%20%3Chttps://evil.example/s%3E%20%3Chttps://evil.example/p%3E%20%3Chttps://evil.example/o",
  ],
  ["https://example.org/a?x=one two#three four", "https://example.org/a?x=one%20two#three%20four"],
  [
    "https://example.org/a\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f b",
    undefined,
  ],
  [
    "\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f https://example.org/a",
    undefined,
  ],
  [
    "https://example.org/a\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f ",
    undefined,
  ],
  ["https://example.org/a<b", "https://example.org/a%3Cb"],
  ["https://example.org/a?x=<b", "https://example.org/a?x=%3Cb"],
  ["https://example.org/a#x<b", "https://example.org/a#x%3Cb"],
  ["https://user<name@example.org/a", "https://user%3Cname@example.org/a"],
  ["https://exa<mple.org/a", undefined],
  ["https://example.org/a>b", "https://example.org/a%3Eb"],
  ["https://example.org/a?x=>b", "https://example.org/a?x=%3Eb"],
  ["https://example.org/a#x>b", "https://example.org/a#x%3Eb"],
  ["https://user>name@example.org/a", "https://user%3Ename@example.org/a"],
  ["https://exa>mple.org/a", undefined],
  ['https://example.org/a"b', "https://example.org/a%22b"],
  ['https://example.org/a?x="b', "https://example.org/a?x=%22b"],
  ['https://example.org/a#x"b', "https://example.org/a#x%22b"],
  ['https://user"name@example.org/a', "https://user%22name@example.org/a"],
  ['https://exa"mple.org/a', "https://exa%22mple.org/a"],
  ["https://example.org/a{b", "https://example.org/a%7Bb"],
  ["https://example.org/a?x={b", "https://example.org/a?x=%7Bb"],
  ["https://example.org/a#x{b", "https://example.org/a#x%7Bb"],
  ["https://user{name@example.org/a", "https://user%7Bname@example.org/a"],
  ["https://exa{mple.org/a", "https://exa%7Bmple.org/a"],
  ["https://example.org/a}b", "https://example.org/a%7Db"],
  ["https://example.org/a?x=}b", "https://example.org/a?x=%7Db"],
  ["https://example.org/a#x}b", "https://example.org/a#x%7Db"],
  ["https://user}name@example.org/a", "https://user%7Dname@example.org/a"],
  ["https://exa}mple.org/a", "https://exa%7Dmple.org/a"],
  ["https://example.org/a|b", "https://example.org/a%7Cb"],
  ["https://example.org/a?x=|b", "https://example.org/a?x=%7Cb"],
  ["https://example.org/a#x|b", "https://example.org/a#x%7Cb"],
  ["https://user|name@example.org/a", "https://user%7Cname@example.org/a"],
  ["https://exa|mple.org/a", undefined],
  ["https://example.org/a\\b", "https://example.org/a%5Cb"],
  ["https://example.org/a?x=\\b", "https://example.org/a?x=%5Cb"],
  ["https://example.org/a#x\\b", "https://example.org/a#x%5Cb"],
  ["https://user\\name@example.org/a", "https://user%5Cname@example.org/a"],
  ["https://exa\\mple.org/a", undefined],
  ["https://example.org/a^b", "https://example.org/a%5Eb"],
  ["https://example.org/a?x=^b", "https://example.org/a?x=%5Eb"],
  ["https://example.org/a#x^b", "https://example.org/a#x%5Eb"],
  ["https://user^name@example.org/a", "https://user%5Ename@example.org/a"],
  ["https://exa^mple.org/a", undefined],
  ["https://example.org/a`b", "https://example.org/a%60b"],
  ["https://example.org/a?x=`b", "https://example.org/a?x=%60b"],
  ["https://example.org/a#x`b", "https://example.org/a#x%60b"],
  ["https://user`name@example.org/a", "https://user%60name@example.org/a"],
  ["https://exa`mple.org/a", "https://exa%60mple.org/a"],
] as const;

it("compares the stricter subject policy with the shared HTTP guard", () => {
  for (const [value, legacy] of legacySubjectCases) {
    expect(safeSubjectBaseIri(value), JSON.stringify(value)).toBe(
      legacy === undefined ? undefined : sharedSafeHttpIri(value),
    );
    const shared = sharedSafeHttpIri(value);
    if (legacy === undefined && shared !== undefined) {
      expect([...value].some((ch) => (ch.codePointAt(0) ?? 0) < 0x20)).toBe(true);
    }
  }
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
  it("keeps long safe IRIs byte-identical and escapes long hostile ones", () => {
    for (const v of [LONG_PATH, LONG_PERCENT, LONG_USERINFO]) {
      expect(safeHttpIri(v)).toBe(v);
      expect(safeSubjectBaseIri(v)).toBe(v);
      expect(escapeIri(v)).toBe(v);
    }
    expect(safeHttpIri(LONG_INJECTION)).toBe(LONG_INJECTION_ESCAPED);
    expect(safeSubjectBaseIri(LONG_INJECTION)).toBe(LONG_INJECTION_ESCAPED);
    expect(safeHttpIri(LONG_FORBIDDEN)).toBe(LONG_FORBIDDEN_ESCAPED);
    expect(escapeIri(LONG_FORBIDDEN)).toBe(LONG_FORBIDDEN_ESCAPED);
    expect(safeHttpIri(LONG_TRAILING_SPACE)).toBeUndefined();
    expect(safeSubjectBaseIri(LONG_TRAILING_SPACE)).toBeUndefined();
    expect(safeHttpIri(LONG_URN)).toBeUndefined();
    // The subject guard keeps its stricter rejection of embedded C0 controls.
    for (const v of [LONG_EMBEDDED_TAB, LONG_EMBEDDED_C0]) {
      expect(sharedSafeHttpIri(v)).toBeDefined();
      expect(safeSubjectBaseIri(v)).toBeUndefined();
    }
    for (const v of [LONG_INJECTION, LONG_FORBIDDEN, LONG_EMBEDDED_TAB, LONG_EMBEDDED_C0]) {
      const out = safeHttpIri(v);
      if (out !== undefined) expect(RAW_FORBIDDEN.test(out)).toBe(false);
    }
  });
});
