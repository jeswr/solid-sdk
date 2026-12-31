// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { describe, expect, test, vi } from "vitest";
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
import { ContactsController } from "../src/apps/contacts/state/controller";
import { projectContact } from "../src/apps/contacts/state/data";
import { ContactsOutbox } from "../src/apps/contacts/state/outbox";
import { listBook } from "../src/apps/contacts/state/recovery";
import {
  fixture,
  INDEX,
  listContainers,
  MemoryIntentStorage,
  MemoryPod,
  ROOT,
  setup,
} from "./contacts-support";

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
  pod.seed(`${ROOT}profile/card`, "");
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

async function orchardController(pod: MemoryPod) {
  const storage = new MemoryIntentStorage();
  const controller = new ContactsController(pod.fetch, ROOT, webId, vi.fn(), () => storage);
  await controller.refresh();
  expect(controller.getSnapshot().status).toBe("ready");
  return controller;
}

describe("SolidOS copies of contact names", () => {
  test("renaming a card in the Suite changes only its name in every group and index", async () => {
    const { model, pod, book } = await orchardPod();
    const id = await model.createGroup(book, { name: "Friends", members: [mira] });
    const before = (await model.loadGroup(garden)).dataset;
    const controller = await orchardController(pod);
    await controller.update(mira, { name: "Mira Oak" });
    new Contact(mira, before, DataFactory).name = "Mira Oak";
    expect(isomorphic([...before], [...(await model.loadGroup(garden)).dataset])).toBe(true);
    expect(new Contact(mira, (await model.loadGroup(id)).dataset, DataFactory).name).toBe(
      "Mira Oak",
    );
    expect((await model.loadPeople(book)).data).toContainEqual({ id: mira, name: "Mira Oak" });
    expect((await model.loadContact(mira)).data.name).toBe("Mira Oak");
    const writes = pod.writes.length;
    await controller.update(mira, { note: "Keep the names" });
    expect(pod.writes.slice(writes).some(({ url }) => url === garden)).toBe(false);
  });

  test("repairs both lists after a standalone SolidOS edit and can edit the group again", async () => {
    const { pod, model, book } = await orchardPod();
    const card = await model.loadContact(org);
    new Contact(elm, card.dataset, DataFactory).name = "Elm Studio";
    await pod.seedDataset(org, card.dataset);
    const controller = await orchardController(pod);
    await vi.waitFor(() => expect(pod.files.get(garden)?.body).toContain("Elm Studio"));
    expect((await model.loadPeople(book)).data).toContainEqual({ id: elm, name: "Elm Studio" });
    await controller.renameLabel(`${garden}#this`, "Gardeners");
    expect((await model.loadGroup(garden)).data.name).toBe("Gardeners");
    const count = pod.writes.length;
    await controller.refresh();
    expect(pod.writes).toHaveLength(count);
  });

  test("repairs a stale group independently of people.ttl and leaves read-only data intact", async () => {
    const { pod, model } = await orchardPod();
    const group = await model.loadGroup(garden);
    new Contact(elm, group.dataset, DataFactory).name = "Old name";
    await pod.seedDataset(garden, group.dataset);
    const stale = pod.files.get(garden)?.body;
    pod.fail = (_url, method) =>
      method === "PUT" ? new Response(null, { status: 403 }) : undefined;
    await orchardController(pod);
    await vi.waitFor(() => expect(pod.writes.map((r) => r.url)).toEqual([garden]));
    expect(pod.files.get(garden)?.body).toBe(stale);
    pod.fail = undefined;
    await orchardController(pod);
    await vi.waitFor(() => expect(pod.files.get(garden)?.body).toContain("Elm Works"));
    expect(pod.writes.map((r) => r.url)).toEqual([garden, garden]);
  });

  test("a stale group write cannot be mistaken for a successful index repair", async () => {
    const { model, book, pod } = await orchardPod();
    const card = await model.loadContact(person);
    const before = pod.files.get(garden)?.body;
    pod.fail = (url, method) =>
      method === "PUT" && url === garden ? new Response(null, { status: 412 }) : undefined;
    await expect(
      model.updateContact(book, card, { ...card.data, name: "Mira Oak" }),
    ).rejects.toMatchObject({
      cause: { status: 412, url: garden },
    });
    expect(pod.files.get(garden)?.body).toBe(before);
  });
});

test("a group repair on CSS 7 without a PUT ETag reloads the revision before the next change", async () => {
  const { pod, model } = await orchardPod();
  const group = await model.loadGroup(garden);
  new Contact(elm, group.dataset, DataFactory).name = "Old name";
  await pod.seedDataset(garden, group.dataset);
  const fetch = pod.fetch;
  pod.fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (init?.method === "PUT") response.headers.delete("ETag");
    return response;
  };
  const controller = await orchardController(pod);
  await vi.waitFor(() => expect(pod.files.get(garden)?.body).toContain("Elm Works"));
  await controller.update(mira, { name: "Mira Oak" });
  expect(new Contact(mira, (await model.loadGroup(garden)).dataset, DataFactory).name).toBe(
    "Mira Oak",
  );
});

async function solidOSDevice(pod: MemoryPod, storage = new MemoryIntentStorage()) {
  listContainers(pod);
  const controller = new ContactsController(
    pod.fetch,
    ROOT,
    webId,
    vi.fn(),
    () => storage,
    undefined,
    null,
    new ContactsOutbox(storage, "test queue"),
    undefined,
    "index.ttl",
  );
  await controller.refresh();
  return controller;
}

describe("making and extending a SolidOS address book", () => {
  test("makes the book, its two lists, separate person folders and named group files", async () => {
    const pod = new MemoryPod();
    pod.seed(`${ROOT}profile/card`, "");
    const controller = await solidOSDevice(pod);
    const url = `${ROOT}contacts/index.ttl`;
    expect(controller.addressBookUrl).toBe(url);
    expect(pod.writes).toHaveLength(0);
    const id = await controller.create({ name: "Willow" });
    const group = await controller.createLabel("The / Oak team");
    expect(group).toBe(`${ROOT}contacts/Group/The_Oak_team.ttl#this`);
    expect(id.slice(ROOT.length)).toMatch(/^contacts\/Person\/[\da-f-]{36}\/index\.ttl#this$/);
    const model = new ContactsModel(pod.fetch, ROOT, { bookName: "index.ttl" });
    const book = await model.loadAddressBook();
    expect(book.data).toMatchObject({
      nameEmailIndex: `${ROOT}contacts/people.ttl`,
      groupIndex: `${ROOT}contacts/groups.ttl`,
      owner: webId,
    });
    expect((await model.loadPeople(book)).data).toEqual([{ id, name: "Willow" }]);
    expect((await model.loadGroups(book)).data).toContainEqual({
      id: group,
      name: "The / Oak team",
    });
    await vi.waitFor(() => expect(pod.files.get(INDEX)?.body).toContain(`${url}#this`));
    expect((await model.loadContact(id)).data.inAddressBook).toBe(`${url}#this`);
  });

  test("keeps using a book made before private registration was available", async () => {
    const { pod, book } = await setup();
    pod.seed(
      `${ROOT}contacts/people.ttl`,
      await serializePeopleIndex(`${book.url}#this`, [
        { person: `${ROOT}contacts/people/alice.ttl#this`, name: "Alice" },
      ]),
    );
    pod.seed(`${ROOT}profile/card`, "");
    const controller = await solidOSDevice(pod);
    expect(controller.addressBookUrl).toBe(book.url);
    expect(controller.getSnapshot().data.people).toHaveLength(1);
    expect(pod.files.has(`${ROOT}contacts/index.ttl`)).toBe(false);
  });

  test("uses the path style of a registered book, even with the earlier default", async () => {
    const { model, book } = await orchardPod();
    const created = await model.createContact(book, { name: "Willow" });
    expect(created).toMatch(/\/Orchard\/Person\/[\da-f-]{36}\/index\.ttl#this$/);
    const group = await model.createGroup(book, { name: "Garden team 2" });
    expect(group).toBe(`${folder}Group/Garden_team_2.ttl#this`);
  });

  test("only queues cards in their own UUID folder or at the old flat path", async () => {
    const { pod } = await orchardPod();
    const controller = await solidOSDevice(pod);
    controller.setOnline(false);
    const invalid = `${folder}Person/${crypto.randomUUID()}/notes.ttl`;
    await expect(controller.create({ name: "Wrong" }, invalid)).rejects.toThrow("Invalid");
    const id = await controller.create({ name: "Willow" });
    expect(id).toMatch(/\/Orchard\/Person\/[\da-f-]{36}\/index\.ttl#this$/);
    expect(controller.getSnapshot().queued).toBe(1);
    controller.setOnline(true);
    await vi.waitFor(() => expect(pod.files.has(id.slice(0, -5))).toBe(true));
    await vi.waitFor(() => expect(controller.getSnapshot().queued).toBeUndefined());
  });
});

describe("choosing one of several registered books", () => {
  async function twoBooks() {
    const { pod, model } = await orchardPod();
    await model.createAddressBook({ title: "Music" });
    await registerAddressBook(model, INDEX);
    const id = await model.createContact(await model.loadAddressBook(), { name: "Holly" });
    const controller = await solidOSDevice(pod);
    return { pod, model, id, controller };
  }

  test("reads and edits the chosen book, including after a refresh", async () => {
    const { pod, controller, id, model } = await twoBooks();
    expect(controller.getSnapshot().data.books).toEqual([
      { url: orchard, title: "Personal contacts" },
      { url: model.bookUrl, title: "Music" },
    ]);
    const other = new Map([...pod.files].filter(([url]) => url.startsWith(folder)));
    await controller.selectBook(model.bookUrl);
    expect(controller.addressBookUrl).toBe(model.bookUrl);
    await controller.update(id, { name: "Holly Tree" });
    await controller.refresh();
    expect(controller.getSnapshot().data.people.map((p) => p.data.name)).toEqual(["Holly Tree"]);
    expect((await model.loadContact(id)).data.name).toBe("Holly Tree");
    expect(new Map([...pod.files].filter(([url]) => url.startsWith(folder)))).toEqual(other);
    await controller.selectBook(orchard);
    expect(controller.getSnapshot().data.people).toHaveLength(2);
  });

  test("does not open unregistered addresses or switch under an offline draft", async () => {
    const { controller, pod, model } = await twoBooks();
    const count = pod.requests.length;
    await controller.selectBook("https://elsewhere.example/unknown/index.ttl");
    expect(pod.requests).toHaveLength(count);
    controller.setOnline(false);
    await controller.create({ name: "Elm" });
    await controller.selectBook(model.bookUrl);
    expect(controller.addressBookUrl).toBe(orchard);
    expect(controller.getSnapshot().queued).toBe(1);
  });

  test("keeps the first book as the write destination when the next one cannot open", async () => {
    const { controller, model, pod } = await twoBooks();
    pod.fail = (url, method) =>
      url === `${ROOT}contacts/groups.ttl` && method === "GET"
        ? new Response(null, { status: 403 })
        : undefined;
    await controller.selectBook(model.bookUrl);
    expect(controller.getSnapshot().refreshError).toBeDefined();
    expect(controller.addressBookUrl).toBe(orchard);
    expect(await controller.create({ name: "Willow" })).toMatch(/\/Orchard\/Person\//);
  });

  test("opens the queued draft's book again even when it has no title", async () => {
    const { model, pod } = await twoBooks();
    const book = await model.loadAddressBook();
    new ContactBook(`${book.url}#this`, book.dataset, DataFactory).title = undefined;
    await pod.seedDataset(book.url, book.dataset);
    const storage = new MemoryIntentStorage();
    const controller = await solidOSDevice(pod, storage);
    expect(controller.getSnapshot().data.books).toContainEqual({
      url: book.url,
      title: "/alice/contacts/",
    });
    await controller.selectBook(book.url);
    controller.setOnline(false);
    const id = await controller.create({ name: "Hannah" });
    const again = await solidOSDevice(pod, storage);
    expect(again.addressBookUrl).toBe(book.url);
    await vi.waitFor(() => expect(again.getSnapshot().queued).toBeUndefined());
    expect((await model.loadContact(id)).data.name).toBe("Hannah");
  });
});

describe("the people list in contacts-pane 4.1.0", () => {
  const directory = `${folder}Group/Suite-contacts.ttl`;
  const directoryId = `${directory}#this`;
  test("lists a new contact in its own group without adding its WebID or touching existing groups", async () => {
    const { pod, model, book } = await orchardPod();
    const original = pod.files.get(garden);
    const id = await model.createContact(book, { name: "River", webId: bob });
    expect((await model.loadGroups(book)).data).toContainEqual({
      id: directoryId,
      name: "Suite contacts",
    });
    const first = await model.loadGroup(directory);
    const group = new ContactGroup(directoryId, first.dataset, DataFactory);
    expect([...group.members]).toEqual([id]);
    expect(new Contact(id, first.dataset, DataFactory).name).toBe("River");
    expect(
      new ContactBook(`${orchard}#this`, first.dataset, DataFactory).includesGroup.has(directoryId),
    ).toBe(true);
    expect(pod.files.get(garden)).toEqual(original);
    await model.updateGroup(book, first, { name: "Pod cards" });
    const second = await model.createContact(book, { name: "Ginger" });
    const updated = await model.loadGroup(directory);
    expect(updated.data).toMatchObject({ name: "Pod cards", members: [id, second] });
    await model.deleteContact(book, await model.loadContact(id));
    expect((await model.loadGroup(directory)).data.members).toEqual([second]);
  });

  test("lists a saved contact and an imported batch, once each, even after a service failure", async () => {
    const { pod, model, book } = await orchardPod();
    const controller = await orchardController(pod);
    const id = await controller.create({ name: "River" });
    let interrupted = false;
    pod.fail = (url, method) => {
      if (!interrupted && url === directory && method === "PUT") {
        interrupted = true;
        return new Response(null, { status: 503 });
      }
    };
    await controller.createMany([{ name: "Jo" }, { name: "Mario" }], { onProgress: vi.fn() });
    expect(interrupted).toBe(true);
    await controller.refresh();
    const listed = await model.loadGroup(directory);
    const members = [...new ContactGroup(directoryId, listed.dataset, DataFactory).members].sort();
    const names = (await model.loadPeople(book)).data.filter(({ id }) => id !== elm && id !== mira);
    // RDF statements have no order. Compare both sets of links and every copied name.
    expect(members).toEqual(names.map(({ id }) => id).sort());
    for (const { id, name } of names)
      expect(new Contact(id, listed.dataset, DataFactory).name).toBe(name);
    expect(members).toHaveLength(3);
    expect(members).toContain(id);
    const n = pod.writes.length;
    await controller.refresh();
    expect(pod.writes).toHaveLength(n);
  });

  test("does not take over a group which happens to use the same address", async () => {
    const { model, book, pod } = await orchardPod();
    await model.createGroup(book, { name: "Other", members: [mira] }, directory);
    const original = new Map(pod.files);
    await expect(model.createContact(book, { name: "River" })).rejects.toThrow("group");
    expect(pod.files).toEqual(original);
  });

  test("can complete a missing group index entry after a write conflict", async () => {
    const { pod, model, book } = await orchardPod();
    const controller = await orchardController(pod);
    let conflicts = 0;
    pod.fail = (url, method) => {
      if (url === groups && method === "PUT" && conflicts++ === 0)
        return new Response(null, { status: 412 });
    };
    const id = await controller.create({ name: "Ash" });
    expect(conflicts).toBe(2);
    expect((await model.loadGroup(directory)).data.members).toEqual([id]);
    expect((await model.loadGroups(book)).data.filter(({ id }) => id === directoryId)).toHaveLength(
      1,
    );
    expect(pod.writes.filter(({ url }) => url === directory)).toHaveLength(1);
  });
});
