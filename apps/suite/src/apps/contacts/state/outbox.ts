// AUTHORED-BY Claude Opus 5.5
import { Store } from "n3";
import type { ContactData, ContactGroupData } from "../lib/model";
import type { Snapshot } from "../lib/model/transport";
import { applyContactPatch, type ContactPatch } from "./data";

/**
 * Contacts' offline outbox: contacts added or edited while the pod cannot be reached, kept on
 * this device per WebID and storage and replayed in order by the controller once a load reaches
 * the pod again. Adding, editing and labelling contacts are queued; every other change still
 * needs a connection.
 *
 * An entry holds plain field values, never RDF: replay goes through the controller's normal
 * paths (the journaled create, the conditional update), so the pod's own data and ETags decide.
 * Several edits of one contact fold into one entry, and an edit of a contact added offline folds
 * into its create, so the queue stays in the order contacts were first touched.
 *
 * An edit remembers, for each field it changes, the value the saved copy had (`base`). On replay
 * a field that the pod now holds with a third value (neither `base` nor the edit's) was changed
 * elsewhere: the edit is not applied and the user is told (`OfflineChangeConflict`).
 */
export const CONTACTS_OUTBOX_PREFIX = "suite.contacts.outbox.v1.";
export const contactsOutboxKey = (webId: string, storageUrl: string) =>
  `${CONTACTS_OUTBOX_PREFIX}${webId}\u0000${storageUrl}`;

export const FIELDS = [
  "name",
  "organization",
  "emails",
  "phones",
  "addresses",
  "webId",
  "note",
] as const;
type Field = (typeof FIELDS)[number];
/** Field values as stored: `null` is a cleared field (JSON has no `undefined`). */
export type StoredFields = Partial<Record<Field, unknown>>;
export type OutboxEntry =
  | { id: string; kind: "create"; url: string; data: StoredFields }
  | { id: string; kind: "update"; url: string; patch: StoredFields; base: StoredFields }
  /** Add the contact at `url` to the label `label` (a group ID), or remove it. */
  | { id: string; kind: "label"; url: string; label: string; add: boolean };
export type OutboxStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const ADDRESS_KEYS = ["street", "locality", "region", "postalCode", "country"] as const;
const strings = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const address = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.entries(record).every(([key, item]) =>
    key === "kind"
      ? item === "home" || item === "work"
      : (ADDRESS_KEYS as readonly string[]).includes(key) && typeof item === "string",
  );
};
function validValue(field: Field, value: unknown) {
  if (value === null) return field !== "name";
  if (field === "emails" || field === "phones") return strings(value);
  if (field === "addresses") return Array.isArray(value) && value.every(address);
  return typeof value === "string";
}
function validFields(value: unknown): value is StoredFields {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(
    ([key, item]) => (FIELDS as readonly string[]).includes(key) && validValue(key as Field, item),
  );
}
function validEntry(value: unknown): value is OutboxEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  if (typeof entry.id !== "string" || typeof entry.url !== "string") return false;
  if (entry.kind === "create")
    return validFields(entry.data) && typeof (entry.data as StoredFields).name === "string";
  if (entry.kind === "label")
    return typeof entry.label === "string" && typeof entry.add === "boolean";
  return entry.kind === "update" && validFields(entry.patch) && validFields(entry.base);
}

/** Stored values for these fields of `data`; a missing field is stored as cleared. */
function stored(data: ContactPatch | ContactData, fields: readonly Field[]): StoredFields {
  return Object.fromEntries(fields.map((field) => [field, data[field] ?? null]));
}
/** The stored data of a contact to create (its creation date is set when it is written). */
export function storedContact(data: ContactData): StoredFields {
  return Object.fromEntries(
    FIELDS.filter((field) => data[field] !== undefined).map((field) => [field, data[field]]),
  );
}
export function contactOf(data: StoredFields): ContactData {
  return applyContactPatch({ name: "" }, patchOf(data));
}
export function patchOf(fields: StoredFields): ContactPatch {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, value ?? undefined]),
  ) as ContactPatch;
}

/** `members` with `id` added or removed, in order and without duplicates. */
export function withMember(members: readonly string[] | undefined, id: string, add: boolean) {
  return [...new Set([...(members ?? []).filter((member) => member !== id), ...(add ? [id] : [])])];
}

/** A value in a form that compares equal however the pod ordered a set's members. */
function comparable(value: unknown): string {
  if (value === undefined || value === null || (Array.isArray(value) && !value.length)) return "";
  if (!Array.isArray(value)) return JSON.stringify(value);
  return JSON.stringify(
    value
      .map((item) =>
        JSON.stringify(
          item && typeof item === "object"
            ? Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))
            : item,
        ),
      )
      .sort(),
  );
}
/** The fields of an offline edit that the pod now holds with a value neither side had. */
export function conflictingFields(
  entry: Extract<OutboxEntry, { kind: "update" }>,
  current: ContactData,
): Field[] {
  return (Object.keys(entry.patch) as Field[]).filter((field) => {
    const now = comparable(current[field]);
    return now !== comparable(entry.patch[field]) && now !== comparable(entry.base[field]);
  });
}

/** The queue for one account and storage. Storage failures fall back to this tab's memory. */
export class ContactsOutbox {
  private memory: OutboxEntry[] | null = null;
  constructor(
    private readonly storage: OutboxStorage | null,
    readonly key: string,
  ) {}
  list(): OutboxEntry[] {
    if (this.memory) return this.memory;
    try {
      const value: unknown = JSON.parse(this.storage?.getItem(this.key) ?? "[]");
      return Array.isArray(value) ? value.filter(validEntry) : [];
    } catch {
      return [];
    }
  }
  /** False when the queue could only be kept in this tab (it is lost on reload). */
  private save(entries: OutboxEntry[]): boolean {
    try {
      if (!this.storage) throw new Error("No storage");
      if (entries.length) this.storage.setItem(this.key, JSON.stringify(entries));
      else this.storage.removeItem(this.key);
      this.memory = null;
      return true;
    } catch {
      this.memory = entries;
      return false;
    }
  }
  queueCreate(url: string, data: ContactData): boolean {
    return this.save([
      ...this.list().filter((entry) => entry.url !== url),
      { id: crypto.randomUUID(), kind: "create", url, data: storedContact(data) },
    ]);
  }
  /**
   * Queue an edit of `url`, whose data as the user saw it was `shown`. It folds into the contact's
   * queued entry unless that entry is `busy` (being written now): then it queues behind it.
   */
  queueUpdate(url: string, patch: ContactPatch, shown: ContactData, busy?: string): boolean {
    const fields = FIELDS.filter((field) => field in patch);
    const changes = stored(patch, fields);
    const queue = this.list();
    const target = queue.find(
      (entry): entry is Exclude<OutboxEntry, { kind: "label" }> =>
        entry.url === url && entry.kind !== "label" && entry.id !== busy,
    );
    const fold = (entry: Exclude<OutboxEntry, { kind: "label" }>): OutboxEntry => {
      if (entry.kind === "create")
        return { ...entry, data: storedContact(applyContactPatch(contactOf(entry.data), patch)) };
      // The first edit of a field keeps the value the user saw before it as its base.
      const base = stored(shown, fields);
      return { ...entry, patch: { ...entry.patch, ...changes }, base: { ...base, ...entry.base } };
    };
    // The base always holds the name, so a dropped edit can say which contact it was.
    const entries: OutboxEntry[] = target
      ? queue.map((entry) => (entry === target ? fold(target) : entry))
      : [
          ...queue,
          {
            id: crypto.randomUUID(),
            kind: "update",
            url,
            patch: changes,
            base: stored(shown, [...new Set([...fields, "name" as const])]),
          },
        ];
    return this.save(entries);
  }
  /** Queue a label change; it replaces an earlier queued change of the same label and contact. */
  queueLabel(url: string, label: string, add: boolean, busy?: string): boolean {
    const same = (entry: OutboxEntry) =>
      entry.kind === "label" && entry.url === url && entry.label === label && entry.id !== busy;
    return this.save([
      ...this.list().filter((entry) => !same(entry)),
      { id: crypto.randomUUID(), kind: "label", url, label, add },
    ]);
  }
  remove(id: string): boolean {
    return this.save(this.list().filter((entry) => entry.id !== id));
  }
  /** What the user sees: the queued contacts and edits over `data`. */
  apply<T extends { people: Snapshot<ContactData>[]; groups: Snapshot<ContactGroupData>[] }>(
    data: T,
  ): T {
    const entries = this.list();
    if (!entries.length) return data;
    let people = data.people.map((person) => {
      const entry = entries.find((item) => item.kind === "update" && item.url === person.url);
      return entry?.kind === "update"
        ? { ...person, data: applyContactPatch(person.data, patchOf(entry.patch)) }
        : person;
    });
    for (const entry of entries) {
      if (entry.kind !== "create" || people.some((person) => person.url === entry.url)) continue;
      people = [
        ...people,
        { url: entry.url, etag: null, dataset: new Store(), data: contactOf(entry.data) },
      ];
    }
    let groups = data.groups;
    for (const entry of entries) {
      if (entry.kind !== "label") continue;
      const id = `${entry.url}#this`;
      groups = groups.map((group) =>
        `${group.url}#this` === entry.label
          ? {
              ...group,
              data: { ...group.data, members: withMember(group.data.members, id, entry.add) },
            }
          : group,
      );
    }
    return { ...data, people, groups };
  }
}
