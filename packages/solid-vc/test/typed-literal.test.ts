// AUTHORED-BY Claude Opus 5.6
// Datatyped literal claims in the structured issue path (sst-s4my).
import { describe, expect, it } from "vitest";
import { canonicalNQuads } from "../src/canonicalize.js";
import {
  credentialToJsonLd,
  credentialToRdf,
  credentialToTurtle,
  parseCredentialRdf,
} from "../src/credential.js";
import { issue } from "../src/issue.js";
import type { Credential, JsonValue, VerifiableCredential } from "../src/types.js";
import { verifyCredential } from "../src/verify.js";
import { ISSUER, issuerKey, keyResolver } from "./helpers.js";

const XSD = "http://www.w3.org/2001/XMLSchema#";
const BIRTH_DATE = "https://schema.org/birthDate";
const typed = (value: string, datatype = `${XSD}date`) => ({
  "@value": value,
  "@type": datatype,
});
const credential = (claim: JsonValue): Credential => ({
  id: "urn:uuid:typed-1",
  issuer: ISSUER,
  validFrom: "2026-01-01T00:00:00Z",
  credentialSubject: { id: ISSUER, [BIRTH_DATE]: claim },
});
const objects = (claim: JsonValue) =>
  credentialToRdf(credential(claim))
    .filter((quad) => quad.predicate.value === BIRTH_DATE)
    .map(({ object }) =>
      object.termType === "Literal" ? [object.value, object.datatype.value] : object.termType,
    );

describe("typed literal claims", () => {
  it("writes the literal with its datatype, alone, in an array and in a nested object", () => {
    expect(objects(typed("1990-04-01"))).toEqual([["1990-04-01", `${XSD}date`]]);
    expect(objects([typed("1990-04-01"), "plain", typed("1991-04-01")])).toEqual([
      ["1990-04-01", `${XSD}date`],
      ["plain", `${XSD}string`],
      ["1991-04-01", `${XSD}date`],
    ]);
    const nested = credentialToRdf(
      credential({ "https://schema.org/startDate": typed("2020-02-29") }),
    );
    expect(
      nested.some(
        ({ object }) => object.termType === "Literal" && object.datatype.value === `${XSD}date`,
      ),
    ).toBe(true);
  });

  it("agrees between the signed graph, Turtle and JSON-LD", async () => {
    const vc = credential([
      typed("1990-04-01"),
      typed("https://not-a-link.example/", `${XSD}string`),
      { "https://schema.org/startDate": typed("2020-02-29T10:00:00Z", `${XSD}dateTime`) },
    ]);
    const signed = await canonicalNQuads(credentialToRdf(vc));
    expect(signed).toContain(`"1990-04-01"^^<${XSD}date>`);
    const turtle = await parseCredentialRdf(await credentialToTurtle(vc));
    expect(await canonicalNQuads([...turtle] as never)).toBe(signed);
    const jsonLd = await parseCredentialRdf(
      JSON.stringify(credentialToJsonLd(vc)),
      "application/ld+json",
    );
    expect(await canonicalNQuads([...jsonLd] as never)).toBe(signed);
  });

  it("issues and verifies, also after a JSON round trip, and binds value and datatype", async () => {
    const key = await issuerKey();
    const options = { resolveKey: keyResolver(key), now: new Date("2026-06-01T00:00:00Z") };
    const vc = await issue({ credential: credential(typed("1990-04-01")), key });
    const wire = JSON.parse(JSON.stringify(vc)) as VerifiableCredential;
    expect(await verifyCredential(wire, options)).toMatchObject({ verified: true });
    for (const claim of [
      typed("1990-04-02"),
      typed("1990-04-01", `${XSD}string`),
      "1990-04-01",
      typed("1990-04-01", "https://types.example/date"),
    ]) {
      const tampered = { ...wire, credentialSubject: { id: ISSUER, [BIRTH_DATE]: claim } };
      expect((await verifyCredential(tampered, options)).errors).toEqual([
        expect.objectContaining({ code: "INVALID_SIGNATURE" }),
      ]);
    }
    const malformed = {
      ...wire,
      credentialSubject: { id: ISSUER, [BIRTH_DATE]: typed("1990-04-01", "xsd:date") },
    };
    expect((await verifyCredential(malformed, options)).errors).toEqual([
      expect.objectContaining({ code: "MALFORMED" }),
    ]);
  });

  // Captured from the code before typed literals existed: nothing already signed may change.
  it("leaves the bytes of every existing kind of claim unchanged", async () => {
    const vc: Credential = {
      ...credential("1990-04-01"),
      credentialSubject: {
        id: ISSUER,
        [BIRTH_DATE]: "1990-04-01",
        name: "Alice",
        age: 36,
        height: 1.7,
        member: true,
        nothing: null,
        page: "https://alice.example/",
        address: { "@type": "https://schema.org/PostalAddress", city: "Leeds" },
        tags: ["a", "b"],
      },
    };
    expect(await canonicalNQuads(credentialToRdf(vc))).toMatchInlineSnapshot(`
      "<https://alice.example/profile#me> <https://schema.org/birthDate> "1990-04-01" .
      <https://alice.example/profile#me> <https://w3id.org/jeswr/solid-vc#address> _:c14n0 .
      <https://alice.example/profile#me> <https://w3id.org/jeswr/solid-vc#age> "36"^^<http://www.w3.org/2001/XMLSchema#integer> .
      <https://alice.example/profile#me> <https://w3id.org/jeswr/solid-vc#height> "1.7"^^<http://www.w3.org/2001/XMLSchema#double> .
      <https://alice.example/profile#me> <https://w3id.org/jeswr/solid-vc#member> "true"^^<http://www.w3.org/2001/XMLSchema#boolean> .
      <https://alice.example/profile#me> <https://w3id.org/jeswr/solid-vc#name> "Alice" .
      <https://alice.example/profile#me> <https://w3id.org/jeswr/solid-vc#page> <https://alice.example/> .
      <https://alice.example/profile#me> <https://w3id.org/jeswr/solid-vc#tags> "a" .
      <https://alice.example/profile#me> <https://w3id.org/jeswr/solid-vc#tags> "b" .
      <urn:uuid:typed-1> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <https://www.w3.org/2018/credentials#VerifiableCredential> .
      <urn:uuid:typed-1> <https://www.w3.org/2018/credentials#credentialSubject> <https://alice.example/profile#me> .
      <urn:uuid:typed-1> <https://www.w3.org/2018/credentials#issuer> <https://alice.example/profile#me> .
      <urn:uuid:typed-1> <https://www.w3.org/2018/credentials#validFrom> "2026-01-01T00:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> .
      _:c14n0 <https://w3id.org/jeswr/solid-vc#@type> <https://schema.org/PostalAddress> .
      _:c14n0 <https://w3id.org/jeswr/solid-vc#city> "Leeds" .
      "
    `);
  });

  it.each([
    ["string", "", "anything\n"],
    ["anyURI", "https://a.example/", "urn:isbn:1"],
    ["boolean", "true", "0"],
    ["integer", "-07", "+3"],
    ["nonNegativeInteger", "0", "-0"],
    ["positiveInteger", "1", "+010"],
    ["decimal", "-1.50", ".5"],
    ["double", "1e6", "-INF"],
    ["float", "NaN", "1.5E-3"],
    ["date", "2024-02-29", "2000-02-29+14:00"],
    ["dateTime", "2026-04-30T23:59:59.5Z", "2026-04-30T24:00:00"],
    ["time", "09:30:00", "09:30:00-05:00"],
    ["gYear", "2026", "-0044"],
    ["gYearMonth", "2026-12", "2026-01Z"],
    ["duration", "P1Y2M3DT4H5M6.7S", "-PT1S"],
  ])("accepts valid xsd:%s values", (local, ...values) => {
    for (const value of values)
      expect(objects(typed(value, `${XSD}${local}`))).toEqual([[value, `${XSD}${local}`]]);
  });

  it.each([
    ["anyURI", "relative/path", "https://a.example/<b>"],
    ["boolean", "yes", "True", ""],
    ["integer", "1.0", "", "1e3"],
    ["nonNegativeInteger", "-1"],
    ["positiveInteger", "0", "-1"],
    ["decimal", ".", "1e3", "INF"],
    ["double", "1,5", "inf", "Infinity"],
    [
      "date",
      "2026-02-29",
      "1900-02-29",
      "2026-04-31",
      "2026-13-01",
      "01/04/1990",
      "26-01-01",
      " 2026-01-01",
      "2026-01-01\n",
      "2026-01-01T00:00:00Z",
      "2026-01-01+15:00",
    ],
    [
      "dateTime",
      "2026-01-01",
      "2026-02-30T00:00:00Z",
      "2026-01-01T25:00:00Z",
      "2026-01-01T24:00:01Z",
    ],
    ["time", "9:30", "24:00:01"],
    ["gYear", "26", "02026"],
    ["gYearMonth", "2026-13"],
    ["duration", "P", "PT", "1Y", "P1YT", "P1S"],
  ])("refuses invalid xsd:%s values", (local, ...values) => {
    for (const value of values) {
      const claim = typed(value, `${XSD}${local}`);
      expect(() => credentialToRdf(credential(claim)), value).toThrow(/is not a valid/);
      expect(() => credentialToJsonLd(credential(claim)), value).toThrow(/is not a valid/);
    }
  });

  it.each([
    "xsd:date",
    "date",
    "",
    "#date",
    `${XSD}`,
    `${XSD}dat`,
    `${XSD}hexBinary`,
    "https://www.w3.org/2001/XMLSchema#date",
    "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString",
    "http://www.w3.org/1999/02/22-rdf-syntax-ns#dirLangString",
    "https://types.example/a> <b",
    "https://",
    "javascript:alert(1)",
    "@json",
  ])("refuses the datatype %j", (datatype) => {
    const claim = typed("2026-01-01", datatype);
    expect(() => credentialToRdf(credential(claim))).toThrow(/typed literal claim/);
    expect(() => credentialToJsonLd(credential(claim))).toThrow(/typed literal claim/);
  });

  it.each<[string, JsonValue]>([
    ["no datatype", { "@value": "x" }],
    ["a language", { "@value": "x", "@language": "en" }],
    ["an extra key", { ...typed("2026-01-01"), note: "x" }],
    ["a number", { "@value": 5, "@type": `${XSD}integer` }],
    ["a null value", { "@value": null, "@type": `${XSD}date` }],
    ["several datatypes", { "@value": "2026-01-01", "@type": [`${XSD}date`] }],
  ])("refuses a value object with %s, wherever it sits", async (_case, claim) => {
    const key = await issuerKey();
    for (const value of [claim, ["ok", claim], { "https://schema.org/a": claim }]) {
      expect(() => credentialToRdf(credential(value))).toThrow(/typed literal claim/);
      expect(() => credentialToJsonLd(credential(value))).toThrow(/typed literal claim/);
      // A null is refused before the literal is read, as something the signature can't cover.
      await expect(issue({ credential: credential(value), key })).rejects.toThrow(
        /typed literal claim|is null, which is not signed/,
      );
    }
  });

  it("still omits null, also next to a typed literal", () => {
    const claim: JsonValue = [null, typed("2026-01-01"), { "https://schema.org/a": null }];
    expect(objects(claim)).toEqual([["2026-01-01", `${XSD}date`], "BlankNode"]);
    expect(() => credentialToJsonLd(credential(claim))).not.toThrow();
  });

  it("signs another vocabulary's datatype without checking the value", () => {
    const datatype = "http://www.opengis.net/ont/geosparql#wktLiteral";
    expect(objects(typed("POINT(1 2)", datatype))).toEqual([["POINT(1 2)", datatype]]);
  });
});
