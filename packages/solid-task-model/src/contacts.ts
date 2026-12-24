// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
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
import type { BlankNode, DatasetCore, NamedNode, Quad, Term } from "@rdfjs/types";
import {
  BlankNodeFrom,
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
import { docOf, httpIriOrUndefined, isHttpIri } from "./iri.js";
import { storeToTurtle } from "./task.js";
import {
  acl,
  dc,
  dct,
  rdf,
  VCARD_ADDRESS_BOOK,
  VCARD_BDAY,
  VCARD_CELL,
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
  VCARD_STREET_ADDRESS,
  VCARD_URL,
  VCARD_VALUE,
  VCARD_WEB_ID,
  VCARD_WORK,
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

/** Read a blank-node object's value as its raw label (the supported lambda mapping). */
const blankNodeLabel = (term: TermWrapper): string => term.value;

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
  /** `vcard:inAddressBook` — the owning address book (`<book>#this`). */
  inAddressBook?: string;
  /** `vcard:hasEmail` — the contact's emails, as canonical `mailto:` IRIs. */
  emails?: string[];
  /** `vcard:hasTelephone` — the contact's phones, as canonical `tel:` IRIs. */
  phones?: string[];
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

/**
 * Mints a fresh structured value node (`[ a <kind>; vcard:value <iri> ]`) under
 * `predicate` on `parent`, WITHOUT hand-building a quad: the parent→node link is
 * created through the `BlankNodeFrom` mapper (`SetFrom` add), then the child node's
 * `rdf:type` and `vcard:value` are set via the mappers on a child wrapper — the same
 * mint-then-populate-child pattern as `Tracker.setGroupMembers`.
 */
function addStructuredValue(
  parent: TermWrapper,
  predicate: string,
  kind: string,
  iriValue: string,
): void {
  const bnode = parent.factory.blankNode();
  // Link parent → blank node via the vetted BlankNodeFrom mapper (no hand-built quad).
  SetFrom.subjectPredicate(parent, predicate, blankNodeLabel, BlankNodeFrom.string).add(
    bnode.value,
  );
  // Populate the child node through its own wrapper.
  const child = new TermWrapper(bnode, parent.dataset, parent.factory);
  SetFrom.subjectPredicate(child, rdf("type"), NamedNodeAs.string, NamedNodeFrom.string).add(kind);
  OptionalAs.object(child, VCARD_VALUE, iriValue, NamedNodeFrom.string);
}

/**
 * Read every value carried by `predicate` (e.g. `vcard:hasEmail`), accepting BOTH
 * forms: a direct IRI object (legacy `vcard:hasEmail <mailto:..>`) is returned as-is;
 * a blank-node / structured node is followed to its `vcard:value` IRI. Non-IRI /
 * value-less nodes are skipped. The result preserves canonical `mailto:`/`tel:` IRIs.
 */
function readStructuredValues(parent: TermWrapper, predicate: string): string[] {
  const values = new Set<string>();
  const p = parent.factory.namedNode(predicate);
  const value = parent.factory.namedNode(VCARD_VALUE);
  for (const { object } of parent.dataset.match(parent as unknown as Term, p)) {
    if (object.termType === "NamedNode") values.add(object.value);
    if (object.termType === "BlankNode") {
      for (const child of parent.dataset.match(object, value))
        if (child.object.termType === "NamedNode") values.add(child.object.value);
    }
  }
  return [...values];
}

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
    return OptionalFrom.subjectPredicate(this, dct("created"), LiteralAs.date);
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
   * not a birthday. Writes an `xsd:date` literal; a value that is not a real date throws.
   */
  get birthday(): string | undefined {
    return birthdayOrUndefined(OptionalFrom.subjectPredicate(this, VCARD_BDAY, LiteralAs.string));
  }
  set birthday(value: string | undefined) {
    if (value !== undefined && birthdayOrUndefined(value) !== value)
      throw new TypeError("A birthday is a calendar date (YYYY-MM-DD).");
    OptionalAs.object(
      this,
      VCARD_BDAY,
      value === undefined ? undefined : ([xsd("date"), value] as [string, string]),
      LiteralFrom.datatypeTuple,
    );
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
   * The contact's emails as canonical `mailto:` IRIs. Reads BOTH a direct
   * `vcard:hasEmail <mailto:..>` and the structured `vcard:hasEmail [ vcard:value
   * <mailto:..> ]` form (the crux behaviour). Only well-formed `mailto:` IRIs are
   * returned: pod data is untrusted, so a `javascript:`/`http:`/literal value from a
   * malicious or malformed contact is DROPPED rather than handed to UI as an email
   * (the public contract is canonical `mailto:` values).
   */
  get emails(): string[] {
    return readStructuredValues(this, VCARD_HAS_EMAIL).filter(isMailto);
  }

  /**
   * Replace the contact's emails. Clears any prior `vcard:hasEmail` (structured nodes
   * and direct IRIs), then writes each as the STRUCTURED `[ a vcard:Home; vcard:value
   * <mailto:..> ]` form SolidOS reads. Non-`mailto:` entries are dropped (untrusted
   * input). Accepts either a bare address or a full `mailto:` IRI.
   */
  setEmails(emails: string[]): void {
    this.clearStructured(VCARD_HAS_EMAIL);
    for (const raw of emails) {
      const iri = raw.startsWith("mailto:") ? raw : `mailto:${raw}`;
      // `mailto:` is an OPAQUE scheme, so `new URL().href` does NOT percent-encode a
      // breakout `>`/space/`<` in the address — escape the Turtle IRIREF-forbidden
      // chars with the shared escaper before they reach n3.Writer.
      if (isMailto(iri)) addStructuredValue(this, VCARD_HAS_EMAIL, VCARD_HOME, escapeIri(iri));
    }
  }

  /**
   * Make these the contact's emails, as `setEmails` does, but leave alone the nodes of the
   * addresses that stay, so that a type, a preference or another app's data on them survives.
   */
  updateEmails(emails: readonly string[]): void {
    const wanted = emails
      .map((raw) => (raw.startsWith("mailto:") ? raw : `mailto:${raw}`))
      .filter(isMailto)
      .map(escapeIri);
    this.updateStructured(VCARD_HAS_EMAIL, VCARD_HOME, wanted, (iri) => iri.toLowerCase());
  }

  /**
   * The contact's phones as canonical `tel:` IRIs. Reads BOTH a direct
   * `vcard:hasTelephone <tel:..>` and the structured `vcard:hasTelephone [ vcard:value
   * <tel:..> ]` form. Only well-formed `tel:` IRIs are returned: an untrusted/malformed
   * value (e.g. `javascript:`) is DROPPED rather than handed to UI as a phone link.
   */
  get phones(): string[] {
    return readStructuredValues(this, VCARD_HAS_TELEPHONE).filter(isTel);
  }

  /**
   * Replace the contact's phones. Clears any prior `vcard:hasTelephone`, then writes
   * each as the STRUCTURED `[ a vcard:Cell; vcard:value <tel:..> ]` form. Non-`tel:`
   * entries are dropped. Accepts either a bare number or a full `tel:` IRI.
   */
  setPhones(phones: string[]): void {
    this.clearStructured(VCARD_HAS_TELEPHONE);
    for (const raw of phones) {
      const iri = raw.startsWith("tel:") ? raw : `tel:${raw}`;
      // `tel:` is an OPAQUE scheme (same rationale as `mailto:` above): percent-encode
      // the Turtle IRIREF-forbidden chars so an untrusted number can't break out.
      if (isTel(iri)) addStructuredValue(this, VCARD_HAS_TELEPHONE, VCARD_CELL, escapeIri(iri));
    }
  }

  /**
   * Make these the contact's phones, as `setPhones` does, but leave alone the nodes of the
   * numbers that stay, however they are punctuated.
   */
  updatePhones(phones: readonly string[]): void {
    const wanted = phones
      .map((raw) => (raw.startsWith("tel:") ? raw : `tel:${raw}`))
      .filter(isTel)
      .map(escapeIri);
    this.updateStructured(VCARD_HAS_TELEPHONE, VCARD_CELL, wanted, (iri) =>
      iri.replace(/[(). -]|%20/g, ""),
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
    if (node.equals(this as unknown as Term) || this.dataset.match(null, null, node).size) return;
    for (const inner of [...this.dataset.match(node)]) this.dataset.delete(inner);
  }

  /** Add one address as a new blank node with its kind and trimmed, non-empty field literals. */
  addAddress(address: ContactAddress): void {
    if (!ADDRESS_FIELDS.some(([field]) => address[field]?.trim())) return;
    const bnode = this.factory.blankNode();
    SetFrom.subjectPredicate(this, VCARD_HAS_ADDRESS, blankNodeLabel, BlankNodeFrom.string).add(
      bnode.value,
    );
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
   */
  get webId(): string | undefined {
    let explicit = false;
    for (const edge of this.dataset.match(
      this as unknown as Term,
      this.factory.namedNode(VCARD_URL),
    )) {
      if (edge.object.termType !== "BlankNode") continue;
      if (
        this.dataset.match(
          edge.object,
          this.factory.namedNode(rdf("type")),
          this.factory.namedNode(VCARD_WEB_ID),
        ).size === 0
      ) {
        continue;
      }
      explicit = true;
      const child = new TermWrapper(edge.object, this.dataset, this.factory);
      const value = OptionalFrom.subjectPredicate(child, VCARD_VALUE, NamedNodeAs.string);
      if (isRdfHttpIri(value) && isHttpIri(value)) return value;
    }
    return explicit ? undefined : readStructuredValues(this, VCARD_URL).find(isHttpIri);
  }

  /**
   * Replace the contact's WebID. Clears any prior `vcard:url`, then writes the
   * structured `[ a vcard:WebId; vcard:value <webid> ]` form. A non-http(s) value is
   * dropped (untrusted input).
   */
  setWebId(webId: string | undefined): void {
    this.clearStructured(VCARD_URL);
    if (isHttpIri(webId)) addStructuredValue(this, VCARD_URL, VCARD_WEB_ID, webId);
  }

  /**
   * Remove every `predicate` edge AND any blank-node value node it pointed at, so a
   * replace leaves no orphan structured node behind. Direct-IRI objects are removed by
   * the edge deletion alone; blank nodes shared with other contacts keep their data.
   */
  private clearStructured(predicate: string): void {
    const p = this.factory.namedNode(predicate);
    this.dropStructured([...this.dataset.match(this as unknown as Term, p)]);
  }

  private dropStructured(edges: readonly Quad[]): void {
    for (const q of edges) {
      this.dataset.delete(q);
      if (q.object.termType === "BlankNode" && !this.dataset.match(null, null, q.object).size) {
        for (const inner of [...this.dataset.match(q.object)]) this.dataset.delete(inner);
      }
    }
  }

  /** Drop the values not wanted, keep the nodes of those that are, and add the rest. */
  private updateStructured(
    predicate: string,
    kind: string,
    wanted: readonly string[],
    key: (iri: string) => string,
  ): void {
    const pending = new Map(wanted.map((iri) => [key(iri), iri]));
    const keep = new Set(pending.keys());
    const p = this.factory.namedNode(predicate);
    const value = this.factory.namedNode(VCARD_VALUE);
    const gone = [...this.dataset.match(this as unknown as Term, p)].filter(({ object }) => {
      const held = object.termType === "NamedNode" ? [object.value] : [];
      if (object.termType === "BlankNode")
        for (const child of this.dataset.match(object, value))
          if (child.object.termType === "NamedNode") held.push(child.object.value);
      for (const iri of held) pending.delete(key(iri));
      return !held.some((iri) => keep.has(key(iri)));
    });
    this.dropStructured(gone);
    for (const iri of pending.values()) addStructuredValue(this, predicate, kind, iri);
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

  /** `vcard:inAddressBook` — the owning address book IRI. */
  get inAddressBook(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_IN_ADDRESS_BOOK, NamedNodeAs.string);
  }
  set inAddressBook(value: string | undefined) {
    OptionalAs.object(this, VCARD_IN_ADDRESS_BOOK, value, NamedNodeFrom.string);
  }

  /** `vcard:hasMember` — the member contact IRIs (live set). */
  get members(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      VCARD_HAS_MEMBER,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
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
 * (`${personDocUrl}#this`) is not a `vcard:Individual`.
 */
export function parsePerson(personDocUrl: string, dataset: DatasetCore): ContactData | undefined {
  const person = new Contact(personSubject(personDocUrl), dataset, DataFactory);
  if (!person.isIndividual) return undefined;
  const emails = person.emails;
  const phones = person.phones;
  const data: ContactData = { name: person.name ?? "" };
  if (person.inAddressBook !== undefined) data.inAddressBook = person.inAddressBook;
  if (emails.length > 0) data.emails = emails;
  if (phones.length > 0) data.phones = phones;
  if (person.webId !== undefined) data.webId = person.webId;
  if (person.note !== undefined) data.note = person.note;
  if (person.organization !== undefined) data.organization = person.organization;
  const addresses = person.addresses;
  if (addresses.length > 0) data.addresses = addresses;
  if (person.created !== undefined) data.created = person.created;
  if (person.birthday !== undefined) data.birthday = person.birthday;
  if (person.photo !== undefined) data.photo = person.photo;
  return data;
}

/**
 * Build a fresh n3 `Store` holding one contact rooted at `${personDocUrl}#this`.
 *
 * Writes the SolidOS-readable shape: `vcard:Individual`, `vcard:fn`, a
 * `vcard:hasUID "urn:uuid:<v4>"` (minted via the Web Crypto `crypto.randomUUID()`
 * global — client-safe), `vcard:inAddressBook`, the STRUCTURED `vcard:hasEmail [ a
 * vcard:Home; vcard:value <mailto:..> ]` / `vcard:hasTelephone [ a vcard:Cell;
 * vcard:value <tel:..> ]` / `vcard:url [ a vcard:WebId; vcard:value <webid> ]` nodes,
 * `vcard:note`, `vcard:organization-name`, and `dct:created` (defaulting to now).
 * Malformed emails/phones and a non-http(s) WebID / inAddressBook are dropped
 * (untrusted input).
 */
export function buildPerson(personDocUrl: string, data: ContactData): Store {
  const store = new Store();
  const person = new Contact(personSubject(personDocUrl), store, DataFactory).mark();
  person.name = data.name || undefined;
  person.uid = `urn:uuid:${crypto.randomUUID()}`;
  person.inAddressBook = httpIriOrUndefined(data.inAddressBook);
  person.setEmails(data.emails ?? []);
  person.setPhones(data.phones ?? []);
  person.setWebId(data.webId);
  person.note = data.note || undefined;
  person.organization = data.organization || undefined;
  person.setAddresses(data.addresses ?? []);
  person.created = data.created ?? new Date();
  person.birthday = birthdayOrUndefined(data.birthday);
  person.photo = httpIriOrUndefined(data.photo);
  return store;
}

/** Serialise a contact to Turtle (via `n3.Writer`). */
export async function serializePerson(personDocUrl: string, data: ContactData): Promise<string> {
  return storeToTurtle(buildPerson(personDocUrl, data));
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
 * (`${groupDocUrl}#this`) is not a `vcard:Group`.
 */
export function parseGroup(
  groupDocUrl: string,
  dataset: DatasetCore,
): ContactGroupData | undefined {
  const group = new ContactGroup(groupSubject(groupDocUrl), dataset, DataFactory);
  if (!group.isGroup) return undefined;
  const members = [...group.members];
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
