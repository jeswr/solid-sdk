// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { birthdayMonthDayOrUndefined, birthdayOrUndefined } from "@jeswr/solid-task-model/contacts";
import type { DatasetCore, Quad, Term } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { clusterContacts, type DedupeContact, planMerges } from "../lib/dedupe";
import {
  normaliseEmail,
  normaliseName,
  normalisePhone,
  validateWebId,
} from "../lib/dedupe/normalise";
import {
  Contact,
  type ContactAddress,
  type ContactData,
  type ContactGroupData,
  contactData,
  type Snapshot,
} from "../lib/model";
import {
  addressKey,
  applyContact,
  MAX_ADDRESSES,
  VCARD,
  validateAddresses,
} from "../lib/model/data";
import { firstTypes, type PointField, pointTypes } from "../lib/points";
import type { ContactsData, MergeOutcome } from "./controller";
import type { StarStorage } from "./data";

/** Single-valued fields the merge review asks about. Contact points and labels are unioned. */
export const MERGE_FIELDS = ["name", "organization", "jobTitle", "note", "webId"] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
/** The kept value per field. An omitted field keeps the primary's value, else a copy's. */
export type MergeSelection = Partial<Record<MergeField, string>>;
export interface MergeOption {
  value: string;
  /** Contact IDs supplying this exact value, in contact ID order. */
  sourceIds: readonly string[];
  /** Several contacts' different notes, one after another. */
  joined?: true;
}
export type MergeChoices = Record<MergeField, readonly MergeOption[]>;

export interface DuplicateReason {
  /** `name` alone is a guess: two people can share a name. */
  kind: "email" | "phone" | "webId" | "name";
  /** The normalised matching key (email, phone, name) or exact WebID. */
  value: string;
}
export interface DuplicateGroup {
  /** Stable while membership is unchanged: the member IDs in UTF-16 order. */
  id: string;
  contactIds: readonly string[];
  reasons: readonly DuplicateReason[];
}

const id = (person: Snapshot<unknown>) => `${person.url}#this`;
const usable = (value: string | undefined): value is string =>
  value?.isWellFormed() === true && value.trim() !== "";

function accepted(values: readonly string[], check: (value: string) => unknown): string[] {
  return values.filter((value) => {
    try {
      check(value);
      return true;
    } catch {
      return false;
    }
  });
}

const TEXT_FIELDS = ["name", "organization", "jobTitle", "note"] as const;
type Projection = DedupeContact & { emails: string[]; phones: string[]; webIds: string[] };

/** An explicit dedupe projection: unsupported contact points simply never match. */
export function dedupeContact(person: Snapshot<ContactData>): Projection {
  const data = person.data;
  const fields: Record<string, string> = {};
  for (const field of TEXT_FIELDS) {
    const value = data[field];
    if (usable(value)) fields[field] = value;
  }
  return {
    id: id(person),
    fields,
    emails: accepted(
      (data.emails ?? []).map((email) => email.replace(/^mailto:/, "")),
      normaliseEmail,
    ),
    phones: accepted(
      (data.phones ?? []).map((phone) => phone.replace(/^tel:/, "")),
      normalisePhone,
    ),
    webIds: accepted(usable(data.webId) ? [data.webId] : [], validateWebId),
  };
}

function identities(contact: Projection): Map<string, DuplicateReason> {
  const keys = new Map<string, DuplicateReason>();
  const add = (kind: DuplicateReason["kind"], value: string) =>
    keys.set(`${kind}:${value}`, { kind, value });
  for (const email of contact.emails) add("email", normaliseEmail(email));
  for (const phone of contact.phones) add("phone", normalisePhone(phone));
  for (const webId of contact.webIds) add("webId", webId);
  return keys;
}

/** Order-independent identity of a "not duplicates" decision. */
export function pairKey(a: string, b: string): string {
  return JSON.stringify(a < b ? [a, b] : [b, a]);
}

/** Names as they are compared: neither letter case nor spacing makes two of them different. */
function nameKey(name: string): string {
  try {
    return normaliseName(name.replace(/\s+/g, " "));
  } catch {
    return "";
  }
}
/**
 * Contacts that share only a name. Those already matched for certain count as one, which the
 * first with that name stands for: merging the certain match first leaves nothing out. Saying that any two of
 * them are different people keeps the two apart.
 */
function sameName(
  people: readonly Snapshot<ContactData>[],
  certain: readonly DuplicateGroup[],
  dismissed: ReadonlySet<string>,
): DuplicateGroup[] {
  const matched = new Map(
    certain.flatMap(({ contactIds }) => contactIds.map((contact) => [contact, contactIds])),
  );
  // By name: each match (or contact on its own), and which of its contacts has the name.
  const buckets = new Map<string, Map<readonly string[], string>>();
  for (const person of [...people].sort((a, b) => (a.url < b.url ? -1 : 1))) {
    const key = nameKey(person.data.name);
    if (!key) continue;
    const contact = id(person);
    const same = matched.get(contact) ?? [contact];
    const bucket = buckets.get(key) ?? new Map();
    if (!bucket.has(same)) bucket.set(same, contact);
    buckets.set(key, bucket);
  }
  const apart = (left: readonly string[], right: readonly string[]) =>
    left.some((a) => right.some((b) => dismissed.has(pairKey(a, b))));
  const groups: DuplicateGroup[] = [];
  for (const [value, bucket] of buckets) {
    let rest = [...bucket.keys()];
    while (rest.length > 1) {
      const together: (readonly string[])[] = [];
      for (const next of rest)
        if (!together.some((other) => apart(other, next))) together.push(next);
      rest = rest.filter((other) => !together.includes(other));
      if (together.length < 2) continue;
      const contactIds = together.map((same) => bucket.get(same) as string).sort();
      groups.push({ id: contactIds.join(" "), contactIds, reasons: [{ kind: "name", value }] });
    }
  }
  return groups;
}
/** Whether a group is only a guess, from the name. */
export const lessCertain = ({ reasons }: DuplicateGroup) =>
  reasons.every(({ kind }) => kind === "name");

/**
 * Likely duplicates: the dedupe library's identity clusters, split wherever the user said two
 * contacts are not duplicates. Members stay together only through undismissed direct matches.
 * Contacts that share only a name come last.
 */
export function findDuplicates(
  people: readonly Snapshot<ContactData>[],
  dismissed: ReadonlySet<string> = new Set(),
): DuplicateGroup[] {
  const contacts = people.map(dedupeContact);
  const byId = new Map(contacts.map((contact) => [contact.id, contact]));
  const groups: DuplicateGroup[] = [];
  for (const cluster of clusterContacts(contacts)) {
    if (cluster.contactIds.length < 2) continue;
    const members = cluster.contactIds.map((member) => ({
      id: member,
      keys: identities(byId.get(member) as Projection),
    }));
    const parent = new Map(members.map((member) => [member.id, member.id]));
    const root = (value: string): string => {
      const next = parent.get(value) as string;
      return next === value ? value : root(next);
    };
    const reasons = new Map<string, Map<string, DuplicateReason>>();
    for (const [index, left] of members.entries()) {
      for (const right of members.slice(index + 1)) {
        if (dismissed.has(pairKey(left.id, right.id))) continue;
        const shared = [...left.keys].filter(([key]) => right.keys.has(key));
        if (!shared.length) continue;
        const [a, b] = [root(left.id), root(right.id)];
        if (a !== b) parent.set(b, a);
        const found = reasons.get(left.id) ?? new Map();
        for (const [key, reason] of shared) found.set(key, reason);
        reasons.set(left.id, found);
      }
    }
    const components = new Map<string, string[]>();
    for (const member of members) {
      const top = root(member.id);
      components.set(top, [...(components.get(top) ?? []), member.id]);
    }
    for (const contactIds of components.values()) {
      if (contactIds.length < 2) continue;
      const shared = new Map<string, DuplicateReason>();
      for (const member of contactIds)
        for (const [key, reason] of reasons.get(member) ?? []) shared.set(key, reason);
      groups.push({
        id: contactIds.join(" "),
        contactIds,
        reasons: [...shared.keys()].sort().map((key) => shared.get(key) as DuplicateReason),
      });
    }
  }
  const names = new Map(people.map((person) => [id(person), person.data.name]));
  const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
  return [...groups, ...sameName(people, groups, dismissed)].sort(
    (a, b) =>
      Number(lessCertain(a)) - Number(lessCertain(b)) ||
      collator.compare(
        names.get(a.contactIds[0] as string) as string,
        names.get(b.contactIds[0] as string) as string,
      ) ||
      a.id.localeCompare(b.id),
  );
}

/** The distinct values offered for each reviewed field, from the library's merge plan. */
export function mergeChoices(people: readonly Snapshot<ContactData>[]): MergeChoices {
  // The reviewed contacts are one merge even if a refresh broke their identity link; a shared
  // reserved-domain key keeps them in a single plan. Its identity union is never used.
  const plan = planMerges(
    people.map((person) => {
      const contact = dedupeContact(person);
      return { ...contact, emails: [...contact.emails, "merge@review.invalid"] };
    }),
  )[0];
  const choices: MergeChoices = { name: [], organization: [], jobTitle: [], note: [], webId: [] };
  if (!plan) return choices;
  for (const field of TEXT_FIELDS) {
    const winner = plan.fields[field];
    if (!winner) continue;
    const conflict = plan.conflicts.find((entry) => entry.field === field);
    choices[field] = [winner, ...(conflict?.alternatives ?? [])];
  }
  choices.webId = plan.webIds;
  choices.note = withBothNotes(choices.note);
  return choices;
}
/** Different notes are kept together unless the person chooses one, so none is lost unasked. */
function withBothNotes(notes: readonly MergeOption[]): readonly MergeOption[] {
  if (notes.length < 2) return notes;
  // One that holds all of another already keeps both.
  const whole = notes.filter(
    ({ value }) => !notes.some((other) => other.value !== value && other.value.includes(value)),
  );
  const all = {
    value: whole.map(({ value }) => value).join("\n\n"),
    sourceIds: notes.flatMap(({ sourceIds }) => sourceIds).sort(),
  };
  return [
    whole.length > 1 ? { ...all, joined: true } : all,
    ...notes.filter(({ value }) => value !== all.value),
  ];
}

/** Defaults to the primary's values; otherwise the library's winner, so no field goes empty. */
export function defaultSelection(choices: MergeChoices, primary: string): MergeSelection {
  const selection: MergeSelection = {};
  for (const field of MERGE_FIELDS) {
    const options = choices[field];
    const own = options.find((option) => option.sourceIds.includes(primary));
    const value = (own ?? options[0])?.value;
    if (value !== undefined) selection[field] = value;
  }
  return selection;
}

function union(values: readonly string[], key: (value: string) => string): string[] {
  const seen = new Map<string, string>();
  for (const value of values) {
    let normalised: string;
    try {
      normalised = key(value);
    } catch {
      normalised = value;
    }
    if (!seen.has(normalised)) seen.set(normalised, value);
  }
  return [...seen.values()];
}

function validAddress(address: ContactAddress): boolean {
  try {
    validateAddresses([address]);
    return true;
  } catch {
    return false;
  }
}

const sameTypes = (left: readonly string[] = [], right: readonly string[]) =>
  [...left].sort().join(" ") === [...right].sort().join(" ");
const birthdayOf = (data: ContactData) => data.birthday ?? data.birthdayMonthDay;
/** What each kept phone or email is for: what the first contact that says so says. */
function mergedTypes(all: readonly ContactData[], field: PointField, kept: readonly string[]) {
  const kind = field === "phones" ? "phone" : "email";
  return Object.fromEntries(
    kept.map((value) => {
      const types = all.flatMap((data) =>
        (data[field] ?? [])
          .filter((other) => pointKey(kind, other) === pointKey(kind, value))
          .map((other) => pointTypes(data, field, other)),
      );
      return [value, [...(types.find((list) => list.length) ?? [])]];
    }),
  );
}

/** The primary keeps its own spelling first; equal normalised contact points appear once. */
export function mergeContactData(
  primary: ContactData,
  others: readonly ContactData[],
  selection: MergeSelection,
): ContactData {
  const all = [primary, ...others];
  const emails = union(
    all.flatMap((data) => data.emails ?? []),
    (email) => normaliseEmail(email.replace(/^mailto:/, "")),
  );
  const phones = union(
    all.flatMap((data) => data.phones ?? []),
    (phone) => normalisePhone(phone.replace(/^tel:/, "")),
  );
  const merged: ContactData = { ...primary, name: selection.name ?? primary.name };
  for (const field of ["organization", "jobTitle", "note", "webId"] as const) {
    // Unselected fields keep the primary's value, else a copy's, rather than going empty.
    const value =
      selection[field] ??
      primary[field] ??
      others.find((data) => data[field] !== undefined)?.[field];
    if (value === undefined) delete merged[field];
    else merged[field] = value;
  }
  // The primary's own birthday and photo stay; a copy fills in one it doesn't have.
  if (primary.photo === undefined) {
    const photo = others.find((data) => data.photo !== undefined)?.photo;
    if (photo !== undefined) merged.photo = photo;
  }
  if (!birthdayOf(primary)) {
    const birthday = others.map(birthdayOf).find((value) => value !== undefined);
    if (birthday?.startsWith("--")) merged.birthdayMonthDay = birthday;
    else if (birthday) merged.birthday = birthday;
  }
  if (emails.length) merged.emails = emails;
  if (phones.length) merged.phones = phones;
  const emailTypes = mergedTypes(all, "emails", emails);
  const phoneTypes = mergedTypes(all, "phones", phones);
  // Written out unless the primary says the same of them without it: the usual types mean nothing
  // on a contact from before there were labels, and something on a newer one.
  if (
    all.some((data) => data.emailTypes ?? data.phoneTypes) ||
    emails.some((value) => !sameTypes(emailTypes[value], pointTypes(primary, "emails", value))) ||
    phones.some((value) => !sameTypes(phoneTypes[value], pointTypes(primary, "phones", value)))
  ) {
    if (emails.length) merged.emailTypes = emailTypes;
    if (phones.length) merged.phoneTypes = phoneTypes;
    Object.assign(merged, firstTypes(primary, merged));
  }
  const websites = [...new Set(all.flatMap((data) => data.websites ?? []))].filter(
    (website) => website !== merged.webId,
  );
  if (websites.length) merged.websites = websites;
  else delete merged.websites;
  // AUTHORED-BY Claude Opus 5.5
  // The primary keeps all of its own addresses, even past the limits (another app may have
  // written them). A copy adds each new, valid address while there is room; the rest stay on
  // the copy and show up as losses in review.
  const addresses: ContactAddress[] = [...(primary.addresses ?? [])];
  const seen = new Set(addresses.map((address) => addressKey([address])));
  for (const address of others.flatMap((data) => data.addresses ?? [])) {
    const key = addressKey([address]);
    if (seen.has(key) || addresses.length >= MAX_ADDRESSES || !validAddress(address)) continue;
    seen.add(key);
    addresses.push(address);
  }
  if (addresses.length) merged.addresses = addresses;
  return merged;
}

/** The merged person document: the primary's RDF, with only the merged fields reconciled. */
export function mergedDocument(person: Snapshot<ContactData>, data: ContactData): Store {
  const dataset = new Store([...person.dataset]);
  applyContact(new Contact(id(person), dataset, DataFactory), data);
  return dataset;
}

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
/** Retired or reviewed with the merge: identity, membership, creation date and chosen fields. */
const RETIRED = new Set([
  `${VCARD}fn`,
  `${VCARD}note`,
  `${VCARD}organization-name`,
  `${VCARD}title`,
  `${VCARD}inAddressBook`,
  `${VCARD}hasUID`,
  "http://purl.org/dc/terms/created",
]);
const POINTS: Record<string, string> = {
  [`${VCARD}hasEmail`]: "email",
  [`${VCARD}hasTelephone`]: "phone",
  [`${VCARD}url`]: "website",
  [`${VCARD}hasURL`]: "website",
};
const NAMED: Record<string, string> = {
  [`${VCARD}bday`]: "birthday",
  [`${VCARD}anniversary`]: "anniversary",
  [`${VCARD}hasPhoto`]: "photo",
  [`${VCARD}nickname`]: "nickname",
  [`${VCARD}role`]: "role",
};
const local = (iri: string) => iri.replace(/^.*[#/]/, "") || iri;

function pointValue(dataset: DatasetCore, node: Term): string {
  if (node.termType !== "BlankNode") return node.value;
  const [value] = dataset.match(node, DataFactory.namedNode(`${VCARD}value`));
  return value?.object.value ?? "";
}
function pointKey(kind: string, value: string): string {
  try {
    if (kind === "email") return normaliseEmail(value.replace(/^mailto:/, ""));
    if (kind === "phone") return normalisePhone(value.replace(/^tel:/, ""));
  } catch {
    // Unsupported spellings only match themselves.
  }
  return value;
}
const isWebIdNode = (dataset: DatasetCore, node: Term) =>
  dataset.match(node, DataFactory.namedNode(RDF_TYPE), DataFactory.namedNode(`${VCARD}WebId`))
    .size > 0;

/**
 * What deleting `duplicate` would discard, like the migration's lossless check: every RDF
 * statement the merged primary does not carry. Identity, creation date and the reviewed fields
 * (name, organisation, note, WebID) are deliberate choices and are not listed.
 */
export function mergeLosses(merged: DatasetCore, primaryId: string, duplicate: Snapshot<unknown>) {
  const subject = id(duplicate);
  const source = duplicate.dataset;
  const losses = new Set<string>();
  // Stores may mint fresh Quad objects per match, so compare statements by their terms.
  const covered = new Set<string>();
  const key = (quad: Quad) =>
    JSON.stringify(
      [quad.subject, quad.predicate, quad.object]
        .map((t) => [t.termType, t.value])
        .concat(
          quad.object.termType === "Literal"
            ? [[quad.object.language, quad.object.datatype.value]]
            : [],
        ),
    );
  // Whole subtrees below a lost edge belong to that loss (e.g. an address's parts).
  const cover = (term: Term) => {
    if (term.termType !== "BlankNode") return;
    for (const quad of source.match(term)) {
      if (covered.has(key(quad))) continue;
      covered.add(key(quad));
      cover(quad.object);
    }
  };
  const target = DataFactory.namedNode(primaryId);
  const keptContact = new Contact(primaryId, merged, DataFactory);
  const mergedData = contactData(keptContact);
  const copy = contactData(new Contact(subject, source, DataFactory));
  // The merged contact takes a birthday or photo it lacks from a copy, so that one is not lost.
  const carried = ({ predicate, object }: Quad) =>
    (predicate.value === `${VCARD}bday` &&
      birthdayOf(mergedData) !== undefined &&
      birthdayOf(mergedData) ===
        (birthdayOrUndefined(object.value) ?? birthdayMonthDayOrUndefined(object.value))) ||
    (predicate.value === `${VCARD}hasPhoto` &&
      object.termType === "NamedNode" &&
      keptContact.photo === object.value);
  const keptAddresses = new Map(
    keptContact.addressEntries.map(({ node, address }) => [addressKey([address]), node]),
  );
  const copyAddresses = new Map(
    new Contact(subject, source, DataFactory).addressEntries.map(({ node, address }) => [
      node.value + node.termType,
      addressKey([address]),
    ]),
  );
  for (const quad of source.match(DataFactory.namedNode(subject))) {
    covered.add(key(quad));
    const predicate = quad.predicate.value;
    if (RETIRED.has(predicate)) continue;
    if (predicate === RDF_TYPE) {
      if (quad.object.value !== `${VCARD}Individual`)
        losses.add(`type ${local(quad.object.value)}`);
      continue;
    }
    if (predicate === `${VCARD}hasAddress`) {
      cover(quad.object);
      const copyKey = copyAddresses.get(quad.object.value + quad.object.termType);
      const kept = copyKey === undefined ? undefined : keptAddresses.get(copyKey);
      if (!kept) {
        losses.add("address");
        continue;
      }
      // A detail survives when the kept node carries it (address text compared trimmed).
      for (const detail of source.match(quad.object)) {
        const part = detail.predicate.value;
        const object =
          detail.object.termType === "Literal"
            ? DataFactory.literal(
                detail.object.value.trim(),
                detail.object.language || detail.object.datatype,
              )
            : detail.object;
        if (merged.match(kept, detail.predicate, object).size) continue;
        losses.add(
          part === RDF_TYPE
            ? `${local(detail.object.value)} label on address`
            : `${local(part)} on address`,
        );
      }
      continue;
    }
    if (carried(quad)) {
      cover(quad.object);
      continue;
    }
    const kind = POINTS[predicate];
    if (!kind) {
      losses.add(NAMED[predicate] ?? local(predicate));
      cover(quad.object);
      continue;
    }
    cover(quad.object);
    if (kind === "website" && isWebIdNode(source, quad.object)) continue;
    const value = pointValue(source, quad.object);
    const wanted = pointKey(kind, value);
    const kept = [...merged.match(target, quad.predicate)].find(
      (edge) => pointKey(kind, pointValue(merged, edge.object)) === wanted,
    )?.object;
    const shown = value.replace(/^(mailto|tel):/, "");
    if (!kept) {
      losses.add(`${kind} ${shown}`.trim());
      continue;
    }
    if (quad.object.termType !== "BlankNode") continue;
    for (const detail of source.match(quad.object)) {
      if (detail.predicate.value === `${VCARD}value`) continue;
      const same = merged.match(kept, detail.predicate, detail.object).size > 0;
      if (same) continue;
      // What an old contact says of every phone and email, whatever they are, is no loss.
      const field = kind === "email" ? "emails" : "phones";
      if (
        detail.predicate.value === RDF_TYPE &&
        kind !== "website" &&
        !pointTypes(copy, field, value).length
      )
        continue;
      losses.add(
        detail.predicate.value === RDF_TYPE
          ? `${local(detail.object.value)} label on ${kind} ${shown}`
          : `${local(detail.predicate.value)} on ${kind} ${shown}`,
      );
    }
  }
  for (const quad of source) {
    if (!covered.has(key(quad))) {
      losses.add("other data in the contact's document");
      break;
    }
  }
  return [...losses].sort();
}

/** Optimistic view of a merge, replaced by the pod's state once the write settles. */
export function applyMerge(
  data: ContactsData,
  primary: string,
  duplicates: readonly string[],
  selection: MergeSelection,
): ContactsData {
  const others = data.people.filter((person) => duplicates.includes(id(person)));
  const groups = data.groups.map((group): Snapshot<ContactGroupData> => {
    const members = group.data.members ?? [];
    const joined = members.some((member) => duplicates.includes(member));
    return {
      ...group,
      data: {
        ...group.data,
        members: [
          ...new Set([
            ...members.filter((member) => !duplicates.includes(member)),
            ...(joined ? [primary] : []),
          ]),
        ],
      },
    };
  });
  return {
    ...data,
    people: data.people.flatMap((person) => {
      if (duplicates.includes(id(person))) return [];
      if (id(person) !== primary) return [person];
      const merged = mergeContactData(
        person.data,
        others.map((other) => other.data),
        selection,
      );
      return [{ ...person, data: merged }];
    }),
    groups,
  };
}

/**
 * "Not duplicates" decisions are app preferences: this is the copy on this device, which shows at
 * once and holds those that the person's storage doesn't have yet (`not-duplicates.ts`).
 */
export function dismissedKey(webId: string) {
  return `solid-suite:contacts:not-duplicates:${webId}`;
}
export function readDismissed(storage: StarStorage, webId: string): Set<string> {
  try {
    const value: unknown = JSON.parse(storage.getItem(dismissedKey(webId)) ?? "[]");
    return new Set(
      Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : [],
    );
  } catch {
    return new Set();
  }
}
/** Records every pair in the group. A newly matching contact can still form a new group. */
export function dismissGroup(
  storage: StarStorage,
  webId: string,
  dismissed: ReadonlySet<string>,
  contactIds: readonly string[],
): Set<string> {
  const next = new Set(dismissed);
  for (const [index, left] of contactIds.entries())
    for (const right of contactIds.slice(index + 1)) next.add(pairKey(left, right));
  keepDismissed(storage, webId, next);
  return next;
}
export function keepDismissed(storage: StarStorage, webId: string, pairs: ReadonlySet<string>) {
  storage.setItem(dismissedKey(webId), JSON.stringify([...pairs]));
}

/** Only claim what the outcome guarantees. */
export function mergeFailureMessage(outcome: MergeOutcome, names: string): string {
  switch (outcome) {
    case "unchanged":
      return `Could not merge ${names}. No contacts were changed.`;
    case "pending":
      return `The merge of ${names} was interrupted. It will finish when Contacts loads again: retry or reload.`;
    case "conflict":
      return `Could not finish merging ${names} because a contact changed elsewhere. Contacts not yet merged were kept.`;
    default:
      return `Could not confirm the merge of ${names}. Reload Contacts to check the result.`;
  }
}
