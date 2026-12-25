// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { DataFactory, Store } from "n3";
import { describe, expect, test, vi } from "vitest";
import type { ContactAddress } from "../src/apps/contacts/lib/model";
import {
  buildAddressBook,
  buildGroup,
  buildPerson,
  Contact,
  ContactsDataset,
  contactData,
  flatContacts,
  parseAddressBookTtl,
  parseGroupTtl,
  parsePersonTtl,
  readGroupsIndex,
  readPeopleIndex,
  serializeAddressBook,
  serializeGroup,
  serializePerson,
  sortedSections,
  validateContact,
} from "../src/apps/contacts/lib/model";
import { applyContact, VCARD } from "../src/apps/contacts/lib/model/data";
import { ALICE, BOOK, FRIENDS, fixture, parse, ROOT, VCARD_PREFIX } from "./contacts-support";

describe("contacts pure data", () => {
  test("reads a SolidOS-shaped fixture with relative index links and DC Elements title", async () => {
    const book = await parseAddressBookTtl(BOOK, fixture("book"));
    expect(book).toEqual({
      title: "Personal contacts",
      nameEmailIndex: `${ROOT}contacts/people.ttl`,
      groupIndex: `${ROOT}contacts/groups.ttl`,
      owner: `${ROOT}profile/card#me`,
    });
    expect(
      await parseAddressBookTtl(BOOK, await serializeAddressBook(BOOK, { title: "New" })),
    ).toMatchObject({ title: "New" });
    expect(buildAddressBook(BOOK, { title: "New" }).size).toBeGreaterThan(0);
  });

  test("reads SolidOS people/groups indexes, including unnamed and untyped entries", async () => {
    const people = await parse(
      `${fixture("people")}\n_:b vcard:inAddressBook <book.ttl#this> . <people/unknown.ttl#this> vcard:inAddressBook <book.ttl#this> . <other> vcard:inAddressBook <other-book> .`,
      `${ROOT}contacts/people.ttl`,
    );
    expect(readPeopleIndex(`${BOOK}#this`, people)).toEqual([
      { id: `${ALICE}#this`, name: "Alice" },
      { id: `${ROOT}contacts/people/bob.ttl#this`, name: "Bob" },
      { id: `${ROOT}contacts/people/unknown.ttl#this`, name: "" },
    ]);
    const groups = await parse(
      `${fixture("groups")}\n<book.ttl#this> vcard:includesGroup <groups/unnamed.ttl#this> .`,
      `${ROOT}contacts/groups.ttl`,
    );
    expect(readGroupsIndex(`${BOOK}#this`, groups).map((entry) => entry.name)).toEqual([
      "Friends",
      "",
    ]);
    expect(readPeopleIndex(`${BOOK}#this`, new Store())).toEqual([]);
    expect(readGroupsIndex(`${BOOK}#this`, new Store())).toEqual([]);
  });

  test("round-trips names, emails, phones, organization, note, WebID and creation time", async () => {
    const data = {
      name: 'Alice "A"\nΩ',
      emails: ["mailto:a@example.org"],
      phones: ["tel:+44123"],
      organization: "Org",
      note: "Note",
      webId: "https://alice.example/#me",
      created: new Date("2026-01-01T00:00:00Z"),
      inAddressBook: `${BOOK}#this`,
    };
    expect(await parsePersonTtl(ALICE, await serializePerson(ALICE, data))).toEqual(data);
    expect(
      contactData(new Contact(`${ALICE}#this`, buildPerson(ALICE, data), DataFactory)),
    ).toEqual(data);
    const group = { name: "Friends", members: [`${ALICE}#this`], inAddressBook: `${BOOK}#this` };
    expect(await parseGroupTtl(FRIENDS, await serializeGroup(FRIENDS, group))).toEqual(group);
    expect(buildGroup(FRIENDS, group).size).toBeGreaterThan(0);
  });

  test("maps PM flat #it contact fields without losing multiple values or ORG", async () => {
    const [candidate] = flatContacts(await parse(fixture("pm"), `${ROOT}contacts/old.ttl`));
    expect(candidate?.data).toEqual({
      name: "Pat Morgan",
      emails: ["mailto:pat@example.org", "mailto:work@example.org"],
      // Plain links, which say nothing about what they are for.
      emailTypes: { "mailto:pat@example.org": [], "mailto:work@example.org": [] },
      phoneTypes: { "tel:+44123": [], "tel:+44567": [] },
      phones: ["tel:+44123", "tel:+44567"],
      note: "Original note",
      organization: "PM Inc",
      webId: "https://pat.example/profile#me",
    });
    expect(flatContacts(await parse(fixture("alice"), ALICE))).toEqual([]);
    const unnamed = await parse(`${VCARD_PREFIX} <#it> a vcard:Individual .`);
    expect(flatContacts(unnamed)[0]?.data).toEqual({ name: "" });
    expect([...new ContactsDataset(unnamed, DataFactory).contacts]).toHaveLength(1);
  });

  test("sorts immutable indexes into alphabetical sections with stable ties and a fallback", () => {
    const entries = [
      { id: "z", name: " Bob" },
      { id: "b", name: "alice" },
      { id: "a", name: "Alice" },
      { id: "x", name: "9 Lives" },
      { id: "u", name: "" },
      { id: "e", name: "Élodie" },
    ];
    const original = structuredClone(entries);
    const sections = sortedSections(entries);
    expect(sections.map((section) => section.letter)).toEqual(["#", "A", "B", "É"]);
    expect(sections[1]?.contacts.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(entries).toEqual(original);
    expect(sortedSections([], "en")).toEqual([]);
  });

  test("validates required names, contact points, WebIDs and creation dates", () => {
    expect(() => validateContact({ name: "Alice" })).not.toThrow();
    expect(() =>
      validateContact({
        name: "Alice",
        emails: ["a@example.org", "mailto:b@example.org"],
        phones: ["+44 (123) 4-5", "tel:123"],
        webId: "https://a.example/#me",
        created: new Date(),
        birthday: "1990-04-21",
        photo: "https://a.example/p.jpg",
      }),
    ).not.toThrow();
    for (const data of [
      { name: " " },
      { name: "A", emails: ["bad"] },
      { name: "A", phones: ["javascript:1"] },
      { name: "A", webId: "javascript:bad" },
      { name: "A", created: new Date("bad") },
      { name: "A", birthday: "1990-02-30" },
      { name: "A", birthdayMonthDay: "--02-30" },
      { name: "A", birthday: "1990-04-21", birthdayMonthDay: "--04-21" },
      { name: "A", websites: ["https://a.example/", "javascript:alert(1)"] },
      { name: "A", photo: "javascript:alert(1)" },
    ]) {
      expect(() => validateContact(data)).toThrow(TypeError);
    }
  });
});

// AUTHORED-BY Codex GPT-6
test("renaming parsed contacts preserves every structured value node and its metadata", async () => {
  const dataset = await parse(
    `${fixture("alice")}
    <#this> vcard:hasEmail _:work2 .
    _:work2 a vcard:Work; vcard:value <mailto:alice@example.org>; vcard:pref "2" .
    <#this> vcard:hasTelephone _:phone .
    _:phone a vcard:Work; vcard:value <tel:+441234567>; vcard:pref "1" .
    <#this> vcard:url _:web, _:homepage .
    _:homepage a vcard:Home; vcard:value <https://alice.example/home>; vcard:pref "2" .
    _:web a vcard:WebId; vcard:value <https://alice.example/profile#me>;
      <https://example.org/verified> true .`,
    ALICE,
  );
  const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
  const original = [...dataset];
  applyContact(contact, { ...contactData(contact), name: "Alicia" });
  expect(contact.name).toBe("Alicia");
  expect(dataset.size).toBe(original.length);
  for (const quad of original) {
    if (quad.predicate.value !== "http://www.w3.org/2006/vcard/ns#fn") {
      expect(dataset.has(quad)).toBe(true);
    }
  }
});

test("a plain phone link has no label, and gets none when another phone is added", async () => {
  const dataset = await parse(
    `@prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
    <#this> a vcard:Individual; vcard:fn "Alice"; vcard:hasTelephone <tel:+441234567> .`,
    ALICE,
  );
  const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
  const before = contactData(contact);
  expect(before.phoneTypes).toEqual({ "tel:+441234567": [] });
  applyContact(contact, {
    ...before,
    phones: ["tel:+441234567", "tel:+449876543"],
    phoneTypes: { "tel:+441234567": [], "tel:+449876543": ["work"] },
  });
  expect(contactData(contact).phoneTypes).toEqual({
    "tel:+441234567": [],
    "tel:+449876543": ["work"],
  });
});

test("an unrelated edit keeps a second note and organisation of another app's", async () => {
  const dataset = await parse(
    `@prefix vcard: <http://www.w3.org/2006/vcard/ns#> .
    <#this> a vcard:Individual; vcard:fn "Alice"; vcard:note "One", "Two";
      vcard:organization-name "Acme", "Lane Ltd" .`,
    ALICE,
  );
  const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
  applyContact(contact, { ...contactData(contact), jobTitle: "Baker" });
  const objects = [...dataset].map(({ object }) => object.value);
  expect(objects).toEqual(expect.arrayContaining(["One", "Two", "Acme", "Lane Ltd", "Baker"]));
});

test.each([
  "https://alice.example/#me",
  undefined,
])("preserves unrelated URL RDF when the selected WebID is unchanged (%s)", async (webId) => {
  const dataset = await parse(
    `${VCARD_PREFIX}
      <#this> a vcard:Individual; vcard:fn "Alice";
        ${webId ? `vcard:url <${webId}>;` : ""}
        vcard:url _:home, <ftp://example.org/>, "legacy", _:empty .
      _:home a vcard:Home; vcard:value <${webId ? "https://alice.example/home" : "ftp://example.org/home"}>;
        vcard:pref "2" .
      _:empty vcard:note "Keep this URL metadata" .`,
    ALICE,
  );
  const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
  expect(contact.webId).toBe(webId);
  const original = [...dataset];
  applyContact(contact, { ...contactData(contact), name: "Alicia" });
  expect(dataset.size).toBe(original.length);
  for (const quad of original) {
    if (quad.predicate.value !== "http://www.w3.org/2006/vcard/ns#fn") {
      expect(dataset.has(quad)).toBe(true);
    }
  }
});

test.each([
  "https://new.example/#me",
  undefined,
  "https://alice.example/home",
])("edits only the selected WebID value while retaining other URLs (%s)", async (webId) => {
  const dataset = await parse(
    `${VCARD_PREFIX}
      <#this> a vcard:Individual; vcard:fn "Alice";
        vcard:url _:web, <https://alice.example/#me>, _:home, <https://alice.example/direct>, "legacy" .
      _:web a vcard:WebId; vcard:value <https://alice.example/#me>; vcard:pref "1" .
      _:home a vcard:Home; vcard:value <https://alice.example/home>; vcard:pref "2" .`,
    ALICE,
  );
  const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
  expect(contact.webId).toBe("https://alice.example/#me");
  const { namedNode } = DataFactory;
  const url = namedNode("http://www.w3.org/2006/vcard/ns#url");
  const edges = [...dataset.match(namedNode(contact.id), url)];
  const web = edges[0]?.object;
  expect(web?.termType).toBe("BlankNode");
  if (web?.termType !== "BlankNode") throw new Error("Missing structured WebID node");
  // The plain link to the account goes with it: left alone, it would be listed as a website.
  const retained = [...dataset].filter(
    (quad) =>
      !quad.subject.equals(web) &&
      !edges[0]?.equals(quad) &&
      quad.object.value !== "https://alice.example/#me",
  );
  const websites = ["https://alice.example/home", "https://alice.example/direct"];
  expect(contactData(contact).websites).toEqual(websites);
  applyContact(contact, { name: "Alice", websites, ...(webId === undefined ? {} : { webId }) });
  for (const quad of retained) expect(dataset.has(quad)).toBe(true);
  expect(dataset.match(DataFactory.blankNode(web.value)).size).toBe(0);
  expect(contactData(contact).webId).toBe(webId);
  if (webId) {
    expect([...dataset].some((quad) => quad.object.value === webId)).toBe(true);
  }
});

test.each([
  ["<https://alice.example/#me>", "https://alice.example/#me"],
  ["<ftp://example.org/>", undefined],
  ["<https://alice.example>", undefined],
  [undefined, undefined],
])("reads explicit WebID nodes independently of URL ordering (%s)", async (value, expected) => {
  const dataset = await parse(
    `${VCARD_PREFIX}
    <#this> a vcard:Individual; vcard:fn "Alice";
      vcard:url _:home, <https://alice.example/direct>, _:web .
    _:home a vcard:Home; vcard:value <https://alice.example/home> .
    _:web a vcard:WebId ${value ? `; vcard:value ${value}` : ""} .`,
    ALICE,
  );
  expect(contactData(new Contact(`${ALICE}#this`, dataset, DataFactory))).toEqual({
    name: "Alice",
    websites: ["https://alice.example/home", "https://alice.example/direct"],
    ...(expected === undefined ? {} : { webId: expected }),
  });
});

test("adding a first WebID preserves URL nodes outside the readable scalar field", async () => {
  const dataset = await parse(
    `${VCARD_PREFIX}
    <#this> a vcard:Individual; vcard:fn "Alice"; vcard:url _:empty, <ftp://example.org/> .
    _:empty vcard:note "Keep this URL metadata" .`,
    ALICE,
  );
  const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
  expect(contact.webId).toBeUndefined();
  const original = [...dataset];
  applyContact(contact, { name: "Alice", webId: "https://alice.example/#me" });
  expect(contact.webId).toBe("https://alice.example/#me");
  for (const quad of original) expect(dataset.has(quad)).toBe(true);
});

test("reconciles added and removed values without rebuilding retained or shared nodes", async () => {
  const dataset = await parse(
    `${VCARD_PREFIX}
    <#this> a vcard:Individual; vcard:fn "Alice";
      vcard:hasEmail <mailto:direct@example.org>, _:work, _:old, _:shared, "invalid", _:empty;
      vcard:hasTelephone [ a vcard:Work; vcard:value <tel:+44-123> ];
      vcard:url [ a vcard:WebId; vcard:value <https://alice.example/#me> ] .
    _:work a vcard:Work; vcard:value <mailto:work@example.org>; vcard:pref "1" .
    _:old a vcard:Home; vcard:value <mailto:old@example.org> .
    _:shared a vcard:Work; vcard:value <mailto:shared@example.org> .
    _:empty a vcard:Home .
    <#other> vcard:hasEmail _:shared .`,
    ALICE,
  );
  const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
  const original = [...dataset];
  const { namedNode } = DataFactory;
  const email = namedNode("http://www.w3.org/2006/vcard/ns#hasEmail");
  const subject = namedNode(contact.id);
  const removed = [...dataset.match(subject, email)].find(
    (edge) =>
      edge.object.termType === "BlankNode" &&
      [...dataset.match(DataFactory.blankNode(edge.object.value))].some(
        (quad) => quad.object.value === "mailto:old@example.org",
      ),
  )?.object;
  expect(removed?.termType).toBe("BlankNode");
  if (removed?.termType !== "BlankNode") throw new Error("Missing removed email node");
  applyContact(contact, {
    name: "Alicia",
    emails: ["direct@example.org", "work@example.org", "new@example.org"],
    phones: ["+44 (123)", "+44567"],
    webId: "https://new.example/#me",
  });
  expect(contact.emails).toEqual([
    "mailto:direct@example.org",
    "mailto:work@example.org",
    "mailto:new@example.org",
  ]);
  expect(contact.phones).toEqual(["tel:+44-123", "tel:+44567"]);
  expect(contact.webId).toBe("https://new.example/#me");
  expect(dataset.match(DataFactory.blankNode(removed.value)).size).toBe(0);
  // The other contact's shared node keeps its RDF, and a node here that has to move keeps its own.
  for (const quad of original)
    if (["mailto:shared@example.org", "tel:+44-123"].includes(quad.object.value))
      expect(dataset.has(quad)).toBe(true);
  const work = [...dataset.match(null, null, namedNode("mailto:work@example.org"))][0]?.subject;
  expect([...dataset.match(work as never)].map((quad) => quad.object.value).sort()).toEqual([
    "1",
    "http://www.w3.org/2006/vcard/ns#Work",
    "mailto:work@example.org",
  ]);
  applyContact(contact, { name: "Cleared" });
  expect(contactData(contact)).toEqual({ name: "Cleared" });
  // What nothing here can read, the text "invalid" and a node without an address, is left alone.
  expect(dataset.match(subject, email).size).toBe(2);
  expect(dataset.match(namedNode(`${ALICE}#other`), email).size).toBe(1);
});

// Independent N3 instances may mint the same automatic blank-node label.
test("keeps newly minted contact nodes separate from parsed blank nodes", async () => {
  const dataset = await parse(
    `${VCARD_PREFIX}
    <#this> a vcard:Individual; vcard:fn "Alice";
      vcard:hasTelephone [ a vcard:Work; vcard:value <tel:+44123>; vcard:pref "1" ] .`,
    ALICE,
  );
  const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
  const original = [...dataset];
  const retained = [
    ...dataset.match(
      DataFactory.namedNode(contact.id),
      DataFactory.namedNode("http://www.w3.org/2006/vcard/ns#hasTelephone"),
    ),
  ][0]?.object;
  expect(retained?.termType).toBe("BlankNode");
  if (retained?.termType !== "BlankNode") throw new Error("Missing retained phone node");
  const blankNode = DataFactory.blankNode;
  const mint = vi
    .spyOn(DataFactory, "blankNode")
    .mockImplementation((label) => blankNode(label ?? retained.value));
  try {
    const data = {
      name: "Alice",
      emails: ["mailto:alice@example.org"],
      phones: ["tel:+44123", "tel:+44567"],
      webId: "https://alice.example/#me",
    };
    applyContact(contact, data);
    expect(contactData(contact)).toEqual({
      ...data,
      phoneTypes: { "tel:+44123": ["work"], "tel:+44567": ["mobile"] },
    });
    for (const quad of original) expect(dataset.has(quad)).toBe(true);
    applyContact(contact, { name: "Alice" });
    expect(contactData(contact)).toEqual({ name: "Alice" });
  } finally {
    mint.mockRestore();
  }
});

// AUTHORED-BY Claude Opus 5.5
describe("postal addresses through the app mapping", () => {
  const Shape = `${VCARD_PREFIX}
      <#this> a vcard:Individual; vcard:fn "Alice"; vcard:hasAddress _:home .
      _:home a vcard:Home; vcard:street-address "1 Way"; vcard:locality "Paris";
        <https://example.org/geo> "48.8,2.3" .`;

  test("contactData reads addresses and an unchanged save keeps the original node", async () => {
    const dataset = await parse(Shape, ALICE);
    const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
    const data = contactData(contact);
    expect(data.addresses).toEqual([{ kind: "home", street: "1 Way", locality: "Paris" }]);
    const original = [...dataset];
    // Padding that the shared reader would trim away is not a change either.
    applyContact(contact, {
      ...data,
      name: "Alicia",
      addresses: [{ kind: "home", street: " 1 Way ", locality: "Paris" }],
    });
    for (const quad of original)
      if (quad.predicate.value !== `${VCARD}fn`) expect(dataset.has(quad)).toBe(true);
  });

  test("an edited address replaces the node; clearing removes it", async () => {
    const dataset = await parse(Shape, ALICE);
    const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
    applyContact(contact, {
      name: "Alice",
      addresses: [{ kind: "work", locality: "Lyon" }, { postalCode: "12345" }],
    });
    expect(contact.addresses).toEqual(
      expect.arrayContaining([{ kind: "work", locality: "Lyon" }, { postalCode: "12345" }]),
    );
    expect(dataset.match(null, DataFactory.namedNode("https://example.org/geo")).size).toBe(0);
    applyContact(contact, { name: "Alice" });
    expect(contact.addresses).toEqual([]);
    expect(contactData(contact).addresses).toBeUndefined();
    expect(dataset.match(null, DataFactory.namedNode(`${VCARD}locality`)).size).toBe(0);
  });

  test("changing one address keeps the other's node; limits apply only to a changed list", async () => {
    const dataset = await parse(
      `${Shape}
      <#this> vcard:hasAddress [ a vcard:Work; vcard:locality "Lyon" ], _:hidden .
      _:hidden <https://example.org/note> "unreadable" .`,
      ALICE,
    );
    const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
    const data = contactData(contact);
    applyContact(contact, {
      ...data,
      addresses: [
        { kind: "home", street: "1 Way", locality: "Paris" },
        { kind: "work", locality: "Lille" },
      ],
    });
    expect(contact.addresses).toEqual([
      { kind: "home", street: "1 Way", locality: "Paris" },
      { kind: "work", locality: "Lille" },
    ]);
    expect(dataset.match(null, DataFactory.namedNode("https://example.org/geo")).size).toBe(1);
    expect(dataset.match(null, DataFactory.namedNode("https://example.org/note")).size).toBe(1);
    expect(dataset.match(null, null, DataFactory.literal("Lyon")).size).toBe(0);

    // Seventeen addresses written elsewhere stay editable while the list is unchanged.
    const many = Array.from({ length: 17 }, (_, i) => ({ postalCode: String(i) }));
    const crowded = new Contact(
      `${ALICE}#this`,
      buildPerson(ALICE, { name: "A", addresses: many }),
      DataFactory,
    );
    expect(() => applyContact(crowded, { ...contactData(crowded), note: "ok" })).not.toThrow();
    expect(() =>
      applyContact(crowded, { ...contactData(crowded), addresses: [...many, { locality: "x" }] }),
    ).toThrow("Too many addresses.");
    // Removing one of seventeen adds nothing, so it is allowed.
    applyContact(crowded, { ...contactData(crowded), addresses: many.slice(1) });
    expect(crowded.addresses).toHaveLength(16);
    // An over-long address already stored does not block adding a valid one beside it.
    const long = new Contact(
      `${ALICE}#this`,
      buildPerson(ALICE, { name: "A", addresses: [{ locality: "x".repeat(300) }] }),
      DataFactory,
    );
    applyContact(long, {
      ...contactData(long),
      addresses: [...(contactData(long).addresses ?? []), { locality: "Lyon" }],
    });
    expect(long.addresses).toHaveLength(2);
    const write = (addresses: ContactAddress[]) => () =>
      applyContact(new Contact(`${ALICE}#this`, new Store(), DataFactory), {
        name: "A",
        addresses,
      });
    expect(write([{ kind: "other" as "home", locality: "x" }])).toThrow("Invalid address type.");
    expect(write([{ locality: "x".repeat(257) }])).toThrow("Invalid address.");
    expect(write([{ locality: 1 as unknown as string }])).toThrow("Invalid address.");
    expect(write([{ kind: "work", street: "y".repeat(2048) }])).not.toThrow();
  });
});

// AUTHORED-BY Claude Opus 5.5
test("reads, replaces and clears a birthday and a photo through the typed model (sst-4b1z)", () => {
  const dataset = buildPerson(ALICE, {
    name: "Alice",
    birthday: "1990-04-21",
    photo: "https://a.example/p.jpg",
  });
  const contact = new Contact(`${ALICE}#this`, dataset, DataFactory);
  expect(contactData(contact)).toMatchObject({
    birthday: "1990-04-21",
    photo: "https://a.example/p.jpg",
  });
  applyContact(contact, { ...contactData(contact), birthday: "1991-05-22" });
  expect(contactData(contact)).toMatchObject({
    birthday: "1991-05-22",
    photo: "https://a.example/p.jpg",
  });
  const { birthday: _birthday, photo: _photo, ...rest } = contactData(contact);
  applyContact(contact, rest);
  expect(contactData(contact).birthday).toBeUndefined();
  expect(contactData(contact).photo).toBeUndefined();
});

// AUTHORED-BY Claude Opus 5.5
describe("an unrelated edit keeps a birthday and photo the model cannot show (review M1)", () => {
  const Xsd = "http://www.w3.org/2001/XMLSchema#";
  const read = async (body: string) => {
    const dataset = await parse(
      `${VCARD_PREFIX} @prefix xsd: <${Xsd}> .
       <#this> a vcard:Individual ; vcard:fn "Alice" ; ${body} .`,
      ALICE,
    );
    return { dataset, contact: new Contact(`${ALICE}#this`, dataset, DataFactory) };
  };
  const objects = (dataset: Awaited<ReturnType<typeof read>>["dataset"], local: string) =>
    [...dataset.match(null, DataFactory.namedNode(`${VCARD}${local}`))].map((quad) => quad.object);

  test("a partial date, a data: photo and a literal photo survive a phone edit", async () => {
    const { dataset, contact } = await read(
      `vcard:bday "--04-21" ; vcard:hasPhoto <data:image/png;base64,AA>, "https://a.example/x.png"`,
    );
    expect(contactData(contact).birthday).toBeUndefined();
    applyContact(contact, { ...contactData(contact), phones: ["tel:+15550100"] });
    expect(objects(dataset, "bday").map((term) => term.value)).toEqual(["--04-21"]);
    expect(objects(dataset, "hasPhoto")).toHaveLength(2);
    expect(objects(dataset, "hasTelephone")).toHaveLength(1);
  });

  test("a zoned date and a date-time are read as their day and kept as written", async () => {
    for (const bday of [
      `"1990-04-21Z"^^xsd:date`,
      `"1990-04-21+01:00"^^xsd:date`,
      `"1990-04-21-05:00"^^xsd:date`,
      `"1990-04-21T08:30:00Z"^^xsd:dateTime`,
    ]) {
      const { dataset, contact } = await read(`vcard:bday ${bday}`);
      expect(contactData(contact).birthday).toBe("1990-04-21");
      applyContact(contact, { ...contactData(contact), note: "edited" });
      const [kept] = objects(dataset, "bday");
      expect(
        `"${kept?.value}"^^xsd:${(kept as { datatype: { value: string } }).datatype.value.slice(Xsd.length)}`,
      ).toBe(bday);
    }
  });

  test("extra values stay on an unrelated edit and are replaced when the field is edited", async () => {
    const { dataset, contact } = await read(
      `vcard:bday "1990-04-21"^^xsd:date, "1991-01-01"^^xsd:date ;
       vcard:hasPhoto <https://a.example/1.png>, <https://a.example/2.png>`,
    );
    applyContact(contact, { ...contactData(contact), note: "edited" });
    expect(objects(dataset, "bday")).toHaveLength(2);
    expect(objects(dataset, "hasPhoto")).toHaveLength(2);
    applyContact(contact, {
      ...contactData(contact),
      birthday: "1992-02-02",
      photo: "https://a.example/3.png",
    });
    expect(objects(dataset, "bday").map((term) => term.value)).toEqual(["1992-02-02"]);
    expect(objects(dataset, "hasPhoto").map((term) => term.value)).toEqual([
      "https://a.example/3.png",
    ]);
  });
});

describe("values another app stored that Contacts would not accept", () => {
  const unusual = () => {
    const contact = new Contact(`${ALICE}#this`, new Store(), DataFactory);
    contact.mark();
    contact.name = "Alice";
    contact.setPhones(["tel:+12025550123;ext=5"]);
    contact.setEmails(["mailto:alice@intranet@old"]);
    contact.setWebId("http://alice.example/#me");
    return contact;
  };
  test("are kept as they are while other fields change", () => {
    const contact = unusual();
    const stored = contactData(contact);
    expect(() => validateContact(stored)).toThrow("Invalid email.");
    applyContact(contact, { ...stored, name: "Alicia" });
    expect(contactData(contact)).toEqual({ ...stored, name: "Alicia" });
  });
  test("are still refused when newly typed", () => {
    const contact = unusual();
    const stored = contactData(contact);
    expect(() => applyContact(contact, { ...stored, phones: ["tel:call me"] })).toThrow(
      "Invalid phone.",
    );
    expect(() => applyContact(contact, { ...stored, emails: ["mailto:b@c@d"] })).toThrow(
      "Invalid email.",
    );
    expect(() => validateContact({ ...stored, webId: "alice" }, stored)).toThrow(TypeError);
  });
});
