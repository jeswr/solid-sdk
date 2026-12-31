// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { DataFactory } from "n3";
import { describe, expect, test, vi } from "vitest";
import {
  BOOK_CLASS,
  CONTACT_CLASS,
  Contact,
  discoverContacts,
  GROUP_CLASS,
  importVcards,
  parseVcards,
  registerAddressBook,
  TypeIndexDataset,
  TypeRegistration,
} from "../src/apps/contacts/lib/model";
import { ALICE, BOOK, fixture, INDEX, PM, ROOT, setup } from "./contacts-support";

const prefixes =
  "@prefix solid: <http://www.w3.org/ns/solid/terms#> . @prefix vcard: <http://www.w3.org/2006/vcard/ns#> .";
const vcf = `BEGIN:VCARD\nVERSION:3.0\nFN:Vera Card\nEMAIL:vera@example.org\nTEL:+44123\nORG:Example;Team\nNOTE:Note\nEND:VCARD`;

describe("Type Index and vCard model adapters", () => {
  test("registers books, people and groups while preserving unrelated registrations and metadata", async () => {
    const { model, pod } = await setup();
    pod.seed(
      INDEX,
      `${prefixes} <#other> a solid:TypeRegistration; solid:forClass <https://schema.org/Event>; solid:instance <../calendar/event.ttl> . <> a solid:TypeIndex, solid:UnlistedDocument .`,
    );
    await registerAddressBook(model, INDEX);
    const result = await model.transport.read(
      INDEX,
      (dataset) => new TypeIndexDataset(dataset, DataFactory),
    );
    const registrations = [...result.data.registrations];
    expect(registrations).toHaveLength(4);
    expect(
      registrations.find((registration) => registration.classes.has(BOOK_CLASS))?.instance,
    ).toBe(`${BOOK}#this`);
    expect(
      registrations.find((registration) => registration.classes.has(CONTACT_CLASS))?.container,
    ).toBe(`${ROOT}contacts/people/`);
    expect(
      registrations.find((registration) => registration.classes.has(GROUP_CLASS))?.container,
    ).toBe(`${ROOT}contacts/groups/`);
    const entry = new TypeRegistration(`${INDEX}#other`, result.dataset, DataFactory);
    expect(entry.instance).toBe(`${ROOT}calendar/event.ttl`);
    expect(pod.files.get(INDEX)?.body).toContain("UnlistedDocument");
    expect(pod.writes[0]?.headers.get("If-Match")).toBe('"1"');
    await registerAddressBook(model, INDEX);
    expect(pod.writes).toHaveLength(1);
  });

  test("does not bootstrap or overwrite an absent or unreadable caller-selected index", async () => {
    const { model, pod } = await setup();
    await expect(registerAddressBook(model, INDEX)).rejects.toBeInstanceOf(RdfFetchError);
    pod.fail = () => new Response(null, { status: 403 });
    await expect(registerAddressBook(model, INDEX)).rejects.toMatchObject({ status: 403 });
    expect(pod.writes).toHaveLength(0);
  });

  test("discovers books and flat PM contacts from instances and containers, deduplicating requests", async () => {
    const { model, pod } = await setup();
    const container = `${ROOT}contacts/`;
    pod.seed(
      INDEX,
      `${prefixes}
      <#book> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this> .
      <#pm> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}#it> .
      <#container> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instanceContainer <${container}> .
      <#duplicate> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}> .
      <#other> a solid:TypeRegistration; solid:forClass <https://schema.org/Event>; solid:instance <https://evil.example/no> .
      <#empty> a solid:TypeRegistration; solid:forClass vcard:Individual .`,
    );
    pod.seed(
      container,
      `@prefix ldp: <http://www.w3.org/ns/ldp#> . <> a ldp:BasicContainer; ldp:contains <${PM}>, <${ALICE}>, <${ROOT}contacts/sub/>, <${ROOT}contacts/missing.ttl> .`,
    );
    const result = await discoverContacts(model, INDEX);
    expect(result.books).toEqual([`${BOOK}#this`]);
    expect(result.flat).toHaveLength(1);
    expect(result.flat[0]?.data.name).toBe("Pat Morgan");
    expect(result.incomplete).toBe(false);
    expect(pod.requests.filter((request) => request.url === PM)).toHaveLength(1);
    expect(pod.requests.some((request) => request.url.includes("/sub/"))).toBe(false);
  });

  test("reads long registration lists a group at a time, each document once and in order", async () => {
    const { model, pod } = await setup();
    const documents = Array.from({ length: 13 }, (_, index) => `${ROOT}contacts/flat-${index}.ttl`);
    documents.forEach((url, index) => {
      pod.seed(url, `${prefixes} <${url}#it> a vcard:Individual; vcard:fn "Person ${index}" .`);
    });
    const registered = [documents[0], ...documents]
      .map(
        (url, index) =>
          `<#r${index}> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${url}> .`,
      )
      .join("\n");
    pod.seed(INDEX, `${prefixes}\n${registered}`);
    const before = pod.requests.length;
    const result = await discoverContacts(model, INDEX);
    expect(result.flat.map(({ data }) => data.name)).toEqual(
      documents.map((_, index) => `Person ${index}`),
    );
    expect(pod.requests.slice(before).map((request) => request.url)).toEqual([INDEX, ...documents]);
  });

  test("reads past a repeated registration and announces only the first book", async () => {
    const { model, pod } = await setup();
    const books = ["first", "second"].map((name) => `${ROOT}contacts/${name}.ttl`);
    for (const url of books)
      pod.seed(url, `${prefixes} <${url}#this> a vcard:AddressBook; vcard:fn "Book" .`);
    const registered = [books[0], books[0], books[1]]
      .map(
        (url, index) =>
          `<#r${index}> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${url}> .`,
      )
      .join("\n");
    pod.seed(INDEX, `${prefixes}\n${registered}`);
    const announced: string[] = [];
    const result = await discoverContacts(model, INDEX, 2, undefined, ({ url }) => {
      announced.push(url);
      return undefined;
    });
    expect(result.books).toEqual(books.map((url) => `${url}#this`));
    expect(announced).toEqual([books[0]]);
  });

  test("leaves the people a book lists to that book, so a large one hides nobody elsewhere", async () => {
    const { model, pod } = await setup();
    const folder = `${ROOT}contacts/people/`;
    const listed = Array.from({ length: 5 }, (_, index) => `${folder}${index}.ttl`);
    const stray = `${folder}stray.ttl`;
    pod.seed(
      INDEX,
      `${prefixes} <#a> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}> . <#b> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instanceContainer <${folder}> . <#c> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}> .`,
    );
    pod.seed(
      folder,
      `<${folder}> <http://www.w3.org/ns/ldp#contains> ${[...listed, stray].map((url) => `<${url}>`).join(", ")} .`,
    );
    pod.seed(stray, `${prefixes} <#it> a vcard:Individual; vcard:fn "Stray" .`);
    const before = pod.requests.length;
    const result = await discoverContacts(model, INDEX, 4, undefined, async () =>
      listed.map((url) => `${url}#this`),
    );
    expect(result.incomplete).toBe(false);
    expect(result.flat.map(({ data }) => data.name).sort()).toEqual(["Pat Morgan", "Stray"]);
    const read = pod.requests.slice(before).map(({ url }) => url);
    for (const url of listed) expect(read).not.toContain(url);
  });

  test("finds a registered address book before contacts elsewhere use up the limit", async () => {
    const { model, pod } = await setup();
    pod.seed(
      INDEX,
      `${prefixes} <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}> . <#b> a solid:TypeRegistration; solid:forClass vcard:AddressBook; solid:instance <${BOOK}> .`,
    );
    const result = await discoverContacts(model, INDEX, 1);
    expect(result).toEqual({ books: [`${BOOK}#this`], flat: [], incomplete: true });
  });

  test("caps discovery reads and reports incomplete results", async () => {
    const { model, pod } = await setup();
    pod.seed(
      INDEX,
      `${prefixes} <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}> . <#b> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${BOOK}> .`,
    );
    const result = await discoverContacts(model, INDEX, 1);
    expect(result.incomplete).toBe(true);
    expect(result.flat).toHaveLength(1);
    expect(result.books).toEqual([]);
    for (const limit of [0, -1, 1.5, Number.NaN])
      await expect(discoverContacts(model, INDEX, limit)).rejects.toThrow(TypeError);
  });

  test("tolerates missing container registrations but propagates forbidden or network reads", async () => {
    const { model, pod } = await setup();
    pod.seed(
      INDEX,
      `${prefixes} <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instanceContainer <${ROOT}missing/> .`,
    );
    expect((await discoverContacts(model, INDEX)).flat).toEqual([]);
    pod.fail = (url) =>
      url === `${ROOT}missing/` ? new Response(null, { status: 403 }) : undefined;
    await expect(discoverContacts(model, INDEX)).rejects.toMatchObject({ status: 403 });
    pod.fail = (url) => {
      if (url === `${ROOT}missing/`) throw new Error("offline");
      return undefined;
    };
    await expect(discoverContacts(model, INDEX)).rejects.toThrow();
  });

  test("rejects foreign registrations, container children and index links before credentialed requests", async () => {
    const { model, pod, book } = await setup();
    const foreign = "https://evil.example/steal";
    pod.seed(
      INDEX,
      `${prefixes} <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${foreign}> .`,
    );
    await expect(discoverContacts(model, INDEX)).rejects.toThrow("escapes pod origin");
    await expect(
      model.loadPeople({ ...book, data: { title: "Poisoned", nameEmailIndex: foreign } }),
    ).rejects.toThrow();
    pod.seed(
      INDEX,
      `${prefixes} <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instanceContainer <${ROOT}contacts/> .`,
    );
    pod.seed(
      `${ROOT}contacts/`,
      `@prefix ldp: <http://www.w3.org/ns/ldp#> . <> a ldp:BasicContainer; ldp:contains <${foreign}> .`,
    );
    await expect(discoverContacts(model, INDEX)).rejects.toThrow();
    expect(pod.requests.every((request) => request.url.startsWith(ROOT))).toBe(true);
  });

  test("previews and imports vCard through the existing bridge mapping, including multiple cards", async () => {
    const { model, book } = await setup();
    const parsed = parseVcards(vcf);
    expect(parsed).toEqual([
      {
        name: "Vera Card",
        emails: ["mailto:vera@example.org"],
        phones: ["tel:+44123"],
        note: "Note\nOrganization: Team",
        organization: "Example",
      },
    ]);
    const ids = await importVcards(
      model,
      book,
      `${vcf}\n${vcf.replaceAll("Vera Card", "Second Card")}`,
    );
    expect(ids).toHaveLength(2);
    expect((await model.loadContact(ids[0] ?? "")).data).toMatchObject(parsed[0] ?? {});
    expect((await model.loadPeople(book)).data.slice(-2).map((entry) => entry.name)).toEqual([
      "Vera Card",
      "Second Card",
    ]);
    expect(await importVcards(model, book, "")).toEqual([]);
    await expect(
      importVcards(model, book, `${vcf}\nBEGIN:VCARD\nVERSION:3.0\nEND:VCARD`),
    ).rejects.toThrow("name");
  });

  test("a failed vCard import does not replace existing resources", async () => {
    const { model, pod, book } = await setup();
    pod.fail = (_url, method) =>
      method === "PUT" ? new Response(null, { status: 403 }) : undefined;
    await expect(importVcards(model, book, vcf)).rejects.toMatchObject({ status: 403 });
    expect(pod.files.get(ALICE)?.body).toBe(fixture("alice"));
  });
});

test("interrupted multi-card imports expose completed ids without silently duplicating them", async () => {
  const { model, pod, book } = await setup();
  let creates = 0;
  pod.fail = (_url, method) => {
    if (method === "PUT" && ++creates === 3) return new Response(null, { status: 403 });
    return undefined;
  };
  try {
    await importVcards(model, book, `${vcf}\n${vcf}`);
    expect.fail("Expected the second card to fail");
  } catch (error) {
    expect(error).toMatchObject({
      name: "VcardImportError",
      imported: [expect.stringContaining("#this")],
      cause: { status: 403 },
    });
    expect(
      (await model.loadPeople(book)).data.filter((entry) => entry.name === "Vera Card"),
    ).toHaveLength(1);
  }
});

test("discovery caps results within a single document and supports cancellation before credentialed I/O", async () => {
  const { model, pod } = await setup();
  pod.seed(
    INDEX,
    `${prefixes} <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}> .`,
  );
  pod.seed(
    PM,
    `${fixture("pm")} <#second> a vcard:Individual; vcard:fn "Other" . <#book> a vcard:AddressBook . <#another-book> a vcard:AddressBook .`,
  );
  const result = await discoverContacts(model, INDEX, 1);
  expect(result.books.length + result.flat.length).toBe(1);
  expect(result.incomplete).toBe(true);
  pod.seed(PM, `${fixture("pm")} <#second> a vcard:Individual; vcard:fn "Other" .`);
  const onlyPeople = await discoverContacts(model, INDEX, 1);
  expect(onlyPeople.flat).toHaveLength(1);
  expect(onlyPeople.incomplete).toBe(true);
  const before = pod.requests.length;
  await expect(
    discoverContacts(model, INDEX, 200, AbortSignal.abort(new Error("cancelled"))),
  ).rejects.toThrow("cancelled");
  expect(pod.requests).toHaveLength(before);
});

test("discovery stops before materializing out-of-limit contact fields or fetching later sources", async () => {
  const { model, pod } = await setup();
  pod.seed(
    INDEX,
    `${prefixes}
    <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}> .
    <#b> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${BOOK}> .`,
  );
  pod.seed(PM, `${fixture("pm")} <#second> a vcard:Individual; vcard:fn "Other" .`);
  const names = vi.spyOn(Contact.prototype, "name", "get");
  try {
    const before = pod.requests.length;
    const result = await discoverContacts(model, INDEX, 1);
    expect(result.flat).toHaveLength(1);
    expect(result.incomplete).toBe(true);
    expect(names).toHaveBeenCalledTimes(1);
    expect(pod.requests.slice(before).map((request) => request.url)).toEqual([INDEX, PM]);
  } finally {
    names.mockRestore();
  }
});

test("caps reads even when earlier sources contain no results", async () => {
  const { model, pod } = await setup();
  pod.seed(PM, "");
  pod.seed(
    INDEX,
    `${prefixes}
    <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}> .
    <#b> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${BOOK}> .`,
  );
  const before = pod.requests.length;
  expect(await discoverContacts(model, INDEX, 1)).toEqual({
    books: [],
    flat: [],
    incomplete: true,
  });
  expect(pod.requests.slice(before).map((request) => request.url)).toEqual([INDEX, PM]);
});

test.each([1, 2, 3])("stops container traversal at the source or result cap: %s", async (limit) => {
  const { model, pod } = await setup();
  const container = `${ROOT}contacts/`;
  pod.seed(
    INDEX,
    `${prefixes} <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instanceContainer <${container}> .`,
  );
  pod.seed(
    container,
    `<${container}> <http://www.w3.org/ns/ldp#contains> <${PM}>, <${BOOK}>, <${ALICE}> .`,
  );
  const before = pod.requests.length;
  const result = await discoverContacts(model, INDEX, limit);
  expect(result.incomplete).toBe(true);
  expect(pod.requests.length - before).toBeLessThanOrEqual(limit + 1);
  expect(pod.requests.slice(before).some((request) => request.url === ALICE)).toBe(false);
});

test("stops before a registration's container once its instance fills the result cap", async () => {
  const { model, pod } = await setup();
  pod.seed(
    INDEX,
    `${prefixes} <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}>; solid:instanceContainer <${ROOT}contacts/> .`,
  );
  const before = pod.requests.length;
  expect((await discoverContacts(model, INDEX, 1)).incomplete).toBe(true);
  expect(pod.requests.slice(before).map((request) => request.url)).toEqual([INDEX, PM]);
});

test("deduplicates subjects repeated in distinct source documents", async () => {
  const { model, pod } = await setup();
  pod.seed(
    INDEX,
    `${prefixes}
    <#a> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${PM}> .
    <#b> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${ALICE}> .`,
  );
  const body = `${prefixes} <${PM}#it> a vcard:Individual; vcard:fn "Pat" . <${BOOK}#this> a vcard:AddressBook .`;
  pod.seed(PM, body);
  pod.seed(ALICE, body);
  const result = await discoverContacts(model, INDEX, 3);
  expect(result).toMatchObject({
    books: [`${BOOK}#this`],
    flat: [{ id: `${PM}#it` }],
    incomplete: false,
  });
});

// mashlib 3.1.2, contacts-pane 4.1.0, Sharing > private link.
test("opens a SolidOS address book and leaves its untyped registration in place", async () => {
  const { model, pod } = await setup();
  const checkbox = `${INDEX}#id1798673286181`;
  pod.seed(
    INDEX,
    `${prefixes} <> a solid:TypeIndex, solid:UnlistedDocument.
     <${checkbox}> solid:forClass vcard:AddressBook; solid:instance <${BOOK}#this>.`,
  );
  const before = await model.transport.read(INDEX, (dataset) => dataset);
  expect((await discoverContacts(model, INDEX)).books).toEqual([`${BOOK}#this`]);
  await registerAddressBook(model, INDEX);
  const after = await model.transport.read(INDEX, (dataset) => dataset);
  for (const quad of before.dataset) expect(after.dataset.has(quad)).toBe(true);
  expect(after.dataset.match(DataFactory.namedNode(checkbox)).size).toBe(2);
  expect(after.dataset.match(null, null, DataFactory.namedNode(BOOK_CLASS)).size).toBe(1);
  await registerAddressBook(model, INDEX);
  expect(pod.writes).toHaveLength(1);
});

test("never registers the address book in a listed document", async () => {
  const { model, pod } = await setup();
  pod.seed(INDEX, `${prefixes} <> a solid:TypeIndex, solid:ListedDocument.`);
  await expect(registerAddressBook(model, INDEX)).rejects.toThrow();
  expect(pod.writes).toHaveLength(0);
});
