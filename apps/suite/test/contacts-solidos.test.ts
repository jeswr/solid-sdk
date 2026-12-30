// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { describe, expect, test } from "vitest";
import {
  BOOK_CLASS,
  Contact,
  ContactsModel,
  discoverContacts,
  registerAddressBook,
  TypeIndexDataset,
  TypeRegistration,
} from "../src/apps/contacts/lib/model";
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
