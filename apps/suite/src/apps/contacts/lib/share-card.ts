// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** What of a contact to hand over, as a file or in a code that a phone's camera reads. */
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { phoneToStore, shownPhone } from "./form-schema";
import { exportContacts } from "./import-export";
import { lastNameFirst } from "./list/surname";
import type { ContactAddress, ContactData } from "./model";
import type { PhoneRegion } from "./phone";
import { pointKind, pointTypes, TYPES_OF } from "./points";
import { readVCards, serializeVCards, type VCard, type VCardField } from "./vcard";

/** One thing that can go along with the name. */
export type ShareOption = {
  /** Stays the same while the contact does. */
  key: string;
  /** Whether it goes unless the person says otherwise. */
  usual: boolean;
} & (
  | { field: "phones" | "emails"; value: string; kind: string }
  | { field: "websites" | "webId"; value: string }
  | { field: "organization"; jobTitle?: string; organization?: string }
  | { field: "birthday" }
  | { field: "addresses"; address: ContactAddress }
);

/**
 * What there is to choose from. The name always goes. Notes, labels and the photo are the
 * keeper's own, so they are not offered.
 */
export function shareOptions(data: ContactData): ShareOption[] {
  const { organization, jobTitle } = data;
  const webId = safeHttpIri(data.webId);
  const points = (["phones", "emails"] as const).flatMap((field) =>
    (data[field] ?? []).map((value) => ({
      key: `${field}:${value}`,
      usual: true,
      field,
      value,
      kind: pointKind(pointTypes(data, field, value)),
    })),
  );
  return [
    ...points,
    ...(data.websites ?? []).map((value) => ({
      key: `websites:${value}`,
      usual: true,
      field: "websites" as const,
      value,
    })),
    ...(organization || jobTitle
      ? [
          {
            key: "organization",
            usual: true,
            field: "organization" as const,
            ...(organization && { organization }),
            ...(jobTitle && { jobTitle }),
          },
        ]
      : []),
    ...(webId ? [{ key: "webId", usual: true, field: "webId" as const, value: webId }] : []),
    // Where someone lives and when they were born are theirs to tell.
    ...(data.birthday || data.birthdayMonthDay
      ? [{ key: "birthday", usual: false, field: "birthday" as const }]
      : []),
    ...(data.addresses ?? []).map((address, index) => ({
      key: `addresses:${index}`,
      usual: false,
      field: "addresses" as const,
      address,
    })),
  ];
}

const comparable = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/^(?:mailto:|https?:\/\/)/, "")
    .replace(/\/$/, "");

/** An import without a name may use the company, email or phone in its place. */
function repeatsName(data: ContactData, option: ShareOption, region?: PhoneRegion) {
  const name = comparable(data.name);
  const same = (value?: string) => value !== undefined && comparable(value) === name;
  switch (option.field) {
    case "phones": {
      const number = (value: string) =>
        phoneToStore(shownPhone(value), { region }) ?? comparable(value);
      return number(data.name) === number(option.value);
    }
    case "organization":
      return same(option.organization) || same(option.jobTitle);
    case "birthday":
      return same(data.birthday) || same(data.birthdayMonthDay);
    case "addresses":
      return Object.entries(option.address).some(([key, value]) => key !== "kind" && same(value));
    default:
      return same(option.value);
  }
}

/** A blank name means the sender must supply another before sharing this selection. */
export function sharedContact(
  data: ContactData,
  chosen: ReadonlySet<string>,
  region?: PhoneRegion,
): ContactData {
  const hiddenName = shareOptions(data).some(
    (option) => !chosen.has(option.key) && repeatsName(data, option, region),
  );
  const shared: ContactData = { name: hiddenName ? "" : data.name };
  for (const field of ["phones", "emails"] as const) {
    const values = (data[field] ?? []).filter((value) => chosen.has(`${field}:${value}`));
    if (!values.length) continue;
    shared[field] = values;
    shared[TYPES_OF[field]] = Object.fromEntries(
      values.map((value) => [value, pointTypes(data, field, value)]),
    );
  }
  const websites = (data.websites ?? []).filter((value) => chosen.has(`websites:${value}`));
  if (websites.length) shared.websites = websites;
  if (chosen.has("organization")) {
    if (data.organization) shared.organization = data.organization;
    if (data.jobTitle) shared.jobTitle = data.jobTitle;
  }
  if (chosen.has("webId") && data.webId) shared.webId = data.webId;
  if (chosen.has("birthday")) {
    if (data.birthday) shared.birthday = data.birthday;
    if (data.birthdayMonthDay) shared.birthdayMonthDay = data.birthdayMonthDay;
  }
  const addresses = (data.addresses ?? []).filter((_, index) => chosen.has(`addresses:${index}`));
  if (addresses.length) shared.addresses = addresses;
  return shared;
}

/** The most a code holds, in bytes. With more, its squares are too small for many cameras. */
export const MOST_BYTES = 600;

/** A field with its types as vCard 3.0 writes them: `TYPE=WORK,CELL`. */
const loud = <T>({ value, parameters: { TYPE } }: VCardField<T>): VCardField<T> => ({
  value,
  parameters: TYPE ? { TYPE: TYPE.map((type) => type.toUpperCase()) } : {},
});

/** The exported card in the older version, which every phone's camera reads. */
function cameraCard({ name, organization }: ContactData, card: VCard): VCard {
  const { familyName, givenName } = lastNameFirst(name);
  return {
    ...card,
    version: "3.0",
    // A company has no last name.
    ...(name !== organization && {
      n: {
        family: [familyName],
        given: givenName ? [givenName] : [],
        additional: [],
        prefixes: [],
        suffixes: [],
      },
    }),
    emails: card.emails.map(loud),
    // A number as it is dialled: version 3.0 has no `tel:` addresses.
    tels: card.tels.map((tel) => loud({ ...tel, value: shownPhone(tel.value) })),
    addresses: card.addresses.map(loud),
    ...(card.bday && {
      bday: card.bday.replace(/^(\d{4}|-)-?(\d\d)-?(\d\d)$/, "$1-$2-$3"),
    }),
  };
}

/** The text of a code with this contact, or in words why there is none. */
export function codeText(contact: ContactData): { text: string } | { problem: string } {
  let text: string;
  try {
    // The same card as in a file, so that a code never says anything else.
    const { cards } = readVCards(exportContacts([contact]));
    // Cameras read each line whole, and some don't join folded ones.
    text = serializeVCards(cards.map((card) => cameraCard(contact, card))).replace(/\r\n /g, "");
  } catch {
    return { problem: "Something ticked here can't be put in a code. Untick it to get one." };
  }
  if (new TextEncoder().encode(text).length > MOST_BYTES)
    return {
      problem: "This is too much for one code. Untick something, or send it as a file instead.",
    };
  return { text };
}
