// AUTHORED-BY Codex GPT-6.1-Sol
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import {
  type AddressBookData,
  buildAddressBook,
  buildGroup,
  buildPerson,
  Contact,
  ContactBook,
  type ContactData,
  ContactGroup,
  type ContactGroupData,
  parseAddressBook,
  parseGroup,
} from "@jeswr/solid-task-model/contacts";
import type { DatasetCore } from "@rdfjs/types";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import {
  applyContact,
  ContactsDataset,
  contactData,
  contactIdentifier,
  documentUrl,
  flatContacts,
  GROUP_CLASS,
  readGroupsIndex,
  readPeopleIndex,
  requireLosslessMigration,
  requireName,
  updatePeopleIndex,
  VCARD,
  validateContact,
} from "./data";
import { absentOr } from "./intent";
import {
  type Change,
  ContactsTransport,
  ContactsWriteError,
  INDEX_LIMITS,
  indexReplacement,
  PartialWriteError,
  replacement,
  type Snapshot,
} from "./transport";

function requireData<T>(value: T | undefined): T {
  if (value === undefined) throw new TypeError("The document is not the expected contacts type.");
  return value;
}

/**
 * The book keeps an index outside its own folder. Everyone who may edit the book can change that,
 * and an index lists every contact's name, so it is not followed. `repair` points the book back at
 * the indexes in its folder, over the revision that was read.
 */
export class AddressBookIndexError extends Error {
  constructor(readonly repair: () => Promise<void>) {
    super("This address book keeps a list of contacts outside its own folder.");
    this.name = "AddressBookIndexError";
  }
}

/** How many times an entry is added to an index that others keep changing. */
const INDEX_ATTEMPTS = 4;

/** SolidOS removes the whole folder when it deletes a card. Keep each person separate. */
export function newPersonUrl(book: string) {
  const id = crypto.randomUUID();
  return new URL(book.endsWith("/index.ttl") ? `Person/${id}/index.ttl` : `people/${id}.ttl`, book)
    .href;
}

export function newGroupUrl(book: string, name: string) {
  const path = book.endsWith("/index.ttl")
    ? `Group/${name.replace(/\W+/gu, "_")}.ttl`
    : `groups/${crypto.randomUUID()}.ttl`;
  return new URL(path, book).href;
}

/**
 * Hook-free SolidOS operations. The caller provisions owner-private contacts/, people/ and
 * groups/ containers. Mutations never change access controls or retry stale snapshots.
 */
export class ContactsModel {
  readonly transport: ContactsTransport;
  readonly bookUrl: string;
  constructor(
    fetchImpl: typeof fetch,
    podRoot: string,
    private readonly options: {
      people?: () => readonly Snapshot<ContactData>[];
      bookName?: "book.ttl" | "index.ttl";
    } = {},
  ) {
    this.transport = new ContactsTransport(podRoot, fetchImpl);
    this.bookUrl = this.transport.url(`contacts/${options.bookName ?? "book.ttl"}`);
  }

  loadAddressBook(url = this.bookUrl): Promise<Snapshot<AddressBookData>> {
    const doc = this.transport.url(url);
    return this.transport.read(doc, (dataset) => requireData(parseAddressBook(doc, dataset)));
  }

  /** The address book in a document that has just been read. */
  addressBook(document: Snapshot<unknown>): Snapshot<AddressBookData> {
    return { ...document, data: requireData(parseAddressBook(document.url, document.dataset)) };
  }

  loadContact(id: string): Promise<Snapshot<ContactData>> {
    const doc = this.transport.url(id);
    return this.transport.read(doc, (dataset) => {
      const contact = new Contact(`${doc}#this`, dataset, DataFactory);
      return requireData(
        contact.isIndividual || contact.isOrganization ? contactData(contact) : undefined,
      );
    });
  }

  loadGroup(id: string): Promise<Snapshot<ContactGroupData>> {
    const doc = this.transport.url(id);
    return this.transport.read(
      doc,
      (dataset) => requireData(parseGroup(doc, dataset, { resolveMembers: true })),
      undefined,
      INDEX_LIMITS,
    );
  }

  private indexUrl(
    book: Snapshot<AddressBookData>,
    index: "nameEmailIndex" | "groupIndex",
    fallback: string,
  ): string {
    const url = book.data[index] ?? new URL(fallback, book.url).href;
    if (!isWithinPodScope(new URL("./", book.url).href, url))
      throw new AddressBookIndexError(() => this.resetIndexes(book));
    return this.transport.url(url);
  }

  private async resetIndexes(book: Snapshot<AddressBookData>): Promise<void> {
    const dataset = new Store([...book.dataset]);
    const inside = (url: string | undefined) =>
      url !== undefined && isWithinPodScope(new URL("./", book.url).href, url) ? url : undefined;
    new ContactBook(`${book.url}#this`, dataset, DataFactory).setIndexes(
      inside(book.data.nameEmailIndex),
      inside(book.data.groupIndex),
    );
    await this.transport.commit([replacement(book, dataset)]);
  }

  /** The documents that list the book's people and labels; throws when one is outside its folder. */
  indexUrls(book: Snapshot<AddressBookData>) {
    return {
      people: this.indexUrl(book, "nameEmailIndex", "people.ttl"),
      groups: this.indexUrl(book, "groupIndex", "groups.ttl"),
    };
  }

  async loadPeople(book: Snapshot<AddressBookData>) {
    return this.transport.read(
      this.indexUrl(book, "nameEmailIndex", "people.ttl"),
      (dataset) => readPeopleIndex(`${book.url}#this`, dataset),
      undefined,
      INDEX_LIMITS,
    );
  }

  async loadGroups(book: Snapshot<AddressBookData>) {
    return this.transport.read(
      this.indexUrl(book, "groupIndex", "groups.ttl"),
      (dataset) => readGroupsIndex(`${book.url}#this`, dataset),
      undefined,
      INDEX_LIMITS,
    );
  }

  async createAddressBook(data: AddressBookData): Promise<void> {
    requireName(data.title);
    const dataset = buildAddressBook(this.bookUrl, data);
    const book = new ContactBook(`${this.bookUrl}#this`, dataset, DataFactory);
    // Validate both links before doing any I/O. Existing documents cannot be replaced.
    const peopleUrl = this.transport.url(requireData(book.nameEmailIndex));
    const groupsUrl = this.transport.url(requireData(book.groupIndex));
    if (new Set([this.bookUrl, peopleUrl, groupsUrl]).size !== 3) {
      throw new TypeError("Book and index documents must be distinct.");
    }
    await this.transport.commit([
      { url: peopleUrl, dataset: new Store(), etag: null },
      { url: groupsUrl, dataset: new Store(), etag: null },
      { url: this.bookUrl, dataset, etag: null },
    ]);
  }

  async planContact(
    book: Snapshot<AddressBookData>,
    data: ContactData,
    url: string,
  ): Promise<{
    id: string;
    document: { url: string; dataset: Store; etag: null };
    changes: Change[];
  }> {
    const document = this.personDocument(book, data, url);
    const changes = [
      document,
      await this.planIndexEntry(book, document.url, data.name),
      ...(await this.planListing(book, [{ url: document.url, name: data.name }])),
    ];
    await this.transport.checkSize(changes);
    return { id: `${document.url}#this`, document, changes };
  }

  /**
   * contacts-pane 4.1.0 builds even All Contacts from groups. List only new cards
   * in a group made for that purpose. Never adopt another group, grant membership
   * by WebID or put earlier contacts in it on a read. Replays can finish either write.
   */
  async planListing(
    book: Snapshot<AddressBookData>,
    people: readonly { url: string; name: string }[],
  ): Promise<Change[]> {
    if (!book.url.endsWith("/index.ttl") || !people.length) return [];
    const url = new URL("Group/Suite-contacts.ttl", book.url).href;
    const id = `${url}#this`;
    const owner = `${book.url}#this`;
    const creator = "https://github.com/jeswr/solid-sdk";
    const existing = await absentOr(() => this.loadGroup(url));
    const dataset = existing
      ? new Store([...existing.dataset])
      : buildGroup(url, { name: "Suite contacts", inAddressBook: owner });
    const group = new ContactGroup(id, dataset, DataFactory);
    const creators = SetFrom.subjectPredicate(
      group,
      "http://purl.org/dc/terms/creator",
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
    if (existing && (!creators.has(creator) || group.inAddressBook !== owner))
      throw new Error("A different group already uses this address.");
    creators.add(creator);
    new ContactBook(owner, dataset, DataFactory).includesGroup.add(id);
    const names = new Map(people.map(({ url, name }) => [`${url}#this`, name]));
    group.setContactMembers([...group.contactMembers, ...names.keys()], names);
    const changes: Change[] = [];
    if (!existing) changes.push({ url, dataset, etag: null, limits: INDEX_LIMITS });
    else if (existing.dataset.size !== dataset.size)
      changes.push(indexReplacement(existing, dataset));
    const groups = await this.loadGroups(book);
    if (!groups.data.some((entry) => entry.id === id)) {
      const index = new Store([...groups.dataset]);
      new ContactBook(owner, index, DataFactory).includesGroup.add(id);
      new ContactGroup(id, index, DataFactory).mark().name = group.name;
      changes.push(indexReplacement(groups, index));
    }
    return changes;
  }

  /** The document of a new contact, not yet listed in the people index. */
  personDocument(book: Snapshot<AddressBookData>, data: ContactData, url: string) {
    validateContact(data);
    const doc = this.transport.url(url);
    const dataset = buildPerson(
      doc,
      { ...data, inAddressBook: `${book.url}#this` },
      { solidOS: true },
    );
    applyContact(new Contact(`${doc}#this`, dataset, DataFactory), data);
    return { url: doc, dataset, etag: null };
  }

  /**
   * List these contacts in the people index with one write. It only adds, so when the index was
   * changed elsewhere meanwhile it is read again and the write tried again, a few times.
   */
  async addIndexEntries(
    book: Snapshot<AddressBookData>,
    people: readonly { url: string; name: string }[],
  ): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const index = await this.loadPeople(book);
      const listed = new Map(index.data.map(({ id, name }) => [id, name]));
      const missing = people.filter(({ url, name }) => listed.get(`${url}#this`) !== name);
      if (!missing.length) return;
      const dataset = new Store([...index.dataset]);
      for (const { url, name } of missing)
        updatePeopleIndex(dataset, `${book.url}#this`, `${url}#this`, name);
      try {
        await this.transport.commit([indexReplacement(index, dataset)]);
        return;
      } catch (error) {
        const changed = error instanceof ContactsWriteError && error.status === 412;
        if (!changed || attempt === INDEX_ATTEMPTS) throw error;
      }
    }
  }

  /** The people index with this contact in it under `name`. */
  private async planIndexEntry(
    book: Snapshot<AddressBookData>,
    url: string,
    name: string,
  ): Promise<Change> {
    const people = await this.loadPeople(book);
    const index = new Store([...people.dataset]);
    updatePeopleIndex(index, `${book.url}#this`, `${url}#this`, name);
    return indexReplacement(people, index);
  }

  /** Refuse a contact that would not fit (its own document, or its index entry) before it starts. */
  async checkFits(
    book: Snapshot<AddressBookData>,
    person: { url: string; dataset: DatasetCore },
    name: string,
  ): Promise<void> {
    await this.transport.checkSize([
      { ...person, etag: null },
      await this.planIndexEntry(book, person.url, name),
    ]);
  }

  async createContact(
    book: Snapshot<AddressBookData>,
    data: ContactData,
    url = newPersonUrl(book.url),
  ): Promise<string> {
    const plan = await this.planContact(book, data, url);
    await this.transport.commit(plan.changes);
    return plan.id;
  }

  async updateContact(
    book: Snapshot<AddressBookData>,
    person: Snapshot<ContactData>,
    data: ContactData,
    groups?: readonly Snapshot<ContactGroupData>[],
  ): Promise<void> {
    validateContact(data, person.data);
    const dataset = new Store([...person.dataset]);
    applyContact(new Contact(`${person.url}#this`, dataset, DataFactory), data);
    const index = await this.planIndexEntry(book, person.url, data.name);
    const copies: Change[] = [];
    if (person.data.name !== data.name) {
      const names = new Map([[`${person.url}#this`, data.name]]);
      const listed = groups ?? (await this.groupsInBook(book));
      for (const { group, dataset } of this.groupNameChanges(listed, names))
        copies.push(indexReplacement(group, dataset));
    }
    try {
      await this.transport.commit([replacement(person, dataset), index, ...copies]);
    } catch (error) {
      if (!(await this.indexAlreadyNames(book, error, `${person.url}#this`, data.name)))
        throw error;
      // The index write stopped the batch before any of the group copies were changed.
      await this.transport.commit(copies);
    }
  }

  private async groupsInBook(
    book: Snapshot<AddressBookData>,
  ): Promise<Snapshot<ContactGroupData>[]> {
    const folder = new URL(".", book.url).href;
    const groups = [];
    for (const { id } of (await this.loadGroups(book)).data)
      if (isWithinPodScope(folder, id)) groups.push(await this.loadGroup(id));
    return groups;
  }

  /** Only update names already copied into a group. Never add a name to a bare WebID. */
  groupNameChanges(
    groups: readonly Snapshot<ContactGroupData>[],
    names: ReadonlyMap<string, string>,
  ) {
    const edits: { group: Snapshot<ContactGroupData>; dataset: Store }[] = [];
    for (const group of groups) {
      let dataset: Store | undefined;
      for (const id of group.data.members ?? []) {
        const name = names.get(id);
        if (!name) continue;
        const current = new Contact(id, group.dataset, DataFactory).name;
        if (!current || current === name) continue;
        dataset ??= new Store([...group.dataset]);
        new Contact(id, dataset, DataFactory).name = name;
      }
      if (dataset) edits.push({ group, dataset });
    }
    return edits;
  }

  /**
   * Whether an edit whose contact document was saved, but whose index write met a newer index
   * (412: an index name repair, or another tab, wrote it in between), fully landed anyway: the
   * index as it is now already lists the contact under the new name.
   */
  private async indexAlreadyNames(
    book: Snapshot<AddressBookData>,
    error: unknown,
    id: string,
    name: string,
  ): Promise<boolean> {
    // Partial: the contact document (written first) was saved, the index was not.
    const cause = error instanceof PartialWriteError ? error.cause : undefined;
    if (
      !(
        cause instanceof ContactsWriteError &&
        cause.status === 412 &&
        cause.url === this.indexUrls(book).people
      )
    )
      return false;
    const people = await this.loadPeople(book).catch(() => null);
    return people?.data.some((entry) => entry.id === id && entry.name === name) ?? false;
  }

  /**
   * Set the people index's names of these contacts (`id` → name), conditionally on the index as
   * read. It repairs names an edit left stale when its contact document was saved but the index
   * write was not (the edit's two writes are not atomic).
   */
  async renameIndexEntries(
    people: Snapshot<readonly { id: string }[]>,
    names: ReadonlyMap<string, string>,
  ): Promise<void> {
    const index = new Store([...people.dataset]);
    for (const [id, name] of names) new Contact(id, index, DataFactory).name = name;
    await this.transport.commit([indexReplacement(people, index)]);
  }

  async createGroup(
    book: Snapshot<AddressBookData>,
    data: ContactGroupData,
    url = newGroupUrl(book.url, data.name),
  ): Promise<string> {
    requireName(data.name);
    const doc = this.transport.url(url);
    const groups = await this.loadGroups(book);
    const dataset = buildGroup(doc, { name: data.name, inAddressBook: `${book.url}#this` });
    new ContactBook(`${book.url}#this`, dataset, DataFactory).includesGroup.add(`${doc}#this`);
    await this.applyMembers(
      new ContactGroup(`${doc}#this`, dataset, DataFactory),
      data.members ?? [],
      book,
    );
    const index = new Store([...groups.dataset]);
    new ContactBook(`${book.url}#this`, index, DataFactory).includesGroup.add(`${doc}#this`);
    const entry = new ContactGroup(`${doc}#this`, index, DataFactory).mark();
    entry.name = data.name;
    await this.transport.commit([
      { url: doc, dataset, etag: null },
      indexReplacement(groups, index),
    ]);
    return `${doc}#this`;
  }

  private async applyMembers(
    group: ContactGroup,
    members: readonly string[],
    book?: Snapshot<AddressBookData>,
  ): Promise<void> {
    const current = group.contactMembers;
    const added = members.filter((id) => !current.has(id)).map(contactIdentifier);
    const names = new Map<string, string>();
    // Use cards already loaded for this book. On replay a new card may be in the index
    // only. Never follow a member's WebID to look up their name.
    const owner = book?.url ?? group.inAddressBook;
    if (added.length && owner && isWithinPodScope(new URL("./", owner).href, group.id)) {
      for (const { url, data } of this.options.people?.() ?? [])
        names.set(`${url}#this`, data.name);
      if (added.some((id) => !names.has(id))) {
        const people = await this.loadPeople(book ?? (await this.loadAddressBook(owner)));
        for (const { id, name } of people.data) names.set(id, name);
      }
    }
    group.setContactMembers(members, names);
  }

  async updateGroup(
    book: Snapshot<AddressBookData>,
    group: Snapshot<ContactGroupData>,
    data: ContactGroupData,
  ): Promise<void> {
    requireName(data.name);
    const groups = await this.loadGroups(book);
    const dataset = new Store([...group.dataset]);
    const subject = new ContactGroup(`${group.url}#this`, dataset, DataFactory);
    subject.name = data.name;
    if (data.members) await this.applyMembers(subject, data.members, book);
    const index = new Store([...groups.dataset]);
    new ContactGroup(`${group.url}#this`, index, DataFactory).name = data.name;
    await this.transport.commit([
      indexReplacement(group, dataset),
      indexReplacement(groups, index),
    ]);
  }

  async setGroupMembers(
    group: Snapshot<ContactGroupData>,
    members: readonly string[],
  ): Promise<void> {
    const dataset = new Store([...group.dataset]);
    await this.applyMembers(new ContactGroup(`${group.url}#this`, dataset, DataFactory), members);
    await this.transport.commit([indexReplacement(group, dataset)]);
  }

  async deleteGroup(
    book: Snapshot<AddressBookData>,
    group: Snapshot<ContactGroupData>,
  ): Promise<void> {
    const groups = await this.loadGroups(book);
    const index = new Store([...groups.dataset]);
    const id = `${group.url}#this`;
    const bookId = `${book.url}#this`;
    new ContactBook(bookId, index, DataFactory).includesGroup.delete(id);
    const shared = index.match(
      null,
      DataFactory.namedNode(`${VCARD}includesGroup`),
      DataFactory.namedNode(id),
    ).size;
    if (shared) {
      // A second book lists this group. Detach just the first book, in both directions.
      const remaining = new Store([...group.dataset]);
      new ContactBook(bookId, remaining, DataFactory).includesGroup.delete(id);
      SetFrom.subjectPredicate(
        new ContactGroup(id, remaining, DataFactory),
        `${VCARD}inAddressBook`,
        NamedNodeAs.string,
        NamedNodeFrom.string,
      ).delete(bookId);
      await this.transport.commit([
        indexReplacement(groups, index),
        indexReplacement(group, remaining),
      ]);
      return;
    }
    const entry = new ContactGroup(id, index, DataFactory);
    entry.types.delete(GROUP_CLASS);
    entry.name = undefined;
    await this.transport.commit([indexReplacement(groups, index), replacement(group)]);
  }

  async deleteContact(
    book: Snapshot<AddressBookData>,
    person: Snapshot<ContactData>,
  ): Promise<void> {
    await this.transport.commit(await this.planDeleteContact(book, person));
  }

  /** Plan against fresh memberships before the caller journals any destructive writes. */
  async planDeleteContact(
    book: Snapshot<AddressBookData>,
    person: Snapshot<ContactData>,
  ): Promise<Change[]> {
    const people = await this.loadPeople(book);
    const groups = await this.loadGroups(book);
    const changes: Change[] = [];
    // Remove memberships before deleting the person. Every affected group is ETag guarded.
    for (const entry of groups.data) {
      const group = await this.loadGroup(entry.id);
      const members = group.data.members;
      if (!members?.includes(`${person.url}#this`)) continue;
      const dataset = new Store([...group.dataset]);
      new ContactGroup(`${group.url}#this`, dataset, DataFactory).setContactMembers(
        members.filter((id) => id !== `${person.url}#this`),
      );
      changes.push(indexReplacement(group, dataset));
    }
    const index = new Store([...people.dataset]);
    updatePeopleIndex(index, `${book.url}#this`, `${person.url}#this`);
    changes.push(indexReplacement(people, index), replacement(person));
    return changes;
  }

  loadFlatContacts(url: string) {
    return this.transport.read(url, flatContacts);
  }

  /** Explicit migration, never automatic on first read; source is deleted LAST. */
  async migrateToBook(
    book: Snapshot<AddressBookData>,
    sourceUrl: string,
    destination = newPersonUrl(book.url),
  ): Promise<string> {
    const { plan, source } = await this.planMigration(book, sourceUrl, destination);
    await this.transport.commit([...plan.changes, replacement(source)]);
    return plan.id;
  }

  async planMigration(book: Snapshot<AddressBookData>, sourceUrl: string, destination: string) {
    const source = await this.loadFlatContacts(sourceUrl);
    const candidate = source.data[0];
    if (
      source.data.length !== 1 ||
      [...new ContactsDataset(source.dataset, DataFactory).contacts].length !== 1 ||
      !candidate
    ) {
      throw new TypeError("Migration requires one flat contact per source document.");
    }
    if (documentUrl(this.transport.url(destination)) === source.url) {
      throw new TypeError("Migration requires a distinct destination document.");
    }
    requireLosslessMigration(source.dataset, candidate.id, candidate.data);
    // Require a source ETag BEFORE creating anything; preserve the original on every failure.
    replacement(source);
    const plan = await this.planContact(book, candidate.data, destination);
    return { plan, source };
  }
}
