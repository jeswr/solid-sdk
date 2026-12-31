// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { parseRdf } from "@jeswr/fetch-rdf";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import {
  buildPerson,
  Contact,
  ContactGroup,
  parseGroup,
  parsePerson,
  parsePersonTtl,
  personSubject,
  serializePerson,
} from "../src/contacts.js";
import { rdf, schema, vcard } from "../src/vocab.js";

const book = "http://localhost:3120/alice/Orchard/";
const person = `${book}Person/5c777398-0e19-481a-92de-ee06751dedbc/index.ttl`;
const org = `${book}Person/68bb6f9d-74b3-4c85-bef0-d8314e266010/index.ttl`;
const bob = "http://localhost:3120/bob/profile/card#me";
const { namedNode, literal } = DataFactory;
const captured = (name: string, baseIRI: string) =>
  parseRdf(
    readFileSync(new URL(`fixtures/contacts-pane-4.1.0/${name}.ttl`, import.meta.url), "utf8"),
    "text/turtle",
    { baseIRI },
  );

describe("contacts-pane 4.1.0", () => {
  it("uses blank node labels that rdflib can use as SPARQL variables on edit", async () => {
    const card = {
      name: "Robin Reed",
      emails: ["robin@example.test"],
      phones: ["+441132220002"],
      addresses: [{ locality: "York" }],
      webId: bob,
    };
    const turtle = await serializePerson(person, card, { solidOS: true });
    // rdflib.js/src/update-manager.ts:242–247 adds a question mark to the label verbatim.
    // CSS 7 rejected a locality change with "?n3-2" in the DELETE clause (HTTP 400).
    const graph = await parseRdf(turtle, "text/turtle", { baseIRI: person });
    const labels = new Set(
      [...graph].flatMap(({ subject }) =>
        subject.termType === "BlankNode" ? [subject.value] : [],
      ),
    );
    expect(labels.size).toBe(4);
    for (const label of labels) expect(label).toMatch(/^\w+$/);
  });

  it("reads a named address, typed points, photo, WebID and document creation date", async () => {
    const graph = await captured("person", person);
    const card = new Contact(personSubject(person), graph, DataFactory);
    const before = [...graph];
    expect(parsePerson(person, graph)).toEqual({
      name: "Mira Dale",
      created: new Date("2026-12-30T23:15:36Z"),
      webId: bob,
      organization: "Elm Works",
      role: "Director",
      note: "From SolidOS",
      birthday: "1992-04-15",
      photo: new URL("apple-touch-icon.png", person).href,
      phones: ["tel:+441132220001"],
      emails: ["mailto:mira@example.test"],
      emailTypes: { "mailto:mira@example.test": ["work"] },
      addresses: [
        {
          street: "14 Lime Road",
          locality: "Leeds",
          postalCode: "LS1 1AA",
          region: "Yorkshire",
          country: "UK",
        },
      ],
    });
    expect(card.phoneTypes).toEqual({ "tel:+441132220001": ["mobile"] });
    card.setWebId(card.webId);
    card.setWebsites(card.websites);
    expect([...graph]).toEqual(before);
    card.name = "Mira Elm";
    expect(graph.size).toBe(before.length);
    for (const q of before) if (q.predicate.value !== vcard("fn")) expect(graph.has(q)).toBe(true);
  });

  it("recognises an organisation and edits its homepage without turning it into a person", async () => {
    const graph = await captured("org", org);
    const data = parsePerson(org, graph);
    expect(data).toEqual({
      name: "Elm Works",
      isOrganization: true,
      created: new Date("2026-12-30T23:15:19Z"),
      websites: ["https://elm.example.test/"],
    });
    const card = new Contact(personSubject(org), graph, DataFactory);
    card.setWebsites(["https://new.example.test/"]);
    expect(card.webId).toBeUndefined();
    expect(
      graph.match(null, namedNode(schema("url")), namedNode("https://new.example.test/")).size,
    ).toBe(1);
    expect(graph.match(null, namedNode(vcard("url"))).size).toBe(0);
    if (!data) throw new Error("Missing organisation");
    expect(parsePerson(org, buildPerson(org, data))).toEqual(data);
    expect(card.isIndividual).toBe(false);
  });

  it("writes a WebID that the directory can find and the pane can remove", async () => {
    const graph = buildPerson(person, { name: "Mira", webId: bob }, { solidOS: true });
    const [url] = graph.getObjects(namedNode(personSubject(person)), namedNode(vcard("url")), null);
    expect(graph.match(url, namedNode(rdf("type")), namedNode(vcard("WebID"))).size).toBe(1);
    expect(graph.match(url, namedNode(rdf("type")), namedNode(vcard("WebId"))).size).toBe(1);
    expect(graph.match(url, namedNode(vcard("value")), literal(bob)).size).toBe(1);
    expect(parsePerson(person, graph)?.webId).toBe(bob);
    const turtle = await serializePerson(person, { name: "Mira", webId: bob }, { solidOS: true });
    expect((await parsePersonTtl(person, turtle))?.webId).toBe(bob);
  });
});

const garden = `${book}Group/Garden_team.ttl`;
const mira = personSubject(person);
const elm = personSubject(org);
const sameAs = "http://www.w3.org/2002/07/owl#sameAs";

describe("contacts-pane 4.1.0 group documents", () => {
  it("distinguishes the contacts on screen from the members used by acl:agentGroup", async () => {
    const graph = await captured("group", garden);
    const group = new ContactGroup(`${garden}#this`, graph, DataFactory);
    expect(parseGroup(garden, graph)).toEqual({
      name: "Garden team",
      inAddressBook: `${book}index.ttl#this`,
      members: [elm, bob],
    });
    expect(parseGroup(garden, graph, { resolveMembers: true })?.members).toEqual([elm, mira]);
    expect(group.contactMembers).toEqual(new Set([elm, mira]));
    expect([...group.members]).toEqual([elm, bob]);
    const before = [...graph];
    group.setContactMembers([elm, mira]);
    expect([...graph]).toEqual(before);
  });

  it("keeps a shared WebID until its last card is removed, and leaves other facts alone", async () => {
    const graph = await captured("group", garden);
    const group = new ContactGroup(`${garden}#this`, graph, DataFactory);
    const bobCards = SetFrom.subjectPredicate(
      new TermWrapper(bob, graph, DataFactory),
      sameAs,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
    const second = `${book}Person/second/index.ttl#this`;
    bobCards.add(second);
    const contact = new Contact(mira, graph, DataFactory);
    contact.note = "Keep this";
    expect(group.contactMembers).toEqual(new Set([elm, mira, second]));
    group.setContactMembers([elm, second]);
    expect(group.members.has(bob)).toBe(true);
    expect([...bobCards]).toEqual([second]);
    expect(contact.name).toBeUndefined();
    expect(contact.note).toBe("Keep this");
    group.setContactMembers([elm]);
    expect(group.members.has(bob)).toBe(false);
    expect(bobCards.size).toBe(0);
    expect(group.contactMembers).toEqual(new Set([elm]));
    group.setContactMembers([mira], new Map([[mira, "Mira Oak"]]));
    expect([...group.members]).toEqual([mira]);
    expect(contact.name).toBe("Mira Oak");
    expect(new Contact(elm, graph, DataFactory).name).toBeUndefined();
  });

  it("keeps bare WebIDs and old-style names, and leaves aliases of non-members alone", async () => {
    const graph = await captured("group", garden);
    const group = new ContactGroup(`${garden}#this`, graph, DataFactory);
    const guest = "https://guest.example/profile#me";
    group.members.add(guest);
    const old = SetFrom.subjectPredicate(
      new TermWrapper(elm, graph, DataFactory),
      sameAs,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
    old.add(guest);
    const extra = SetFrom.subjectPredicate(
      new TermWrapper(`${book}#unknown`, graph, DataFactory),
      sameAs,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
    extra.add(mira);
    expect(group.contactMembers).toEqual(new Set([elm, guest, mira]));
    group.setContactMembers([elm, guest]);
    expect([...old]).toEqual([guest]);
    expect([...extra]).toEqual([mira]);
    expect([...group.members]).toEqual([elm, guest]);
  });
});

it("leaves another group's names and WebID links intact in a shared document", async () => {
  const graph = await captured("group", garden);
  const group = new ContactGroup(`${garden}#this`, graph, DataFactory);
  const also = new ContactGroup(`${garden}#other`, graph, DataFactory).mark();
  also.members.add(elm);
  also.members.add(bob);
  group.setContactMembers([]);
  expect(group.members.size).toBe(0);
  expect(also.contactMembers).toEqual(new Set([elm, mira]));
  expect(new Contact(mira, graph, DataFactory).name).toBe("Mira Dale");
  expect(new Contact(elm, graph, DataFactory).name).toBe("Elm Works");
});

it("refuses to split an alias shared between groups in the same document", async () => {
  const graph = await captured("group", garden);
  const group = new ContactGroup(`${garden}#this`, graph, DataFactory);
  new ContactGroup(`${garden}#other`, graph, DataFactory).mark().members.add(bob);
  const links = SetFrom.subjectPredicate(
    new TermWrapper(bob, graph, DataFactory),
    sameAs,
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
  links.add(`${book}Person/second/index.ttl#this`);
  const before = [...graph];
  expect(() => group.setContactMembers([mira])).toThrow("another group");
  expect([...graph]).toEqual(before);
});
