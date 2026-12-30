// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6

import { safeHttpIri } from "@jeswr/rdf-serialize";
import {
  birthdayMonthDayOrUndefined,
  birthdayOrUndefined,
  phoneParts,
} from "@jeswr/solid-task-model/contacts";
import { dateLocale } from "../../../lib/dates";
import { upcomingContactDates } from "../lib/dates";
import { normaliseEmail, normalisePhone } from "../lib/dedupe/normalise";
import type { ListContact } from "../lib/list";
import type { ContactAddress, ContactData, ContactGroupData, Snapshot } from "../lib/model";
import { formatPhoneNumber, parsePhoneNumber } from "../lib/phone";
import { formatAddressMultiline, ISO_COUNTRY_CODES, type PostalAddress } from "../lib/postal";

/** Explicit undefined clears an optional field; omission preserves it. */
export type ContactPatch = { name?: string } & {
  [K in
    | "emails"
    | "emailTypes"
    | "phones"
    | "phoneTypes"
    | "addresses"
    | "note"
    | "organization"
    | "jobTitle"
    | "websites"
    | "webId"
    | "birthday"
    | "birthdayMonthDay"
    | "photo"]?: ContactData[K] | undefined;
};
export function applyContactPatch(data: ContactData, patch: ContactPatch): ContactData {
  const next = { ...data, ...patch };
  for (const key of Object.keys(patch) as (keyof ContactPatch)[]) {
    if (next[key] === undefined) delete next[key];
  }
  return next as ContactData;
}

function relativeDocument(book: string, value: string): string {
  if (/%2f|%5c|%2e/i.test(value)) throw new TypeError("Invalid contact reference");
  const base = new URL(".", book);
  const target = new URL(value, base);
  target.hash = "";
  if (
    !/^https?:$/.test(base.protocol) ||
    target.origin !== base.origin ||
    target.username ||
    target.password ||
    target.search ||
    !target.pathname.startsWith(base.pathname) ||
    target.pathname === base.pathname ||
    /%2f|%5c|%2e/i.test(target.pathname)
  )
    throw new TypeError("Invalid contact reference");
  return target.href.slice(base.href.length);
}

/** Opaque, canonical base64url of a document path relative to the book container. */
export function encodeContactRef(book: string, id: string): string {
  return btoa(relativeDocument(book, id))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function decodeContactRef(book: string, ref: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(ref)) throw new TypeError("Invalid contact reference");
  const path = atob(ref.replace(/-/g, "+").replace(/_/g, "/"));
  const url = new URL(path, new URL(".", book)).href;
  if (encodeContactRef(book, url) !== ref) throw new TypeError("Invalid contact reference");
  return url;
}

/** A birthday (`YYYY-MM-DD`, as the model reads it) as a long date in the reader's language. */
export function displayBirthday(birthday: string, locale = dateLocale()): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${birthday}T00:00:00Z`),
  );
}
/** A contact's birthday in words, with its year when that is known, or "". */
export function birthdayText(
  { birthday, birthdayMonthDay }: ContactData,
  locale = dateLocale(),
): string {
  if (birthday) return displayBirthday(birthday, locale);
  if (!birthdayMonthDay) return "";
  // Any leap year will do for a day that has none.
  const day = new Date(`2000${birthdayMonthDay.slice(1)}T00:00:00Z`);
  const parts = { day: "numeric", month: "long", timeZone: "UTC" } as const;
  return new Intl.DateTimeFormat(locale, parts).format(day);
}
export interface UpcomingBirthday {
  id: string;
  name: string;
  /** The day it falls on this time, `YYYY-MM-DD`. */
  date: string;
  /** Whole days from today: 0 is today. */
  days: number;
  /** How old they turn, when the year they were born in is known. */
  age?: number;
}
/** How many days ahead birthdays are listed. */
export const BIRTHDAY_WINDOW = 30;
/** Birthdays from today (the reader's own calendar day) on, soonest first. */
export function upcomingBirthdays(
  people: readonly Snapshot<ContactData>[],
  now: Date,
): UpcomingBirthday[] {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const day = (time: number) => new Date(time).toISOString().slice(0, 10);
  const contacts = people.flatMap(({ url, data }) => {
    // The planner refuses a whole list for one bad entry, so only sound ones go in.
    const name = singleLine(data.name);
    const birthday =
      birthdayOrUndefined(data.birthday) ?? birthdayMonthDayOrUndefined(data.birthdayMonthDay);
    return name && birthday ? [{ id: `${url}#this`, name, birthday }] : [];
  });
  return upcomingContactDates(
    contacts,
    { start: day(today), end: day(today + BIRTHDAY_WINDOW * 86_400_000) },
    { leapDay: "mar1" },
  ).map(({ contactId, contactName, date, age }) => ({
    id: contactId,
    name: contactName,
    date,
    ...(age ? { age } : {}),
    days: Math.round((Date.parse(date) - today) / 86_400_000),
  }));
}
/** Mail's compose page, addressed to these people. */
export function composeHref(...emails: readonly string[]): string {
  const to = emails.map((email) => email.replace(/^mailto:/i, "")).join(",");
  return `/mail/compose?to=${encodeURIComponent(to)}`;
}
/** The longest link to another app, to Mail about 250 people. Servers refuse much longer ones. */
const COMPOSE_LENGTH = 7000;
/**
 * One email to several contacts: each one's first address, once. `without` counts those who have
 * none. `href` is absent when nobody has one, or when they are too many for one email.
 */
export function composeGroup(people: readonly Snapshot<ContactData>[]) {
  const addresses = people.flatMap((person) => projectContact(person).emails?.[0] ?? []);
  const href = composeHref(...new Set(addresses));
  return {
    without: people.length - addresses.length,
    tooMany: href.length > COMPOSE_LENGTH,
    ...(addresses.length && href.length <= COMPOSE_LENGTH ? { href } : {}),
  };
}
/** A text message to a stored number. An extension can't be texted, so it is left out. */
export function textHref(phone: string): string {
  return `sms:${phone.replace(/^tel:/, "").replace(/;.*$/, "")}`;
}
/** Chat's conversation with one person (the existing one, or a new one), or a new room for more. */
export function messageHref(...webIds: readonly string[]): string {
  return `/chat/new?${webIds.map((webId) => `with=${encodeURIComponent(webId)}`).join("&")}`;
}
/** The most people Chat takes from a link. */
const CHAT_PEOPLE = 50;
/**
 * One chat with several contacts: everyone's account, once, without the reader's own. `without`
 * counts those who have none. `href` is absent when nobody has one, or when they are too many.
 */
export function chatGroup(people: readonly Snapshot<ContactData>[], own: string) {
  const accounts = people.flatMap(({ data }) => safeHttpIri(data.webId) ?? []);
  const others = [...new Set(accounts)].filter((webId) => webId !== own);
  const href = messageHref(...others);
  const tooMany = others.length > CHAT_PEOPLE || href.length > COMPOSE_LENGTH;
  return {
    people: others.length,
    without: people.length - accounts.length,
    tooMany,
    ...(others.length && !tooMany ? { href } : {}),
  };
}
export function displayPhone(phone: string): string {
  const bare = phone.replace(/^tel:/, "");
  try {
    return formatPhoneNumber(bare, "international");
  } catch {
    const british = britishGroups(bare);
    if (british) return british;
    // A number of a country whose plan isn't known, or a code such as *100#.
    const parts = phoneParts(phone.startsWith("tel:") ? phone : `tel:${phone}`);
    if (!parts) return bare;
    return parts.extension ? `${parts.number} ext. ${parts.extension}` : parts.number;
  }
}
/** A British landline or service number, spaced as people there write it. */
function britishGroups(phone: string): string | undefined {
  const parts =
    /^\+44(1\d1|11\d|3\d\d|[89]\d\d)(\d{3})(\d{4})$/.exec(phone) ??
    /^\+44(1\d{3})(\d{6})$/.exec(phone);
  return parts ? ["+44", ...parts.slice(1)].join(" ") : undefined;
}

// AUTHORED-BY Claude Opus 5.5
/** A stored country of two letters is a code when it is an assigned ISO code; otherwise a name. */
export function postalAddress(address: ContactAddress): PostalAddress {
  const country = address.country?.trim() ?? "";
  const code = country.toUpperCase();
  return {
    street: (address.street ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
    locality: address.locality ?? "",
    region: address.region ?? "",
    postalCode: address.postalCode ?? "",
    ...(ISO_COUNTRY_CODES.includes(code)
      ? { countryCode: code }
      : country && !/^[A-Za-z]{2}$/.test(country)
        ? { countryName: country }
        : {}),
  };
}

/** The user's region from the browser locale, so a domestic address omits its country. */
export function homeCountry(locale: string): string {
  try {
    const region = new Intl.Locale(locale).maximize().region as string;
    // Numeric UN M.49 regions such as 419 (Latin America) have no national template.
    return ISO_COUNTRY_CODES.includes(region) ? region : "US";
  } catch {
    return "US";
  }
}

/** Display lines per the national template; pod data the formatter rejects falls back to its parts. */
export function displayAddress(address: ContactAddress, home: string): string {
  try {
    return formatAddressMultiline(postalAddress(address), home);
  } catch {
    return [
      address.street,
      [address.locality, address.region, address.postalCode].filter(Boolean).join(" "),
      address.country,
    ]
      .filter(Boolean)
      .join("\n");
  }
}

export function singleLine(value: string): string {
  return value
    .toWellFormed()
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .trim();
}

/** The list's strict search subset is a presentation adapter; detail retains the original RDF. */
export function projectContact(person: Snapshot<ContactData>): ListContact {
  const data = person.data;
  const emails = (data.emails ?? []).flatMap((value) => {
    const email = value.replace(/^mailto:/, "");
    try {
      normaliseEmail(email);
      return [email];
    } catch {
      return [];
    }
  });
  const phones = (data.phones ?? []).flatMap((value) => {
    let phone = value.replace(/^tel:/, "");
    try {
      // The list supports base numbers only. Extensions stay in the detail snapshot.
      try {
        normalisePhone(phone);
      } catch {
        phone = phoneParts(value)?.number ?? parsePhoneNumber(phone).e164;
        normalisePhone(phone);
      }
      return [displayPhone(phone)];
    } catch {
      return [];
    }
  });
  const name = singleLine(data.name);
  const organization = singleLine(data.organization ?? "");
  const jobTitle = singleLine(data.jobTitle ?? data.role ?? "");
  const websites = (data.websites ?? []).map(singleLine).filter(Boolean);
  return {
    id: `${person.url}#this`,
    ...(name ? { displayName: name } : {}),
    ...(emails.length ? { emails } : {}),
    ...(phones.length ? { phones } : {}),
    ...(organization ? { organization } : {}),
    ...(jobTitle ? { jobTitle } : {}),
    ...(websites.length ? { websites } : {}),
    // Written out in full, so that no unusual character in it stops the list.
    ...(data.photo && URL.canParse(data.photo) ? { photo: new URL(data.photo).href } : {}),
  };
}

export function contactLabels(id: string, groups: readonly Snapshot<ContactGroupData>[]) {
  return groups.filter((group) => group.data.members?.includes(id));
}

export function filterContacts(
  contacts: readonly ListContact[],
  starred: ReadonlySet<string>,
  group?: Snapshot<ContactGroupData>,
  onlyStarred = false,
) {
  const members = group && new Set(group.data.members);
  return contacts.filter(
    (contact) => (!onlyStarred || starred.has(contact.id)) && (!members || members.has(contact.id)),
  );
}

/** Starred contacts are the members of the label with this name, so every device has them. */
export const STARRED_LABEL = "Starred";
export const isStarredName = (name: string) =>
  name.trim().toLowerCase() === STARRED_LABEL.toLowerCase();
type Labels = readonly Snapshot<ContactGroupData>[];
/** The labels to show: Starred has its own view and buttons. */
export const shownLabels = (groups: Labels) =>
  groups.filter(({ data }) => !isStarredName(data.name));
/** Every starred contact: in the label, or still only on this device. */
export function starredContacts(groups: Labels, local: ReadonlySet<string>): ReadonlySet<string> {
  const labels = groups.filter(({ data }) => isStarredName(data.name));
  return new Set([...labels.flatMap(({ data }) => data.members ?? []), ...local]);
}

/** Stars that could not be kept in the address book yet, such as those given while offline. */
export interface StarStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export function starsKey(webId: string) {
  return `solid-suite:contacts:starred:${webId}`;
}
export function readStars(storage: StarStorage, webId: string): Set<string> {
  try {
    const value: unknown = JSON.parse(storage.getItem(starsKey(webId)) ?? "[]");
    return new Set(
      Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [],
    );
  } catch {
    return new Set();
  }
}
export function toggleStar(
  storage: StarStorage,
  webId: string,
  stars: ReadonlySet<string>,
  id: string,
): Set<string> {
  const next = new Set(stars);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  storage.setItem(starsKey(webId), JSON.stringify([...next]));
  return next;
}
/** The address book has these now, so this device need not. Returns what is left. */
export function forgetStars(storage: StarStorage, webId: string, ids: readonly string[]) {
  const left = new Set([...readStars(storage, webId)].filter((id) => !ids.includes(id)));
  storage.setItem(starsKey(webId), JSON.stringify([...left]));
  return left;
}
