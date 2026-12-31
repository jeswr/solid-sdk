// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { readProfile } from "./profile.js";
import { applyEditableProfile, readEditableProfile, saveProfile } from "./profile-edit.js";

const doc = "https://pod.example/alice/profile/card";
const id = `${doc}#me`;
const vc = "http://www.w3.org/2006/vcard/ns#";
const sol = "http://www.w3.org/ns/solid/terms#";
const foaf = "http://xmlns.com/foaf/0.1/";
const schema = "http://schema.org/";
const prefixes = `@prefix vcard: <${vc}>. @prefix solid: <${sol}>.
  @prefix foaf: <${foaf}>. @prefix schema: <${schema}>.
  @prefix org: <http://www.w3.org/ns/org#>.`;
const parse = (body: string) => parseRdf(prefixes + body, "text/turtle", { baseIRI: doc });
const { namedNode } = DataFactory;
type Card = Awaited<ReturnType<typeof parse>>;
const values = (dataset: Card, predicate: string, subject = id) =>
  [...dataset.match(namedNode(subject), namedNode(predicate))].map(({ object }) => object.value);

// From mashlib 3.1.2, solid-panes 5.1.2 Edit Heading and profile-pane 4.1.0.
// Shorter local IDs keep the shape of the original personal profile document.
const heading = `
  <> a foaf:PersonalProfileDocument; foaf:primaryTopic <#me>.
  <#me> a foaf:Person;
    vcard:fn "Alice Beck"; vcard:hasPhoto <icon-192.png>;
    vcard:nickname "Ali"; foaf:nick "Ali"; vcard:note "I study coastlines.";
    solid:preferredSubjectPronoun "She"; solid:preferredObjectPronoun "Her";
    schema:skills <#skill>; schema:knowsLanguage ( <#cy> ); foaf:account ( <#github> );
    vcard:hasAddress <#place>; vcard:hasEmail <#email>; vcard:hasTelephone <#mobile>.
  <#skill> solid:publicId [schema:name "Cartography"].
  <#cy> solid:publicId <https://www.w3.org/ns/iana/language-code/cy>.
  <https://www.w3.org/ns/iana/language-code/cy> schema:name "Welsh"@en.
  <#github> a <https://solidos.github.io/profile-pane/src/ontology/socialMedia.ttl#GithubAccount>;
    foaf:accountName "coast-test-person".
  <#place> vcard:street-address "2 Test Street"; vcard:locality "Bath";
    vcard:region "Somerset"; vcard:postal-code "BA1 1ZZ"; vcard:country-name "United Kingdom".
  <#email> a vcard:Home; vcard:value <mailto:alice@example.invalid>.
  <#mobile> a vcard:Cell; vcard:value <tel:441632960000>.
`;

describe("SolidOS profile heading", () => {
  it("reads the vCard nickname and split pronouns even when older values disagree", async () => {
    const card = await parse(`${heading.replace('foaf:nick "Ali"', 'foaf:nick "Old"')}
      <#me> foaf:name "Previous"; solid:preferredPronouns "Old".`);
    expect(readEditableProfile(id, card)).toMatchObject({
      name: "Alice Beck",
      nickname: "Ali",
      pronouns: "She/Her",
      photo: "https://pod.example/alice/profile/icon-192.png",
    });
    // The public viewer follows the documented FOAF-first chain. The editor mirrors SolidOS.
    expect(readProfile(id, card).displayName).toBe("Previous");
    expect(readProfile(id, await parse(heading)).displayName).toBe("Alice Beck");
  });

  it("writes both nicknames and the two pronouns without losing the older form", async () => {
    const card = await parse('<#me> a foaf:Person; solid:preferredRelativePronoun "who".');
    applyEditableProfile(id, card, { name: "Alice", nickname: "Ali", pronouns: "They / Them" });
    expect(values(card, vc + "nickname")).toEqual(["Ali"]);
    expect(values(card, foaf + "nick")).toEqual(["Ali"]);
    expect(values(card, sol + "preferredSubjectPronoun")).toEqual(["They"]);
    expect(values(card, sol + "preferredObjectPronoun")).toEqual(["Them"]);
    expect(values(card, sol + "preferredPronouns")).toEqual(["They / Them"]);
    applyEditableProfile(id, card, { name: "Alice", nickname: "", pronouns: "" });
    expect(readEditableProfile(id, card).nickname).toBeUndefined();
    expect(readEditableProfile(id, card).pronouns).toBeUndefined();
    expect(values(card, sol + "preferredObjectPronoun")).toEqual([]);
    expect(values(card, sol + "preferredRelativePronoun")).toEqual(["who"]);
  });

  it("preserves all unedited statements, language tags and divergent FOAF data", async () => {
    const card = await parse(`${heading.replace('"Alice Beck"', '"Alice Beck"@en, "Alis"@cy')}
      <#me> foaf:name "Other spelling"; solid:profileHighlightColor "#3478ab";
        solid:profileBackgroundColor "#ffffee"; solid:preferredPronouns "other";
        <http://www.w3.org/2000/01/rdf-schema#seeAlso> <more.ttl>.`);
    const expected = [...card].filter(({ predicate }) => predicate.value !== vc + "note");
    const edit = readEditableProfile(id, card);
    applyEditableProfile(id, card, { ...edit, description: "Another note." });
    expect(card.size).toBe(expected.length + 1);
    for (const quad of expected) expect(card.has(quad)).toBe(true);
    expect(values(card, vc + "note")).toEqual(["Another note."]);
  });

  it("updates only the displayed text and preserves alternatives in other languages", async () => {
    const card = await parse(`${heading.replace('"I study coastlines."', '"First"@en, "Ail"@cy')}
      <#me> vcard:note <#note>. <#note> schema:name "Other".`);
    applyEditableProfile(id, card, { name: "Alice Beck", description: "New" });
    const notes = [...card.match(namedNode(id), namedNode(vc + "note"))];
    expect(notes.map(({ object }) => object.value).sort()).toEqual(
      [`${doc}#note`, "Ail", "New"].sort(),
    );
    expect(notes.find(({ object }) => object.value === "New")?.object).toMatchObject({
      language: "en",
    });
    expect(values(card, vc + "nickname")).toEqual(["Ali"]);
    expect(values(card, vc + "hasPhoto")).toHaveLength(1);
    expect(values(card, foaf + "name")).toEqual([]);
  });

  it("does not copy a different primary topic's issuer into this person's profile", async () => {
    const card = await parse(`<> a foaf:PersonalProfileDocument; foaf:primaryTopic <#other>.
      <#other> a foaf:Person; solid:oidcIssuer <https://other.example/>.
      <#me> a foaf:Person; solid:oidcIssuer <https://own.example/>.`);
    expect(readProfile(id, card).issuers).toEqual(["https://own.example/"]);
  });

  it("does not erase a named graph by putting it back as Turtle", async () => {
    const writes: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      if (init?.method === "PUT") writes.push(String(init.body));
      return new Response(`${prefixes} <#me> a foaf:Person. <#g> { <#me> foaf:name "private". }`, {
        headers: { "content-type": "application/trig", etag: '"original"' },
      });
    };
    await expect(
      saveProfile({ webId: id, edit: { name: "New" }, etag: '"original"', fetchImpl }),
    ).rejects.toThrow();
    expect(writes).toEqual([]);
  });
});

describe("whole card safeguards", () => {
  it.each([undefined, 'W/"old"', "*"])("cannot overwrite a changed card with %s", async (etag) => {
    const requests: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      requests.push(init?.method ?? "GET");
      return new Response(prefixes + heading, {
        headers: { "content-type": "text/turtle", ...(etag ? { etag } : {}) },
      });
    };
    await expect(
      saveProfile({ webId: id, edit: { name: "Changed" }, fetchImpl }),
    ).rejects.toThrow();
    expect(requests).toEqual(["GET"]);
  });

  it("refuses an automatic redirect when saving a profile", async () => {
    const requests: RequestInit[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      if (init?.method === "PUT") requests.push(init);
      return new Response(prefixes + heading, {
        headers: { "content-type": "text/turtle", etag: '"before"' },
      });
    };
    await saveProfile({ webId: id, edit: { name: "Changed" }, fetchImpl });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.redirect).toBe("error");
    expect(new Headers(requests[0]?.headers).get("if-match")).toBe('"before"');
  });
});

describe("old and mixed cards", () => {
  it("changes matching aliases but leaves other authors' labels and URLs alone", async () => {
    const card = await parse(`${heading}
       <#me> foaf:name "Independent spelling"; vcard:hasPhoto <second.png>;
         foaf:homepage <https://home.example/>, <https://work.example/>.
    `);
    applyEditableProfile(id, card, {
      name: "Changed",
      nickname: "Allie",
      homepage: "",
      photo: "https://images.example/avatar.png",
    });
    expect(values(card, vc + "fn")).toEqual(["Changed"]);
    expect(values(card, foaf + "name")).toEqual(["Independent spelling"]);
    expect(values(card, foaf + "nick")).toEqual(["Allie"]);
    expect(values(card, vc + "nickname")).toEqual(["Allie"]);
    expect(values(card, foaf + "homepage")).toEqual(["https://work.example/"]);
    expect(values(card, vc + "hasPhoto").sort()).toEqual([
      "https://images.example/avatar.png",
      "https://pod.example/alice/profile/second.png",
    ]);
    // More than one photo is an unordered set. Both alternatives must remain usable.
    expect(values(card, vc + "hasPhoto")).toContain(readEditableProfile(id, card).photo);
  });

  it("leaves unsupported datatypes and other RDF term kinds alone", async () => {
    const card = await parse(`<#me> vcard:fn 42, "Ada"; vcard:hasPhoto [schema:name "Icon"];
        foaf:homepage "Just words"; foaf:nick "A".`);
    const before = [...card];
    expect(readEditableProfile(id, card)).toMatchObject({ name: "Ada", nickname: "A" });
    applyEditableProfile(id, card, {
      name: "Ada",
      photo: "https://images.example/a.png",
      homepage: "https://alice.example/",
    });
    for (const quad of before) expect(card.has(quad)).toBe(true);
    expect(readEditableProfile(id, card)).toMatchObject({
      photo: "https://images.example/a.png",
      homepage: "https://alice.example/",
    });
  });

  it("keeps a single subject pronoun and free text, including extra parts", async () => {
    const card = await parse('<#me> foaf:name "Alice"; solid:preferredSubjectPronoun "She".');
    expect(readEditableProfile(id, card).pronouns).toBe("She");
    applyEditableProfile(id, card, { name: "Alice", pronouns: "She/Her/Hers" });
    expect(readEditableProfile(id, card).pronouns).toBe("She/Her/Hers");
    expect(values(card, sol + "preferredPronouns")).toEqual(["She/Her/Hers"]);
    applyEditableProfile(id, card, { name: "Alice", pronouns: "They" });
    expect(values(card, sol + "preferredSubjectPronoun")).toEqual(["They"]);
    expect(values(card, sol + "preferredObjectPronoun")).toEqual([]);
  });
});

it("keeps the original document when the form has not changed", async () => {
  const writes: RequestInit[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    if (init?.method === "PUT") writes.push(init);
    return new Response(prefixes + heading, {
      headers: { "content-type": "text/turtle", etag: '"one"' },
    });
  };
  const edit = readEditableProfile(id, await parse(heading));
  expect(await saveProfile({ webId: id, edit, fetchImpl })).toEqual({ etag: '"one"' });
  expect(writes).toEqual([]);
});

it("round trips a tagged name and an ordinary nickname in Turtle", async () => {
  const card = heading.replace('"Alice Beck"', '"Alice Beck"@en');
  let saved = "";
  const fetchImpl: typeof fetch = async (_input, init) => {
    if (init?.method === "PUT") saved = String(init.body);
    return new Response(prefixes + card, {
      headers: { "content-type": "text/turtle", etag: '"one"' },
    });
  };
  await saveProfile({ webId: id, edit: { name: "Alice Howell", nickname: "Allie" }, fetchImpl });
  const written = await parseRdf(saved, "text/turtle", { baseIRI: doc });
  expect(readEditableProfile(id, written)).toMatchObject({
    name: "Alice Howell",
    nickname: "Allie",
  });
  expect([...written.match(namedNode(id), namedNode(vc + "fn"))][0].object).toMatchObject({
    language: "en",
  });
});

const org = "http://www.w3.org/ns/org#";
// Resume in profile-pane 4.1.0. These links point back to the same card.
const job = `
  <#job> a solid:CurrentRole; org:member <#me>; vcard:role "Surveyor";
    schema:description "Tide surveys.";
    schema:startDate "2023-05-01"^^<http://www.w3.org/2001/XMLSchema#date>;
    org:organization <#company>.
  <#company> a schema:Corporation, vcard:Organization; schema:name "West Coast Maps";
    schema:uri "https://maps.example.invalid/"; org:location "Bath".
  <#past> a solid:PastRole; org:member <#me>; vcard:role "Clerk";
    schema:endDate "2012-05-01"^^<http://www.w3.org/2001/XMLSchema#date>.
`;
describe("SolidOS Resume and Friends", () => {
  it("reads and changes a job in place, leaving history, links and contact details alone", async () => {
    const card = await parse(heading+job);
    const before = [...card].filter(({subject, predicate}) =>
      !(subject.value === doc+"#job" && predicate.value === vc+"role") &&
      !(subject.value === doc+"#company" && predicate.value === schema+"name"),
    );
    const current = readEditableProfile(id,card);
    expect(current).toMatchObject({role:"Surveyor", organisation:"West Coast Maps"});
    applyEditableProfile(id,card,{...current, role:"Survey lead", organisation:"Severn Maps"});
    expect(values(card, vc+"role",doc+"#job")).toEqual(["Survey lead"]);
    expect(values(card, schema+"name",doc+"#company")).toEqual(["Severn Maps"]);
    for (const quad of before) expect(card.has(quad)).toBe(true);
    expect(card.size).toBe(before.length+2);
  });

  it("makes a linked current job for a new profile and keeps the Friends fields", async () => {
    const card = await parse('<#me> a foaf:Person.');
    const edit = {name:"Alice", role:"Surveyor", organisation:"West Coast Maps"};
    applyEditableProfile(id,card,edit);
    const memberships = [...card.match(null, namedNode(org+"member"), namedNode(id))];
    expect(memberships).toHaveLength(1);
    const member = memberships[0].subject.value;
    expect(member.startsWith(doc+"#")).toBe(true);
    expect(values(card, "http://www.w3.org/1999/02/22-rdf-syntax-ns#type", member)).toEqual([sol+"CurrentRole"]);
    expect(values(card, vc+"role",member)).toEqual(["Surveyor"]);
    const company = values(card, org+"organization",member)[0];
    expect(company.startsWith(doc+"#")).toBe(true);
    expect(values(card, schema+"name",company)).toEqual(["West Coast Maps"]);
    expect(values(card,vc+"role")).toEqual(["Surveyor"]);
    expect(values(card,vc+"organization-name")).toEqual(["West Coast Maps"]);
    const count = card.size;
    applyEditableProfile(id,card,edit);
    expect(card.size).toBe(count);
    applyEditableProfile(id,card,{...edit, role:"Lead",organisation:"Avon Maps"});
    expect(values(card,vc+"role",member)).toEqual(["Lead"]);
    expect(values(card,vc+"organization-name")).toEqual(["Avon Maps"]);
    applyEditableProfile(id,card,{...edit, role:"",organisation:""});
    expect(values(card,vc+"role",member)).toEqual([]);
    expect(values(card,schema+"name",company)).toEqual([]);
    expect(readEditableProfile(id,card)).toMatchObject({role:undefined,organisation:undefined});
  });

  it("reads the job before the card, but never overwrites a distinct direct field", async () => {
    const card = await parse(heading+job+'<#me> vcard:role "Scholar"; vcard:organization-name "Society".');
    const form = readEditableProfile(id, card);
    expect(form).toMatchObject({role:"Surveyor",organisation:"West Coast Maps"});
    applyEditableProfile(id,card,{...form,role:"Survey lead",organisation:"Avon Maps"});
    expect(values(card,vc+"role")).toEqual(["Scholar"]);
    expect(values(card,vc+"organization-name")).toEqual(["Society"]);
  });

  it("keeps a past job unchanged when an old card gains an employer", async () => {
    const card = await parse(`<#me> vcard:role "Writer".
      <#past> a solid:PastRole; org:member <#me>; vcard:role "Teacher".`);
    applyEditableProfile(id,card,{name:"Alice",organisation:"Avon Books"});
    expect(values(card,vc+"role",doc+"#past")).toEqual(["Teacher"]);
    expect(readEditableProfile(id,card)).toMatchObject({role:"Writer",organisation:"Avon Books"});
    expect([...card.match(null,namedNode(org+"member"),namedNode(id))]).toHaveLength(2);
  });

  it.each([
    ["several employers", '<#job> org:organization <#second>.'],
    ["a shared employer", '<#other> org:organization <#company>.'],
    ["a public organisation", '<#company> solid:publicId <#organisation>. <#organisation> schema:name "University".'],
    ["several members", '<#job> org:member <#other>.'],
    ["several jobs", '<#other> org:member <#me>; vcard:role "Editor".'],
  ])("does not guess when there are %s", async (_, extra) => {
    const card = await parse(heading+job+extra);
    const initial = [...card];
    const form = readEditableProfile(id,card);
    expect(() => applyEditableProfile(id,card,{...form,organisation:"Changed"})).toThrow();
    expect(card.size).toBe(initial.length);
    for (const quad of initial) expect(card.has(quad)).toBe(true);
    applyEditableProfile(id,card,{...form,nickname:"Tess"});
    expect(readEditableProfile(id,card).nickname).toBe("Tess");
  });

  it("does not edit a job on a remote subject or a shared node", async () => {
    const card = await parse(heading+job.replace("<#job>","<https://elsewhere.example/#job>"));
    expect(() => applyEditableProfile(id,card,{name:"Alice Beck",role:"Editor"})).toThrow();
    expect(readEditableProfile(id,card).role).toBe("Surveyor");
  });
});
