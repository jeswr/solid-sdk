// AUTHORED-BY Claude Fable 5.2
import fc from "fast-check";
import { expect, test } from "vitest";
import {
  decodeIdentifierRef,
  decodeRef,
  encodeIdentifierRef,
  encodeRef,
  RefError,
} from "./refs.js";

const encodeText = (text: string) => Buffer.from(text, "utf8").toString("base64url");

test("every http(s) URL round-trips to its normalised form through an unpadded base64url ref", () => {
  fc.assert(
    fc.property(
      fc.webUrl({ withQueryParameters: true, withFragments: true }),
      fc.string({ unit: "grapheme" }),
      (url, segment) => {
        for (const input of [url, `${url.split(/[?#]/)[0]}/${encodeURIComponent(segment)}`]) {
          const ref = encodeRef(input);
          expect(ref).toMatch(/^[A-Za-z0-9_-]+$/);
          expect(decodeRef(ref)).toBe(new URL(input).href);
          expect(encodeRef(decodeRef(ref))).toBe(ref);
        }
      },
    ),
  );
});

test("refs keep the encoding of the app-local helpers they replace", () => {
  expect(encodeRef("https://pod.example/alice/notes/a b.ttl")).toBe(
    encodeText("https://pod.example/alice/notes/a%20b.ttl"),
  );
  expect(encodeRef("HTTP://Pod.Example")).toBe(encodeText("http://pod.example/"));
  expect(decodeRef(encodeText("https://pod.example/d/%C3%A9?x=1#y"))).toBe(
    "https://pod.example/d/%C3%A9?x=1#y",
  );
});

test("encodeRef accepts only absolute http(s) URLs", () => {
  for (const value of ["", "notes/a.ttl", "/a", "mailto:a@example.org", "ftp://example.org/a"])
    expect(() => encodeRef(value)).toThrow(TypeError);
});

test("decodeRef throws RefError for anything that is not a normalised http(s) URL", () => {
  const invalid = [
    "",
    "a b",
    "aGVsbG8=",
    "@@@@",
    encodeText("hello"),
    encodeText("mailto:a@example.org"),
    encodeText("javascript:alert(1)"),
    encodeText("https://pod.example/a b"),
    encodeText("HTTPS://pod.example/"),
    Buffer.from([0xff, 0xfe, 0xfd]).toString("base64url"),
    "A",
  ];
  for (const ref of invalid) {
    let error: unknown;
    try {
      decodeRef(ref);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(RefError);
    expect(error).toMatchObject({
      name: "RefError",
      ref,
      message: "Not a valid resource reference",
    });
  }
});

test("random strings never decode to something other than an http(s) URL", () => {
  fc.assert(
    fc.property(fc.string(), (ref) => {
      try {
        expect(new URL(decodeRef(ref)).protocol).toMatch(/^https?:$/);
      } catch (error) {
        expect(error).toBeInstanceOf(RefError);
      }
    }),
  );
});

test("identifier refs keep the IRI exactly as written", () => {
  const iri = "https://pod.example/chat/2026#naïve";
  expect(decodeIdentifierRef(encodeIdentifierRef(iri))).toBe(iri);
  expect(decodeRef(encodeRef(iri))).not.toBe(iri);
  fc.assert(
    fc.property(
      fc.webUrl({ withFragments: true }),
      fc.string({ unit: "grapheme" }),
      (url, tail) => {
        const identifier = `${url}#${tail.replace(/[\ud800-\udfff]/g, "")}`;
        fc.pre(URL.canParse(identifier));
        expect(decodeIdentifierRef(encodeIdentifierRef(identifier))).toBe(identifier);
      },
    ),
  );
  expect(() => encodeIdentifierRef("urn:uuid:1")).toThrow(TypeError);
  for (const ref of ["", "a b", encodeText("urn:uuid:1"), encodeText("nope")])
    expect(() => decodeIdentifierRef(ref)).toThrow(RefError);
});
