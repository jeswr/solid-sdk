// AUTHORED-BY Codex GPT-6.1-Sol

/** Explicit presentation projection; adapt structured RDF contact points before calling. */
export interface ListContact {
  readonly id: string;
  readonly displayName?: string;
  readonly givenName?: string;
  readonly familyName?: string;
  readonly emails?: readonly string[];
  readonly phones?: readonly string[];
  readonly organization?: string;
  readonly jobTitle?: string;
  readonly websites?: readonly string[];
  readonly nickname?: string;
  /** Names of the labels the contact has. */
  readonly labels?: readonly string[];
  /** Each address on one line. */
  readonly addresses?: readonly string[];
  /** The birthday as it is shown, with its month in words. */
  readonly birthday?: string;
  readonly note?: string;
  /** The address of the contact's picture. Not searched. */
  readonly photo?: string;
}

export interface ListOptions {
  readonly locale?: string;
  readonly nameOrder?: "given-family" | "family-given";
  /** The reader's own calling code, such as "44": what a leading 0 stands for in a number. */
  readonly callingCode?: string;
}

export interface ContactSection {
  readonly label: string;
  readonly contacts: readonly ListContact[];
}

export interface ContactAvatar {
  readonly initials: string;
  /** Index in CONTACT_HUES, in design-system §2.2 order. */
  readonly colourIndex: number;
}

export type HighlightField =
  | "displayName"
  | "givenName"
  | "familyName"
  | "emails"
  | "phones"
  | "organization"
  | "jobTitle"
  | "websites"
  | "nickname"
  | "labels"
  | "addresses"
  | "birthday"
  | "note";

export interface HighlightRange {
  readonly field: HighlightField;
  /** Array position for emails, phones, websites, labels and addresses, zero for scalar fields. */
  readonly index: number;
  /** Half-open UTF-16 offsets in the unmodified input field. */
  readonly start: number;
  readonly end: number;
}

export interface ContactSearchResult {
  readonly contact: ListContact;
  /** Higher is better: the weakest matching term's tier (0 for an empty query). */
  readonly score: number;
  readonly highlights: readonly HighlightRange[];
}
