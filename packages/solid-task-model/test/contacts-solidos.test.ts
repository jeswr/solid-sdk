// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { parseRdf } from "@jeswr/fetch-rdf";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import {
  buildPerson,
  Contact,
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
