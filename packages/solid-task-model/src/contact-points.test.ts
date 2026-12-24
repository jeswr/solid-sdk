// AUTHORED-BY Claude Opus 5.6
import { createRdfEngine } from "@jeswr/rdf-engine/node";
import { DataFactory, Parser, Store, type Term } from "n3";
import { describe, expect, it } from "vitest";
import {
  birthdayMonthDayOrUndefined,
  buildPerson,
  Contact,
  type ContactData,
  contactPointKind,
  parsePerson,
  parsePersonTtl,
  personSubject,
  phoneIri,
  phoneParts,
  serializePerson,
  withContactPointKind,
} from "./contacts.js";
import { addressBookShapeTtl } from "./shape.js";
import { vcard } from "./vocab.js";

const PERSON = "https://pod.example/contacts/Person/1/index.ttl";
const EX = "https://other-app.example/ns#";
const PREFIXES = `@prefix vcard: <http://www.w3.org/2006/vcard/ns#> . @prefix ex: <${EX}> .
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
const objects = (store: Store, predicate: string): Term[] =>
  store.getObjects(null, DataFactory.namedNode(predicate), null);
/** What a write and a read through Turtle give back. */
const roundTrip = async (data: ContactData) => {
  const { created: _created, ...read } =
    (await parsePersonTtl(PERSON, await serializePerson(PERSON, data))) ??
    ({ name: "?" } as ContactData);
  return read;
};

// The shapes below are what each app's published code writes (contacts-pane 4.1.0, profile-pane
// 4.1.0, @solid-data-modules/contacts-rdflib 0.7.1, and this workspace's pod-connectors).
describe("phones and emails as other apps write them", () => {
  it("SolidOS contacts form: a blank node with one type", () => {
    const { contact } = open(`vcard:hasTelephone [ a vcard:Work ; vcard:value <tel:+4420> ] ;
      vcard:hasEmail [ a vcard:Work ; vcard:value <mailto:a@work.example> ]`);
    expect(contact.phoneTypes).toEqual({ "tel:+4420": ["work"] });
    expect(contact.emailTypes).toEqual({ "mailto:a@work.example": ["work"] });
  });

  // Named nodes used to be taken for the value itself, so these numbers were not shown at all.
  it("SolidOS profile editor and Solid data modules: a named node, with or without a type", () => {
    const { contact } = open(
      "vcard:hasTelephone <#id1766600000000>, <#phone> ; vcard:hasEmail <#email>",
      `<#id1766600000000> a vcard:Home ; vcard:value <tel:+441> .
       <#phone> vcard:value <tel:+442> . <#email> vcard:value <mailto:a@b.example> .`,
    );
    expect(contact.phones).toEqual(["tel:+441", "tel:+442"]);
    expect(contact.phoneTypes).toEqual({ "tel:+441": ["home"], "tel:+442": [] });
    expect(contact.emails).toEqual(["mailto:a@b.example"]);
  });

  it("Google Contacts connector: vcard:Other, and text where a number belongs", () => {
    const { store, contact } = open(
      "vcard:hasTelephone <#tel-1>, <#tel-2>",
      `<#tel-1> a vcard:Other ; vcard:value <tel:+12025550102> .
       <#tel-2> a vcard:Other ; vcard:value "ask reception, extension 42" .`,
    );
    expect(contact.phoneTypes).toEqual({ "tel:+12025550102": [vcard("Other")] });
    expect(contactPointKind(contact.phoneTypes["tel:+12025550102"])).toBe("other");
    contact.setPhones([]);
    expect(objects(store, vcard("value")).map((o) => o.value)).toEqual([
      "ask reception, extension 42",
    ]);
  });

  it("the vCard ontology's own form: vcard:hasValue, several types", () => {
    const { contact } = open(
      "vcard:hasTelephone [ a vcard:Work, vcard:Fax, ex:Direct ; vcard:hasValue <tel:+443> ]",
    );
    expect(contact.phones).toEqual(["tel:+443"]);
    expect(contact.phoneTypes["tel:+443"]?.sort()).toEqual(["fax", `${EX}Direct`, "work"]);
  });

  it("a direct link says nothing about the type", () => {
    const { contact } = open("vcard:hasTelephone <tel:+444>");
    expect(contact.phones).toEqual(["tel:+444"]);
    expect(contact.phoneTypes).toEqual({});
  });
});

describe("types", () => {
  it("shows one kind and keeps the other types when it changes", () => {
    expect(contactPointKind(["work", "fax"])).toBe("work");
    expect(contactPointKind(["voice", "work", "mobile"])).toBe("mobile");
    expect(contactPointKind(["pager"])).toBe("other");
    expect(contactPointKind(undefined)).toBe("other");
    expect(withContactPointKind(["work", "fax", `${EX}Direct`], "home")).toEqual([
      "home",
      "fax",
      `${EX}Direct`,
    ]);
    expect(withContactPointKind(["mobile", "work"], "mobile")).toEqual(["mobile", "work"]);
    expect(withContactPointKind([vcard("Other")], "work")).toEqual(["work"]);
    expect(withContactPointKind(["home"], "other")).toEqual([]);
    expect(withContactPointKind(undefined, "work")).toEqual(["work"]);
  });

  it("writes and reads every type, on the documented classes", async () => {
    const data: ContactData = {
      name: "Alice",
      emails: ["mailto:a@home.example", "mailto:a@work.example", "mailto:a@other.example"],
      emailTypes: { "mailto:a@work.example": ["work"], "mailto:a@other.example": [] },
      phones: ["tel:+441", "tel:+442", "tel:+443"],
      phoneTypes: { "tel:+442": ["work", "fax"], "tel:+443": [`${EX}Direct`] },
    };
    const store = buildPerson(PERSON, data);
    expect(objects(store, vcard("hasTelephone"))).toHaveLength(3);
    for (const type of ["Cell", "Work", "Fax", "Home"])
      expect(
        store.countQuads(null, null, DataFactory.namedNode(vcard(type)), null),
        type,
      ).toBeGreaterThan(0);
    expect(await roundTrip(data)).toEqual({
      ...data,
      emailTypes: { "mailto:a@home.example": ["home"], ...data.emailTypes },
      phoneTypes: { "tel:+441": ["mobile"], ...data.phoneTypes },
    });
  });

  it("plain strings are written as before, and read without types", async () => {
    const data = { name: "Alice", emails: ["mailto:a@b.example"], phones: ["tel:+441"] };
    expect(await roundTrip(data)).toEqual(data);
  });

  it("takes types by the address as the caller wrote it, and drops what is not a type", () => {
    const { store, contact } = open('vcard:note "n"');
    contact.setPhones(["+44 20 7946 0018"], { "+44 20 7946 0018": ["home", "not a type"] });
    contact.setEmails(["a@b.example"], { "a@b.example": ["work"] });
    expect(contact.phoneTypes).toEqual({ "tel:+442079460018": ["home"] });
    expect(contact.emailTypes).toEqual({ "mailto:a@b.example": ["work"] });
    expect(objects(store, vcard("value"))).toHaveLength(2);
  });
});

describe("editing keeps what other apps stored", () => {
  const Full = `vcard:hasTelephone [ a vcard:Work, vcard:Voice, ex:Direct ; vcard:value <tel:+44-20> ;
      ex:preferred 1 ], <#tel-2>, "0800 text", [ a vcard:Cell ; vcard:value <sip:a@b> ] ;
    vcard:hasEmail [ a vcard:Internet ; vcard:value <mailto:a@b.example> ; ex:label "Main" ] ;
    vcard:url [ a vcard:WebId ; vcard:value "https://alice.example/#me" ; ex:since 2020 ],
      <https://alice.example>, [ a vcard:Work ; vcard:value <https://shop.example/> ], <ftp://x.example/> ;
    vcard:title "Engineer"@en, "Ingénieure"@fr ; vcard:role "Volunteer" ; vcard:bday "--02-29" ;
    vcard:hasName <#name> ; ex:custom [ ex:deep [ ex:er "x" ] ]`;
  const Nodes = `<#tel-2> a vcard:Home ; vcard:value <tel:999> ; ex:note "front desk" .
    <#name> vcard:given-name "Alice" .`;

  it("writing back everything that was read changes nothing", () => {
    const { store, contact } = open(Full, Nodes);
    const before = lines(store);
    contact.setPhones(contact.phones, contact.phoneTypes);
    contact.setPhones(contact.phones);
    contact.setEmails(contact.emails, contact.emailTypes);
    contact.setWebId(contact.webId);
    contact.setWebsites(contact.websites);
    const { jobTitle, role, birthdayMonthDay } = contact;
    expect([jobTitle, role, birthdayMonthDay]).toEqual(["Engineer", "Volunteer", "--02-29"]);
    contact.jobTitle = jobTitle;
    contact.role = role;
    contact.birthdayMonthDay = birthdayMonthDay;
    expect(lines(store)).toEqual(before);
  });

  it.each<[string, (contact: Contact) => void, RegExp]>([
    ["a phone's type", (c) => c.setPhones(c.phones, { "tel:999": ["work"] }), /#tel-2 .*#type/],
    ["another phone", (c) => c.setPhones([...c.phones, "tel:+1"]), /tel:\+1|hasTelephone|Cell/],
    ["another email", (c) => c.setEmails([...c.emails, "c@d.example"]), /c@d|hasEmail|Home/],
    ["another website", (c) => c.setWebsites([...c.websites, "https://n.example/"]), /n\.example/],
    ["the job title", (c) => (c.jobTitle = "Director"), /#title/],
    ["the role", (c) => (c.role = "Chair"), /#role/],
    ["the birthday", (c) => (c.birthday = "1990-02-28"), /#bday/],
  ])("changing %s changes only that", (_name, edit, own) => {
    const { store, contact } = open(Full, Nodes);
    const before = lines(store);
    edit(contact);
    const after = lines(store);
    expect(after).not.toEqual(before);
    const changed = [
      ...before.filter((line) => !after.includes(line)),
      ...after.filter((line) => !before.includes(line)),
    ];
    expect(changed.filter((line) => !own.test(line))).toEqual([]);
  });

  it("removes a phone with its node, and keeps the spelling of one that stays", () => {
    const { store, contact } = open(Full, Nodes);
    contact.setPhones(["tel:+4420"], { "tel:+4420": ["home", "voice"] });
    expect(contact.phones).toEqual(["tel:+44-20"]);
    expect(contact.phoneTypes["tel:+44-20"]?.sort()).toEqual(["home", "voice"]);
    expect(lines(store).some((line) => line.includes("#tel-2"))).toBe(false);
    expect(lines(store).filter((line) => /preferred|0800 text|sip:/.test(line))).toHaveLength(3);
  });

  // Pod Manager shows the first email as the main one, and replaces only that.
  it("keeps the caller's order, moving nodes with everything on them", () => {
    const { store, contact } = open(
      `vcard:hasEmail [ a vcard:Work ; vcard:value <mailto:a@x.example> ; ex:label "A" ],
        [ a vcard:Home ; vcard:value <mailto:b@x.example> ; ex:label "B" ]`,
    );
    const size = store.size;
    contact.setEmails(["b@x.example", "a@x.example"]);
    expect(contact.emails).toEqual(["mailto:b@x.example", "mailto:a@x.example"]);
    expect(store.size).toBe(size);
    contact.setEmails(["new@x.example", "a@x.example"]);
    expect(contact.emails).toEqual(["mailto:new@x.example", "mailto:a@x.example"]);
    expect(contact.emailTypes["mailto:a@x.example"]).toEqual(["work"]);
    expect(objects(store, `${EX}label`).map((o) => o.value)).toEqual(["A"]);
  });

  it("never reuses a blank node label that the document has", () => {
    let count = 0;
    const factory = {
      ...DataFactory,
      blankNode: (label?: string) => DataFactory.blankNode(label ?? `n${count++}`),
    };
    const store = new Store();
    const person = DataFactory.namedNode(personSubject(PERSON));
    store.addQuad(person, DataFactory.namedNode(`${EX}about`), DataFactory.blankNode("n0"));
    store.addQuad(
      DataFactory.blankNode("n1"),
      DataFactory.namedNode(`${EX}about`),
      DataFactory.literal("other"),
    );
    const contact = new Contact(person.value, store, factory);
    contact.setPhones(["tel:+441"]);
    contact.addAddress({ locality: "Leeds" });
    expect(store.countQuads(DataFactory.blankNode("n0"), null, null, null)).toBe(0);
    expect(store.countQuads(DataFactory.blankNode("n1"), null, null, null)).toBe(1);
    expect([contact.phones, contact.addresses]).toEqual([["tel:+441"], [{ locality: "Leeds" }]]);
  });

  it("gives a contact its own node instead of changing one that another contact shares", () => {
    const { contact, store } = open(
      "vcard:hasTelephone _:t",
      "<#bob> vcard:hasTelephone _:t . _:t a vcard:Home ; vcard:value <tel:+441>, <tel:+442> .",
    );
    const bob = new Contact(`${PERSON}#bob`, store, DataFactory);
    contact.setPhones(["tel:+441"]);
    expect(contact.phoneTypes).toEqual({ "tel:+441": ["home"] });
    contact.setPhones(["tel:+441"], { "tel:+441": ["work"] });
    expect(contact.phoneTypes).toEqual({ "tel:+441": ["work"] });
    expect(bob.phoneTypes).toEqual({ "tel:+441": ["home"], "tel:+442": ["home"] });
  });

  it("splits a node with two numbers when they get different types", () => {
    const { contact } = open(
      "vcard:hasTelephone [ a vcard:Home ; vcard:value <tel:+441>, <tel:+442> ]",
    );
    contact.setPhones(["tel:+441", "tel:+442"], { "tel:+442": ["work"] });
    expect(contact.phoneTypes).toEqual({ "tel:+441": ["home"], "tel:+442": ["work"] });
  });

  it("gives a directly linked address a node only to hold a type or be moved", () => {
    const { contact } = open("vcard:hasTelephone <tel:+441> ; vcard:hasEmail <mailto:a@b.example>");
    contact.setPhones(["tel:+441"], { "tel:+441": ["work"] });
    contact.setEmails(["mailto:a@b.example"]);
    expect(contact.emailTypes).toEqual({});
    contact.setEmails(["new@b.example", "a@b.example"]);
    expect(contact.emails).toEqual(["mailto:new@b.example", "mailto:a@b.example"]);
    expect(contact.phoneTypes).toEqual({ "tel:+441": ["work"] });
    expect(contact.emailTypes).toEqual({
      "mailto:new@b.example": ["home"],
      "mailto:a@b.example": ["home"],
    });
  });
});

describe("a birthday without a year", () => {
  it("reads the forms apps write and tells them from a full date", () => {
    for (const bday of ['"--04-21"^^xsd:gMonthDay', '"--04-21Z"^^xsd:gMonthDay', '"--0421"'])
      expect(open(`vcard:bday ${bday}`).contact.birthdayMonthDay, bday).toBe("--04-21");
    const full = open('vcard:bday "1990-04-21"^^xsd:date').contact;
    expect([full.birthday, full.birthdayMonthDay]).toEqual(["1990-04-21", undefined]);
    for (const bad of ["--02-30", "--13-01", "--4-21", "---21", "--04", "", "x--04-21"])
      expect(birthdayMonthDayOrUndefined(bad), bad).toBeUndefined();
    expect(birthdayMonthDayOrUndefined("--02-29")).toBe("--02-29");
  });

  it("writes one xsd:gMonthDay, and a full date and a partial one replace each other", async () => {
    const data = { name: "Alice", birthdayMonthDay: "--02-29" };
    expect(await roundTrip(data)).toEqual(data);
    const { store, contact } = open('vcard:bday "1990-04-21"');
    contact.birthdayMonthDay = undefined;
    expect(contact.birthday).toBe("1990-04-21");
    contact.birthdayMonthDay = "--04-21";
    expect(objects(store, vcard("bday")).map((o) => (o as { id: string }).id)).toEqual([
      '"--04-21"^^http://www.w3.org/2001/XMLSchema#gMonthDay',
    ]);
    contact.birthday = "1991-04-21";
    expect(contact.birthdayMonthDay).toBeUndefined();
    expect(objects(store, vcard("bday"))).toHaveLength(1);
    expect(() => {
      contact.birthdayMonthDay = "04-21";
    }).toThrow(TypeError);
  });

  it("prefers a full date when both are given, and drops one that does not exist", async () => {
    expect(
      await roundTrip({ name: "A", birthday: "1990-04-21", birthdayMonthDay: "--04-21" }),
    ).toEqual({ name: "A", birthday: "1990-04-21" });
    expect(await roundTrip({ name: "A", birthdayMonthDay: "--02-30" })).toEqual({ name: "A" });
  });
});

describe("job title, role and websites", () => {
  it("round-trips them beside a WebID", async () => {
    const data = {
      name: "Alice",
      jobTitle: "Engineer",
      role: "Volunteer coordinator",
      webId: "https://alice.example/#me",
      websites: ["https://alice.example/", "https://shop.example/a?b=c"],
    };
    expect(await roundTrip(data)).toEqual(data);
  });

  // A contact without a vcard:WebId node has its first vcard:url read as the WebID.
  it("does not turn a website into the WebID of a contact that has none", async () => {
    const data = { name: "Alice", websites: ["https://alice.example/"] };
    expect(await roundTrip(data)).toEqual(data);
  });

  it("keeps a WebID that another app linked directly when a website is added", () => {
    const { store, contact } = open("vcard:url <https://alice.example/#me>");
    expect(contact.websites).toEqual([]);
    contact.setWebsites(["https://alice.example/blog"]);
    expect(contact.webId).toBe("https://alice.example/#me");
    expect(contact.websites).toEqual(["https://alice.example/blog"]);
    expect(lines(store)).toContain(`${PERSON}#this ${vcard("url")} https://alice.example/#me`);
  });

  it("reads vcard:hasURL, structured and unslashed addresses, and no unsafe ones", () => {
    const { contact } =
      open(`vcard:url [ a vcard:WebId ], [ a vcard:Work ; vcard:value <https://a.example/> ],
      <https://b.example>, <javascript:alert(1)>, "https://text.example/" ; vcard:hasURL <https://c.example/>`);
    expect(contact.webId).toBeUndefined();
    expect(contact.websites).toEqual([
      "https://a.example/",
      "https://b.example",
      "https://c.example/",
    ]);
  });

  // This used to remove every vcard:url of the contact.
  it("changing or clearing the WebID leaves the websites", () => {
    const { contact } = open(
      `vcard:url [ a vcard:WebId ; vcard:value <https://alice.example/#me> ], <https://a.example/>`,
    );
    contact.setWebId("https://alice.example/new#me");
    expect([contact.webId, ...contact.websites]).toEqual([
      "https://alice.example/new#me",
      "https://a.example/",
    ]);
    contact.setWebId(undefined);
    expect([contact.webId, ...contact.websites]).toEqual([undefined, "https://a.example/"]);
  });

  it("reads a WebID on a named node", () => {
    const { contact } = open(
      "vcard:url <#id1>",
      "<#id1> a vcard:WebId ; vcard:value <https://alice.example/#me> .",
    );
    expect(contact.webId).toBe("https://alice.example/#me");
    expect(contact.websites).toEqual([]);
  });

  it("does not write blank text or an unsafe website", async () => {
    expect(
      await roundTrip({
        name: "A",
        jobTitle: " ",
        role: "",
        websites: ["javascript:alert(1)", "www.a.example"],
      }),
    ).toEqual({ name: "A" });
  });
});

it("what is built conforms to the published shape", async () => {
  const engine = createRdfEngine();
  const validate = (store: Store) => engine.validate(store, addressBookShapeTtl());
  const built = buildPerson(PERSON, {
    name: "A",
    phones: ["tel:+441;ext=2"],
    phoneTypes: { "tel:+441;ext=2": ["work", "fax"] },
    birthdayMonthDay: "--02-29",
    jobTitle: "Engineer",
    role: "Volunteer",
    websites: ["https://a.example/"],
  });
  expect((await validate(built)).results).toEqual([]);
  const { store } = open("vcard:hasEmail [ vcard:hasValue <mailto:a@b.example> ]");
  expect((await validate(store)).results).toEqual([]);
  const odd = open("vcard:bday 5 ; vcard:title 5").store;
  expect((await validate(odd)).results).toHaveLength(2);
  engine.dispose();
});

describe("phone numbers as people write them (RFC 3966)", () => {
  it.each([
    ["+44 20 7946 0018", "tel:+442079460018"],
    ["+44 (0)20 7946 0018 ext. 12", "tel:+442079460018;ext=12"],
    ["(202) 555-0100 x34", "tel:2025550100;ext=34"],
    ["020 7946 0018 extension 5", "tel:02079460018;ext=5"],
    ["+1 202 555 0100,,123", "tel:+12025550100;ext=123"],
    ["+12025550100;ext=7", "tel:+12025550100;ext=7"],
    ["999", "tel:999"],
    ["112", "tel:112"],
    ["*100#", "tel:*100%23"],
    [
      "tel:+1-202-555-0100;ext=7;phone-context=ignored",
      "tel:+12025550100;ext=7;phone-context=ignored",
    ],
    ["TEL:911;phone-context=+1", "tel:911;phone-context=+1"],
    ["1-800-FLOWERS", undefined],
    ["ext. 12", undefined],
    ["ask reception, extension 42", undefined],
    ["+", undefined],
    ["", undefined],
    ["tel:", undefined],
    ["mailto:a@b.example", undefined],
  ])("%s is %s", (text, iri) => {
    expect(phoneIri(text)).toBe(iri);
    if (iri) expect(phoneIri(iri)).toBe(iri);
  });

  it("takes a tel: address apart", () => {
    expect(phoneParts("tel:+44-20-7946-0018;ext=1-2")).toEqual({
      number: "+442079460018",
      extension: "12",
    });
    expect(phoneParts("tel:911;phone-context=+1")).toEqual({ number: "911", context: "+1" });
    expect(phoneParts("tel:*100%23")).toEqual({ number: "*100#" });
    expect(phoneParts("tel:reception")).toBeUndefined();
    expect(phoneParts("https://a.example/")).toBeUndefined();
  });

  it("stores an extension and a short code, and tells numbers apart by their extension", async () => {
    const phones = ["tel:+441;ext=2", "tel:+441;ext=3", "tel:+441", "tel:999"];
    expect((await roundTrip({ name: "A", phones })).phones).toEqual(phones);
    expect((await roundTrip({ name: "A", phones: ["020 7946 0018 ext 4"] })).phones).toEqual([
      "tel:02079460018;ext=4",
    ]);
  });

  it("answers quickly for hostile text", () => {
    const start = performance.now();
    phoneIri(`${"1 ".repeat(50_000)}!`);
    phoneIri(`${"1)".repeat(49)}!`);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

it("parsePerson still takes a contact whose fields are all malformed", () => {
  const { store } = open(`vcard:title <https://a.example/>, [] ; vcard:role [] ; vcard:bday 5 ;
    vcard:url 5, [ vcard:value 5 ], <#this> ; vcard:hasTelephone [], <#this>, 5`);
  expect(parsePerson(PERSON, store)).toMatchObject({ name: "Alice" });
});
