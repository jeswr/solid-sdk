// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** What someone's own public profile says about them, as details for a contact. */
import { Contact, type ContactAddress } from "@jeswr/solid-task-model/contacts";
import type { DatasetCore } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import {
  ADDRESS_PARTS,
  type AddressFormValues,
  type ContactFormValues,
  contactFormDefaults,
  contactFormSchema,
  type PhoneOptions,
  phoneToStore,
  secureContactUrl,
  shownPhone,
  websiteToStore,
} from "./form-schema";
import type { ContactData } from "./model";
import { MAX_ADDRESSES } from "./model/data";
import { MAX_ADDRESS_COMPONENT_LENGTH, MAX_STREET_LINES } from "./postal/types";

const FOAF = "http://xmlns.com/foaf/0.1/";
const VCARD = "http://www.w3.org/2006/vcard/ns#";
const SCHEMA = ["https://schema.org/", "http://schema.org/"];
const NAMES = [`${VCARD}fn`, `${FOAF}name`, ...SCHEMA.map((ns) => `${ns}name`)];
const PAGES = [
  `${VCARD}url`,
  `${VCARD}hasURL`,
  `${FOAF}homepage`,
  ...SCHEMA.map((ns) => `${ns}url`),
];
const PICTURES = [`${FOAF}img`, `${FOAF}depiction`, ...SCHEMA.map((ns) => `${ns}image`)];

/** The most emails, phones, websites or addresses taken from one profile. */
export const MAX_FROM_PROFILE = 10;
const MAX_TEXT = 200;
const MAX_LINK = 2000;

/** Text as one plain line; nothing when it is empty or too long to be what it says it is. */
function line(value = "", limit = MAX_TEXT) {
  // Invisible characters can reorder or hide what is shown.
  const plain = value
    .replace(/\p{Cf}/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  return plain && plain.length <= limit ? plain : undefined;
}
/** Different values that pass, up to the limit. */
const bounded = (values: readonly string[], accept: (value: string) => boolean) =>
  [...new Set(values)]
    .filter((value) => value.length <= MAX_LINK && accept(value))
    .slice(0, MAX_FROM_PROFILE);

function address(given: ContactAddress): ContactAddress | undefined {
  const street = (given.street ?? "")
    .split(/[\r\n]+/)
    .flatMap((part) => line(part, MAX_ADDRESS_COMPONENT_LENGTH) ?? [])
    .slice(0, MAX_STREET_LINES)
    .join("\n");
  const found: ContactAddress = street ? { street } : {};
  for (const part of ["locality", "region", "postalCode", "country"] as const) {
    const value = line(given[part], MAX_ADDRESS_COMPONENT_LENGTH);
    if (value) found[part] = value;
  }
  if (!Object.keys(found).length) return undefined;
  return given.kind ? { ...found, kind: given.kind } : found;
}

/**
 * The details a profile gives of its own subject. Anyone can write anything in a profile, so
 * only what the contact form would accept is kept, in bounded amounts.
 */
export function profileContact(webId: string, dataset: DatasetCore): ContactData {
  const contact = new Contact(webId, dataset, DataFactory);
  const terms = (predicates: readonly string[], type: "Literal" | "NamedNode") =>
    predicates.flatMap((predicate) =>
      [...SetFrom.subjectPredicate(contact, predicate, TermAs.term, TermFrom.itself)]
        .filter(({ termType }) => termType === type)
        .map(({ value }) => value),
    );
  const accepted = (field: "emails" | "phones" | "websites", value: string) =>
    contactFormSchema.shape[field].safeParse([{ value, kind: "", types: [] }]).success;
  const document = (value: string) => value.split("#")[0];

  // The contact's own accessors also read a link as text, which a profile must not pass off as one.
  const text = (...predicates: string[]) =>
    terms(predicates, "Literal")
      .map((value) => line(value))
      .find(Boolean);
  const found: ContactData = { name: text(...NAMES) ?? "" };
  const organization = text(`${VCARD}organization-name`);
  if (organization) found.organization = organization;
  const jobTitle = text(`${VCARD}title`, `${VCARD}role`);
  if (jobTitle) found.jobTitle = jobTitle;

  const emails = bounded(contact.emails, (value) => accepted("emails", value));
  if (emails.length) found.emails = emails;
  const phones = bounded(contact.phones, (value) => accepted("phones", shownPhone(value)));
  if (phones.length) found.phones = phones;
  // What is given without saying what it is for stays that way.
  found.emailTypes = contact.emailTypes;
  found.phoneTypes = contact.phoneTypes;

  // The profile itself is their account, not their website.
  const websites = bounded(
    [...contact.websites, ...terms(PAGES, "NamedNode")].flatMap(
      (value) => websiteToStore(value) ?? [],
    ),
    (value) => document(value) !== document(webId),
  );
  if (websites.length) found.websites = websites;
  const addresses = contact.addresses
    .flatMap((given) => address(given) ?? [])
    .slice(0, MAX_FROM_PROFILE);
  if (addresses.length) found.addresses = addresses;

  const { birthday, birthdayMonthDay } = contact;
  if (birthday) found.birthday = birthday;
  if (birthdayMonthDay) found.birthdayMonthDay = birthdayMonthDay;
  const pictures = [contact.photo ?? "", ...terms(PICTURES, "NamedNode")];
  const photo = pictures.find((value) => value.length <= MAX_LINK && secureContactUrl(value));
  if (photo) found.photo = photo;
  return found;
}

type Lists = "emails" | "phones" | "websites" | "addresses";
type Row<Field extends Lists> = ContactFormValues[Field][number];
/** Where a list's new rows go: into the empty ones already there, then after the last. */
export interface NewRows<R> {
  readonly blanks: readonly { readonly index: number; readonly row: R }[];
  readonly rest: readonly R[];
}
export interface ProfileAdditions {
  /** Single fields to fill in, all of them empty now. */
  readonly fields: Partial<
    Pick<ContactFormValues, "name" | "organization" | "jobTitle" | "birthday">
  >;
  readonly rows: { readonly [Field in Lists]: NewRows<Row<Field>> };
  /** The address of their picture, when the contact has none. */
  readonly photo?: string;
  /** What `fields` and `rows` add, in words: "organisation", "2 emails". */
  readonly added: readonly string[];
}

/** The given rows that aren't there yet, by what makes two of them the same. */
function placed<R>(
  current: readonly R[],
  given: readonly R[],
  same: (row: R) => string,
  empty: (row: R) => boolean,
  limit = Infinity,
): NewRows<R> {
  // An older contact over the limit must keep its list untouched to remain editable.
  if (current.length > limit) return { blanks: [], rest: [] };
  const known = new Set(current.map(same));
  const fresh = given.filter((row) => {
    const own = same(row);
    if (known.has(own)) return false;
    known.add(own);
    return true;
  });
  const free = current.flatMap((row, index) => (empty(row) ? [index] : []));
  return {
    blanks: fresh.slice(0, free.length).map((row, i) => ({ index: free[i] as number, row })),
    rest: fresh.slice(free.length, free.length + limit - current.length),
  };
}
const blankPoint = ({ value, kind }: { value: string; kind: string }) => !value.trim() && !kind;
const count = ({ blanks, rest }: NewRows<unknown>) => blanks.length + rest.length;
const said = (number: number, one: string, many: string) =>
  number ? [number === 1 ? one : `${number} ${many}`] : [];
const parts = (row: AddressFormValues) =>
  JSON.stringify(ADDRESS_PARTS.map((part) => row[part].trim().replace(/\s+/g, " ").toLowerCase()));
const FIELD_WORDS = [
  ["name", "name"],
  ["organization", "organisation"],
  ["jobTitle", "job title"],
  ["birthday", "birthday"],
] as const;

/** What a profile adds to the form as it is. Nothing already filled in is changed. */
export function profileAdditions(
  current: ContactFormValues,
  found: ContactData,
  phone: PhoneOptions,
  hasPicture = false,
): ProfileAdditions {
  const given = contactFormDefaults(found, [], false);
  const fields: Partial<Record<(typeof FIELD_WORDS)[number][0], string>> = {};
  const added: string[] = [];
  for (const [field, word] of FIELD_WORDS)
    if (given[field] && !current[field].trim()) {
      fields[field] = given[field];
      added.push(word);
    }
  const number = (value: string) => phoneToStore(value, phone) ?? value.trim();
  const rows = {
    emails: placed(
      current.emails,
      given.emails,
      ({ value }) => value.trim().toLowerCase(),
      blankPoint,
    ),
    phones: placed(current.phones, given.phones, ({ value }) => number(value), blankPoint),
    addresses: placed(
      current.addresses,
      given.addresses,
      parts,
      (row) => !row.kind && ADDRESS_PARTS.every((part) => !row[part].trim()),
      MAX_ADDRESSES,
    ),
    websites: placed(
      current.websites,
      given.websites,
      ({ value }) => websiteToStore(value) ?? value.trim(),
      ({ value }) => !value.trim(),
    ),
  };
  added.push(
    ...said(count(rows.emails), "email", "emails"),
    ...said(count(rows.phones), "phone number", "phone numbers"),
    ...said(count(rows.addresses), "address", "addresses"),
    ...said(count(rows.websites), "website", "websites"),
  );
  const photo = hasPicture || current.photo.trim() ? undefined : found.photo;
  return { fields, rows, added, ...(photo ? { photo } : {}) };
}

/** Several things as people say them: "name, organisation and 2 emails". */
export const listed = (words: readonly string[]) =>
  new Intl.ListFormat("en-GB", { type: "conjunction" }).format(words);
