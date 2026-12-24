// AUTHORED-BY Claude Opus 5.6
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import type { ContactData } from "../src/apps/contacts/lib/model";
import {
  searchableContact,
  searchItems,
  withLabels,
} from "../src/apps/contacts/state/search-fields";
import { createLocalSearchSource } from "../src/shell/search/local-source";

const book = "https://pod.example/contacts/book.ttl";
const url = "https://pod.example/contacts/people/a.ttl";
const { namedNode, literal, quad } = DataFactory;
const nickname = namedNode("http://www.w3.org/2006/vcard/ns#nickname");
const person = (data: ContactData, dataset = new Store()) => ({ url, etag: null, dataset, data });
const group = (name: string, ...members: string[]) => ({
  url: `https://pod.example/contacts/groups/${name}.ttl`,
  etag: null,
  dataset: new Store(),
  data: { name, members },
});

describe("what search reads of a contact", () => {
  it("adds the nickname, addresses, birthday in words and the note on one line", () => {
    const dataset = new Store([quad(namedNode(`${url}#this`), nickname, literal("Bobby"))]);
    const contact = searchableContact(
      person(
        {
          name: "Robert Ash",
          note: "First\nsecond",
          birthday: "1990-04-21",
          addresses: [{ street: "12 High Street", locality: "Leeds" }, {}],
        },
        dataset,
      ),
    );
    expect(contact).toMatchObject({ nickname: "Bobby", note: "First second" });
    expect(contact.addresses).toHaveLength(1);
    expect(contact.addresses?.[0]).toContain("Leeds");
    expect(contact.birthday).toContain("April");
  });

  it("leaves out what the contact doesn't have", () => {
    expect(searchableContact(person({ name: "Ann" }))).toEqual({
      id: `${url}#this`,
      displayName: "Ann",
    });
  });

  it("names each contact's labels, and keeps one without any as it was", () => {
    const contacts = [{ id: "a" }, { id: "b" }];
    const labelled = withLabels(contacts, [
      group("Family", "a", "a"),
      group("Work", "a"),
      group(" ", "b"),
    ]);
    expect(labelled[0]).toEqual({ id: "a", labels: ["Family", "Work"] });
    expect(labelled[1]).toBe(contacts[1]);
  });
});

describe("the header's matches while someone types", () => {
  const items = searchItems(
    [
      {
        id: `${url}#this`,
        displayName: "Robert Ash",
        phones: ["+44 7700 900123", "12345"],
        labels: ["Book club"],
        note: "Met on the ferry",
      },
      { id: `${book}#this`, emails: ["mira@example.org"], organization: "Acme" },
      { id: "https://pod.example/contacts/people/b.ttl#this" },
    ],
    book,
    "https://pod.example/me",
  );
  const find = async (query: string) =>
    (
      await createLocalSearchSource(items).search(query, { signal: new AbortController().signal })
    ).results.map(({ title }) => title);

  it("finds a person from the first letters, a number as dialled at home, a label or a note", async () => {
    for (const query of ["ro", "07700", "07700900", "4477009", "book", "ferry"])
      expect(await find(query), query).toEqual(["Robert Ash"]);
    expect(await find("acm")).toEqual(["mira@example.org"]);
  });

  it("opens the contact's card, and shows one detail under the name", () => {
    expect(items[0]?.href).toMatch(/^\/contacts\/c\/[\w-]+$/);
    expect(items.map((item) => item.detail)).toEqual(["+44 7700 900123", "Acme", undefined]);
    expect(items[2]?.title).toBe("Unnamed contact");
  });
});
