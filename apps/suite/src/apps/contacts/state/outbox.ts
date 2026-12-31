// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { ContactPointTypes } from "@jeswr/solid-task-model/contacts";
import type { OutboxItem } from "@jeswr/suite-ui/sync";
import { Store } from "n3";
import type { ContactData, ContactGroupData } from "../lib/model";
import type { Snapshot } from "../lib/model/transport";
import { comparableTypes, explicitPointTypes, firstTypes } from "../lib/points";
import { applyContactPatch, type ContactPatch } from "./data";

/**
 * Contacts' offline outbox: contacts added or edited while the pod cannot be reached, kept on
 * this device per WebID and storage and replayed in order by the controller once a load reaches
 * the pod again. Adding, editing, labelling and deleting (moving to the trash) contacts are
 * queued; every other change still needs a connection.
 *
 * An entry holds plain field values, never RDF: replay goes through the controller's normal
 * paths (the journaled create, the conditional update), so the pod's own data and ETags decide.
 * Several edits of one contact fold into one entry, and an edit of a contact added offline folds
 * into its create, so the queue stays in the order contacts were first touched.
 *
 * An edit remembers, for each field it changes, the value the saved copy had (`base`). On replay
 * a field that the pod now holds with a third value (neither `base` nor the edit's) was changed
 * elsewhere. The editor's draft waits for a choice. Non-interactive changes can ask to fail
 * with `OfflineChangeConflict` instead.
 */
export { CONTACTS_OUTBOX_PREFIX, contactsOutboxKey } from "./offline-cache";

export const FIELDS = [
  "name",
  "organization",
  "jobTitle",
  "emails",
  "emailTypes",
  "phones",
  "phoneTypes",
  "addresses",
  "websites",
  "webId",
  "note",
  "birthday",
  "birthdayMonthDay",
  "photo",
] as const;
export type Field = (typeof FIELDS)[number];
/** A value and its type, or a birthday with or without a year, form one choice in the editor. */
export const EDITED = {
  name: ["name"],
  organization: ["organization"],
  jobTitle: ["jobTitle"],
  emails: ["emails", "emailTypes"],
  phones: ["phones", "phoneTypes"],
  addresses: ["addresses"],
  birthday: ["birthday", "birthdayMonthDay"],
  websites: ["websites"],
  webId: ["webId"],
  note: ["note"],
  photo: ["photo"],
} as const satisfies Record<string, readonly Field[]>;
export type Edited = keyof typeof EDITED;
export const FORM_FIELDS = Object.keys(EDITED) as Edited[];
export const formFields = (fields: readonly Field[]) =>
  FORM_FIELDS.filter((field) => EDITED[field].some((own) => fields.includes(own)));
/** Keep all my changes, none, or just these of the fields in dispute. */
export type EditChoice = boolean | readonly Edited[];
export const takeOther = (choice: EditChoice, field: Edited) =>
  typeof choice === "boolean" ? !choice : !choice.includes(field);

/** Field values as stored: `null` is a cleared field (JSON has no `undefined`). */
export type StoredFields = Partial<Record<Field, unknown>>;
type Source = "editor" | "background";
type Pause = "access" | "missing" | "refused";
/**
 * `attempts`: how many times the pod refused it with an error that may pass (a 5xx, 429…).
 * `at`: when it was queued (ISO 8601), for the shell's sync status.
 * `saved`: a tab saved it and will remove it after reloading; no tab writes or unqueues it again.
 * `submitted`: the draft at the first write, in case it lands without confirmation.
 * `paused`: a refused editor draft. Keep it here until the person asks to retry or discard it.
 */
export type OutboxEntry = (
  | { id: string; kind: "create"; url: string; data: StoredFields; submitted?: StoredFields }
  | {
      id: string;
      kind: "update";
      url: string;
      patch: StoredFields;
      base: StoredFields;
    }
  /** Add the contact at `url` to the label `label` (a group ID), or remove it. */
  | { id: string; kind: "label"; url: string; label: string; add: boolean }
  /**
   * Move the contact at `url` to the trash. `snapshot` is the contact as the user saw it when
   * deleting: a contact changed since (elsewhere) is not trashed, and the user is told.
   */
  | { id: string; kind: "delete"; url: string; snapshot: StoredFields }
) & { attempts?: number; at?: string; saved?: true; source?: Source; paused?: Pause };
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
  if (field === "emails" || field === "phones" || field === "websites") return strings(value);
  if (field === "emailTypes" || field === "phoneTypes")
    return typeof value === "object" && Object.values(value as object).every(strings);
  if (field === "addresses") return Array.isArray(value) && value.every(address);
  return typeof value === "string";
}
function validFields(value: unknown): value is StoredFields {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(
    ([key, item]) => (FIELDS as readonly string[]).includes(key) && validValue(key as Field, item),
  );
}
function validContact(value: unknown) {
  return validFields(value) && typeof value.name === "string";
}
function validEntry(value: unknown): value is OutboxEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  if (typeof entry.id !== "string" || typeof entry.url !== "string") return false;
  if (entry.attempts !== undefined && !Number.isSafeInteger(entry.attempts)) return false;
  if (entry.at !== undefined && typeof entry.at !== "string") return false;
  if (entry.saved !== undefined && entry.saved !== true) return false;
  if (entry.source !== undefined && entry.source !== "editor" && entry.source !== "background")
    return false;
  if (
    entry.paused !== undefined &&
    ((entry.kind !== "create" && entry.kind !== "update") ||
      (entry.paused !== "access" && entry.paused !== "missing" && entry.paused !== "refused"))
  )
    return false;
  if (entry.kind === "create")
    return (
      validContact(entry.data) && (entry.submitted === undefined || validContact(entry.submitted))
    );
  if (entry.kind === "label")
    return typeof entry.label === "string" && typeof entry.add === "boolean";
  if (entry.kind === "delete") return validContact(entry.snapshot);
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
function comparable(field: Field, value: unknown): string {
  if (field === "emailTypes" || field === "phoneTypes")
    return comparableTypes(
      field === "phoneTypes" ? "phones" : "emails",
      (value ?? undefined) as ContactPointTypes | undefined,
    );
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
/** Compare whole form fields. Two devices can change different parts of the same birthday. */
export function conflictingFields(
  entry: { patch: StoredFields; base: StoredFields },
  saved: ContactData,
): Field[] {
  const current = explicitPointTypes(saved);
  const mine = { ...entry.base, ...entry.patch };
  return formFields(Object.keys(entry.patch) as Field[]).flatMap((field) => {
    const keys = EDITED[field];
    const changed = keys.filter(
      (key) => comparable(key, mine[key]) !== comparable(key, entry.base[key]),
    );
    return keys.some((key) => comparable(key, current[key]) !== comparable(key, entry.base[key])) &&
      keys.some((key) => comparable(key, current[key]) !== comparable(key, mine[key]))
      ? changed
      : [];
  });
}

/** The fields of `patch` that `current` holds with a value other than `base`'s or the patch's. */
export function editConflicts(patch: ContactPatch, base: ContactData, current: ContactData) {
  return conflictingFields({ patch, base: explicitPointTypes(base) }, current);
}

/** Derive any implicit labels from the latest contact, after merging both edits. */
export function applyEdits(current: ContactData, patch: ContactPatch) {
  return applyContactPatch(current, {
    ...patch,
    ...firstTypes(current, patch as Partial<ContactData>),
  });
}

/** The fields of `current` that differ from a delete's `snapshot` (changed since it was queued). */
export function changedSince(snapshot: StoredFields, current: ContactData): Field[] {
  return FIELDS.filter(
    (field) => comparable(field, current[field]) !== comparable(field, snapshot[field]),
  );
}

/** Only the fields actually edited, including clears and both parts of a paired value. */
export function contactEdits(base: ContactData, draft: ContactData): ContactPatch {
  return Object.fromEntries(
    formFields(changedSince(storedContact(base), draft)).flatMap((field) =>
      EDITED[field].map((key) => [key, draft[key]]),
    ),
  );
}

export interface RetryReview {
  entry: Extract<OutboxEntry, { kind: "create" | "update" }>;
  current: ContactData;
  mine: ContactData;
  fields: Field[];
}

/** Compare the next edit of each card with the saved version, before showing queued changes. */
export function retryReviews(
  entries: readonly OutboxEntry[],
  people: readonly Snapshot<ContactData>[],
): RetryReview[] {
  const reviews: RetryReview[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.url) || entry.kind === "label" || entry.kind === "delete") continue;
    seen.add(entry.url);
    if (entry.saved || entry.paused || entry.source === "background") continue;
    const before = entry.kind === "create" ? entry.submitted : entry.base;
    if (!before) continue;
    const current = people.find((person) => person.url === entry.url)?.data;
    if (!current) continue;
    const patch =
      entry.kind === "update"
        ? patchOf(entry.patch)
        : contactEdits(contactOf(before), contactOf(entry.data));
    const mine = applyEdits(current, patch);
    const fields = conflictingFields({ base: before, patch }, current);
    if (fields.length) reviews.push({ entry, current, mine, fields });
  }
  return reviews;
}

/** Only the name and the edited details are held for an update, even after a refusal. */
export function pausedDrafts(entries: readonly OutboxEntry[]) {
  return entries.flatMap((entry) => {
    if (!entry.paused || entry.saved || (entry.kind !== "create" && entry.kind !== "update"))
      return [];
    const data =
      entry.kind === "create"
        ? contactOf(entry.data)
        : applyContactPatch({ name: String(entry.base.name) }, patchOf(entry.patch));
    return [{ id: entry.id, url: entry.url, reason: entry.paused, data }];
  });
}

/**
 * A create or edit (`stored`) that another tab folded an edit into while `written` was being
 * saved, as the edit still to save: the fields that differ from what was written, based on the
 * written values. Label changes and deletes are never folded into, so never reach here.
 */
function rebased(entry: OutboxEntry, written: OutboxEntry): OutboxEntry {
  if (entry.kind === "update") {
    const { saved: _saved, attempts: _attempts, ...kept } = entry;
    return { ...kept, base: { ...entry.base, ...(written as typeof entry).patch } };
  }
  const {
    saved: _saved,
    attempts: _attempts,
    submitted: _submitted,
    data,
    ...kept
  } = entry as Extract<OutboxEntry, { kind: "create" }>;
  const after = patchOf(data);
  const before = patchOf((written as typeof entry & { kind: "create" }).data);
  const fields = FIELDS.filter(
    (field) => comparable(field, after[field]) !== comparable(field, before[field]),
  );
  return {
    ...kept,
    kind: "update",
    patch: stored(after, fields),
    base: stored(before, [...new Set([...fields, "name" as const])]),
  };
}

const now = () => new Date().toISOString();
const VERBS = { create: "Add", update: "Edit", label: "Change labels of", delete: "Delete" };

/** The queue for one account and storage. Storage failures fall back to this tab's memory. */
export class ContactsOutbox {
  private memory: OutboxEntry[] | null = null;
  /** Stands in for the queue time of entries stored before it was recorded. */
  private readonly opened = new Date();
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
  /** A choice covers only the fields and versions shown, even if another tab edited the draft. */
  resolveRetry({ entry, current, fields }: RetryReview, choice: EditChoice): boolean {
    const entries = this.list();
    const index = entries.findIndex((item) => item.id === entry.id);
    if (JSON.stringify(entries[index]) !== JSON.stringify(entry)) return true;
    const groups = formFields(fields);
    const accepted = explicitPointTypes(current);
    const reviewed = stored(
      accepted,
      groups.flatMap((field) => EDITED[field]),
    );
    const taken = groups
      .filter((field) => takeOther(choice, field))
      .flatMap((field) => EDITED[field]);
    if (entry.kind === "create") {
      entries[index] = {
        ...entry,
        submitted: { ...entry.submitted, ...reviewed },
        data: { ...entry.data, ...stored(accepted, taken) },
      };
    } else {
      // Leave the other version alone, including any edits made since the dialog opened.
      const patch = { ...entry.patch };
      for (const key of taken) delete patch[key];
      if (Object.keys(patch).length)
        entries[index] = { ...entry, base: { ...entry.base, ...reviewed }, patch };
      else entries.splice(index, 1);
    }
    return this.save(entries);
  }
  /** Refusals don't silently discard typed details or keep retrying on every refresh. */
  pause(id: string, reason?: Pause): boolean {
    return this.save(
      this.list().map((entry) => {
        if (entry.id !== id) return entry;
        const { paused: _paused, attempts: _attempts, ...kept } = entry;
        return reason ? { ...kept, paused: reason } : kept;
      }),
    );
  }
  /** An add may reach the contact but stop before the index. Keep what was sent so
   * later edits can still be applied when the index is repaired, even after a reload. */
  beginWrite(entry: OutboxEntry) {
    if (entry.kind !== "create" || entry.source !== "editor" || entry.submitted)
      return { entry, kept: true };
    const started = { ...entry, submitted: entry.data };
    const kept = this.save(this.list().map((item) => (item.id === entry.id ? started : item)));
    return { entry: started, kept };
  }
  queueCreate(url: string, data: ContactData, submitted?: ContactData, source?: Source): boolean {
    return this.save([
      ...this.list().filter((entry) => entry.url !== url),
      {
        id: crypto.randomUUID(),
        kind: "create",
        url,
        data: storedContact(data),
        at: now(),
        ...(source && { source }),
        ...(submitted && { submitted: storedContact(submitted) }),
      },
    ]);
  }
  /**
   * Queue an edit of `url`, whose data as the user saw it was `shown`. It folds into the contact's
   * queued entry unless that entry is `busy` (being written, or already saved) or `saved` by any
   * tab: then it queues behind it.
   */
  queueUpdate(
    url: string,
    patch: ContactPatch,
    shown: ContactData,
    busy: readonly string[] = [],
    source?: Source,
  ): boolean {
    const fields = FIELDS.filter((field) => field in patch);
    const changes = stored(patch, fields);
    const queue = this.list();
    const target = queue.find(
      (entry): entry is Extract<OutboxEntry, { kind: "create" | "update" }> =>
        entry.url === url &&
        (entry.kind === "create" || entry.kind === "update") &&
        !entry.saved &&
        !busy.includes(entry.id),
    );
    const fold = (entry: Extract<OutboxEntry, { kind: "create" | "update" }>): OutboxEntry => {
      if (source === "editor") {
        entry = { ...entry, source };
        delete entry.paused;
      }
      if (entry.kind === "create")
        return { ...entry, data: storedContact(applyContactPatch(contactOf(entry.data), patch)) };
      // The first edit of a field keeps the value the user saw before it as its base.
      const base = stored(explicitPointTypes(shown), fields);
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
            ...(source && { source }),
            base: stored(explicitPointTypes(shown), [...new Set([...fields, "name" as const])]),
            at: now(),
          },
        ];
    return this.save(entries);
  }
  /** Queue a label change; it replaces an earlier queued change of the same label and contact. */
  queueLabel(url: string, label: string, add: boolean, busy: readonly string[] = []): boolean {
    const same = (entry: OutboxEntry) =>
      entry.kind === "label" &&
      entry.url === url &&
      entry.label === label &&
      !entry.saved &&
      !busy.includes(entry.id);
    return this.save([
      ...this.list().filter((entry) => !same(entry)),
      { id: crypto.randomUUID(), kind: "label", url, label, add, at: now() },
    ]);
  }
  /**
   * Queue moving `url` to the trash; `shown` is the contact as the user saw it. Earlier queued
   * changes of the contact stay queued and are saved first, so the trash keeps them. Returns the
   * entry's ID and whether storage kept it.
   */
  queueDelete(url: string, shown: ContactData): { id: string; kept: boolean } {
    const id = crypto.randomUUID();
    const kept = this.save([
      ...this.list(),
      { id, kind: "delete", url, snapshot: storedContact(shown), at: now() },
    ]);
    return { id, kept };
  }
  remove(...ids: string[]): boolean {
    return this.save(this.list().filter((entry) => !ids.includes(entry.id)));
  }
  /**
   * Mark the change `written` saved, for every tab (see `OutboxEntry`'s `saved`), and return true.
   * An edit in another tab may have folded into it while it was written (review r11 L1): then it
   * stays queued as an edit of what is still unsaved, based on the values just written, and this
   * returns false.
   */
  markSaved(written: OutboxEntry): boolean {
    const queue = this.list();
    const stored = queue.find((entry) => entry.id === written.id);
    if (!stored || JSON.stringify(stored) === JSON.stringify(written)) {
      this.save(
        queue.map((entry) => (entry === stored ? { ...entry, saved: true as const } : entry)),
      );
      return true;
    }
    this.save(queue.map((entry) => (entry === stored ? rebased(stored, written) : entry)));
    return false;
  }
  /** Count one more refused attempt to save `id`; returns the new count. */
  attempt(id: string): number {
    let count = 0;
    this.save(
      this.list().map((entry) => {
        if (entry.id !== id) return entry;
        count = (entry.attempts ?? 0) + 1;
        return { ...entry, attempts: count };
      }),
    );
    return count;
  }
  /**
   * The queue as the shell's sync status lists it. `name` gives a contact's shown name, for the
   * changes that do not hold it (label changes).
   */
  describe(name: (url: string) => string | undefined): OutboxItem[] {
    return this.list().map((entry) => {
      const who =
        entry.kind === "create"
          ? entry.data.name
          : entry.kind === "update"
            ? (entry.patch.name ?? entry.base.name)
            : entry.kind === "delete"
              ? entry.snapshot.name
              : name(entry.url);
      return {
        id: entry.id,
        label: `${VERBS[entry.kind]} “${typeof who === "string" ? who : "a contact"}”`,
        where: "Contacts",
        queuedAt: entry.at ? new Date(entry.at) : this.opened,
        state: "pending",
      };
    });
  }
  /** Discard every queued change. */
  clear(): boolean {
    return this.save([]);
  }
  /** What the user sees: the queued contacts and edits over `data`. */
  apply<T extends { people: Snapshot<ContactData>[]; groups: Snapshot<ContactGroupData>[] }>(
    data: T,
  ): T {
    const entries = this.list();
    if (!entries.length) return data;
    // Every queued edit of a contact, in order (a later one may wait behind one being saved).
    let people = data.people.map((person) => {
      let shown = person.data;
      for (const entry of entries) {
        if (entry.url !== person.url) continue;
        if (entry.kind === "update") shown = applyEdits(shown, patchOf(entry.patch));
        else if (entry.kind === "create" && entry.submitted)
          shown = applyContactPatch(
            shown,
            contactEdits(contactOf(entry.submitted), contactOf(entry.data)),
          );
      }
      return shown === person.data ? person : { ...person, data: shown };
    });
    for (const entry of entries) {
      if (entry.kind !== "create" || people.some((person) => person.url === entry.url)) continue;
      people = [
        ...people,
        { url: entry.url, etag: null, dataset: new Store(), data: contactOf(entry.data) },
      ];
    }
    const deleted = new Set(
      entries.flatMap((entry) => (entry.kind === "delete" ? [entry.url] : [])),
    );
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
    // A contact waiting to be trashed is in no list and no label.
    if (deleted.size) {
      people = people.filter((person) => !deleted.has(person.url));
      const kept = (member: string) => !deleted.has(member.replace(/#this$/, ""));
      groups = groups.map((group) => {
        const members = group.data.members ?? [];
        return members.every(kept)
          ? group
          : { ...group, data: { ...group.data, members: members.filter(kept) } };
      });
    }
    return { ...data, people, groups };
  }
}
