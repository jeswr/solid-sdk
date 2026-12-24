// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
import { parseRdf } from "@jeswr/fetch-rdf";
import { createRdfEngine } from "@jeswr/rdf-engine/node";
import type { Term } from "@rdfjs/types";
import { DataFactory, Parser, Store } from "n3";
import { afterAll, describe, expect, it } from "vitest";
import {
  addressBookSubject,
  birthdayOrUndefined,
  buildAddressBook,
  buildGroup,
  buildGroupsIndex,
  buildPeopleIndex,
  buildPerson,
  Contact,
  type ContactData,
  groupSubject,
  parseAddressBook,
  parseAddressBookTtl,
  parseGroup,
  parseGroupTtl,
  parsePerson,
  parsePersonTtl,
  personSubject,
  serializeAddressBook,
  serializeGroup,
  serializePerson,
} from "./contacts.js";
import { addressBookShapeTtl } from "./shape.js";
import { dc, dct, VCARD_BDAY, VCARD_HAS_PHOTO, VCARD_ORGANIZATION_NAME, vcard } from "./vocab.js";

const BOOK = "http://localhost:3000/alice/contacts/index.ttl";
const BOOK_SUBJECT = `${BOOK}#this`;
const PEOPLE = "http://localhost:3000/alice/contacts/people.ttl";
const GROUPS = "http://localhost:3000/alice/contacts/groups.ttl";
const PERSON = "http://localhost:3000/alice/contacts/Person/abc/index.ttl";
const PERSON2 = "http://localhost:3000/alice/contacts/Person/def/index.ttl";
const GROUP = "http://localhost:3000/alice/contacts/Group/friends.ttl";
const ME = "http://localhost:3000/alice/profile/card#me";
const BOB = "http://localhost:3000/bob/profile/card#me";

function parseStore(ttl: string, base: string): Store {
  const store = new Store();
  store.addQuads(new Parser({ baseIRI: base }).parse(ttl));
  return store;
}

function has(store: Store, s: string, p: string, o: string): boolean {
  return (
    store.getQuads(
      DataFactory.namedNode(s),
      DataFactory.namedNode(p),
      DataFactory.namedNode(o),
      null,
    ).length > 0
  );
}

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

describe("buildAddressBook / parseAddressBook round-trip", () => {
  it("round-trips a fully-populated address book", () => {
    const store = buildAddressBook(BOOK, {
      title: "Alice's Contacts",
      nameEmailIndex: PEOPLE,
      groupIndex: GROUPS,
      owner: ME,
    });
    const parsed = parseAddressBook(BOOK, store);
    expect(parsed).toBeDefined();
    expect(parsed?.title).toBe("Alice's Contacts");
    expect(parsed?.nameEmailIndex).toBe(PEOPLE);
    expect(parsed?.groupIndex).toBe(GROUPS);
    expect(parsed?.owner).toBe(ME);
  });

  it("defaults the indexes to people.ttl / groups.ttl resolved against the book doc", () => {
    const store = buildAddressBook(BOOK, { title: "Defaults" });
    const parsed = parseAddressBook(BOOK, store);
    expect(parsed?.nameEmailIndex).toBe(PEOPLE);
    expect(parsed?.groupIndex).toBe(GROUPS);
  });

  it("writes BOTH dc:title (DC Elements) and vcard:fn for the title", () => {
    const store = buildAddressBook(BOOK, { title: "Both titles" });
    const sub = BOOK_SUBJECT;
    expect(
      store.getQuads(DataFactory.namedNode(sub), DataFactory.namedNode(dc("title")), null, null),
    ).toHaveLength(1);
    expect(
      store.getQuads(DataFactory.namedNode(sub), DataFactory.namedNode(vcard("fn")), null, null),
    ).toHaveLength(1);
  });

  it("parseAddressBook returns undefined when the subject is not a vcard:AddressBook", () => {
    const store = parseStore(
      `@prefix dc: <http://purl.org/dc/elements/1.1/> . <#this> dc:title "Not a book" .`,
      BOOK,
    );
    expect(parseAddressBook(BOOK, store)).toBeUndefined();
  });

  it("drops a non-http(s) owner / index IRI (untrusted input)", () => {
    const store = buildAddressBook(BOOK, {
      title: "Untrusted",
      owner: "urn:bad",
      nameEmailIndex: "urn:also-bad",
    });
    const parsed = parseAddressBook(BOOK, store);
    expect(parsed?.owner).toBeUndefined();
    // A non-http(s) index falls back to the default people.ttl.
    expect(parsed?.nameEmailIndex).toBe(PEOPLE);
  });
});

describe("buildPerson / parsePerson round-trip", () => {
  it("round-trips a person with multiple emails + phones + webId + note", () => {
    const data: ContactData = {
      name: "Bob Smith",
      inAddressBook: BOOK_SUBJECT,
      emails: ["bob@example.com", "mailto:bob2@example.org"],
      phones: ["+15551234", "tel:+15555678"],
      webId: BOB,
      note: "Met at the conference.",
      organization: "Acme Corp",
    };
    const store = buildPerson(PERSON, data);
    const parsed = parsePerson(PERSON, store);
    expect(parsed).toBeDefined();
    expect(parsed?.name).toBe("Bob Smith");
    expect(parsed?.inAddressBook).toBe(BOOK_SUBJECT);
    expect(new Set(parsed?.emails)).toEqual(
      new Set(["mailto:bob@example.com", "mailto:bob2@example.org"]),
    );
    expect(new Set(parsed?.phones)).toEqual(new Set(["tel:+15551234", "tel:+15555678"]));
    expect(parsed?.webId).toBe(BOB);
    expect(parsed?.note).toBe("Met at the conference.");
    expect(parsed?.organization).toBe("Acme Corp");
    expect(parsed?.created).toBeInstanceOf(Date);
  });

  it("round-trips a minimal person (name only)", () => {
    const store = buildPerson(PERSON, { name: "Just A Name" });
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.name).toBe("Just A Name");
    expect(parsed?.created).toBeInstanceOf(Date);
  });

  it("writes a vcard:hasUID urn:uuid: literal", () => {
    const store = buildPerson(PERSON, { name: "UID" });
    const person = new Contact(personSubject(PERSON), store, DataFactory);
    expect(person.uid?.startsWith("urn:uuid:")).toBe(true);
  });

  it("drops a malformed email / phone on build (untrusted input)", () => {
    const store = buildPerson(PERSON, {
      name: "Bad addresses",
      // A direct mailto: passes through; the bare "not-an-email" and "weird://x"
      // become mailto:not-an-email (well-formed) but "javascript:" / empty are dropped.
      emails: ["good@example.com", ""],
      phones: ["", "+1555"],
    });
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.emails).toEqual(["mailto:good@example.com"]);
    expect(parsed?.phones).toEqual(["tel:+1555"]);
  });

  it("drops a non-http(s) webId / inAddressBook (untrusted input)", () => {
    const store = buildPerson(PERSON, {
      name: "Untrusted refs",
      webId: "urn:agent:bob",
      inAddressBook: "not a url",
    });
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.webId).toBeUndefined();
    expect(parsed?.inAddressBook).toBeUndefined();
  });
});

describe("birthday (vcard:bday) and photo (vcard:hasPhoto) — sst-4b1z", () => {
  const objects = (store: Store, predicate: string) =>
    store
      .getQuads(
        DataFactory.namedNode(personSubject(PERSON)),
        DataFactory.namedNode(predicate),
        null,
        null,
      )
      .map((q) => q.object);

  it("round-trips a birthday as one xsd:date literal and a photo as one IRI", () => {
    const store = buildPerson(PERSON, {
      name: "Dated",
      birthday: "1990-02-28",
      photo: "https://img.example/dated.jpg",
    });
    const [bday] = objects(store, VCARD_BDAY);
    expect(bday?.termType).toBe("Literal");
    expect(bday?.value).toBe("1990-02-28");
    expect((bday as { datatype?: Term }).datatype?.value).toBe(
      "http://www.w3.org/2001/XMLSchema#date",
    );
    const [photo] = objects(store, VCARD_HAS_PHOTO);
    expect(photo?.termType).toBe("NamedNode");
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.birthday).toBe("1990-02-28");
    expect(parsed?.photo).toBe("https://img.example/dated.jpg");
  });

  it("drops an impossible birthday and a non-http(s) photo when building (untrusted input)", () => {
    const store = buildPerson(PERSON, {
      name: "Bad",
      birthday: "1990-02-30",
      photo: "javascript:alert(1)",
    });
    expect(objects(store, VCARD_BDAY)).toHaveLength(0);
    expect(objects(store, VCARD_HAS_PHOTO)).toHaveLength(0);
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.birthday).toBeUndefined();
    expect(parsed?.photo).toBeUndefined();
  });

  it("reads other producers' dates and ignores values that are not a date or an http(s) IRI", async () => {
    const read = async (bday: string, photo: string) => {
      const ttl = `
        @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
        @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
        <#this> a vcard:Individual ; vcard:fn "X" ; vcard:bday ${bday} ; vcard:hasPhoto ${photo} .
      `;
      return parsePerson(PERSON, await parseRdf(ttl, "text/turtle", { baseIRI: PERSON }));
    };
    expect(
      await read('"1985-07-04T00:00:00Z"^^xsd:dateTime', "<http://img.example/a.png>"),
    ).toMatchObject({
      birthday: "1985-07-04",
      photo: "http://img.example/a.png",
    });
    const odd = await read('"--07-04"', '"https://img.example/literal.png"');
    expect(odd?.birthday).toBeUndefined();
    expect(odd?.photo).toBeUndefined();
    expect((await read('"1985-13-01"', "<data:image/png;base64,AAAA>"))?.photo).toBeUndefined();
  });

  it("replaces and clears through the setters, and refuses bad values", () => {
    const store = buildPerson(PERSON, {
      name: "Edit",
      birthday: "2000-01-01",
      photo: "https://a.example/1",
    });
    const contact = new Contact(personSubject(PERSON), store, DataFactory);
    contact.birthday = "2000-12-31";
    contact.photo = "https://a.example/2";
    expect(objects(store, VCARD_BDAY).map((o) => o.value)).toEqual(["2000-12-31"]);
    expect(objects(store, VCARD_HAS_PHOTO).map((o) => o.value)).toEqual(["https://a.example/2"]);
    expect(() => {
      contact.birthday = "31/12/2000";
    }).toThrow(TypeError);
    expect(() => {
      contact.birthday = "2000-12-31T10:00:00Z";
    }).toThrow(TypeError);
    expect(() => {
      contact.photo = "ftp://a.example/3";
    }).toThrow(TypeError);
    contact.birthday = undefined;
    contact.photo = undefined;
    expect(objects(store, VCARD_BDAY)).toHaveLength(0);
    expect(objects(store, VCARD_HAS_PHOTO)).toHaveLength(0);
  });

  it("birthdayOrUndefined accepts only real calendar dates", () => {
    expect(birthdayOrUndefined("2024-02-29")).toBe("2024-02-29");
    expect(birthdayOrUndefined("2023-02-29")).toBeUndefined();
    expect(birthdayOrUndefined("2024-02-29T23:00:00+05:00")).toBe("2024-02-29");
    expect(birthdayOrUndefined("2024-02-29x")).toBeUndefined();
    // An xsd:date may carry a timezone (review M1).
    expect(birthdayOrUndefined("2024-02-29Z")).toBe("2024-02-29");
    expect(birthdayOrUndefined("2024-02-29+01:00")).toBe("2024-02-29");
    expect(birthdayOrUndefined("2024-02-29-05:30")).toBe("2024-02-29");
    expect(birthdayOrUndefined("2024-02-29+1:00")).toBeUndefined();
    expect(birthdayOrUndefined("2024-02-29Zx")).toBeUndefined();
    expect(birthdayOrUndefined("--02-29")).toBeUndefined();
    expect(birthdayOrUndefined(undefined)).toBeUndefined();
  });

  it("a built birthday and photo conform to the shape; a literal photo is a Violation", async () => {
    const report = await validate(
      buildPerson(PERSON, {
        name: "Shaped",
        birthday: "1970-01-01",
        photo: "https://img.example/s.png",
      }),
    );
    expect(report.conforms).toBe(true);
    const ttl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ; vcard:fn "Literal photo" ; vcard:hasPhoto "https://img.example/x.png" .
    `;
    const bad = await validateTtl(ttl, PERSON);
    expect(
      bad.results.some(
        (r) => String(r.path).endsWith("hasPhoto>") && String(r.severity).endsWith("Violation"),
      ),
    ).toBe(true);
  });
});

describe("organization (vcard:organization-name) — vCard ORG carried losslessly", () => {
  it("round-trips a person's organization", () => {
    const store = buildPerson(PERSON, { name: "Org Person", organization: "Globex" });
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.organization).toBe("Globex");
  });

  it("writes a vcard:organization-name string literal (NOT folded into vcard:note)", () => {
    const store = buildPerson(PERSON, { name: "Carol", organization: "Initech" });
    const sub = personSubject(PERSON);
    const org = store.getQuads(
      DataFactory.namedNode(sub),
      DataFactory.namedNode(vcard("organization-name")),
      null,
      null,
    );
    expect(org).toHaveLength(1);
    expect(org[0]?.object.termType).toBe("Literal");
    expect(org[0]?.object.value).toBe("Initech");
    // The organization is NOT written to vcard:note (it is its own dedicated field).
    expect(
      store.getQuads(DataFactory.namedNode(sub), DataFactory.namedNode(vcard("note")), null, null),
    ).toHaveLength(0);
  });

  it("omits organization from the parsed data when absent", () => {
    const store = buildPerson(PERSON, { name: "No Org" });
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.organization).toBeUndefined();
    // The triple is not written at all (no empty literal).
    expect(
      store.getQuads(
        DataFactory.namedNode(personSubject(PERSON)),
        DataFactory.namedNode(vcard("organization-name")),
        null,
        null,
      ),
    ).toHaveLength(0);
  });

  it("treats an empty-string organization as absent (cleared, not written)", () => {
    const store = buildPerson(PERSON, { name: "Empty Org", organization: "" });
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.organization).toBeUndefined();
  });

  it("parses a raw vcard:organization-name from untrusted Turtle", () => {
    const ttl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ;
        vcard:fn "Org From Ttl" ;
        vcard:organization-name "Stark Industries" .
    `;
    const parsed = parsePerson(PERSON, parseStore(ttl, PERSON));
    expect(parsed?.organization).toBe("Stark Industries");
  });

  it("round-trips organization through serialize/parse (Turtle)", async () => {
    const ttl = await serializePerson(PERSON, {
      name: "Serialised Org",
      organization: "Wayne Enterprises",
    });
    const parsed = await parsePersonTtl(PERSON, ttl, "text/turtle");
    expect(parsed?.organization).toBe("Wayne Enterprises");
  });
});

describe("THE CRUX — parse accepts BOTH email/phone forms → same Contact", () => {
  it("parses a direct vcard:hasEmail <mailto:..> (legacy form)", () => {
    const ttl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ;
        vcard:fn "Direct Email" ;
        vcard:hasEmail <mailto:direct@example.com> ;
        vcard:hasTelephone <tel:+15550000> .
    `;
    const parsed = parsePerson(PERSON, parseStore(ttl, PERSON));
    expect(parsed?.emails).toEqual(["mailto:direct@example.com"]);
    expect(parsed?.phones).toEqual(["tel:+15550000"]);
  });

  it("parses a structured vcard:hasEmail [ vcard:value <mailto:..> ] (SolidOS form)", () => {
    const ttl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ;
        vcard:fn "Structured Email" ;
        vcard:hasEmail [ a vcard:Home ; vcard:value <mailto:struct@example.com> ] ;
        vcard:hasTelephone [ a vcard:Cell ; vcard:value <tel:+15551111> ] .
    `;
    const parsed = parsePerson(PERSON, parseStore(ttl, PERSON));
    expect(parsed?.emails).toEqual(["mailto:struct@example.com"]);
    expect(parsed?.phones).toEqual(["tel:+15551111"]);
  });

  it("the two forms yield the SAME Contact value (the crux)", () => {
    const directTtl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ; vcard:fn "Same" ;
        vcard:hasEmail <mailto:same@example.com> ;
        vcard:hasTelephone <tel:+15552222> .
    `;
    const structTtl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ; vcard:fn "Same" ;
        vcard:hasEmail [ a vcard:Home ; vcard:value <mailto:same@example.com> ] ;
        vcard:hasTelephone [ a vcard:Cell ; vcard:value <tel:+15552222> ] .
    `;
    const direct = parsePerson(PERSON, parseStore(directTtl, PERSON));
    const struct = parsePerson(PERSON, parseStore(structTtl, PERSON));
    expect(direct?.emails).toEqual(struct?.emails);
    expect(direct?.phones).toEqual(struct?.phones);
    expect(direct?.emails).toEqual(["mailto:same@example.com"]);
    expect(direct?.phones).toEqual(["tel:+15552222"]);
  });

  it("the BUILDER always writes the STRUCTURED form (SolidOS reads vcard:value)", () => {
    const store = buildPerson(PERSON, {
      name: "Builder writes structured",
      emails: ["x@example.com"],
      phones: ["+15553333"],
    });
    const sub = personSubject(PERSON);
    // The hasEmail object is a blank node, not a direct IRI.
    const emailEdges = store.getQuads(
      DataFactory.namedNode(sub),
      DataFactory.namedNode(vcard("hasEmail")),
      null,
      null,
    );
    expect(emailEdges).toHaveLength(1);
    expect(emailEdges[0]?.object.termType).toBe("BlankNode");
    // The blank node carries a vcard:value <mailto:..> and a vcard:Home type.
    // NOTE: the subject is a BLANK node, so match on the term itself, not a
    // DataFactory.namedNode(label) (a blank-node label is not a NamedNode IRI).
    const bnode = emailEdges[0]?.object;
    if (bnode) {
      const value = store.getQuads(bnode, DataFactory.namedNode(vcard("value")), null, null);
      expect(value[0]?.object.value).toBe("mailto:x@example.com");
      const type = store.getQuads(bnode, DataFactory.namedNode(RDF_TYPE), null, null);
      expect(type.map((q) => q.object.value)).toContain(vcard("Home"));
    }
  });

  it("the PARSER drops a non-mailto:/non-tel: value from untrusted RDF (direct + structured)", () => {
    // A malicious/malformed contact: a javascript: / http: / literal value must NOT
    // be surfaced as an email/phone to UI. Both the direct-IRI and structured forms
    // are guarded; only well-formed mailto:/tel: values survive.
    const ttl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ; vcard:fn "Untrusted" ;
        vcard:hasEmail <javascript:alert(1)> ;
        vcard:hasEmail <https://evil.example/phish> ;
        vcard:hasEmail [ a vcard:Home ; vcard:value <javascript:alert(2)> ] ;
        vcard:hasEmail [ a vcard:Home ; vcard:value <mailto:ok@example.com> ] ;
        vcard:hasTelephone <javascript:alert(3)> ;
        vcard:hasTelephone [ a vcard:Cell ; vcard:value <sip:evil@x> ] ;
        vcard:hasTelephone [ a vcard:Cell ; vcard:value <tel:+15559999> ] .
    `;
    const parsed = parsePerson(PERSON, parseStore(ttl, PERSON));
    expect(parsed?.emails).toEqual(["mailto:ok@example.com"]);
    expect(parsed?.phones).toEqual(["tel:+15559999"]);
  });
});

describe("n3.Writer IRI-injection hardening (mailto:/tel: are opaque schemes)", () => {
  // n3.Writer does NOT escape an IRI's `> < " { } SPACE | ^ ` \\` — it emits the
  // string verbatim between `<…>`. `mailto:`/`tel:` are OPAQUE URL schemes, so
  // `new URL().href` does NOT percent-encode those chars in the opaque path. Without
  // escapeIri, an untrusted address/number carrying `> . <s> <p> <o` breaks out of
  // the value IRI and injects a SECOND triple. These tests serialise a hostile
  // contact via the PUBLIC API, re-parse, and assert the injected triple is absent.
  const EvilS = "https://evil.example/s2";

  it("does not let a hostile email inject a second triple", async () => {
    // Full mailto: IRI whose opaque part breaks out: `<mailto:a@evil> . <s> <p> <o>`.
    const payload =
      "mailto:a@evil> . <https://evil.example/s2> <https://evil.example/p2> <https://evil.example/o2";
    const ttl = await serializePerson(PERSON, { name: "Evil Email", emails: [payload] });
    const store = parseStore(ttl, PERSON);
    // The injected subject must NOT appear as a subject anywhere in the graph.
    const injected = store.getQuads(DataFactory.namedNode(EvilS), null, null, null);
    expect(injected).toHaveLength(0);
    // And the value stays a single (escaped) mailto: IRI on the structured node.
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.emails).toHaveLength(1);
    expect(parsed?.emails?.[0]?.startsWith("mailto:")).toBe(true);
    expect(parsed?.emails?.[0]).not.toContain(" ");
    expect(parsed?.emails?.[0]).not.toContain(">");
  });

  it("does not let a hostile phone number inject a second triple", async () => {
    const payload =
      "tel:+1> . <https://evil.example/s2> <https://evil.example/p2> <https://evil.example/o2";
    const ttl = await serializePerson(PERSON, { name: "Evil Phone", phones: [payload] });
    const store = parseStore(ttl, PERSON);
    const injected = store.getQuads(DataFactory.namedNode(EvilS), null, null, null);
    expect(injected).toHaveLength(0);
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.phones).toHaveLength(1);
    expect(parsed?.phones?.[0]?.startsWith("tel:")).toBe(true);
    expect(parsed?.phones?.[0]).not.toContain(" ");
    expect(parsed?.phones?.[0]).not.toContain(">");
  });
});

describe("updateEmails / updatePhones change only what differs", () => {
  const load = async (body: string) =>
    new Contact(
      personSubject(PERSON),
      new Store([
        ...(await parseRdf(
          `@prefix v: <http://www.w3.org/2006/vcard/ns#>. <${personSubject(PERSON)}> a v:Individual; ${body}.`,
          "text/turtle",
          { baseIRI: PERSON },
        )),
      ]),
      DataFactory,
    );
  const kinds = (contact: Contact, kind: string) =>
    [...contact.dataset.match(null, null, DataFactory.namedNode(vcard(kind)))].length;

  it("keeps the kind and any unknown data of the values that stay", async () => {
    const contact = await load(
      `v:hasTelephone [ a v:Work; v:value <tel:+442079460000>; v:note "Reception" ], [ a v:Fax; v:value <tel:+442079460001> ];
       v:hasEmail [ a v:Work; v:value <mailto:Carol@Example.org> ], <mailto:old@example.org>`,
    );
    contact.updatePhones(["+44 20 7946 0000", "07700900123"]);
    contact.updateEmails(["carol@example.org", "new@example.org"]);
    expect(contact.phones.sort()).toEqual(["tel:+442079460000", "tel:07700900123"]);
    expect(contact.emails.sort()).toEqual(["mailto:Carol@Example.org", "mailto:new@example.org"]);
    expect([kinds(contact, "Work"), kinds(contact, "Fax")]).toEqual([2, 0]);
    expect(contact.dataset.match(null, null, DataFactory.literal("Reception")).size).toBe(1);
    // The number that went took its whole node with it.
    expect([...contact.dataset].filter(({ object }) => object.value.endsWith("0001"))).toEqual([]);
  });

  it("clears with an empty list, and never writes a value of another scheme", async () => {
    const contact = await load("v:hasTelephone <tel:1>; v:hasEmail <mailto:a@example.org>");
    contact.updatePhones([]);
    contact.updateEmails(["not an address", "x>y@example.org"]);
    expect(contact.phones).toEqual([]);
    expect(contact.emails.every((iri) => !/[<> ]/.test(iri))).toBe(true);
    contact.updateEmails([]);
    expect(contact.dataset.size).toBe(1);
  });

  it("keeps a node that something else also points at", async () => {
    const contact = await load("v:hasTelephone _:n. _:n v:value <tel:1>. <#other> v:key _:n");
    contact.updatePhones([]);
    expect(contact.phones).toEqual([]);
    expect(contact.dataset.match(null, DataFactory.namedNode(vcard("value"))).size).toBe(1);
  });
});

describe("SolidOS-readable triples (the pane reads these)", () => {
  it("a built person carries the exact triples SolidOS reads", () => {
    const store = buildPerson(PERSON, {
      name: "Readable",
      inAddressBook: BOOK_SUBJECT,
      emails: ["r@example.com"],
    });
    const sub = personSubject(PERSON);
    // ?p a vcard:Individual
    expect(has(store, sub, RDF_TYPE, vcard("Individual"))).toBe(true);
    // ?p vcard:inAddressBook ?book
    expect(has(store, sub, vcard("inAddressBook"), BOOK_SUBJECT)).toBe(true);
    // ?p vcard:fn
    expect(
      store.getQuads(DataFactory.namedNode(sub), DataFactory.namedNode(vcard("fn")), null, null),
    ).not.toHaveLength(0);
    // structured ?p vcard:hasEmail ?e . ?e vcard:value <mailto:..>
    const e = store.getQuads(
      DataFactory.namedNode(sub),
      DataFactory.namedNode(vcard("hasEmail")),
      null,
      null,
    )[0]?.object;
    expect(e?.termType).toBe("BlankNode");
    if (e) {
      expect(
        store.getQuads(e, DataFactory.namedNode(vcard("value")), null, null)[0]?.object.value,
      ).toBe("mailto:r@example.com");
    }
  });

  it("the address book + index docs carry the exact triples SolidOS reads", async () => {
    const bookStore = buildAddressBook(BOOK, { title: "Indexed", owner: ME });
    // book vcard:nameEmailIndex <people.ttl> ; vcard:groupIndex <groups.ttl>
    expect(has(bookStore, BOOK_SUBJECT, vcard("nameEmailIndex"), PEOPLE)).toBe(true);
    expect(has(bookStore, BOOK_SUBJECT, vcard("groupIndex"), GROUPS)).toBe(true);

    // people.ttl: person vcard:inAddressBook book ; person vcard:fn name
    const peopleStore = buildPeopleIndex(BOOK_SUBJECT, [{ person: `${PERSON}#this`, name: "Bob" }]);
    expect(has(peopleStore, `${PERSON}#this`, vcard("inAddressBook"), BOOK_SUBJECT)).toBe(true);
    expect(
      peopleStore.getQuads(
        DataFactory.namedNode(`${PERSON}#this`),
        DataFactory.namedNode(vcard("fn")),
        null,
        null,
      ),
    ).not.toHaveLength(0);

    // groups.ttl: book vcard:includesGroup group ; group a vcard:Group ; group vcard:fn
    const groupsStore = buildGroupsIndex(BOOK_SUBJECT, [
      { group: `${GROUP}#this`, name: "Friends" },
    ]);
    expect(has(groupsStore, BOOK_SUBJECT, vcard("includesGroup"), `${GROUP}#this`)).toBe(true);
    expect(has(groupsStore, `${GROUP}#this`, RDF_TYPE, vcard("Group"))).toBe(true);

    // group doc: group vcard:hasMember person
    const groupStore = buildGroup(GROUP, {
      name: "Friends",
      inAddressBook: BOOK_SUBJECT,
      members: [`${PERSON}#this`],
    });
    expect(has(groupStore, groupSubject(GROUP), vcard("hasMember"), `${PERSON}#this`)).toBe(true);
  });
});

describe("buildGroup / parseGroup round-trip", () => {
  it("round-trips a group with members", () => {
    const store = buildGroup(GROUP, {
      name: "Friends",
      inAddressBook: BOOK_SUBJECT,
      members: [`${PERSON}#this`, `${PERSON2}#this`],
    });
    const parsed = parseGroup(GROUP, store);
    expect(parsed?.name).toBe("Friends");
    expect(parsed?.inAddressBook).toBe(BOOK_SUBJECT);
    expect(new Set(parsed?.members)).toEqual(new Set([`${PERSON}#this`, `${PERSON2}#this`]));
  });

  it("drops a non-http(s) member (untrusted input)", () => {
    const store = buildGroup(GROUP, {
      name: "Mixed",
      members: [`${PERSON}#this`, "urn:agent:x", "mailto:y@z.com"],
    });
    const parsed = parseGroup(GROUP, store);
    expect(parsed?.members).toEqual([`${PERSON}#this`]);
  });

  it("parseGroup returns undefined when the subject is not a vcard:Group", () => {
    const store = parseStore(
      `@prefix vcard: <http://www.w3.org/2006/vcard/ns#> . <#this> vcard:fn "Not a group" .`,
      GROUP,
    );
    expect(parseGroup(GROUP, store)).toBeUndefined();
  });
});

describe("namespace-spelling lock (a refactor must not silently break the contract)", () => {
  it("the SolidOS vcard extension term IRIs are spelled exactly", () => {
    expect(vcard("AddressBook")).toBe("http://www.w3.org/2006/vcard/ns#AddressBook");
    expect(vcard("nameEmailIndex")).toBe("http://www.w3.org/2006/vcard/ns#nameEmailIndex");
    expect(vcard("groupIndex")).toBe("http://www.w3.org/2006/vcard/ns#groupIndex");
    expect(vcard("inAddressBook")).toBe("http://www.w3.org/2006/vcard/ns#inAddressBook");
    expect(vcard("includesGroup")).toBe("http://www.w3.org/2006/vcard/ns#includesGroup");
  });

  it("the vcard:organization-name term (vCard ORG) is spelled exactly", () => {
    expect(vcard("organization-name")).toBe("http://www.w3.org/2006/vcard/ns#organization-name");
    expect(VCARD_ORGANIZATION_NAME).toBe("http://www.w3.org/2006/vcard/ns#organization-name");
  });

  it("dc:title (DC Elements) and dct:created (DC Terms) are DISTINCT namespaces", () => {
    expect(dc("title")).toBe("http://purl.org/dc/elements/1.1/title");
    expect(dct("created")).toBe("http://purl.org/dc/terms/created");
    // They must not be the same namespace.
    expect(dc("title")).not.toBe("http://purl.org/dc/terms/title");
  });

  it("a built book uses dc:title (Elements) and a built person uses dct:created (Terms)", () => {
    const bookStore = buildAddressBook(BOOK, { title: "DC test" });
    expect(
      bookStore.getQuads(
        DataFactory.namedNode(BOOK_SUBJECT),
        DataFactory.namedNode("http://purl.org/dc/elements/1.1/title"),
        null,
        null,
      ),
    ).toHaveLength(1);
    const personStore = buildPerson(PERSON, { name: "DC test" });
    expect(
      personStore.getQuads(
        DataFactory.namedNode(personSubject(PERSON)),
        DataFactory.namedNode("http://purl.org/dc/terms/created"),
        null,
        null,
      ),
    ).toHaveLength(1);
  });
});

describe("parse*Ttl (content-type dispatch via @jeswr/fetch-rdf)", () => {
  it("parses a serialised book from Turtle", async () => {
    const ttl = await serializeAddressBook(BOOK, { title: "Serialised", owner: ME });
    const parsed = await parseAddressBookTtl(BOOK, ttl, "text/turtle");
    expect(parsed?.title).toBe("Serialised");
    expect(parsed?.owner).toBe(ME);
  });

  it("treats a null content-type as text/turtle (book)", async () => {
    const ttl = await serializeAddressBook(BOOK, { title: "Null CT" });
    const parsed = await parseAddressBookTtl(BOOK, ttl, null);
    expect(parsed?.title).toBe("Null CT");
  });

  it("parses a serialised person from Turtle (structured email round-trips)", async () => {
    const ttl = await serializePerson(PERSON, {
      name: "Serialised Person",
      emails: ["sp@example.com"],
    });
    const parsed = await parsePersonTtl(PERSON, ttl, "text/turtle");
    expect(parsed?.name).toBe("Serialised Person");
    expect(parsed?.emails).toEqual(["mailto:sp@example.com"]);
  });

  it("treats a null content-type as text/turtle (person)", async () => {
    const ttl = await serializePerson(PERSON, { name: "Null CT Person" });
    const parsed = await parsePersonTtl(PERSON, ttl, null);
    expect(parsed?.name).toBe("Null CT Person");
  });

  it("parses a serialised group from Turtle", async () => {
    const ttl = await serializeGroup(GROUP, {
      name: "Serialised Group",
      members: [`${PERSON}#this`],
    });
    const parsed = await parseGroupTtl(GROUP, ttl, null);
    expect(parsed?.name).toBe("Serialised Group");
    expect(parsed?.members).toEqual([`${PERSON}#this`]);
  });
});

const engine = createRdfEngine();
afterAll(() => engine.dispose());

const contactsShapes = addressBookShapeTtl();

function validate(store: Store) {
  return engine.validate(store, contactsShapes);
}

async function validateTtl(ttl: string, base: string) {
  return engine.validate(await parseRdf(ttl, "text/turtle", { baseIRI: base }), contactsShapes);
}

describe("SHACL shape (shapes/contacts.ttl)", () => {
  it("a canonical book + person + group yields ZERO violations", async () => {
    const combined = new Store();
    combined.addQuads([...buildAddressBook(BOOK, { title: "All", owner: ME })]);
    combined.addQuads([
      ...buildPerson(PERSON, {
        name: "Bob",
        inAddressBook: BOOK_SUBJECT,
        emails: ["bob@example.com"],
        phones: ["+15551234"],
        webId: BOB,
      }),
    ]);
    combined.addQuads([
      ...buildGroup(GROUP, {
        name: "Friends",
        inAddressBook: BOOK_SUBJECT,
        members: [`${PERSON}#this`],
      }),
    ]);
    const report = await validate(combined);
    // No violations (Warnings are advisory).
    const violations = report.results.filter((r) => String(r.severity).endsWith("Violation"));
    expect(violations).toHaveLength(0);
    expect(report.conforms).toBe(true);
  });

  it("a contact with NO group / NO inAddressBook is NOT a Violation (conforms stays true)", async () => {
    // A canonical person with a name + email but no inAddressBook and in no group:
    // inAddressBook is maxCount-only (its absence is fine) and group membership is
    // not required of an individual, so this yields ZERO results → conforms true.
    const store = buildPerson(PERSON, { name: "Loner", emails: ["loner@example.com"] });
    const report = await validate(store);
    expect(report.conforms).toBe(true);
    const violations = report.results.filter((r) => String(r.severity).endsWith("Violation"));
    expect(violations).toHaveLength(0);
  });

  it("a person with NO vcard:fn yields a Warning, NOT a Violation (advisory, not fatal)", async () => {
    const ttl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ;
        vcard:hasEmail [ vcard:value <mailto:noname@example.com> ] .
    `;
    const report = await validateTtl(ttl, PERSON);
    // The missing-fn rule is sh:Warning → a result exists, but at Warning severity.
    // (sparq sets `conforms = false` on ANY result, even a Warning —
    // so the meaningful federation property is "no VIOLATION", which we assert
    // directly rather than leaning on `conforms`; mirrors the tracker shape test.)
    expect(
      report.results.some(
        (r) => String(r.path).endsWith("fn>") && String(r.severity).endsWith("Warning"),
      ),
    ).toBe(true);
    const violations = report.results.filter((r) => String(r.severity).endsWith("Violation"));
    expect(violations).toHaveLength(0);
  });

  it("a book with NO nameEmailIndex is non-conforming (required)", async () => {
    const ttl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      @prefix dc:    <http://purl.org/dc/elements/1.1/> .
      <#this> a vcard:AddressBook ;
        dc:title "No people index" ;
        vcard:fn "No people index" ;
        vcard:groupIndex <groups.ttl> .
    `;
    const report = await validateTtl(ttl, BOOK);
    expect(report.conforms).toBe(false);
    expect(report.results.some((r) => String(r.path).endsWith("nameEmailIndex>"))).toBe(true);
  });

  it("a bare literal email (not mailto: IRI, not structured) is non-conforming", async () => {
    const ttl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ;
        vcard:fn "Bad email" ;
        vcard:hasEmail "plain-string@example.com" .
    `;
    const report = await validateTtl(ttl, PERSON);
    expect(report.conforms).toBe(false);
    expect(report.results.some((r) => String(r.path).endsWith("hasEmail>"))).toBe(true);
  });

  it("BOTH email forms conform against the shape (direct IRI and structured node)", async () => {
    const directTtl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ; vcard:fn "Direct" ;
        vcard:hasEmail <mailto:d@example.com> .
    `;
    const structTtl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ; vcard:fn "Struct" ;
        vcard:hasEmail [ a vcard:Home ; vcard:value <mailto:s@example.com> ] .
    `;
    expect((await validateTtl(directTtl, PERSON)).conforms).toBe(true);
    expect((await validateTtl(structTtl, PERSON)).conforms).toBe(true);
  });

  it("a structured node with a LITERAL vcard:value is non-conforming (parser ignores literals)", async () => {
    // parsePerson reads vcard:value via NamedNodeAs.string and IGNORES a literal, so
    // the shape must reject a structured node whose vcard:value is a literal — the
    // sh:nodeKind sh:IRI guard on the nested vcard:value shape (email + phone).
    const emailLiteral = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ; vcard:fn "Literal value" ;
        vcard:hasEmail [ a vcard:Home ; vcard:value "mailto:x@example.com" ] .
    `;
    const phoneLiteral = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Individual ; vcard:fn "Literal value" ;
        vcard:hasTelephone [ a vcard:Cell ; vcard:value "tel:+15550000" ] .
    `;
    const emailReport = await validateTtl(emailLiteral, PERSON);
    expect(emailReport.conforms).toBe(false);
    expect(emailReport.results.some((r) => String(r.path).endsWith("hasEmail>"))).toBe(true);
    const phoneReport = await validateTtl(phoneLiteral, PERSON);
    expect(phoneReport.conforms).toBe(false);
    expect(phoneReport.results.some((r) => String(r.path).endsWith("hasTelephone>"))).toBe(true);
  });

  it("a group with NO vcard:fn is non-conforming (required)", async () => {
    const ttl = `
      @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
      <#this> a vcard:Group ;
        vcard:hasMember <http://localhost:3000/alice/contacts/Person/abc/index.ttl#this> .
    `;
    const report = await validateTtl(ttl, GROUP);
    expect(report.conforms).toBe(false);
    expect(report.results.some((r) => String(r.path).endsWith("fn>"))).toBe(true);
  });
});

describe("subject conventions", () => {
  it("address book / person / group all root at #this", () => {
    expect(addressBookSubject(BOOK)).toBe(`${BOOK}#this`);
    expect(personSubject(PERSON)).toBe(`${PERSON}#this`);
    expect(groupSubject(GROUP)).toBe(`${GROUP}#this`);
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("addresses (vcard:hasAddress) — structured postal addresses", () => {
  it("round-trips several addresses with kinds, multi-line streets and partial fields", () => {
    const addresses = [
      {
        kind: "home" as const,
        street: "12 Example Lane\nFlat 3",
        locality: "Exampletown",
        region: "CA",
        postalCode: "12345",
        country: "US",
      },
      { kind: "work" as const, locality: "London", country: "United Kingdom" },
      { postalCode: "SW1A 1AA" },
    ];
    const parsed = parsePerson(PERSON, buildPerson(PERSON, { name: "Addr", addresses }));
    expect(parsed?.addresses).toHaveLength(3);
    expect(parsed?.addresses).toEqual(expect.arrayContaining(addresses));
  });

  it("writes the SolidOS address node shape, trimming values and skipping empty addresses", () => {
    const store = buildPerson(PERSON, {
      name: "Shape",
      addresses: [{ kind: "work", locality: "  Paris  " }, { street: "   " }, {}],
    });
    const edges = store.getQuads(
      DataFactory.namedNode(personSubject(PERSON)),
      DataFactory.namedNode(vcard("hasAddress")),
      null,
      null,
    );
    expect(edges).toHaveLength(1);
    const node = edges[0]?.object;
    expect(node?.termType).toBe("BlankNode");
    const locality = store.getQuads(
      node ?? null,
      DataFactory.namedNode(vcard("locality")),
      null,
      null,
    );
    expect(locality.map((q) => q.object.value)).toEqual(["Paris"]);
    expect(
      store.getQuads(
        node ?? null,
        DataFactory.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
        DataFactory.namedNode(vcard("Work")),
        null,
      ),
    ).toHaveLength(1);
  });

  it("reads named address nodes and untyped nodes, skipping nodes without address literals", () => {
    const store = parseStore(
      `@prefix vcard: <http://www.w3.org/2006/vcard/ns#>.
       <#this> a vcard:Individual; vcard:fn "Imported";
         vcard:hasAddress <#addr>, [ vcard:locality "Lyon" ], [ vcard:locality <http://example.org/not-a-literal> ], "literal".
       <#addr> a vcard:Home; vcard:street-address "1 Rue"; vcard:country-name "France".`,
      PERSON,
    );
    const parsed = parsePerson(PERSON, store);
    expect(parsed?.addresses).toEqual(
      expect.arrayContaining([
        { kind: "home", street: "1 Rue", country: "France" },
        { locality: "Lyon" },
      ]),
    );
    expect(parsed?.addresses).toHaveLength(2);
  });

  it("replaces previous addresses (and their nodes) on setAddresses", () => {
    const store = buildPerson(PERSON, { name: "R", addresses: [{ locality: "Old" }] });
    const person = new Contact(personSubject(PERSON), store, DataFactory);
    person.setAddresses([{ locality: "New" }]);
    expect(person.addresses).toEqual([{ locality: "New" }]);
    expect(store.getQuads(null, DataFactory.namedNode(vcard("locality")), null, null)).toHaveLength(
      1,
    );
    person.setAddresses([]);
    expect(parsePerson(PERSON, store)?.addresses).toBeUndefined();
  });

  it("drops replaced named address nodes unless another statement still references them", () => {
    const store = parseStore(
      `@prefix vcard: <http://www.w3.org/2006/vcard/ns#>.
       <#this> a vcard:Individual; vcard:fn "N"; vcard:hasAddress <#home>, <#shared>, <#this>.
       <#home> a vcard:Home; vcard:locality "Gone".
       <#shared> vcard:locality "Kept".
       <#other> vcard:hasAddress <#shared>.`,
      PERSON,
    );
    const person = new Contact(personSubject(PERSON), store, DataFactory);
    person.setAddresses([{ locality: "New" }]);
    expect(person.addresses).toEqual([{ locality: "New" }]);
    const localities = store
      .getQuads(null, DataFactory.namedNode(vcard("locality")), null, null)
      .map((q) => q.object.value);
    expect(localities.sort()).toEqual(["Kept", "New"]);
    expect(store.getQuads(DataFactory.namedNode(`${PERSON}#home`), null, null, null)).toHaveLength(
      0,
    );
    // A self-reference never deletes the contact's own statements.
    expect(person.name).toBe("N");
  });

  it("round-trips addresses through Turtle serialization", async () => {
    const turtle = await serializePerson(PERSON, {
      name: "T",
      addresses: [{ kind: "home", street: "1 Way\nUnit 2", country: "Wales" }],
    });
    expect((await parsePersonTtl(PERSON, turtle, "text/turtle"))?.addresses).toEqual([
      { kind: "home", street: "1 Way\nUnit 2", country: "Wales" },
    ]);
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("address entries, addAddress and removeAddress", () => {
  it("exposes each readable address with its node and edits one node at a time", () => {
    const store = parseStore(
      `@prefix vcard: <http://www.w3.org/2006/vcard/ns#>.
       <#this> a vcard:Individual; vcard:fn "E"; vcard:hasAddress _:a, _:b, _:empty, "text".
       _:a a vcard:Home; vcard:locality "Keep"; <https://example.org/geo> "1,2".
       _:b vcard:locality "Drop".
       _:empty <https://example.org/note> "no fields".`,
      PERSON,
    );
    const person = new Contact(personSubject(PERSON), store, DataFactory);
    const entries = person.addressEntries;
    expect(entries.map((e) => e.address)).toEqual([
      { kind: "home", locality: "Keep" },
      { locality: "Drop" },
    ]);
    person.removeAddress(entries[1]?.node as Term);
    person.addAddress({ kind: "work", region: " R " });
    person.addAddress({ street: "  " });
    expect(person.addresses).toEqual([
      { kind: "home", locality: "Keep" },
      { kind: "work", region: "R" },
    ]);
    // The untouched node keeps its extra RDF; the unreadable node and literal are left alone.
    expect(
      store.getQuads(null, DataFactory.namedNode("https://example.org/geo"), null, null),
    ).toHaveLength(1);
    expect(
      store.getQuads(null, DataFactory.namedNode("https://example.org/note"), null, null),
    ).toHaveLength(1);
    expect(
      store.getQuads(
        null,
        DataFactory.namedNode(vcard("locality")),
        DataFactory.literal("Drop"),
        null,
      ),
    ).toHaveLength(0);
    person.removeAddress(DataFactory.literal("text"));
    expect(
      store.getQuads(
        null,
        DataFactory.namedNode(vcard("hasAddress")),
        DataFactory.literal("text"),
        null,
      ),
    ).toHaveLength(0);
  });
});
