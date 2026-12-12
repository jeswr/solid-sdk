// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from "vitest";
import {
  decodeIdentifierRef,
  decodeRef,
  encodeIdentifierRef,
  encodeRef,
  RefError,
} from "./refs.js";

/** Deterministic PRNG so the property test is reproducible. */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const alphabet = ["a", "Z", "0", "-", "_", ".", "~", "é", "ü", "日", "😀", " ", "%", "+", "=", "?"];

/** Base64url aliases of `ref`: the same bytes with different (ignored) trailing bits. */
function aliases(ref: string): string[] {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const last = chars.indexOf(ref.at(-1) as string);
  const unused = ref.length % 4 === 2 ? 4 : ref.length % 4 === 3 ? 2 : 0;
  const base = last & ~((1 << unused) - 1);
  return Array.from(
    { length: 1 << unused },
    (_, i) => `${ref.slice(0, -1)}${chars[base + i]}`,
  ).filter((alias) => alias !== ref);
}

function randomUrl(next: () => number, letters = alphabet): string {
  const pick = () => letters[Math.floor(next() * letters.length)];
  const segment = () => Array.from({ length: 1 + Math.floor(next() * 8) }, pick).join("");
  const scheme = next() < 0.5 ? "https" : "http";
  const port = next() < 0.2 ? `:${1 + Math.floor(next() * 65534)}` : "";
  const path = Array.from({ length: Math.floor(next() * 4) }, segment).join("/");
  const query = next() < 0.3 ? `?q=${segment()}` : "";
  const fragment = next() < 0.3 ? `#${segment()}` : "";
  return `${scheme}://pod${Math.floor(next() * 100)}.example${port}/${path}${query}${fragment}`;
}

describe("encodeRef / decodeRef", () => {
  it("round-trips the normalised form of random http(s) URLs", () => {
    const next = mulberry32(0x5eed);
    for (let i = 0; i < 500; i++) {
      const url = randomUrl(next);
      const ref = encodeRef(url);
      expect(ref).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeRef(ref)).toBe(new URL(url).href);
      expect(encodeRef(decodeRef(ref))).toBe(ref);
    }
  });

  it("rejects every non-canonical alias of a ref", () => {
    const ref = encodeRef("https://pod.example/ab");
    const others = aliases(ref);
    expect(others).toHaveLength(15);
    for (const alias of others) expect(() => decodeRef(alias)).toThrow(RefError);
    expect(decodeRef(ref)).toBe("https://pod.example/ab");
  });

  it("matches the encoding apps already link with", () => {
    expect(encodeRef("https://alice.pod/docs/a b")).toBe("aHR0cHM6Ly9hbGljZS5wb2QvZG9jcy9hJTIwYg");
  });

  it.each([
    "mailto:alice@example.org",
    "ftp://example.org/file",
    "file:///etc/passwd",
    "urn:x:y",
  ])("refuses to encode %s", (url) => {
    expect(() => encodeRef(url)).toThrow(TypeError);
  });

  it("refuses to encode a relative URL", () => {
    expect(() => encodeRef("/drive")).toThrow(TypeError);
  });

  it.each([
    ["non-http scheme", btoa("javascript:alert(1)").replace(/=+$/, "")],
    ["non-base64url characters", "aHR0cHM6Ly9h+bGljZQ=="],
    ["empty", ""],
    ["invalid UTF-8", btoa(String.fromCharCode(0xff, 0xfe)).replace(/=+$/, "")],
    ["not a URL", btoa("hello world").replace(/=+$/, "")],
    ["non-canonical URL", btoa("HTTPS://Alice.Pod/x").replace(/=+$/, "")],
    ["bad padding length", "a"],
  ])("rejects %s with RefError", (_label, ref) => {
    let caught: unknown;
    try {
      decodeRef(ref);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RefError);
    expect((caught as RefError).ref).toBe(ref);
    expect((caught as RefError).name).toBe("RefError");
  });
});

describe("encodeIdentifierRef / decodeIdentifierRef", () => {
  it("keeps the IRI exactly as written", () => {
    const iri = "https://alice.pod/chat#naïve";
    expect(decodeIdentifierRef(encodeIdentifierRef(iri))).toBe(iri);
    expect(decodeRef(encodeRef(iri))).not.toBe(iri);
  });

  it("preserves a non-breaking space in a subject IRI", () => {
    const iri = "https://alice.pod/chat#message\u00a01";
    expect(decodeIdentifierRef(encodeIdentifierRef(iri))).toBe(iri);
  });

  it("round-trips random http(s) IRIs verbatim", () => {
    const next = mulberry32(0xc0ffee);
    const iriLetters = alphabet.filter((letter) => letter !== " ");
    for (let i = 0; i < 200; i++) {
      const iri = randomUrl(next, iriLetters);
      const path = iri.replace(/^[a-z]+:\/\/[^/?#]*/i, "").split(/[?#]/, 1)[0] as string;
      if (path.split("/").some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment)))
        expect(() => encodeIdentifierRef(iri)).toThrow(TypeError);
      else expect(decodeIdentifierRef(encodeIdentifierRef(iri))).toBe(iri);
    }
  });

  it("refuses non-http identifiers both ways", () => {
    expect(() => encodeIdentifierRef("urn:uuid:1")).toThrow(TypeError);
    expect(() => decodeIdentifierRef(btoa("urn:uuid:1").replace(/=+$/, ""))).toThrow(RefError);
    expect(() => decodeIdentifierRef("**")).toThrow(RefError);
  });

  it("rejects non-canonical aliases", () => {
    const ref = encodeIdentifierRef("https://pod.example/chat#m12");
    const others = aliases(ref);
    expect(others).toHaveLength(15);
    for (const alias of others) expect(() => decodeIdentifierRef(alias)).toThrow(RefError);
  });

  it.each([
    ["a backslash", "https:\\\\evil.example/"],
    ["a tab", "https://pod.example/chat#m\t1"],
    ["a newline", "https://pod.example/chat\n#m1"],
    ["a space", "https://pod.example/chat#m 1"],
    ["leading whitespace", " https://pod.example/chat#m1"],
    ["trailing whitespace", "https://pod.example/chat#m1 "],
    ["a NUL", "https://pod.example/chat#m\u00001"],
    ["a DEL", "https://pod.example/chat#m\u007f"],
    ["a C1 control", "https://pod.example/chat#m\u0085"],
  ])("rejects an identifier containing %s", (_label, iri) => {
    let binary = "";
    for (const byte of new TextEncoder().encode(iri)) binary += String.fromCharCode(byte);
    const ref = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(() => decodeIdentifierRef(ref)).toThrow(RefError);
  });

  // Review L6: userinfo and dot segments never decode.
  const raw = (text: string) => {
    let binary = "";
    for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };

  it.each([
    "https://user:pw@evil.example/x",
    "https://user@evil.example/x",
    "https://:pw@evil.example/x",
  ])("rejects userinfo in %s on every codec", (url) => {
    expect(() => encodeRef(url)).toThrow(TypeError);
    expect(() => encodeIdentifierRef(url)).toThrow(TypeError);
    expect(() => decodeRef(raw(url))).toThrow(RefError);
    expect(() => decodeIdentifierRef(raw(url))).toThrow(RefError);
  });

  it.each([
    "https://pod.example/alice/../../bob/x",
    "https://pod.example/alice/./x",
    "https://pod.example/alice/..",
    "https://pod.example/alice/%2e%2E/x",
    "https://pod.example/.%2e/x?q#f",
  ])("rejects the dot-segment identifier %s", (iri) => {
    expect(() => encodeIdentifierRef(iri)).toThrow(TypeError);
    expect(() => decodeIdentifierRef(raw(iri))).toThrow(RefError);
  });

  it("keeps dots that are not whole segments, and dots in the query or fragment", () => {
    for (const iri of [
      "https://pod.example/a.b/...x/..y",
      "https://pod.example/a?x=/../",
      "https://pod.example/a#/./",
    ])
      expect(decodeIdentifierRef(encodeIdentifierRef(iri))).toBe(iri);
  });
});

describe("decodeRef(ref, { within })", () => {
  const within = "https://pod.example/alice/";
  const scoped = (url: string, root = within) => decodeRef(encodeRef(url), { within: root });

  it.each([
    ["the root itself", "https://pod.example/alice/", "https://pod.example/alice/"],
    ["a nested resource", "https://pod.example/alice/notes/a.ttl", undefined],
    ["a query and fragment", "https://pod.example/alice/card?x=1#me", undefined],
    ["a default port", "https://pod.example:443/alice/a", "https://pod.example/alice/a"],
    ["an upper-case host", "https://POD.example/alice/a", "https://pod.example/alice/a"],
    [
      "dot segments that stay inside",
      "https://pod.example/alice/x/../y",
      "https://pod.example/alice/y",
    ],
    [
      "encoded dots that stay inside",
      "https://pod.example/alice/x/%2e%2E/y",
      "https://pod.example/alice/y",
    ],
    ["dots inside a segment name", "https://pod.example/alice/a%2e/.../b..c", undefined],
    ["an encoded non-ASCII name", "https://pod.example/alice/caf%C3%A9", undefined],
    [
      "a double-encoded dot segment (one decode is still literal)",
      "https://pod.example/alice/%252e%252e/x",
      undefined,
    ],
  ])("accepts %s", (_label, url, expected) => {
    expect(scoped(url)).toBe(expected ?? url);
  });

  it.each([
    ["another origin", "https://evil.example/alice/x"],
    ["a scheme downgrade", "http://pod.example/alice/x"],
    ["another port", "https://pod.example:8443/alice/x"],
    ["a sibling sharing the prefix without a slash", "https://pod.example/alice-evil/x"],
    ["a sibling sharing the bare prefix", "https://pod.example/alicex"],
    ["the root without its trailing slash", "https://pod.example/alice"],
    ["another pod on the same origin", "https://pod.example/bob/x"],
    ["the origin root", "https://pod.example/"],
    ["a dot-segment escape", "https://pod.example/alice/../bob/x"],
    ["an encoded dot-segment escape", "https://pod.example/alice/%2e%2e/bob/x"],
    ["a mixed-case encoded escape", "https://pod.example/alice/.%2E/bob"],
    ["a backslash escape", "https://pod.example/alice\\..\\bob"],
    ["an encoded slash after dots", "https://pod.example/alice/..%2Fbob/x"],
    ["a fully encoded slash escape", "https://pod.example/alice/%2e%2e%2fbob"],
    ["an encoded backslash", "https://pod.example/alice/..%5Cbob"],
    ["a lower-case encoded backslash", "https://pod.example/alice/a%5cb"],
    ["a suffix host", "https://pod.example.evil.example/alice/x"],
    ["a trailing-dot host", "https://pod.example./alice/x"],
    ["an IP host", "https://127.0.0.1/alice/x"],
  ])("refuses %s with RefError", (_label, url) => {
    const ref = encodeRef(url);
    expect(() => decodeRef(ref)).not.toThrow();
    expect(() => decodeRef(ref, { within })).toThrow(RefError);
  });

  it.each([
    ["a username", "https://alice@pod.example/alice/x"],
    ["a username and password", "https://u:p@pod.example/alice/x"],
    ["userinfo naming the pod host", "https://pod.example@evil.example/alice/x"],
  ])("refuses %s with RefError, with or without within", (_label, url) => {
    // encodeRef refuses userinfo, so build the hostile ref by hand.
    const ref = Buffer.from(url).toString("base64url");
    expect(() => encodeRef(url)).toThrow(TypeError);
    expect(() => decodeRef(ref)).toThrow(RefError);
    expect(() => decodeRef(ref, { within })).toThrow(RefError);
  });

  it("adds a missing trailing slash to the root, so the prefix stops at a segment boundary", () => {
    const root = "https://pod.example/alice";
    expect(scoped("https://pod.example/alice/x", root)).toBe("https://pod.example/alice/x");
    expect(() => scoped("https://pod.example/alice-evil/x", root)).toThrow(RefError);
    expect(() => scoped("https://pod.example/alice", root)).toThrow(RefError);
  });

  it("accepts a normal-form root, and a bare origin without its slash", () => {
    expect(scoped("https://pod.example/alice/x", "https://pod.example")).toBe(
      "https://pod.example/alice/x",
    );
    expect(scoped("https://pod.example/caf%C3%A9/x", "https://pod.example/caf%C3%A9/")).toBe(
      "https://pod.example/caf%C3%A9/x",
    );
    expect(scoped("http://pod.example:8080/a", "http://pod.example:8080/")).toBe(
      "http://pod.example:8080/a",
    );
  });

  it("still refuses non-canonical and malformed refs", () => {
    const ref = encodeRef("https://pod.example/alice/x");
    for (const alias of aliases(ref)) expect(() => decodeRef(alias, { within })).toThrow(RefError);
    expect(() => decodeRef("not a ref!", { within })).toThrow(RefError);
    expect(() => decodeRef("", { within })).toThrow(RefError);
  });

  it.each([
    "not a url",
    "/alice/",
    "ftp://pod.example/alice/",
    "https://u@pod.example/alice/",
    "https://u:p@pod.example/alice/",
    "https://pod.example/alice/?q=1",
    "https://pod.example/alice/#x",
  ])("throws TypeError for the invalid root %s", (root) => {
    expect(() => decodeRef(encodeRef("https://pod.example/alice/x"), { within: root })).toThrow(
      TypeError,
    );
    expect(() => decodeRef("garbage!", { within: root })).toThrow(TypeError);
  });

  it.each([
    ["a dot segment that widens to the origin", "https://pod.example/alice/../"],
    ["an encoded dot segment", "https://pod.example/alice/%2e%2e/"],
    ["a single dot segment", "https://pod.example/alice/./"],
    ["an upper-case host", "https://POD.example/alice/"],
    ["a default port", "https://pod.example:443/alice/"],
    ["an upper-case scheme", "HTTPS://pod.example/alice/"],
    ["an unencoded space", "https://pod.example/my pod/"],
    ["a backslash", "https://pod.example\\alice\\"],
    ["an encoded slash", "https://pod.example/alice%2Fbob/"],
    ["an encoded backslash", "https://pod.example/alice%5cbob/"],
  ])("throws TypeError for a root not in normal form: %s", (_label, root) => {
    // Without the check, `/alice/../` would silently scope to the whole origin.
    expect(() => decodeRef(encodeRef("https://pod.example/bob/x"), { within: root })).toThrow(
      TypeError,
    );
  });

  it("treats an omitted within like no option", () => {
    const ref = encodeRef("https://evil.example/x");
    expect(decodeRef(ref, {})).toBe("https://evil.example/x");
    expect(decodeRef(ref, { within: undefined })).toBe("https://evil.example/x");
  });
});
