// AUTHORED-BY Claude Opus 5.6
// Edits that used to lose or leave behind data, found in the review of contact-points.ts.
import { DataFactory, Parser, Store, Writer } from "n3";
import { describe, expect, it } from "vitest";
import { Contact, parsePerson, personSubject, phoneIri, phoneParts } from "./contacts.js";
import { vcard } from "./vocab.js";

const PERSON = "https://pod.example/contacts/Person/1/index.ttl";
const PREFIXES = `@prefix vcard: <http://www.w3.org/2006/vcard/ns#> . @prefix ex: <https://other.example/ns#> .
  @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .`;
function open(body: string, nodes = "") {
  const store = new Store(
    new Parser({ baseIRI: PERSON }).parse(
      `${PREFIXES} <#this> a vcard:Individual ; vcard:fn "Alice" ; ${body} . ${nodes}`,
    ),
  );
  return { store, contact: new Contact(personSubject(PERSON), store, DataFactory) };
}
const lines = (store: Store) =>
  [...store].map((q) => `${q.subject.value} ${q.predicate.value} ${q.object.value}`).sort();

describe("writing back what was read", () => {
  it.each([
    [
      "one number on two nodes of different types",
      "vcard:hasTelephone [ a vcard:Home ; vcard:value <tel:+441> ], [ a vcard:Work ; vcard:value <tel:+441> ]",
    ],
    [
      "a website that is the WebID in another spelling",
      `vcard:url [ a vcard:WebId ; vcard:value <https://a.example/> ], <https://a.example>`,
    ],
    ["direct links", "vcard:hasTelephone <tel:+441> ; vcard:hasEmail <mailto:a@x.example>"],
    ["a birthday with a time", 'vcard:bday "1990-04-21T00:00:00Z"^^xsd:dateTime'],
    ["a birthday that can't be read", 'vcard:bday "1990"^^xsd:gYear'],
    [
      "a WebID on an unmarked node with a label",
      'vcard:url <#w> . <#w> ex:label "Me" ; vcard:value <https://a.example/#me>',
    ],
  ])("changes nothing: %s", (name, body) => {
    const { store, contact } = open(body);
    const before = lines(store);
    contact.setPhones(contact.phones, contact.phoneTypes);
    contact.setEmails(contact.emails, contact.emailTypes);
    contact.setWebId(contact.webId);
    contact.setWebsites(contact.websites);
    const { birthday, birthdayMonthDay } = contact;
    contact.birthdayMonthDay = birthdayMonthDay;
    contact.birthday = birthday;
    // The mark that says which address is the WebID may be added; nothing is lost.
    const after = lines(store).filter((l) => !(name.includes("unmarked") && /WebId$/.test(l)));
    expect(after).toEqual(before);
  });
});

describe("statements of other apps", () => {
  it("a preferred marker on the contact follows a phone whose type changes", () => {
    const { store, contact } = open(
      "vcard:hasTelephone <#t> ; ex:preferredPhone <#t>",
      '<#t> a vcard:Home ; vcard:value <tel:+441> ; ex:label "Desk" .',
    );
    contact.setPhones(["tel:+441"], { "tel:+441": ["work"] });
    expect(lines(store)).toContain(`${PERSON}#this ${vcard("hasTelephone")} ${PERSON}#t`);
    expect(contact.phoneTypes).toEqual({ "tel:+441": ["work"] });
  });

  it("a node used for a phone and an email keeps the email's type", () => {
    const { contact } = open(
      "vcard:hasTelephone <#t> ; vcard:hasEmail <#t>",
      "<#t> a vcard:Work ; vcard:value <tel:+441>, <mailto:a@x.example> .",
    );
    contact.setPhones(["tel:+441"], { "tel:+441": ["home"] });
    expect(contact.phoneTypes).toEqual({ "tel:+441": ["home"] });
    expect(contact.emailTypes).toEqual({ "mailto:a@x.example": ["work"] });
  });

  it("changing a WebID that is typed directly keeps what is said about that person", () => {
    const { store, contact } = open(
      "vcard:url <https://a.example/#me>",
      '<https://a.example/#me> a vcard:WebId ; ex:name "Alice A" .',
    );
    expect(contact.webId).toBe("https://a.example/#me");
    contact.setWebId("https://b.example/#me");
    expect(contact.webId).toBe("https://b.example/#me");
    expect(lines(store).some((l) => l.endsWith("Alice A"))).toBe(true);
  });

  it("reads a WebID in vcard:hasValue", () => {
    const { contact } = open(
      "vcard:url [ a vcard:WebId ; vcard:hasValue <https://a.example/#me> ]",
    );
    expect(contact.webId).toBe("https://a.example/#me");
    expect(contact.websites).toEqual([]);
  });
});

describe("removing", () => {
  it("takes the nested blank nodes of a removed phone with it", () => {
    const { store, contact } = open(
      `vcard:hasTelephone [ a vcard:Cell ; vcard:value <tel:+441> ; ex:from [ ex:app [ ex:n "x" ] ] ; ex:kept _:k ] ; ex:other _:k`,
      '_:k ex:n "kept" .',
    );
    contact.setPhones([]);
    expect(lines(store).filter((l) => / x$|tel:/.test(l))).toEqual([]);
    expect(store.countQuads(null, null, DataFactory.literal("kept"), null)).toBe(1);
  });

  it("does not run away on blank nodes that point at each other", () => {
    const { store, contact } = open(
      "vcard:hasTelephone _:a",
      "_:a vcard:value <tel:+441> ; ex:p _:b . _:b ex:p _:c . _:c ex:p _:b .",
    );
    contact.setPhones([]);
    expect(contact.phones).toEqual([]);
    expect(store.size).toBeLessThan(5);
  });

  it("clearing the birthday leaves a day without a year, whatever the order", () => {
    const { contact } = open('vcard:note "n"');
    contact.birthdayMonthDay = "--02-29";
    contact.birthday = undefined;
    expect(contact.birthdayMonthDay).toBe("--02-29");
    contact.birthdayMonthDay = undefined;
    expect(contact.birthdayMonthDay).toBeUndefined();
  });
});

describe("odd values", () => {
  it.each([
    "[]",
    '( "1990-04-21" )',
    "<https://a.example/>",
    '"nonsense"^^xsd:date',
    "true",
  ])("a birthday of %s is none, and does not stop the contact being read", (bday) => {
    const { store, contact } = open(`vcard:bday ${bday}`);
    expect([contact.birthday, contact.birthdayMonthDay]).toEqual([undefined, undefined]);
    expect(parsePerson(PERSON, store)?.name).toBe("Alice");
  });

  it("reads a full birthday beside a partial one", () => {
    const { contact } = open('vcard:bday "--04-21"^^xsd:gMonthDay, "1990-04-21"^^xsd:date');
    expect([contact.birthday, contact.birthdayMonthDay]).toEqual(["1990-04-21", undefined]);
  });

  it("takes a known type by its IRI too", () => {
    const { contact } = open('vcard:note "n"');
    contact.setPhones(["tel:+441"], { "tel:+441": [vcard("Work"), "work"] });
    expect(contact.phoneTypes).toEqual({ "tel:+441": ["work"] });
  });

  it.each([
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
  ])("%s is neither a type nor an address that exists already", (word) => {
    const { store, contact } = open('vcard:note "n"');
    const types = JSON.parse(`{"${word}":["work"]}`);
    contact.setPhones(["tel:+441"], types);
    expect(contact.phoneTypes).toEqual({ "tel:+441": ["mobile"] });
    contact.setEmails([word], types);
    expect(contact.emailTypes).toEqual({ [`mailto:${word}`]: ["work"] });
    contact.setPhones(["tel:+441"], { "tel:+441": [word] });
    expect(contact.phoneTypes).toEqual({ "tel:+441": [] });
    expect(({} as Record<string, unknown>).work).toBeUndefined();
    expect(store.size).toBe(8);
  });

  it("nothing that a person types breaks out of the Turtle", async () => {
    const { store, contact } = open('vcard:note "n"');
    const evil = '1> . <#x> <#y> <#z\n\\"';
    contact.setPhones([evil, `tel:${evil}`], { [evil]: [evil] });
    contact.setEmails([evil], { [evil]: [evil] });
    contact.setWebsites([
      `https://a.example/${evil}`,
      "data:text/html,x",
      "javascript:alert(1)//https://a",
      " javascript:alert(1)",
      "blob:https://a.example/1",
    ]);
    const turtle = await new Promise<string>((done, fail) => {
      const writer = new Writer();
      writer.addQuads([...store]);
      writer.end((error, result) => (error ? fail(error) : done(result)));
    });
    expect(new Parser().parse(turtle)).toHaveLength(store.size);
    expect(contact.websites).toHaveLength(1);
    expect(contact.websites[0]).toMatch(/^https:\/\/a\.example\//);
  });

  it("reads a number pasted with the invisible marks that phones add", () => {
    expect(phoneIri("\u202a+44 20 7946 0018\u202c")).toBe("tel:+442079460018");
    expect(phoneIri("\u200e999\u2069")).toBe("tel:999");
  });

  it("a tel: address can't grow a fragment or a forged part", () => {
    expect(phoneIri("tel:+441;x=a#b")).toBe("tel:+441");
    expect(phoneIri("tel:+441;ext=2;ext=3")).toBe("tel:+441;ext=3");
    expect(phoneParts("tel:+441%3Bext=2")).toBeUndefined();
    expect(phoneIri("tel:+441?x=<y>")).toBeUndefined();
  });
});
