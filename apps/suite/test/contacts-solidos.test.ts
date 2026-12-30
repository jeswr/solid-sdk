// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { describe, expect, test } from "vitest";
import {
  BOOK_CLASS,
  Contact,
  ContactBook,
  ContactGroup,
  ContactsModel,
  discoverContacts,
  registerAddressBook,
  serializeGroupsIndex,
  serializePeopleIndex,
  TypeIndexDataset,
  TypeRegistration,
} from "../src/apps/contacts/lib/model";
import { membership, personLink } from "../src/apps/contacts/lib/model/intent";
import { parseTrash, trashDocument } from "../src/apps/contacts/lib/model/trash";
import { projectContact } from "../src/apps/contacts/state/data";
import { listBook } from "../src/apps/contacts/state/recovery";
import { fixture, INDEX, listContainers, MemoryPod, ROOT, setup } from "./contacts-support";

const SOLID = "http://www.w3.org/ns/solid/terms#";
const orchard = `${ROOT}Orchard/index.ttl`;
const webId = `${ROOT}profile/card#me`;

function links(store: Store, subject: string, property: string) {
  return SetFrom.subjectPredicate(
    new TermWrapper(subject, store, DataFactory),
    SOLID + property,
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
}

describe("SolidOS private address book discovery", () => {
  test("opens the registration SolidOS makes without adding a second link to the same book", async () => {
    const { model, pod } = await setup();
    pod.seed(INDEX, fixture("solidos-private-index"));
    pod.seed(orchard, fixture("book"));
    expect((await discoverContacts(model, INDEX)).books).toEqual([`${orchard}#this`]);
    await registerAddressBook(model, INDEX, undefined, `${orchard}#this`);
    const { data } = await model.transport.read(INDEX, (store) => [
      ...new TypeIndexDataset(store, DataFactory).registrations,
    ]);
    expect(data.filter((r) => r.classes.has(BOOK_CLASS))).toHaveLength(1);
    expect(
      data
        .map((r) => r.container)
        .filter(Boolean)
        .sort(),
    ).toEqual([`${ROOT}Orchard/Group/`, `${ROOT}Orchard/Person/`]);
    await registerAddressBook(model, INDEX, undefined, orchard);
    expect(pod.writes).toHaveLength(1);
  });

  test("finds several books in one registration and in a collection of book folders", async () => {
    const pod = new MemoryPod();
    listContainers(pod);
    const model = new ContactsModel(pod.fetch, ROOT);
    const index = new Store();
    const entry = new TypeRegistration(DataFactory.blankNode(), index, DataFactory);
    entry.classes.add(BOOK_CLASS);
    entry.container = `${ROOT}books/`;
    const docs = [
      orchard,
      `${ROOT}other/book.ttl`,
      `${ROOT}books/One/index.ttl`,
      `${ROOT}books/Two/book.ttl`,
    ];
    pod.seed(`${ROOT}books/about.ttl`, "");
    for (const doc of docs) pod.seed(doc, fixture("book"));
    for (const doc of docs.slice(0, 2))
      SetFrom.subjectPredicate(
        entry,
        `${SOLID}instance`,
        NamedNodeAs.string,
        NamedNodeFrom.string,
      ).add(doc);
    await pod.seedDataset(INDEX, index);
    expect((await discoverContacts(model, INDEX)).books.sort()).toEqual(
      docs.map((d) => `${d}#this`).sort(),
    );
    expect(pod.writes).toEqual([]);
  });

  test("opens a container holding the book itself without following person or group folders", async () => {
    const pod = new MemoryPod();
    listContainers(pod);
    const model = new ContactsModel(pod.fetch, ROOT);
    const index = new Store();
    links(index, INDEX, "forClass").add(BOOK_CLASS);
    links(index, INDEX, "instanceContainer").add(`${ROOT}Orchard/`);
    await pod.seedDataset(INDEX, index);
    pod.seed(orchard, fixture("book"));
    pod.seed(`${ROOT}Orchard/Person/one/index.ttl`, fixture("alice"));
    pod.seed(`${ROOT}Orchard/Group/Team.ttl`, "");
    expect((await discoverContacts(model, INDEX)).books).toEqual([`${orchard}#this`]);
    expect(pod.requests.map((r) => r.url)).toEqual([INDEX, orchard]);
  });

  test("never adds a book to a listed document, even when that document also claims to be private", async () => {
    const { model, pod } = await setup();
    const index = new Store();
    const types = new TypeRegistration(INDEX, index, DataFactory).types;
    types.add(`${SOLID}ListedDocument`);
    types.add(`${SOLID}UnlistedDocument`);
    await pod.seedDataset(INDEX, index);
    await expect(registerAddressBook(model, INDEX)).rejects.toThrow("private");
    expect(pod.writes).toEqual([]);
  });

  test.each([
    INDEX,
    `${ROOT}profile/card`,
    `${ROOT}settings/prefs.ttl`,
  ])("rejects a private pointer that would disclose a book to %s", async (url) => {
    const { model, pod } = await setup();
    const profile = new Store();
    links(profile, webId, "publicTypeIndex").add(`${INDEX}#public`);
    links(profile, webId, "privateTypeIndex").add(url);
    await pod.seedDataset(`${ROOT}profile/card`, profile);
    await expect(listBook(model, webId, orchard)).rejects.toThrow("private");
    expect(pod.writes).toEqual([]);
  });
});

const captured = (file: string) =>
  readFileSync(
    new URL(
      `../../../packages/solid-task-model/test/fixtures/contacts-pane-4.1.0/${file}.ttl`,
      import.meta.url,
    ),
    "utf8",
  );

describe("cards from contacts-pane 4.1.0", () => {
  test("shows the role and changes just the note, keeping all named and blank nodes", async () => {
    const { model, pod, book } = await setup();
    const doc = `${ROOT}contacts/Person/mira/index.ttl`;
    pod.seed(doc, captured("person"));
    const person = await model.loadContact(doc);
    expect(person.data.role).toBe("Director");
    expect(projectContact(person).jobTitle).toBe("Director");
    const note = "New note";
    await model.updateContact(book, person, { ...person.data, note });
    new Contact(`${doc}#this`, person.dataset, DataFactory).note = note;
    const updated = await model.loadContact(doc);
    expect(isomorphic([...updated.dataset], [...person.dataset])).toBe(true);
    await model.updateContact(book, updated, { ...updated.data, role: "Manager" });
    expect((await model.loadContact(doc)).data.role).toBe("Manager");
  });

  test("can read, edit and recover an organisation with a schema.org homepage", async () => {
    const { model, pod, book } = await setup();
    const doc = `${ROOT}contacts/Person/elm/index.ttl`;
    pod.seed(doc, captured("org"));
    const org = await model.loadContact(doc);
    expect(org.data).toMatchObject({
      isOrganization: true,
      name: "Elm Works",
      websites: ["https://elm.example.test/"],
    });
    await model.updateContact(book, org, { ...org.data, name: "Elm Studio" });
    new Contact(`${doc}#this`, org.dataset, DataFactory).name = "Elm Studio";
    const updated = await model.loadContact(doc);
    expect(isomorphic([...updated.dataset], [...org.dataset])).toBe(true);
    const url = `${ROOT}contacts/.trash/elm.ttl`;
    const trash = trashDocument(url, updated, { deletedAt: new Date(), labels: [] });
    expect(parseTrash(url, trash).contact).toEqual(updated.data);
  });

  test("writes WebIDs as SolidOS reads them on creation and edit", async () => {
    const { model, book } = await setup();
    const id = await model.createContact(book, { name: "Mira", webId });
    for (const value of [webId, `${ROOT}profile/other#me`]) {
      const current = await model.loadContact(id);
      if (current.data.webId !== value)
        await model.updateContact(book, current, { ...current.data, webId: value });
      const { dataset } = await model.loadContact(id);
      const { namedNode, literal } = DataFactory;
      const [type] = dataset.match(null, null, namedNode("http://www.w3.org/2006/vcard/ns#WebID"));
      expect(type).toBeDefined();
      expect(
        dataset.match(
          type?.subject,
          namedNode("http://www.w3.org/2006/vcard/ns#value"),
          literal(value),
        ).size,
      ).toBe(1);
    }
  });
});

const folder = `${ROOT}Orchard/`;
const person = `${folder}Person/5c777398-0e19-481a-92de-ee06751dedbc/index.ttl`;
const org = `${folder}Person/68bb6f9d-74b3-4c85-bef0-d8314e266010/index.ttl`;
const garden = `${folder}Group/Garden_team.ttl`;
const bob = "https://pod.example/bob/profile/card#me";
const people = `${folder}people.ttl`;
const groups = `${folder}groups.ttl`;
const mira = `${person}#this`;
const elm = `${org}#this`;

async function orchardPod() {
  const pod = new MemoryPod();
  const model = new ContactsModel(pod.fetch, ROOT);
  pod.seed(orchard, fixture("book"));
  pod.seed(INDEX, fixture("solidos-private-index"));
  pod.seed(person, captured("person"));
  pod.seed(org, captured("org"));
  pod.seed(garden, captured("group"));
  pod.seed(
    people,
    await serializePeopleIndex(`${orchard}#this`, [
      { person: mira, name: "Mira Dale" },
      { person: elm, name: "Elm Works" },
    ]),
  );
  pod.seed(
    groups,
    await serializeGroupsIndex(`${orchard}#this`, [
      { group: `${garden}#this`, name: "Garden team" },
    ]),
  );
  return { pod, model, book: await model.loadAddressBook(orchard) };
}

describe("contact and group links", () => {
  test("shows WebID members by card, and a group rename preserves every member statement", async () => {
    const { model, book } = await orchardPod();
    const group = await model.loadGroup(garden);
    expect(group.data.members).toEqual([elm, mira]);
    await model.updateGroup(book, group, { name: "Gardeners" });
    new ContactGroup(`${garden}#this`, group.dataset, DataFactory).name = "Gardeners";
    const renamed = await model.loadGroup(garden);
    expect(isomorphic([...renamed.dataset], [...group.dataset])).toBe(true);
    expect((await model.loadGroups(book)).data).toEqual([
      { id: `${garden}#this`, name: "Gardeners" },
    ]);
    await model.setGroupMembers(renamed, [mira]);
    const edited = await model.loadGroup(garden);
    expect(edited.data.members).toEqual([mira]);
    expect([...new ContactGroup(`${garden}#this`, edited.dataset, DataFactory).members]).toEqual([
      bob,
    ]);
    expect(new Contact(elm, edited.dataset, DataFactory).name).toBeUndefined();
  });

  test("writes the book link and member names SolidOS lists, without granting a WebID access", async () => {
    const { model, book } = await orchardPod();
    const id = await model.createGroup(book, { name: "Friends", members: [mira] });
    let group = await model.loadGroup(id);
    expect(
      new ContactBook(`${orchard}#this`, group.dataset, DataFactory).includesGroup.has(id),
    ).toBe(true);
    expect(new Contact(mira, group.dataset, DataFactory).name).toBe("Mira Dale");
    expect([...new ContactGroup(id, group.dataset, DataFactory).members]).toEqual([mira]);
    await model.setGroupMembers(group, [mira, elm]);
    group = await model.loadGroup(id);
    expect(new Contact(elm, group.dataset, DataFactory).name).toBe("Elm Works");
  });

  test("replays a WebID membership change without duplicating the grant or leaving stale aliases", async () => {
    const { model, pod } = await orchardPod();
    await membership(model, orchard, garden, mira, true);
    expect(pod.writes).toEqual([]);
    await membership(model, orchard, garden, mira, false);
    await membership(model, orchard, garden, mira, false);
    expect(pod.writes.map((r) => r.url)).toEqual([garden]);
    const group = await model.loadGroup(garden);
    expect(group.data.members).toEqual([elm]);
    expect(group.dataset.match(DataFactory.namedNode(bob)).size).toBe(0);
    expect(group.dataset.match(DataFactory.namedNode(mira)).size).toBe(0);
    await membership(model, orchard, garden, mira, true);
    const restored = await model.loadGroup(garden);
    expect(new Contact(mira, restored.dataset, DataFactory).name).toBe("Mira Dale");
    expect([...new ContactGroup(`${garden}#this`, restored.dataset, DataFactory).members]).toEqual([
      elm,
      mira,
    ]);
  });

  test("deletes only this book's index entries and membership, leaving other data alone", async () => {
    const { model, book, pod } = await orchardPod();
    const peopleIndex = await model.loadPeople(book);
    new Contact(mira, peopleIndex.dataset, DataFactory).note = "Keep this";
    await pod.seedDataset(people, peopleIndex.dataset);
    await model.deleteContact(book, await model.loadContact(person));
    const group = await model.loadGroup(garden);
    expect(group.data.members).toEqual([elm]);
    expect(group.dataset.match(DataFactory.namedNode(bob)).size).toBe(0);
    expect(new Contact(mira, (await model.loadPeople(book)).dataset, DataFactory).note).toBe(
      "Keep this",
    );
    const groupIndex = await model.loadGroups(book);
    const id = `${garden}#this`;
    new Contact(id, groupIndex.dataset, DataFactory).note = "Keep this too";
    await pod.seedDataset(groups, groupIndex.dataset);
    await model.deleteGroup(book, group);
    expect(new Contact(id, (await model.loadGroups(book)).dataset, DataFactory).note).toBe(
      "Keep this too",
    );
    expect((await model.loadGroups(book)).data).toEqual([]);
    expect((await model.loadContact(elm)).data.name).toBe("Elm Works");
  });

  test("preserves another book's link and name through an edit and a journalled removal", async () => {
    const { model, book, pod } = await orchardPod();
    const index = await model.loadPeople(book);
    const other = `${ROOT}Elsewhere/index.ttl#this`;
    const links = SetFrom.subjectPredicate(
      new Contact(mira, index.dataset, DataFactory),
      "http://www.w3.org/2006/vcard/ns#inAddressBook",
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
    links.add(other);
    await pod.seedDataset(people, index.dataset);
    const card = await model.loadContact(person);
    await model.updateContact(book, card, { ...card.data, note: "Edited" });
    await personLink(model, orchard, card, false);
    const after = await model.loadPeople(book);
    expect(after.data).toEqual([{ id: elm, name: "Elm Works" }]);
    const entry = new Contact(mira, after.dataset, DataFactory);
    expect(entry.inAddressBook).toBe(other);
    expect(entry.name).toBe("Mira Dale");
  });
});

test("removing a group from one shared index leaves the other book's group available", async () => {
  const { model, pod, book } = await orchardPod();
  const shared = await model.loadGroups(book);
  const other = `${ROOT}Elsewhere/index.ttl#this`;
  const id = `${garden}#this`;
  new ContactBook(other, shared.dataset, DataFactory).includesGroup.add(id);
  await pod.seedDataset(groups, shared.dataset);
  await model.deleteGroup(book, await model.loadGroup(garden));
  const after = await model.loadGroups(book);
  expect(after.data).toEqual([]);
  expect(new ContactBook(other, after.dataset, DataFactory).includesGroup.has(id)).toBe(true);
  expect(new ContactGroup(id, after.dataset, DataFactory).name).toBe("Garden team");
  const remaining = await model.loadGroup(id);
  expect(remaining.data.members).toEqual([elm, mira]);
  expect(remaining.data.inAddressBook).not.toBe(`${orchard}#this`);
});
