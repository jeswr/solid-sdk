// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/**
 * The shared federated **Contacts** model — typed read/write accessors over the
 * SolidOS `vcard:AddressBook` family (an address book, its people/groups index
 * documents, individual contacts, and groups).
 *
 * **One contacts model, many apps.** A person added in the Pod Manager's contacts
 * view, in solid-issues, or in SolidOS itself is the SAME RDF, so every suite app
 * (and SolidOS) reads it identically — display name, email(s), phone(s), WebID,
 * note — and group membership federates the same way the tracker's assignee group
 * does.
 *
 * **SolidOS-readable by construction.** SolidOS's contacts pane reads a specific
 * shape: an address book at `<book>#this` with `vcard:nameEmailIndex` /
 * `vcard:groupIndex` index documents; individuals at `<person>#this` typed
 * `vcard:Individual` with `vcard:inAddressBook` back-links; and — the crux —
 * email/phone modelled as a STRUCTURED node (`vcard:hasEmail [ a vcard:Home;
 * vcard:value <mailto:..> ]`), NOT a direct IRI. {@link buildPerson} always writes
 * the structured form so SolidOS's form reads it; {@link parsePerson} ACCEPTS BOTH
 * the structured form AND a legacy direct `vcard:hasEmail <mailto:..>` IRI, so no
 * producer's data is dropped on a cross-app read.
 *
 * **Two DC namespaces, both load-bearing.** The address-book minter writes the book
 * label as `dc:title` (DC **Elements 1.1**), while person docs carry `dct:created`
 * (DC **Terms**). These are DIFFERENT namespaces (see {@link ../vocab.ts}); the model
 * honours each exactly.
 *
 * **Typed accessors, never hand-built triples (house rule).** Reads/writes go through
 * `@rdfjs/wrapper`'s mappers on an n3 `Store`, mirroring {@link ./tracker.ts}. The
 * structured email/phone object node is built by minting a blank node via the
 * `BlankNodeFrom` mapper and populating a CHILD `TermWrapper` — exactly how
 * `Tracker.setGroupMembers` mints `#team` and attaches to a child wrapper — never by
 * hand-constructing a quad. Serialisation is `n3.Writer` (via
 * {@link ./task.ts}'s `storeToTurtle`); parsing of a fetched body is
 * `@jeswr/fetch-rdf`'s `parseRdf`.
 *
 * **CLIENT-SAFE.** This module imports no `node:fs` (or any Node built-in). UUIDs use
 * the Web Crypto `crypto.randomUUID()` global (no `node:crypto` import), so a client
 * bundler can put it in a browser chunk — the same reason `task.ts`/`tracker.ts` are
 * the client-safe half and `shape.ts` (which reads the shape via `node:fs`) is
 * server-only.
 */

import { isXsdDate, isXsdDateTime } from "@jeswr/model-runtime";
import { escapeIri, isHttpIri as isRdfHttpIri } from "@jeswr/rdf-serialize";
import type { BlankNode, DatasetCore, NamedNode, Term } from "@rdfjs/types";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermAs,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import {
  addPoint,
  type ContactPointTypes,
  detachPoint,
  editPoints,
  isShared,
  linkNode,
  newBlankNode,
  type Point,
  phoneIri,
  phoneKey,
  readPoints,
  readPointTypes,
  readTypes,
  removeNode,
  valueQuads,
} from "./contact-points.js";
import { docOf, httpIriOrUndefined, isHttpIri } from "./iri.js";
import { storeToTurtle } from "./task.js";
import {
  acl,
  dc,
  dct,
  rdf,
  schema,
  VCARD_ADDRESS_BOOK,
  VCARD_BDAY,
  VCARD_COUNTRY_NAME,
  VCARD_FN,
  VCARD_GROUP,
  VCARD_GROUP_INDEX,
  VCARD_HAS_ADDRESS,
  VCARD_HAS_EMAIL,
  VCARD_HAS_MEMBER,
  VCARD_HAS_PHOTO,
  VCARD_HAS_TELEPHONE,
  VCARD_HAS_UID,
  VCARD_HAS_URL,
  VCARD_HOME,
  VCARD_IN_ADDRESS_BOOK,
  VCARD_INCLUDES_GROUP,
  VCARD_INDIVIDUAL,
  VCARD_LOCALITY,
  VCARD_NAME_EMAIL_INDEX,
  VCARD_NOTE,
  VCARD_ORGANIZATION_NAME,
  VCARD_POSTAL_CODE,
  VCARD_REGION,
  VCARD_ROLE,
  VCARD_STREET_ADDRESS,
  VCARD_TITLE,
  VCARD_URL,
  VCARD_VALUE,
  VCARD_WEB_ID,
  VCARD_WORK,
  vcard,
  xsd,
} from "./vocab.js";

/**
 * Resolve a possibly-relative reference (e.g. `"people.ttl"`) against a base
 * document URL, returning an absolute http(s) IRI, or `undefined` if the result is
 * not http(s) (untrusted-input discipline). An already-absolute http(s) IRI passes
 * through unchanged.
 */
function resolveAgainst(base: string, ref: string): string | undefined {
  try {
    return httpIriOrUndefined(new URL(ref, base).toString());
  } catch {
    return undefined;
  }
}

/** True for a well-formed `mailto:` IRI with a non-empty address. */
function isMailto(value: string): boolean {
  return /^mailto:.+/.test(value);
}

/** True for a well-formed `tel:` IRI with a non-empty number. */
function isTel(value: string): boolean {
  return /^tel:.+/.test(value);
}

export {
  type ContactPointKind,
  type ContactPointType,
  type ContactPointTypes,
  contactPointKind,
  type PhoneParts,
  phoneIri,
  phoneParts,
  withContactPointKind,
} from "./contact-points.js";

// --- Plain data interfaces (the shape an app's UI works with) ---

/**
 * A SolidOS address book as a plain, serialisable object. The root resource
 * (`<book>#this`) links the people/groups index documents SolidOS reads.
 */
export interface AddressBookData {
  /** `dc:title` (DC Elements) **and** `vcard:fn` — the book's display title (required). */
  title: string;
  /** `vcard:nameEmailIndex` — the people index document (defaults to `people.ttl`). */
  nameEmailIndex?: string;
  /** `vcard:groupIndex` — the groups index document (defaults to `groups.ttl`). */
  groupIndex?: string;
  /** `acl:owner` — the owner's WebID. */
  owner?: string;
}

/**
 * A single contact (a `vcard:Individual`) as a plain, serialisable object.
 *
 * Emails and phones are arrays so a contact may carry several. They are the
 * CANONICAL `mailto:`/`tel:` IRI values (not bare addresses), so a build → parse
 * round-trip is lossless; `email`/`phone` getters strip the scheme for display.
 */
export interface ContactData {
  /** `vcard:fn` — the formatted/display name (required). */
  name: string;
  /** A card for the organisation itself, distinct from a person's employer. */
  isOrganization?: boolean;
  /** `vcard:inAddressBook` — the owning address book (`<book>#this`). */
  inAddressBook?: string;
  /** `vcard:hasEmail` — the contact's emails, as canonical `mailto:` IRIs. */
  emails?: string[];
  /** `vcard:hasTelephone` — the contact's phones, as canonical `tel:` IRIs. */
  phones?: string[];
  /**
   * The types of the emails, by `mailto:` address. When writing, an email without an entry keeps
   * the types it has, and a new one is `vcard:Home`. {@link parsePerson} sets this only when a
   * type differs from that default; {@link Contact.emailTypes} always has every type.
   */
  emailTypes?: ContactPointTypes;
  /** The types of the phones, by `tel:` address, as {@link emailTypes}; the default is mobile. */
  phoneTypes?: ContactPointTypes;
  /** `vcard:url` (`a vcard:WebId`) — the contact's WebID. */
  webId?: string;
  /** `vcard:note` — a free-text note. */
  note?: string;
  /**
   * `vcard:organization-name` — the contact's organisation/company name. Mapped to
   * the standard W3C vCard `ORG` term so a CardDAV/DAV import (and PM contacts) carry
   * it losslessly, instead of folding it into the free-text {@link note}.
   */
  organization?: string;
  /** `vcard:title` — the contact's job title. */
  jobTitle?: string;
  /** `vcard:role` — the function the contact has. SolidOS shows and edits this, and not the title. */
  role?: string;
  /** `vcard:url` that isn't the WebID — the contact's websites, as http(s) addresses. */
  websites?: string[];
  /**
   * `vcard:hasAddress` — the contact's postal addresses, each a structured node with
   * `vcard:street-address` / `locality` / `region` / `postal-code` / `country-name`
   * literals (the SolidOS address form).
   */
  addresses?: ContactAddress[];
  /** `dct:created` (DC Terms) — when the person document was created. */
  created?: Date;
  /** `vcard:bday` — the contact's birthday, as a calendar date `YYYY-MM-DD`. */
  birthday?: string;
  /** `vcard:bday` without a year — `--MM-DD`. A contact has this or {@link birthday}. */
  birthdayMonthDay?: string;
  /** `vcard:hasPhoto` — an image of the contact, as an http(s) IRI. */
  photo?: string;
}

/**
 * A calendar date `YYYY-MM-DD` that exists (no 31 February), or `undefined`. A date-time
 * value, or an `xsd:date` with a timezone (`Z`, `+hh:mm`, `-hh:mm`), is read as its date part,
 * which is how vCard and SolidOS producers often write it.
 */
export function birthdayOrUndefined(value: string | undefined): string | undefined {
  if (!value || !/^\d{4}-/.test(value)) return undefined;
  return isXsdDate(value) || isXsdDateTime(value) ? value.slice(0, 10) : undefined;
}

/**
 * A day of the year `--MM-DD` that exists (29 February does), or `undefined`. Also reads vCard's
 * short form `--MMDD` and an `xsd:gMonthDay` with a timezone.
 */
export function birthdayMonthDayOrUndefined(value: string | undefined): string | undefined {
  const [, month, day] = /^--(\d{2})-?(\d{2})(?:Z|[+-]\d{2}:\d{2})?$/.exec(value ?? "") ?? [];
  // A leap year, so that 29 February is a day.
  return month && isXsdDate(`2000-${month}-${day}`) ? `--${month}-${day}` : undefined;
}

// AUTHORED-BY Claude Opus 5.5
/**
 * One postal address of a contact. Every field is optional text; `street` holds the
 * street lines joined with `\n` (one `vcard:street-address` literal, as SolidOS writes
 * it). `kind` is the node's `vcard:Home` / `vcard:Work` type, when it has one.
 */
export interface ContactAddress {
  kind?: "home" | "work";
  street?: string;
  locality?: string;
  region?: string;
  postalCode?: string;
  country?: string;
}

const ADDRESS_FIELDS = [
  ["street", VCARD_STREET_ADDRESS],
  ["locality", VCARD_LOCALITY],
  ["region", VCARD_REGION],
  ["postalCode", VCARD_POSTAL_CODE],
  ["country", VCARD_COUNTRY_NAME],
] as const;

/**
 * A contact group (a `vcard:Group`) as a plain, serialisable object — a named set
 * of member contacts.
 */
export interface ContactGroupData {
  /** `vcard:fn` — the group's display name (required). */
  name: string;
  /** `vcard:inAddressBook` — the owning address book (`<book>#this`). */
  inAddressBook?: string;
  /** `vcard:hasMember` — the member contact IRIs (`<person>#this`). */
  members?: string[];
}

/**
 * Typed `@rdfjs/wrapper` view of a `vcard:AddressBook` subject (`<book>#this`).
 * Each accessor reads/writes through the vetted mappers — no quad is hand-built.
 */
export class ContactBook extends TermWrapper {
  /** The address book subject IRI (`<book>#this`). */
  get id(): string {
    return this.value;
  }

  /** The document URL of this book (its subject IRI without the fragment). */
  private get doc(): string {
    return docOf(this.value);
  }

  /** The `rdf:type` set as a live set of IRI strings. */
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, rdf("type"), NamedNodeAs.string, NamedNodeFrom.string);
  }

  /** Stamp this subject as a `vcard:AddressBook`. Idempotent; returns `this`. */
  mark(): this {
    this.types.add(VCARD_ADDRESS_BOOK);
    return this;
  }

  /** Whether this subject is a `vcard:AddressBook`. */
  get isAddressBook(): boolean {
    return this.types.has(VCARD_ADDRESS_BOOK);
  }

  /**
   * The book title. SolidOS's minter writes `dc:title` (DC Elements), so the getter
   * prefers it and falls back to `vcard:fn`; the setter writes BOTH (the SolidOS
   * minter writes `dc:title`, the shape wants `vcard:fn`), and clears both on
   * undefined.
   */
  get title(): string | undefined {
    return (
      OptionalFrom.subjectPredicate(this, dc("title"), LiteralAs.string) ??
      OptionalFrom.subjectPredicate(this, VCARD_FN, LiteralAs.string)
    );
  }
  set title(value: string | undefined) {
    OptionalAs.object(this, dc("title"), value, LiteralFrom.string);
    OptionalAs.object(this, VCARD_FN, value, LiteralFrom.string);
  }

  /** `vcard:nameEmailIndex` — the people index document IRI. */
  get nameEmailIndex(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_NAME_EMAIL_INDEX, NamedNodeAs.string);
  }
  set nameEmailIndex(value: string | undefined) {
    OptionalAs.object(this, VCARD_NAME_EMAIL_INDEX, value, NamedNodeFrom.string);
  }

  /** `vcard:groupIndex` — the groups index document IRI. */
  get groupIndex(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_GROUP_INDEX, NamedNodeAs.string);
  }
  set groupIndex(value: string | undefined) {
    OptionalAs.object(this, VCARD_GROUP_INDEX, value, NamedNodeFrom.string);
  }

  /** `acl:owner` — the owner's WebID. */
  get owner(): string | undefined {
    return OptionalFrom.subjectPredicate(this, acl("owner"), NamedNodeAs.string);
  }
  set owner(value: string | undefined) {
    OptionalAs.object(this, acl("owner"), value, NamedNodeFrom.string);
  }

  /** `vcard:includesGroup` — the group IRIs this book lists (live set). */
  get includesGroup(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      VCARD_INCLUDES_GROUP,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }

  /**
   * Default people/groups index documents resolved relative to the book doc, used
   * when the data supplies none (the SolidOS convention `people.ttl`/`groups.ttl`).
   */
  private defaultIndex(name: "people.ttl" | "groups.ttl"): string | undefined {
    return resolveAgainst(this.doc, name);
  }

  /** Set the people/groups indexes, defaulting to `people.ttl`/`groups.ttl`. */
  setIndexes(nameEmailIndex?: string, groupIndex?: string): void {
    const people = isHttpIri(nameEmailIndex) ? nameEmailIndex : this.defaultIndex("people.ttl");
    const groups = isHttpIri(groupIndex) ? groupIndex : this.defaultIndex("groups.ttl");
    this.nameEmailIndex = people;
    this.groupIndex = groups;
  }
}

const WEBSITE = [VCARD_URL, VCARD_HAS_URL];
const ORGANIZATION_WEBSITE = [schema("url"), ...WEBSITE];
// contacts-pane 4.1.0 webidControl.ts:166 and solid-logic 6.2.0 contactsDirectory.ts:70.
const SOLIDOS_WEB_ID = vcard("WebID");
const OWL_SAME_AS = "http://www.w3.org/2002/07/owl#sameAs";
const isWebAddress = (value: string) =>
  isRdfHttpIri(value) && httpIriOrUndefined(value) !== undefined;

/**
 * Typed `@rdfjs/wrapper` view of a `vcard:Individual` subject (`<person>#this`).
 * The email/phone accessors read BOTH the direct-IRI and structured forms and always
 * WRITE the structured form (the SolidOS contract). No quad is hand-built.
 */
export class Contact extends TermWrapper {
  /** The individual subject IRI (`<person>#this`). */
  get id(): string {
    return this.value;
  }

  /** The `rdf:type` set as a live set of IRI strings. */
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, rdf("type"), NamedNodeAs.string, NamedNodeFrom.string);
  }

  /** Stamp this subject as a `vcard:Individual`. Idempotent; returns `this`. */
  mark(): this {
    this.types.add(VCARD_INDIVIDUAL);
    return this;
  }

  /** Whether this subject is a `vcard:Individual`. */
  get isIndividual(): boolean {
    return this.types.has(VCARD_INDIVIDUAL);
  }

  /** The organisation card shown by contacts-pane individual.ts:23. */
  get isOrganization(): boolean {
    return this.types.has(vcard("Organization")) || this.types.has(schema("Organization"));
  }

  /** `vcard:fn` — the formatted/display name. */
  get name(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_FN, LiteralAs.string);
  }
  set name(value: string | undefined) {
    OptionalAs.object(this, VCARD_FN, value, LiteralFrom.string);
  }

  /** `vcard:inAddressBook` — the owning address book IRI. */
  get inAddressBook(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_IN_ADDRESS_BOOK, NamedNodeAs.string);
  }
  set inAddressBook(value: string | undefined) {
    OptionalAs.object(this, VCARD_IN_ADDRESS_BOOK, value, NamedNodeFrom.string);
  }

  /** `vcard:hasUID` — a stable unique id literal (the model writes `urn:uuid:<v4>`). */
  get uid(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_HAS_UID, LiteralAs.string);
  }
  set uid(value: string | undefined) {
    OptionalAs.object(this, VCARD_HAS_UID, value, LiteralFrom.string);
  }

  /** `dct:created` (DC Terms) — the person document's creation time. */
  get created(): Date | undefined {
    const created = OptionalFrom.subjectPredicate(this, dct("created"), LiteralAs.date);
    if (created || !this.id.endsWith("#this")) return created;
    // contacts-pane contactLogic.ts:52 dates the file, not its subject.
    const document = new TermWrapper(this.id.slice(0, -"#this".length), this.dataset, this.factory);
    const date = OptionalFrom.subjectPredicate(document, dct("created"), LiteralAs.string);
    return date && isXsdDateTime(date) ? new Date(date) : undefined;
  }
  set created(value: Date | undefined) {
    OptionalAs.object(this, dct("created"), value, LiteralFrom.dateTime);
  }

  /** `vcard:note` — a free-text note. */
  get note(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_NOTE, LiteralAs.string);
  }
  set note(value: string | undefined) {
    OptionalAs.object(this, VCARD_NOTE, value, LiteralFrom.string);
  }

  /**
   * `vcard:organization-name` — the contact's organisation/company name (the standard
   * W3C vCard `ORG` term). A plain string literal; clears the triple on `undefined`.
   */
  get organization(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_ORGANIZATION_NAME, LiteralAs.string);
  }
  set organization(value: string | undefined) {
    OptionalAs.object(this, VCARD_ORGANIZATION_NAME, value, LiteralFrom.string);
  }

  /**
   * `vcard:bday` — the birthday as `YYYY-MM-DD`. Reads any literal whose value starts with a
   * real calendar date (an `xsd:date`, an `xsd:dateTime` or a plain string); anything else is
   * not a birthday. Writes an `xsd:date` literal; a value that is not a real date throws. Writing
   * the value that is read changes nothing, and clearing it leaves a {@link birthdayMonthDay}.
   */
  get birthday(): string | undefined {
    return this.firstBirthday(birthdayOrUndefined);
  }
  set birthday(value: string | undefined) {
    if (value !== undefined && birthdayOrUndefined(value) !== value)
      throw new TypeError("A birthday is a calendar date (YYYY-MM-DD).");
    if (value === this.birthday) return;
    OptionalAs.object(
      this,
      VCARD_BDAY,
      value === undefined ? undefined : ([xsd("date"), value] as [string, string]),
      LiteralFrom.datatypeTuple,
    );
  }

  /**
   * `vcard:bday` without a year, as `--MM-DD`; `undefined` when {@link birthday} has a full date.
   * Reads any literal in that form and writes an `xsd:gMonthDay`. Clearing it leaves a full date.
   */
  get birthdayMonthDay(): string | undefined {
    return this.birthday === undefined
      ? this.firstBirthday(birthdayMonthDayOrUndefined)
      : undefined;
  }
  set birthdayMonthDay(value: string | undefined) {
    if (value !== undefined && birthdayMonthDayOrUndefined(value) !== value)
      throw new TypeError("A birthday without a year is a day of the year (--MM-DD).");
    if (value === this.birthdayMonthDay) return;
    OptionalAs.object(
      this,
      VCARD_BDAY,
      value === undefined ? undefined : ([xsd("gMonthDay"), value] as [string, string]),
      LiteralFrom.datatypeTuple,
    );
  }

  private firstBirthday(read: (value: string) => string | undefined): string | undefined {
    for (const { object } of this.dataset.match(
      this as unknown as Term,
      this.factory.namedNode(VCARD_BDAY),
    )) {
      const value = object.termType === "Literal" ? read(object.value) : undefined;
      if (value !== undefined) return value;
    }
    return undefined;
  }

  /** `vcard:title` — the contact's job title. */
  get jobTitle(): string | undefined {
    return this.text(VCARD_TITLE);
  }
  set jobTitle(value: string | undefined) {
    this.setText(VCARD_TITLE, value);
  }

  /** `vcard:role` — the function the contact has. */
  get role(): string | undefined {
    return this.text(VCARD_ROLE);
  }
  set role(value: string | undefined) {
    this.setText(VCARD_ROLE, value);
  }

  /** The first literal that isn't blank. */
  private text(predicate: string): string | undefined {
    for (const { object } of this.dataset.match(
      this as unknown as Term,
      this.factory.namedNode(predicate),
    ))
      if (object.termType === "Literal" && object.value.trim()) return object.value;
    return undefined;
  }
  /** Writing the value that is read changes nothing, so a language tag or second value stays. */
  private setText(predicate: string, value: string | undefined): void {
    const text = value?.trim() ? value : undefined;
    if (text !== this.text(predicate)) OptionalAs.object(this, predicate, text, LiteralFrom.string);
  }

  /**
   * `vcard:hasPhoto` — an image of the contact. Pod data is untrusted, so only an http(s) IRI
   * is returned (a literal, a `data:` or a `javascript:` value is dropped). Writing anything
   * other than an http(s) IRI throws.
   */
  get photo(): string | undefined {
    const value = OptionalFrom.subjectPredicate(
      this,
      VCARD_HAS_PHOTO,
      TermAs.instance(TermWrapper),
    );
    return value?.termType === "NamedNode" ? httpIriOrUndefined(value.value) : undefined;
  }
  set photo(value: string | undefined) {
    if (value !== undefined && !isHttpIri(value))
      throw new TypeError("A contact photo is an http(s) address.");
    OptionalAs.object(this, VCARD_HAS_PHOTO, value, NamedNodeFrom.string);
  }

  /**
   * The contact's emails as canonical `mailto:` IRIs. Reads a direct `vcard:hasEmail
   * <mailto:..>` and the structured form, on a blank or named node with `vcard:value` or
   * `vcard:hasValue`. Only well-formed `mailto:` IRIs are returned: pod data is untrusted, so a
   * `javascript:`/`http:`/literal value from a malicious or malformed contact is DROPPED rather
   * than handed to UI as an email (the public contract is canonical `mailto:` values).
   */
  get emails(): string[] {
    return this.pointValues(VCARD_HAS_EMAIL, isMailto);
  }

  /** The types of each email, by `mailto:` IRI. A direct link has none and is left out. */
  get emailTypes(): ContactPointTypes {
    return readPointTypes(this, VCARD_HAS_EMAIL, isMailto);
  }

  /**
   * Make these the contact's emails, as bare addresses or `mailto:` IRIs. One that is already
   * there keeps its node, with its types and anything another app added; the others are removed,
   * and new ones are written as the STRUCTURED `[ a vcard:Home; vcard:value <mailto:..> ]` form
   * SolidOS reads. They are stored in the order given, except that a named node can't be moved.
   * `types` gives other types, by address. Values that can't be read stay.
   */
  setEmails(emails: readonly string[], types: ContactPointTypes = {}): void {
    // `mailto:` is an OPAQUE scheme, so `new URL().href` does NOT percent-encode a
    // breakout `>`/space/`<` in the address — escape the Turtle IRIREF-forbidden
    // chars with the shared escaper before they reach n3.Writer.
    const iri = (raw: string) => escapeIri(raw.startsWith("mailto:") ? raw : `mailto:${raw}`);
    this.setPoints(VCARD_HAS_EMAIL, emails.map(iri).filter(isMailto), types, {
      accept: isMailto,
      iri,
      key: (value) => value,
      kind: "home",
    });
  }

  /**
   * The contact's phones as canonical `tel:` IRIs, read in the same forms as {@link emails}. Only
   * well-formed `tel:` IRIs are returned: an untrusted/malformed value (e.g. `javascript:`) is
   * DROPPED rather than handed to UI as a phone link.
   */
  get phones(): string[] {
    return this.pointValues(VCARD_HAS_TELEPHONE, isTel);
  }

  /** The types of each phone, by `tel:` IRI. A direct link has none and is left out. */
  get phoneTypes(): ContactPointTypes {
    return readPointTypes(this, VCARD_HAS_TELEPHONE, isTel);
  }

  /**
   * Make these the contact's phones, as bare numbers or `tel:` IRIs, in the way of
   * {@link setEmails}; a new one is `vcard:Cell` unless `types` says otherwise. Numbers that
   * differ only in separators are the same number, and keep the stored spelling. A bare number
   * with spaces or an extension is written as {@link phoneIri} reads it.
   */
  setPhones(phones: readonly string[], types: ContactPointTypes = {}): void {
    const iri = (raw: string) => {
      if (raw.startsWith("tel:")) return escapeIri(raw);
      return (/^[\d+().-]*$/.test(raw) ? undefined : phoneIri(raw)) ?? escapeIri(`tel:${raw}`);
    };
    this.setPoints(VCARD_HAS_TELEPHONE, phones.map(iri).filter(isTel), types, {
      accept: isTel,
      iri,
      key: phoneKey,
      kind: "mobile",
    });
  }

  private pointValues(predicate: string, accept: (value: string) => boolean): string[] {
    return [
      ...new Set(
        readPoints(this, [predicate], accept).flatMap(({ values }) =>
          values.map(({ object }) => object.value),
        ),
      ),
    ];
  }

  private setPoints(
    predicate: string,
    values: readonly string[],
    types: ContactPointTypes,
    {
      accept,
      iri,
      key,
      kind,
    }: {
      accept: (value: string) => boolean;
      iri: (raw: string) => string;
      key: (value: string) => string;
      kind: "home" | "mobile";
    },
  ): void {
    const typesOf = new Map(Object.entries(types).map(([raw, list]) => [key(iri(raw)), list]));
    editPoints(
      this,
      [predicate],
      values.map((value) => ({ value, types: typesOf.get(key(value)) })),
      {
        accept,
        key,
        add: (edit) => addPoint(this, predicate, edit.types ?? [kind], edit.value),
      },
    );
  }

  /**
   * The contact's postal addresses, read from structured `vcard:hasAddress` nodes
   * (blank or named). Only string literals are read; a node with no address fields is
   * skipped. Untrusted pod data, so nothing here is treated as markup or a link.
   */
  get addresses(): ContactAddress[] {
    return this.addressEntries.map(({ address }) => address);
  }

  /**
   * The readable addresses with the node each was read from, so a caller can rewrite only
   * the nodes that changed and leave other RDF on unchanged nodes alone.
   */
  get addressEntries(): { node: BlankNode | NamedNode; address: ContactAddress }[] {
    const out: { node: BlankNode | NamedNode; address: ContactAddress }[] = [];
    const p = this.factory.namedNode(VCARD_HAS_ADDRESS);
    for (const q of this.dataset.match(this as unknown as Term, p)) {
      if (q.object.termType !== "BlankNode" && q.object.termType !== "NamedNode") continue;
      const node = new TermWrapper(q.object, this.dataset, this.factory);
      const address: ContactAddress = {};
      for (const [field, predicate] of ADDRESS_FIELDS) {
        // Literal objects only: an IRI where text belongs is malformed data, not an address.
        for (const value of node.dataset.match(q.object, this.factory.namedNode(predicate))) {
          if (value.object.termType === "Literal" && value.object.value) {
            address[field] = value.object.value;
            break;
          }
        }
      }
      if (!ADDRESS_FIELDS.some(([field]) => address[field] !== undefined)) continue;
      const types = SetFrom.subjectPredicate(
        node,
        rdf("type"),
        NamedNodeAs.string,
        NamedNodeFrom.string,
      );
      if (types.has(VCARD_WORK)) address.kind = "work";
      else if (types.has(VCARD_HOME)) address.kind = "home";
      out.push({ node: q.object, address });
    }
    return out;
  }

  /**
   * Replace the contact's addresses. Removes every prior `vcard:hasAddress` link (and its
   * node, see removeAddress), then adds each non-empty address.
   */
  setAddresses(addresses: readonly ContactAddress[]): void {
    const p = this.factory.namedNode(VCARD_HAS_ADDRESS);
    for (const q of [...this.dataset.match(this as unknown as Term, p)])
      this.removeAddress(q.object);
    for (const address of addresses) this.addAddress(address);
  }

  /**
   * Remove one `vcard:hasAddress` link. Unlike the other structured fields, the reader also
   * accepts named address nodes, so the node's own statements go too (blank or named),
   * unless something else in the document still points at it.
   */
  removeAddress(node: Term): void {
    const p = this.factory.namedNode(VCARD_HAS_ADDRESS);
    const edges = [...this.dataset.match(this as unknown as Term, p, node)];
    if (!edges.length) return;
    for (const edge of edges) this.dataset.delete(edge);
    if (node.termType !== "BlankNode" && node.termType !== "NamedNode") return;
    removeNode(this, node);
  }

  /** Add one address as a new blank node with its kind and trimmed, non-empty field literals. */
  addAddress(address: ContactAddress): void {
    if (!ADDRESS_FIELDS.some(([field]) => address[field]?.trim())) return;
    const bnode = newBlankNode(this);
    linkNode(this, VCARD_HAS_ADDRESS, bnode);
    const child = new TermWrapper(bnode, this.dataset, this.factory);
    if (address.kind)
      SetFrom.subjectPredicate(child, rdf("type"), NamedNodeAs.string, NamedNodeFrom.string).add(
        address.kind === "work" ? VCARD_WORK : VCARD_HOME,
      );
    for (const [field, predicate] of ADDRESS_FIELDS) {
      const value = address[field]?.trim();
      if (value) OptionalAs.object(child, predicate, value, LiteralFrom.string);
    }
  }

  /**
   * The contact's WebID, read from the structured `vcard:url [ a vcard:WebId;
   * vcard:value <webid> ]` form. Explicit WebId nodes take precedence over generic
   * URLs, including an empty node recording a cleared selection. Without explicit
   * nodes, accept legacy direct or structured URLs. Only canonical http(s) IRIs.
   * SolidOS writes the address on its WebId nodes as text, so that is read too.
   */
  get webId(): string | undefined {
    const explicit = this.webIdPoints();
    for (const { edge, node } of explicit)
      for (const { object } of node ? valueQuads(this, node) : [edge])
        if (
          (object.termType === "NamedNode" || object.termType === "Literal") &&
          isRdfHttpIri(object.value) &&
          isHttpIri(object.value)
        )
          return object.value;
    return explicit.length ? undefined : this.pointValues(VCARD_URL, isHttpIri)[0];
  }

  /**
   * Replace the contact's WebID. With `solidOS`, write a literal on a node marked as both
   * `vcard:WebID` and `vcard:WebId`; by default write an IRI on a `vcard:WebId` node. A non-http(s) value is dropped (untrusted input). The contact's
   * {@link websites} stay; if there are any and no WebID, an empty `vcard:WebId` node says so,
   * because a contact without one has its first `vcard:url` read as the WebID.
   */
  setWebId(webId: string | undefined, options?: { solidOS?: boolean }): void {
    const current = this.webId;
    const wanted = isHttpIri(webId) ? webId : undefined;
    const explicit = this.webIdPoints();
    if (explicit.length && current === wanted) return;
    const replaced = explicit.length
      ? explicit
      : readPoints(this, [VCARD_URL], isHttpIri).filter(({ values }) =>
          values.some(({ object }) => object.value === current),
        );
    // A node that already holds the WebID only needs to be marked, and keeps the rest.
    const [only] = replaced;
    if (current === wanted && only?.node && only.values.length === 1 && !isShared(this, only)) {
      const node = new TermWrapper(only.node, this.dataset, this.factory);
      SetFrom.subjectPredicate(node, rdf("type"), NamedNodeAs.string, NamedNodeFrom.string).add(
        VCARD_WEB_ID,
      );
      return;
    }
    for (const point of replaced) detachPoint(this, point);
    if (wanted && options?.solidOS) {
      // The pane removes the exact literal it constructs from the address (webidControl.ts:207).
      const node = newBlankNode(this);
      linkNode(this, VCARD_URL, node);
      const child = new TermWrapper(node, this.dataset, this.factory);
      const types = SetFrom.subjectPredicate(
        child,
        rdf("type"),
        NamedNodeAs.string,
        NamedNodeFrom.string,
      );
      types.add(VCARD_WEB_ID);
      types.add(SOLIDOS_WEB_ID);
      OptionalAs.object(child, VCARD_VALUE, wanted, LiteralFrom.string);
    } else if (wanted !== undefined || this.webId !== undefined)
      addPoint(this, VCARD_URL, [VCARD_WEB_ID], wanted);
  }

  /**
   * The links to a `vcard:WebId`. Without a `node`, the link leads to the WebID itself; a node of
   * the contact's own document that has no value is one that records a cleared WebID.
   */
  private webIdPoints(): Point[] {
    return readPoints(this, [VCARD_URL], isWebAddress).flatMap((point) => {
      const { object } = point.edge;
      if (object.termType !== "BlankNode" && object.termType !== "NamedNode") return [];
      const types = readTypes(this, object);
      if (!types.includes(VCARD_WEB_ID) && !types.includes(SOLIDOS_WEB_ID)) return [];
      const own = object.value.split("#")[0] === this.value.split("#")[0];
      return [point.node || !own ? point : { ...point, node: object }];
    });
  }

  /**
   * The contact's websites: every http(s) `vcard:url` (or its equivalent `vcard:hasURL`) that
   * isn't the WebID, as stored. A contact from an app that marks no WebID has its first address
   * read as {@link webId}, since nothing says which of the two it is.
   */
  get websites(): string[] {
    const webId = this.webId;
    return [
      ...new Set(
        this.websitePoints(webId).flatMap(({ values }) => values.map(({ object }) => object.value)),
      ),
    ];
  }

  private websitePoints(webId: string | undefined) {
    const explicit = new Set(this.webIdPoints().map(({ edge }) => edge.object.value));
    const predicates = this.isOrganization ? ORGANIZATION_WEBSITE : WEBSITE;
    return readPoints(this, predicates, (value) => this.isWebsite(value, webId)).filter(
      ({ edge }) => !explicit.has(edge.object.value),
    );
  }

  /** Not the WebID, also when it is spelt another way (`https://a.example`). */
  private isWebsite(value: string, webId: string | undefined): boolean {
    return isWebAddress(value) && httpIriOrUndefined(value) !== webId;
  }

  /**
   * Make these the contact's websites, each written as `vcard:url <https://..>`. Stored ones that
   * stay are left as they are. A value that isn't an http(s) address, or is the WebID, is dropped.
   */
  setWebsites(websites: readonly string[]): void {
    const webId = this.webId;
    const explicit = this.webIdPoints();
    const key = (value: string) => httpIriOrUndefined(value) ?? value;
    editPoints(
      this,
      this.isOrganization ? ORGANIZATION_WEBSITE : WEBSITE,
      websites
        .map(httpIriOrUndefined)
        .filter((value) => value !== undefined && value !== webId)
        .map((value) => ({ value: escapeIri(value as string) })),
      {
        accept: (value) => this.isWebsite(value, webId),
        key,
        add: ({ value }) =>
          SetFrom.subjectPredicate(
            this,
            this.isOrganization ? schema("url") : VCARD_URL,
            NamedNodeAs.string,
            NamedNodeFrom.string,
          ).add(value),
        direct: true,
        ignore: ({ edge }) => explicit.some((point) => point.edge.object.equals(edge.object)),
      },
    );
    // Say which address is the WebID (or that none is), or a website would be read as it.
    if (
      !explicit.length &&
      this.websitePoints(webId).some(({ edge }) => edge.predicate.value === VCARD_URL)
    )
      addPoint(this, VCARD_URL, [VCARD_WEB_ID], webId);
  }
}

/**
 * Typed `@rdfjs/wrapper` view of a `vcard:Group` subject (`<group>#this`). Mints and
 * reads `vcard:hasMember` member links via the mappers — no quad is hand-built.
 */
export class ContactGroup extends TermWrapper {
  /** The group subject IRI (`<group>#this`). */
  get id(): string {
    return this.value;
  }

  /** The `rdf:type` set as a live set of IRI strings. */
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, rdf("type"), NamedNodeAs.string, NamedNodeFrom.string);
  }

  /** Stamp this subject as a `vcard:Group`. Idempotent; returns `this`. */
  mark(): this {
    this.types.add(VCARD_GROUP);
    return this;
  }

  /** Whether this subject is a `vcard:Group`. */
  get isGroup(): boolean {
    return this.types.has(VCARD_GROUP);
  }

  /** `vcard:fn` — the group's display name. */
  get name(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_FN, LiteralAs.string);
  }
  set name(value: string | undefined) {
    OptionalAs.object(this, VCARD_FN, value, LiteralFrom.string);
  }

  /** The book, given directly or by SolidOS's reverse `vcard:includesGroup` link. */
  get inAddressBook(): string | undefined {
    const direct = OptionalFrom.subjectPredicate(this, VCARD_IN_ADDRESS_BOOK, NamedNodeAs.string);
    if (direct) return direct;
    for (const { subject } of this.dataset.match(
      null,
      this.factory.namedNode(VCARD_INCLUDES_GROUP),
      this.factory.namedNode(this.id),
    ))
      if (subject.termType === "NamedNode") return subject.value;
    return undefined;
  }
  set inAddressBook(value: string | undefined) {
    OptionalAs.object(this, VCARD_IN_ADDRESS_BOOK, value, NamedNodeFrom.string);
  }

  /** Raw `vcard:hasMember` IRIs (live set), including the WebIDs used by `acl:agentGroup`. */
  get members(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      VCARD_HAS_MEMBER,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }

  // contacts-pane contactLogic.ts:196–213. A member named in this document is
  // already a card. Otherwise SolidOS may have linked that WebID to several cards.
  private cardsByWebId(): Map<string, string[]> {
    const linked = new Map<string, string[]>();
    const members = this.members;
    const fn = this.factory.namedNode(VCARD_FN);
    for (const { subject, object } of this.dataset.match(
      null,
      this.factory.namedNode(OWL_SAME_AS),
    )) {
      if (
        subject.termType !== "NamedNode" ||
        object.termType !== "NamedNode" ||
        !members.has(subject.value) ||
        this.dataset.match(subject, fn).size
      )
        continue;
      const ids = linked.get(subject.value) ?? [];
      ids.push(object.value);
      linked.set(subject.value, ids);
    }
    return linked;
  }

  /** Contact IDs for display, including direct members without an alias. Never use for access checks. */
  get contactMembers(): Set<string> {
    const linked = this.cardsByWebId();
    const ids = new Set<string>();
    for (const member of this.members) for (const id of linked.get(member) ?? [member]) ids.add(id);
    return ids;
  }

  /**
   * Edit a list of cards. Keep existing WebID memberships and their aliases while in use.
   * A new card joins as itself. Looking up its WebID here could grant access to other resources.
   */
  setContactMembers(ids: readonly string[], names?: ReadonlyMap<string, string>): void {
    const wanted = new Set(ids);
    const added = new Set(wanted);
    const removed = new Set<string>();
    const members = this.members;
    const linked = this.cardsByWebId();
    const hasMember = this.factory.namedNode(VCARD_HAS_MEMBER);
    const shared = new Set<string>();
    for (const [member, cards] of linked) {
      if (this.dataset.match(null, hasMember, this.factory.namedNode(member)).size < 2) continue;
      const keep = cards.filter((id) => wanted.has(id));
      if (keep.length && keep.length < cards.length)
        throw new Error("This WebID also links these cards to another group in this file.");
      shared.add(member);
    }
    for (const member of [...members]) {
      const aliases = linked.get(member);
      const cards = aliases ?? [member];
      for (const card of cards) {
        added.delete(card);
        if (wanted.has(card)) continue;
        removed.add(card);
        if (aliases && !shared.has(member)) {
          const webId = new TermWrapper(member, this.dataset, this.factory);
          SetFrom.subjectPredicate(
            webId,
            OWL_SAME_AS,
            NamedNodeAs.string,
            NamedNodeFrom.string,
          ).delete(card);
        }
      }
      if (!cards.some((card) => wanted.has(card))) members.delete(member);
    }
    for (const id of removed) {
      const card = this.factory.namedNode(id);
      if (
        this.dataset.match(null, hasMember, card).size ||
        this.dataset.match(null, this.factory.namedNode(OWL_SAME_AS), card).size
      )
        continue;
      const contact = new Contact(card, this.dataset, this.factory);
      if (!contact.isIndividual && !contact.isOrganization) contact.name = undefined;
    }
    for (const id of added) {
      if (!isHttpIri(id)) continue;
      members.add(id);
      const name = names?.get(id);
      if (name) new Contact(id, this.dataset, this.factory).name = name;
    }
  }

  /**
   * Replace the group's membership (clearing any prior members). Non-http(s) entries
   * are dropped (pod data is untrusted), mirroring `Tracker.setGroupMembers`.
   */
  setMembers(members: string[]): void {
    const live = this.members;
    for (const m of [...live]) live.delete(m);
    for (const m of members) if (isHttpIri(m)) live.add(m);
  }
}

// --- Subject conventions ---

/** Conventional address-book subject IRI for a document: `${bookDocUrl}#this`. */
export function addressBookSubject(bookDocUrl: string): string {
  return `${bookDocUrl}#this`;
}

/** Conventional individual subject IRI for a person document: `${personDocUrl}#this`. */
export function personSubject(personDocUrl: string): string {
  return `${personDocUrl}#this`;
}

/** Conventional group subject IRI for a group document: `${groupDocUrl}#this`. */
export function groupSubject(groupDocUrl: string): string {
  return `${groupDocUrl}#this`;
}

// --- AddressBook build / parse ---

/**
 * Parse an address book out of a dataset, or `undefined` if the subject
 * (`${bookDocUrl}#this`) is not a `vcard:AddressBook`.
 */
export function parseAddressBook(
  bookDocUrl: string,
  dataset: DatasetCore,
): AddressBookData | undefined {
  const book = new ContactBook(addressBookSubject(bookDocUrl), dataset, DataFactory);
  if (!book.isAddressBook) return undefined;
  const data: AddressBookData = { title: book.title ?? "" };
  if (book.nameEmailIndex !== undefined) data.nameEmailIndex = book.nameEmailIndex;
  if (book.groupIndex !== undefined) data.groupIndex = book.groupIndex;
  if (book.owner !== undefined) data.owner = book.owner;
  return data;
}

/**
 * Build a fresh n3 `Store` holding one address book rooted at `${bookDocUrl}#this`.
 *
 * Writes the SolidOS-readable shape: `dc:title` + `vcard:fn` (title), the
 * `vcard:nameEmailIndex` / `vcard:groupIndex` index links (defaulting to
 * `people.ttl` / `groups.ttl` resolved against the book doc when unsupplied), and
 * `acl:owner` when a valid WebID is given. Object-property fields that are not
 * absolute http(s) IRIs are dropped (untrusted input).
 */
export function buildAddressBook(bookDocUrl: string, data: AddressBookData): Store {
  const store = new Store();
  const book = new ContactBook(addressBookSubject(bookDocUrl), store, DataFactory).mark();
  book.title = data.title || undefined;
  book.setIndexes(data.nameEmailIndex, data.groupIndex);
  book.owner = httpIriOrUndefined(data.owner);
  return store;
}

/** Serialise an address book to Turtle (via `n3.Writer`). */
export async function serializeAddressBook(
  bookDocUrl: string,
  data: AddressBookData,
): Promise<string> {
  return storeToTurtle(buildAddressBook(bookDocUrl, data));
}

/**
 * Parse a Turtle / JSON-LD body into an address book, dispatching on `contentType`
 * via `@jeswr/fetch-rdf`'s `parseRdf`. Returns `undefined` if the document holds no
 * `vcard:AddressBook` at `${bookDocUrl}#this`.
 */
export async function parseAddressBookTtl(
  bookDocUrl: string,
  body: string,
  contentType: string | null = "text/turtle",
): Promise<AddressBookData | undefined> {
  const resolvedContentType = contentType ?? "text/turtle";
  const { parseRdf } = await import("@jeswr/fetch-rdf");
  const dataset = await parseRdf(body, resolvedContentType, { baseIRI: bookDocUrl });
  return parseAddressBook(bookDocUrl, dataset);
}

// --- Person (Individual) build / parse ---

/**
 * Parse a contact out of a dataset, or `undefined` if the subject
 * (`${personDocUrl}#this`) is neither a person nor an organisation.
 */
export function parsePerson(personDocUrl: string, dataset: DatasetCore): ContactData | undefined {
  const person = new Contact(personSubject(personDocUrl), dataset, DataFactory);
  if (!person.isIndividual && !person.isOrganization) return undefined;
  const emails = person.emails;
  const phones = person.phones;
  const data: ContactData = { name: person.name ?? "" };
  if (person.isOrganization) data.isOrganization = true;
  if (person.inAddressBook !== undefined) data.inAddressBook = person.inAddressBook;
  if (emails.length > 0) data.emails = emails;
  if (phones.length > 0) data.phones = phones;
  const emailTypes = person.emailTypes;
  const phoneTypes = person.phoneTypes;
  if (differs(emailTypes, "home")) data.emailTypes = emailTypes;
  if (differs(phoneTypes, "mobile")) data.phoneTypes = phoneTypes;
  if (person.webId !== undefined) data.webId = person.webId;
  if (person.note !== undefined) data.note = person.note;
  if (person.organization !== undefined) data.organization = person.organization;
  if (person.jobTitle !== undefined) data.jobTitle = person.jobTitle;
  if (person.role !== undefined) data.role = person.role;
  const websites = person.websites;
  if (websites.length > 0) data.websites = websites;
  const addresses = person.addresses;
  if (addresses.length > 0) data.addresses = addresses;
  if (person.created !== undefined) data.created = person.created;
  if (person.birthday !== undefined) data.birthday = person.birthday;
  if (person.birthdayMonthDay !== undefined) data.birthdayMonthDay = person.birthdayMonthDay;
  if (person.photo !== undefined) data.photo = person.photo;
  return data;
}

/** Whether any address has other types than the one that a plain string is written with. */
function differs(types: ContactPointTypes, usual: string): boolean {
  return Object.values(types).some((list) => list.length !== 1 || list[0] !== usual);
}

/**
 * Build a fresh n3 `Store` holding one contact rooted at `${personDocUrl}#this`.
 *
 * Writes the SolidOS-readable shape: `vcard:Individual`, `vcard:fn`, a
 * `vcard:hasUID "urn:uuid:<v4>"` (minted via the Web Crypto `crypto.randomUUID()`
 * global — client-safe), `vcard:inAddressBook`, the STRUCTURED `vcard:hasEmail [ a
 * vcard:Home; vcard:value <mailto:..> ]` / `vcard:hasTelephone [ a vcard:Cell;
 * vcard:value <tel:..> ]` / `vcard:url [ a vcard:WebId; vcard:value <webid> ]` nodes,
 * `vcard:note`, `vcard:organization-name`, `vcard:title`, `vcard:role`, websites as further
 * `vcard:url` links, and `dct:created` (defaulting to now). `phoneTypes` and `emailTypes` replace
 * the default `vcard:Cell` and `vcard:Home`.
 * Malformed emails/phones and a non-http(s) WebID / inAddressBook are dropped
 * (untrusted input).
 */
export function buildPerson(
  personDocUrl: string,
  data: ContactData,
  options?: { solidOS?: boolean },
): Store {
  const store = new Store();
  const person = new Contact(personSubject(personDocUrl), store, DataFactory);
  if (data.isOrganization) person.types.add(vcard("Organization"));
  else person.mark();
  person.name = data.name || undefined;
  person.uid = `urn:uuid:${crypto.randomUUID()}`;
  person.inAddressBook = httpIriOrUndefined(data.inAddressBook);
  person.setEmails(data.emails ?? [], data.emailTypes);
  person.setPhones(data.phones ?? [], data.phoneTypes);
  person.setWebId(data.webId, options);
  person.setWebsites(data.websites ?? []);
  person.note = data.note || undefined;
  person.organization = data.organization || undefined;
  person.jobTitle = data.jobTitle;
  person.role = data.role;
  person.setAddresses(data.addresses ?? []);
  person.created = data.created ?? new Date();
  person.birthday = birthdayOrUndefined(data.birthday);
  if (person.birthday === undefined)
    person.birthdayMonthDay = birthdayMonthDayOrUndefined(data.birthdayMonthDay);
  person.photo = httpIriOrUndefined(data.photo);
  return store;
}

/** Serialise a contact to Turtle (via `n3.Writer`). */
export async function serializePerson(
  personDocUrl: string,
  data: ContactData,
  options?: { solidOS?: boolean },
): Promise<string> {
  return storeToTurtle(buildPerson(personDocUrl, data, options));
}

/**
 * Parse a Turtle / JSON-LD body into a contact, dispatching on `contentType` via
 * `@jeswr/fetch-rdf`'s `parseRdf`. Returns `undefined` if the document holds no
 * `vcard:Individual` at `${personDocUrl}#this`.
 */
export async function parsePersonTtl(
  personDocUrl: string,
  body: string,
  contentType: string | null = "text/turtle",
): Promise<ContactData | undefined> {
  const resolvedContentType = contentType ?? "text/turtle";
  const { parseRdf } = await import("@jeswr/fetch-rdf");
  const dataset = await parseRdf(body, resolvedContentType, { baseIRI: personDocUrl });
  return parsePerson(personDocUrl, dataset);
}

// --- Group build / parse ---

/**
 * Parse a contact group out of a dataset, or `undefined` if the subject
 * (`${groupDocUrl}#this`) is not a `vcard:Group`. Pass `resolveMembers` to show cards in
 * the contacts list. The default returns the actual members, as required by access checks.
 */
export function parseGroup(
  groupDocUrl: string,
  dataset: DatasetCore,
  options?: { resolveMembers?: boolean },
): ContactGroupData | undefined {
  const group = new ContactGroup(groupSubject(groupDocUrl), dataset, DataFactory);
  if (!group.isGroup) return undefined;
  const members = [...(options?.resolveMembers ? group.contactMembers : group.members)];
  const data: ContactGroupData = { name: group.name ?? "" };
  if (group.inAddressBook !== undefined) data.inAddressBook = group.inAddressBook;
  if (members.length > 0) data.members = members;
  return data;
}

/**
 * Build a fresh n3 `Store` holding one contact group rooted at `${groupDocUrl}#this`.
 *
 * Writes `vcard:Group`, `vcard:fn`, an optional `vcard:inAddressBook` back-link, and
 * the `vcard:hasMember` member edges. Non-http(s) members and a non-http(s)
 * inAddressBook are dropped (untrusted input).
 */
export function buildGroup(groupDocUrl: string, data: ContactGroupData): Store {
  const store = new Store();
  const group = new ContactGroup(groupSubject(groupDocUrl), store, DataFactory).mark();
  group.name = data.name || undefined;
  group.inAddressBook = httpIriOrUndefined(data.inAddressBook);
  group.setMembers(data.members ?? []);
  return store;
}

/** Serialise a contact group to Turtle (via `n3.Writer`). */
export async function serializeGroup(groupDocUrl: string, data: ContactGroupData): Promise<string> {
  return storeToTurtle(buildGroup(groupDocUrl, data));
}

/**
 * Parse a Turtle / JSON-LD body into a contact group, dispatching on `contentType`
 * via `@jeswr/fetch-rdf`'s `parseRdf`. Returns `undefined` if the document holds no
 * `vcard:Group` at `${groupDocUrl}#this`.
 */
export async function parseGroupTtl(
  groupDocUrl: string,
  body: string,
  contentType: string | null = "text/turtle",
): Promise<ContactGroupData | undefined> {
  const resolvedContentType = contentType ?? "text/turtle";
  const { parseRdf } = await import("@jeswr/fetch-rdf");
  const dataset = await parseRdf(body, resolvedContentType, { baseIRI: groupDocUrl });
  return parseGroup(groupDocUrl, dataset);
}

// --- Index documents (the people.ttl / groups.ttl SolidOS reads) ---

/**
 * Build the **people index** document (`vcard:nameEmailIndex` target). For each
 * contact it writes `person vcard:inAddressBook <book>` and `person vcard:fn <name>`
 * — the minimal listing SolidOS reads to enumerate the book's contacts. `entries`
 * pairs each person IRI with its display name; non-http(s) person IRIs are dropped.
 */
export function buildPeopleIndex(
  bookSubjectIri: string,
  entries: { person: string; name: string }[],
): Store {
  const store = new Store();
  for (const { person, name } of entries) {
    if (!isHttpIri(person)) continue;
    const p = new Contact(person, store, DataFactory);
    p.inAddressBook = httpIriOrUndefined(bookSubjectIri);
    p.name = name || undefined;
  }
  return store;
}

/** Serialise a people index to Turtle (via `n3.Writer`). */
export function serializePeopleIndex(
  bookSubjectIri: string,
  entries: { person: string; name: string }[],
): Promise<string> {
  return storeToTurtle(buildPeopleIndex(bookSubjectIri, entries));
}

/**
 * Build the **groups index** document (`vcard:groupIndex` target). It writes `book
 * vcard:includesGroup <group>` for each group, plus each group's `vcard:Group` type
 * and `vcard:fn` name — the listing SolidOS reads to enumerate the book's groups.
 * `entries` pairs each group IRI with its display name; non-http(s) IRIs are dropped.
 */
export function buildGroupsIndex(
  bookSubjectIri: string,
  entries: { group: string; name: string }[],
): Store {
  const store = new Store();
  if (!isHttpIri(bookSubjectIri)) return store;
  const book = new ContactBook(bookSubjectIri, store, DataFactory);
  for (const { group, name } of entries) {
    if (!isHttpIri(group)) continue;
    book.includesGroup.add(group);
    const g = new ContactGroup(group, store, DataFactory).mark();
    g.name = name || undefined;
  }
  return store;
}

/** Serialise a groups index to Turtle (via `n3.Writer`). */
export function serializeGroupsIndex(
  bookSubjectIri: string,
  entries: { group: string; name: string }[],
): Promise<string> {
  return storeToTurtle(buildGroupsIndex(bookSubjectIri, entries));
}
