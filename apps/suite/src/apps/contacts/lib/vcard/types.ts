// AUTHORED-BY Codex GPT-6.1-Sol
export type VCardVersion = "3.0" | "4.0";

/** Multiple text values per component preserve names such as two family names. */
export interface VCardName {
  family: string[];
  given: string[];
  additional: string[];
  prefixes: string[];
  suffixes: string[];
}

export interface VCardAddress {
  poBox: string[];
  extended: string[];
  street: string[];
  locality: string[];
  region: string[];
  postalCode: string[];
  country: string[];
}

/** Parameter names are uppercase; TYPE values are lowercase. No transport encoding survives. */
export interface VCardField<T> {
  value: T;
  parameters: Record<string, string[]>;
  group?: string;
}

/** Supported semantic subset; unknown properties and binary photos are intentionally omitted. */
export interface VCard {
  version: VCardVersion;
  fn: string;
  n?: VCardName;
  emails: VCardField<string>[];
  tels: VCardField<string>[];
  addresses: VCardField<VCardAddress>[];
  urls?: VCardField<string>[];
  org?: string[];
  title?: string;
  /** Kept verbatim: full/reduced dates, text birthdays and Apple's year-1604 sentinel. */
  bday?: string;
  /** Explicit BDAY VALUE parameter, lowercase; omitted when the source uses the default type. */
  bdayValueType?: string;
  note?: string;
  /** URI only, never fetched. */
  photo?: string;
  categories: string[];
}

// AUTHORED-BY Claude Opus 5.6
/** A value outside the subset above, kept so that an import can put it in the contact's note. */
export interface VCardDetail {
  /** The property's name in upper case, or a column's title from a table. */
  name: string;
  value: string;
  /** Lower case, such as `home`. */
  types: string[];
  /** The person's own name for it, such as "Summer house". */
  label?: string;
}
/** What else a card says. Nothing here is written by `serializeVCards`. */
export interface VCardDetails {
  uid?: string;
  nickname?: string;
  /** This card is a group of other cards, by their UID or email address. */
  members?: string[];
  /** The bytes of a picture inside the card. */
  photo?: string;
  /** The person's own names for grouped properties (`item1.TEL`), by group in lower case. */
  labels: Record<string, string>;
  other: VCardDetail[];
}
/** `fn` is empty when the card gives no full name. */
export type ReadVCard = VCard & { details: VCardDetails };
