// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { normaliseEmail, normalisePhone } from "./dedupe/normalise";
import {
  contactFormData,
  contactFormDefaults,
  contactFormSchemaFor,
  emptyPoint,
  phoneToStore,
  secureContactUrl,
  shownPhone,
  websiteToStore,
} from "./form-schema";
import type { ContactAddress, ContactData } from "./model";
import { MAX_ADDRESSES } from "./model/data";
import { formatPhoneNumber, keepPhone, type PhoneRegion } from "./phone";
import { type PointField, pointTypes } from "./points";
import {
  channelName,
  channelTypes,
  decodeFile,
  describeDetail,
  type ReadVCard,
  readCsvContacts,
  readDate,
  readVCards,
  serializeVCards,
  type VCardAddress,
  type VCardField,
} from "./vcard";

/** Something in the file that a contact has no field for, written in its note. */
export interface KeptInNote {
  kind: KeptKind;
  line: string;
}
/** What the note can hold, one and several, as the summary counts them. */
export const KEPT_KINDS = {
  website: ["website", "websites"],
  websiteName: ["website name", "website names"],
  birthday: ["birthday", "birthdays"],
  phone: ["phone number", "phone numbers"],
  phoneType: ["phone name", "phone names"],
  emailType: ["email name", "email names"],
  email: ["email address", "email addresses"],
  address: ["address", "addresses"],
  nickname: ["nickname", "nicknames"],
  other: ["other detail", "other details"],
} as const;
export type KeptKind = keyof typeof KEPT_KINDS;

export interface ImportRow {
  data: ContactData;
  /** The labels (vCard CATEGORIES) the file gives this contact. */
  labels: string[];
  /** What isn't imported at all, or stops this contact from being imported. */
  warnings: string[];
  /** The people who are probably this one. */
  duplicates: string[];
  /** Others who have one of these phone numbers, such as a shared switchboard. */
  sharedPhone: string[];
  kept: KeptInNote[];
  /** The picture inside the file, in base64. */
  photo?: string;
  include: boolean;
  valid: boolean;
}
function key(value: string, phone: boolean): string | undefined {
  try {
    return phone
      ? normalisePhone(value.replace(/^tel:/i, ""))
      : normaliseEmail(value.replace(/^mailto:/i, ""));
  } catch {
    return undefined;
  }
}
const KEYED = ["emails", "phones"] as const;
const keysOf = (data: ContactData, field: (typeof KEYED)[number]) =>
  new Set(
    (data[field] ?? [])
      .map((value) => key(value, field === "phones"))
      .filter((value) => value !== undefined),
  );
export function duplicateContacts(
  data: ContactData,
  existing: readonly ContactData[],
  phones = true,
): ContactData[] {
  return existing.filter((person) =>
    KEYED.some((field) => {
      if (field === "phones" && !phones) return false;
      const keys = keysOf(data, field);
      return [...keysOf(person, field)].some((value) => keys.has(value));
    }),
  );
}

/** Look up a single detail as it is typed. Build once per address book change, not per keystroke. */
export function contactLookup<T extends { url: string; data: ContactData }>(
  people: readonly T[],
  omit: string,
  region?: PhoneRegion,
) {
  const index = new Map<string, T[]>();
  const point = (field: PointField, value: string) => {
    // As with scanning, compare local and international numbers including the extension.
    const normal =
      field === "phones" ? phoneToStore(shownPhone(value), { region }) : key(value, false);
    return normal && `${field} ${normal}`;
  };
  const add = (value: string, person: T) => {
    const matches = index.get(value);
    if (matches) matches.push(person);
    else index.set(value, [person]);
  };
  for (const person of people) {
    if (person.url === omit) continue;
    if (person.data.webId) add(`account ${person.data.webId}`, person);
    for (const field of KEYED) {
      const values = new Set(person.data[field]?.map((value) => point(field, value)));
      for (const value of values) if (value) add(value, person);
    }
  }
  return (field: PointField | "webId", value: string): readonly T[] => {
    if (!value) return [];
    const normal = field === "webId" ? `account ${value}` : point(field, value);
    return normal ? (index.get(normal) ?? []) : [];
  };
}
/** A stored number as it is shown, or its digits when its country's plan isn't known. */
function displayNumber(number: string): string {
  try {
    return formatPhoneNumber(number, "international");
  } catch {
    return shownPhone(number);
  }
}
const nameWords = (name: string) => {
  const words = name.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "");
  return new Set(words.match(/[\p{L}\p{N}]+/gu) ?? []);
};
/** Named after a number or an email address, for want of a name. */
const isNameless = (name: string) => name.includes("@") || !/\p{L}/u.test(name);
/** Whether two names may be one person's: "Jo Smith" and "Dr Jo Anne Smith", or no name at all. */
function sameName(left: string, right: string): boolean {
  if (isNameless(left) || isNameless(right)) return true;
  const [one, other] = [nameWords(left), nameWords(right)];
  const within = (few: Set<string>, many: Set<string>) => [...few].every((word) => many.has(word));
  return within(one, other) || within(other, one);
}
const bare = (value: string) => value.replace(/^(?:mailto|tel):/i, "");

/** How many contacts with one email or phone are compared, so that a switchboard's number is quick. */
const MOST_ALIKE = 50;

/** The contacts met so far, found by email, phone or name without going through all of them. */
class KnownContacts {
  private found = new Map<string, ContactData[]>();
  private keys(data: ContactData) {
    const phones = [...keysOf(data, "phones")].map((value) => `phone ${value}`);
    const emails = [...keysOf(data, "emails")].map((value) => `email ${value}`);
    // Someone with only a name is known by it.
    const alone = !data.phones?.length && !data.emails?.length;
    const name = `name ${[...nameWords(data.name)].join(" ")}`;
    // Someone of the same name is found however many others share the number.
    const both = phones.map((phone) => `${phone} ${name}`);
    return { phones: [...both, ...phones], emails: alone ? [name] : emails };
  }
  add(data: ContactData) {
    const { phones, emails } = this.keys(data);
    for (const value of [...phones, ...emails]) {
      const people = this.found.get(value);
      if (people && people.length < MOST_ALIKE) people.push(data);
      else if (people) continue;
      else this.found.set(value, [data]);
    }
  }
  /** An email makes two contacts one person. A phone does only when the names agree too. */
  match(data: ContactData) {
    const { phones, emails } = this.keys(data);
    const people = (keys: string[]) =>
      new Set(keys.flatMap((value) => this.found.get(value) ?? []));
    const duplicates = people(emails);
    const shared: ContactData[] = [];
    for (const person of people(phones))
      if (duplicates.has(person)) continue;
      else if (sameName(data.name, person.name)) duplicates.add(person);
      else shared.push(person);
    const names = (list: Iterable<ContactData>) => [...list].map((person) => person.name);
    return { duplicates: names(duplicates), sharedPhone: names(shared) };
  }
}
// AUTHORED-BY Claude Opus 5.5
const words = (parts: readonly string[]) =>
  parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
/** PO box and extended address fold into the street lines; TYPE=home/work becomes the kind. */
export function vcardAddress(field: VCardField<VCardAddress>): ContactAddress | undefined {
  const { poBox, extended, street, locality, region, postalCode, country } = field.value;
  const address: ContactAddress = {};
  const lines = [...poBox, ...extended, ...street].map((line) => line.trim()).filter(Boolean);
  if (lines.length) address.street = lines.join("\n");
  for (const [key, parts] of [
    ["locality", locality],
    ["region", region],
    ["postalCode", postalCode],
    ["country", country],
  ] as const) {
    const value = words(parts);
    if (value) address[key] = value;
  }
  if (!Object.keys(address).length) return undefined;
  const types = field.parameters.TYPE ?? [];
  if (types.includes("work")) address.kind = "work";
  else if (types.includes("home")) address.kind = "home";
  return address;
}
function adr(address: ContactAddress): VCardField<VCardAddress> {
  const part = (value: string | undefined) => (value ? [value] : []);
  return {
    value: {
      poBox: [],
      extended: [],
      street: address.street ? address.street.split("\n") : [],
      locality: part(address.locality),
      region: part(address.region),
      postalCode: part(address.postalCode),
      country: part(address.country),
    },
    parameters: address.kind ? { TYPE: [address.kind] } : {},
  };
}

/** The vCard type on a URL that is the person's Solid account, as this app exports it. */
const ACCOUNT_TYPE = "webid";
const present = (values: readonly string[]) => values.map((v) => v.trim()).filter(Boolean);
/** The groups Google puts everyone in, which say nothing about anyone. */
const EVERYONE = /^(?:\* )?my ?contacts$/i;

/** The best name a card gives: its own, then a nickname, company, email or phone. */
function cardName(card: ReadVCard): string {
  const { prefixes, given, additional, family, suffixes } = card.n ?? {};
  const name = words([prefixes, given, additional, family, suffixes].flatMap((part) => part ?? []));
  const [email] = present(card.emails.map(({ value }) => bare(value)));
  const [phone] = present(card.tels.map(({ value }) => bare(value)));
  const [company] = present(card.org ?? []);
  return card.fn.trim() || name || card.details.nickname || company || email || phone || "";
}

/** One card as a contact. What it has no field for goes in its note, line by line. */
function importedContact(card: ReadVCard, region: PhoneRegion | undefined) {
  const { shape } = contactFormSchemaFor(undefined, undefined, { region });
  const { details } = card;
  const data: ContactData = { name: cardName(card) };
  const kept: KeptInNote[] = [];
  const warnings: string[] = [];
  const keep = (kind: KeptKind, label: string, value: string) =>
    kept.push({ kind, line: `${label}: ${value}` });
  const labelOf = (group: string | undefined) => details.labels[group?.toLowerCase() ?? ""];

  // A shorter display name must not lose the rest of the name.
  const full = words([card.n?.given, card.n?.additional, card.n?.family].flatMap((p) => p ?? []));
  const shown = nameWords(data.name);
  if ([...nameWords(full)].some((word) => !shown.has(word))) keep("other", "Full name", full);

  const emails = new Map<string, string[]>();
  for (const { value, parameters, group } of card.emails) {
    const email = bare(value.trim());
    if (!email) continue;
    const name = channelName("email", parameters.TYPE ?? [], labelOf(group));
    if (!shape.emails.safeParse([{ ...emptyPoint(), value: email }]).success) {
      keep("email", name ?? "Email", email);
      continue;
    }
    const { types, own } = channelTypes(parameters.TYPE ?? [], labelOf(group));
    if (!emails.has(`mailto:${email}`)) emails.set(`mailto:${email}`, types);
    if (own) keep("emailType", own, email);
  }
  if (emails.size) {
    data.emails = [...emails.keys()];
    data.emailTypes = Object.fromEntries(emails);
  }

  const phones = new Map<string, string[]>();
  for (const { value, parameters, group } of card.tels) {
    const phone = bare(value.trim());
    if (!phone) continue;
    const name = channelName("phone", parameters.TYPE ?? [], labelOf(group));
    // A number, or a code such as *100#. Two numbers in one, or half of one, are for the note.
    const dialled = phone.replace(/%23/g, "#");
    const stored =
      keepPhone(dialled, region) || /^[*#][\d*#]{1,19}$/.test(dialled)
        ? phoneToStore(dialled, { region })
        : undefined;
    if (!stored) {
      keep("phone", name ?? "Phone", phone);
      continue;
    }
    const tel = `tel:${stored}`;
    const { types, own } = channelTypes(parameters.TYPE ?? [], labelOf(group));
    if (!phones.has(tel)) phones.set(tel, types);
    if (own) keep("phoneType", own, displayNumber(stored));
  }
  if (phones.size) {
    data.phones = [...phones.keys()];
    data.phoneTypes = Object.fromEntries(phones);
  }

  const addresses: ContactAddress[] = [];
  for (const address of card.addresses.map(vcardAddress)) {
    if (!address) continue;
    const { addresses: rows } = contactFormDefaults({ name: "", addresses: [address] });
    if (addresses.length < MAX_ADDRESSES && shape.addresses.safeParse(rows).success)
      addresses.push(address);
    else {
      const { kind, ...parts } = address;
      keep("address", "Address", Object.values(parts).join(", ").replaceAll("\n", ", "));
    }
  }
  if (addresses.length) data.addresses = addresses;

  const organization = present(card.org ?? []).join("; ");
  if (organization) data.organization = organization;
  if (card.title?.trim()) data.jobTitle = card.title.trim();
  if (details.nickname && details.nickname !== data.name)
    keep("nickname", "Nickname", details.nickname);
  for (const { value, parameters, group } of card.urls ?? []) {
    // Google escapes the colon, which no version asks for.
    const url = value.trim().replaceAll("\\:", ":");
    if (!url) continue;
    // A web address is a website unless the file says that it is the person's account.
    const account = parameters.TYPE?.includes(ACCOUNT_TYPE);
    if (account && data.webId === undefined && secureContactUrl(url)) data.webId = url;
    else if (account) keep("other", "Solid account", url);
    else {
      const website = websiteToStore(url);
      // One without its https:// is still a website; anything else is only text.
      if (website) {
        data.websites = [...new Set([...(data.websites ?? []), website])];
        const own = labelOf(group);
        if (own && !/^(?:home ?page|website|url|profile|home|work|other|custom)$/i.test(own))
          keep("websiteName", own, url);
        continue;
      }
      const [label] = describeDetail({
        name: "Website",
        value: url,
        types: [],
        label: labelOf(group)?.replace(/^home ?page$/i, "Website") ?? "Website",
      });
      keep("website", label, url);
    }
  }
  if (card.bday?.trim()) {
    const { date, monthDay, text } = readDate(card.bday);
    if (date) data.birthday = date;
    else if (monthDay) data.birthdayMonthDay = monthDay;
    else keep("birthday", "Birthday", text);
  }
  if (card.photo !== undefined && !details.photo) {
    if (secureContactUrl(card.photo)) data.photo = card.photo;
    else keep("other", "Photo", card.photo);
  }
  const binary: string[] = [];
  for (const detail of details.other) {
    const [label, value] = describeDetail(detail);
    if (value) keep("other", label, value);
    else binary.push(label.toLowerCase());
  }
  if (binary.length)
    warnings.push(`Can't be kept here: ${binary.join(", ")}. Keep the original file.`);
  // The same order in every note, the most useful first.
  const order = Object.keys(KEPT_KINDS);
  kept.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const note = card.note?.trim();
  const lines = [...new Set(kept.map(({ line }) => line))].join("\n");
  if (note || lines) data.note = present([note ?? "", lines]).join("\n\n");
  return { data, kept, warnings };
}

/** The contacts in some files, before anything is compared or chosen. */
export interface ContactSource {
  cards: ReadVCard[];
  /** Contacts that could not be read. */
  skipped: number;
  /** How dates such as 2/1/1980 were read. */
  dates?: "day" | "month";
}
/** Countries that write the day first, and those that write the month first. */
const daysFirst = (region: PhoneRegion | undefined) => region && region !== "US" && region !== "CA";

/** The contacts in one file's text: vCards, or a table from Google Contacts or Outlook. */
export function readContacts(text: string, region?: PhoneRegion): ContactSource {
  if (!text.trim() || /^\s*BEGIN:VCARD/i.test(text)) return readVCards(text);
  return { ...readCsvContacts(text, daysFirst(region)), skipped: 0 };
}
export interface ContactFile {
  name: string;
  bytes: Uint8Array;
}
/** Read several files as one address book. Names the ones that hold no contacts. */
export function readContactFiles(
  files: readonly ContactFile[],
  region?: PhoneRegion,
): ContactSource & { unreadable: string[] } {
  const all: ContactSource & { unreadable: string[] } = { cards: [], skipped: 0, unreadable: [] };
  for (const { name, bytes } of files) {
    let source: ContactSource | undefined;
    try {
      source = readContacts(decodeFile(bytes), region);
    } catch {
      // Named below, with files that are empty.
    }
    if (!source?.cards.length && !source?.skipped) all.unreadable.push(name);
    if (!source) continue;
    for (const card of source.cards) all.cards.push(card);
    all.skipped += source.skipped;
    if (source.dates) all.dates = source.dates;
  }
  return all;
}

export interface ImportPreview {
  rows: ImportRow[];
  /** Cards in the file that could not be read, so have no row. */
  skipped: number;
  /** Groups in the file with none of its contacts in them: there is nothing to import. */
  emptyGroups: number;
  dates?: "day" | "month";
}
const memberKey = (value: string) => value.replace(/^(?:mailto:|urn:uuid:)/i, "").toLowerCase();

/**
 * The contacts to choose from, each with what can be kept of it: what has no field here goes in
 * its note. A contact is chosen unless it can't be saved or is probably someone already known
 * (in `existing`, or earlier in the file). `region` is the country that numbers without a country
 * code are read in. A group becomes a label on its members.
 */
export function previewContacts(
  source: ContactSource,
  existing: readonly ContactData[],
  region?: PhoneRegion,
): ImportPreview {
  const known = new KnownContacts();
  for (const person of existing) known.add(person);
  const people = source.cards.filter((card) => !card.details.members);
  const byMember = new Map<string, ImportRow>();
  // Relations between cards are written as the other card's identifier.
  const names = new Map(
    people.flatMap((card) =>
      card.details.uid ? [[memberKey(card.details.uid), cardName(card)] as const] : [],
    ),
  );
  const rows = people.map((card): ImportRow => {
    const other = card.details.other.flatMap((detail) => {
      if (!/^urn:uuid:/i.test(detail.value)) return [detail];
      const value = names.get(memberKey(detail.value));
      return value ? [{ ...detail, value }] : [];
    });
    const { data, kept, warnings } = importedContact(
      { ...card, details: { ...card.details, other } },
      region,
    );
    // The numbers were read above; the form's own check of them is stricter.
    const phone = { region, stored: (data.phones ?? []).map(shownPhone) };
    const schema = contactFormSchemaFor(undefined, undefined, phone);
    const validation = schema.safeParse(contactFormDefaults(data));
    if (validation.success) Object.assign(data, contactFormData(validation.data, schema, phone));
    else warnings.push(...validation.error.issues.map((issue) => issue.message));
    const { duplicates, sharedPhone } = known.match(data);
    known.add(data);
    const row: ImportRow = {
      data,
      labels: present(card.categories)
        .filter((label) => !EVERYONE.test(label))
        .map((label) => (label === "starred" ? "Starred" : label.replace(/^\* /, ""))),
      warnings,
      duplicates,
      sharedPhone,
      kept,
      ...(card.details.photo ? { photo: card.details.photo } : {}),
      valid: validation.success,
      include: validation.success && !duplicates.length,
    };
    for (const member of [card.details.uid ?? "", ...(data.emails ?? [])])
      if (member) byMember.set(memberKey(member), row);
    return row;
  });
  let emptyGroups = 0;
  for (const { fn, details } of source.cards) {
    if (!details.members) continue;
    const members = details.members.flatMap((member) => byMember.get(memberKey(member)) ?? []);
    const label = fn.trim();
    if (!label || !members.length) emptyGroups++;
    else
      for (const row of new Set(members)) if (!row.labels.includes(label)) row.labels.push(label);
  }
  return {
    rows,
    skipped: source.skipped,
    emptyGroups,
    ...(source.dates ? { dates: source.dates } : {}),
  };
}
/** The contacts in a file's text, ready to choose from. */
export function previewVcards(
  text: string,
  existing: readonly ContactData[],
  region?: PhoneRegion,
): ImportPreview {
  const source = readContacts(text, region);
  if (!source.cards.length) throw new Error("No contacts were found in these vCard files.");
  return previewContacts(source, existing, region);
}

/** Whether the person should look at this one before it is imported, or left out. */
export const needsCheck = (row: ImportRow) => row.duplicates.length > 0 || row.warnings.length > 0;
/** "1 contact", "2 contacts". */
export const count = (number: number, one: string, many = `${one}s`) =>
  `${number.toLocaleString("en-GB")} ${number === 1 ? one : many}`;
/** Who won't be imported, by name, and why. Counted before the import, and told again after it. */
export function leftOut(rows: readonly ImportRow[]) {
  const names = (list: readonly ImportRow[]) =>
    list.map((row) => row.data.name || "Unnamed contact");
  const out = rows.filter((row) => !row.include);
  const invalid = out.filter((row) => !row.valid);
  const known = out.filter((row) => row.valid && row.duplicates.length);
  const unticked = out.filter((row) => row.valid && !row.duplicates.length);
  return { known: names(known), invalid: names(invalid), unticked: names(unticked) };
}
/** What to say above the list: "295 ready", "5 to check", "40 job titles kept in notes". */
export function importSummary(rows: readonly ImportRow[]): string[] {
  const check = rows.filter(needsCheck).length;
  const summary = [`${(rows.length - check).toLocaleString("en-GB")} ready`];
  if (check) summary.push(`${check.toLocaleString("en-GB")} to check`);
  const photos = rows.filter((row) => row.photo).length;
  if (photos) summary.push(count(photos, "photo"));
  const kinds = rows.flatMap((row) => row.kept.map(({ kind }) => kind));
  const totals: string[] = [];
  let rest = 0;
  for (const [kind, [one, many]] of Object.entries(KEPT_KINDS)) {
    const total = kinds.filter((item) => item === kind).length;
    // Three kinds by name are enough to see what happens to the rest.
    if (total && (kind === "other" || totals.length === 3)) rest += total;
    else if (total) totals.push(count(total, one, many));
  }
  if (rest) totals.push(count(rest, ...KEPT_KINDS.other));
  if (totals.length) summary.push(`${new Intl.ListFormat("en-GB").format(totals)} kept in notes`);
  return summary;
}

/** A contact to export, with the names of its labels. */
export type ExportedContact = ContactData & { labels?: readonly string[] };
/** The types a vCard has names for: "mobile" is its "cell". */
const VCARD_TYPES: Record<string, string> = {
  home: "home",
  work: "work",
  mobile: "cell",
  fax: "fax",
  pager: "pager",
  voice: "voice",
  text: "text",
  video: "video",
  textphone: "textphone",
};
function typeParameter(data: ContactData, field: PointField, value: string) {
  const types = pointTypes(data, field, value).flatMap((type) => VCARD_TYPES[type] ?? []);
  return types.length ? { TYPE: types } : {};
}
export function exportContacts(contacts: readonly ExportedContact[]): string {
  return serializeVCards(
    contacts.map((data) => ({
      version: "4.0",
      fn: data.name,
      emails: (data.emails ?? []).map((value) => ({
        value: value.replace(/^mailto:/i, ""),
        parameters: typeParameter(data, "emails", value),
      })),
      tels: (data.phones ?? []).map((value) => ({
        value,
        parameters: { VALUE: ["uri"], ...typeParameter(data, "phones", value) },
      })),
      addresses: (data.addresses ?? []).map(adr),
      categories: [...(data.labels ?? [])],
      urls: [
        ...(data.webId === undefined
          ? []
          : [{ value: data.webId, parameters: { TYPE: [ACCOUNT_TYPE] } }]),
        ...(data.websites ?? []).map((value) => ({ value, parameters: {} })),
      ],
      ...(data.organization === undefined ? {} : { org: [data.organization] }),
      ...(data.jobTitle === undefined ? {} : { title: data.jobTitle }),
      ...(data.note === undefined ? {} : { note: data.note }),
      // vCard 4 writes a date in the basic format (RFC 6350 section 4.3.1).
      ...(data.birthday === undefined ? {} : { bday: data.birthday.replaceAll("-", "") }),
      ...(data.birthdayMonthDay === undefined
        ? {}
        : { bday: `--${data.birthdayMonthDay.replaceAll("-", "")}` }),
      ...(data.photo === undefined ? {} : { photo: data.photo }),
    })),
  );
}
/** A label for imported contacts: one the person chose, or one named in the file. */
export interface ImportLabel {
  name: string;
  /** The identifier of the label the person chose. */
  id?: string;
}
export interface ImportTarget {
  /** Adds the contacts as one change. `created` has the ones that were saved, in order. */
  createMany(
    contacts: readonly ContactData[],
    options: {
      onProgress(completed: number): void;
      /** The pictures to store with them, by place in `contacts`. */
      photos?: ReadonlyMap<number, () => Blob>;
    },
  ): Promise<{
    created: string[];
    /** Failed ones that may still be added, because the server had begun. */
    pending?: string[];
    failed: { index: number; reason: string }[];
    /** Contacts that were saved, but without their picture. */
    withoutPhoto?: number[];
  }>;
  addLabel(label: ImportLabel, ids: readonly string[]): Promise<unknown>;
}
export interface ImportResult {
  imported: string[];
  /** Contacts that failed for now but may still be added: Undo takes these back too. */
  pending?: string[];
  failed: { name: string; reason: string }[];
  /** The names of labels that could not be added. */
  labelFailed: string[];
  /** The names of contacts saved without the picture in the file. */
  withoutPhoto?: string[];
}
/** The bytes of a picture written in base64. Empty when they are damaged. */
export function pictureBytes(base64: string): Blob {
  try {
    return new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))]);
  } catch {
    return new Blob();
  }
}
/** The labels named in the file for the contacts chosen; names differing only in case are one. */
export function fileLabels(rows: readonly ImportRow[]): string[] {
  const names = new Map<string, string>();
  for (const name of rows.filter((row) => row.include).flatMap((row) => row.labels))
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  return [...names.values()];
}
/**
 * Save the chosen rows as one batch, then add each label to all of its contacts in one write.
 * Rejects only when the batch as a whole could not be confirmed.
 */
export async function importContacts(
  rows: readonly ImportRow[],
  target: ImportTarget,
  { label, fromFile = false }: { label?: ImportLabel | undefined; fromFile?: boolean },
  onProgress: (completed: number) => void,
): Promise<ImportResult> {
  const selected = rows.filter((row) => row.include);
  const photos = new Map(
    selected.flatMap(({ photo }, index) =>
      photo ? [[index, () => pictureBytes(photo)] as const] : [],
    ),
  );
  const { created, failed, pending, withoutPhoto } = await target.createMany(
    selected.map((row) => row.data),
    { onProgress, ...(photos.size ? { photos } : {}) },
  );
  const missed = new Set(failed.map(({ index }) => index));
  const saved = selected
    .filter((_, index) => !missed.has(index))
    .map((row, index) => ({ row, id: created[index] as string }));
  const result: ImportResult = {
    imported: created,
    failed: failed.map(({ index, reason }) => ({
      name: (selected[index] as ImportRow).data.name,
      reason,
    })),
    labelFailed: [],
    ...(pending ? { pending } : {}),
    ...(withoutPhoto?.length
      ? { withoutPhoto: withoutPhoto.map((index) => (selected[index] as ImportRow).data.name) }
      : {}),
  };
  const additions: [ImportLabel, string[]][] = [];
  if (label && created.length) additions.push([label, created]);
  if (fromFile)
    for (const name of fileLabels(saved.map(({ row }) => row)))
      additions.push([
        { name },
        saved
          .filter(({ row }) => row.labels.some((l) => l.toLowerCase() === name.toLowerCase()))
          .map(({ id }) => id),
      ]);
  for (const [added, ids] of additions)
    await target.addLabel(added, ids).catch(() => result.labelFailed.push(added.name));
  return result;
}
