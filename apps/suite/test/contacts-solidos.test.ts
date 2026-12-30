// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { describe, expect, test } from "vitest";
import {
  BOOK_CLASS,
  ContactsModel,
  discoverContacts,
  registerAddressBook,
  TypeIndexDataset,
  TypeRegistration,
} from "../src/apps/contacts/lib/model";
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
