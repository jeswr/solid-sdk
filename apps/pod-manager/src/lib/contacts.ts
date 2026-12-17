/**
 * Contacts — an address book, one `vcard:Individual` per resource under
 * `contacts/`.
 *
 * Class: `vcard:Individual` — already in this app's Identity/Contacts category
 * class lists (`src/lib/categories.ts`), so contacts surface under "Contacts"
 * in "My data".
 *
 * Fields: `vcard:fn` (formatted name), `vcard:hasEmail`, `vcard:hasTelephone`,
 * `vcard:organization-name`, `vcard:note`.
 *
 * **Email / telephone modelling choice.** The vCard ontology models
 * `hasEmail`/`hasTelephone` as object properties pointing at `vcard:Email` /
 * `vcard:Voice` resources carrying `vcard:value`. A spec-faithful, widely
 * interoperable shortcut that this app adopts is the `mailto:` / `tel:` URI
 * form: `vcard:hasEmail <mailto:a@b.com>` — a single triple, used by Inrupt's
 * contacts app and the Solid contacts shape. We store one email and one phone
 * (the common case for a personal address book); the URI scheme is stripped for
 * display. This keeps the document a flat, human-readable single subject while
 * staying re-readable by other vCard-aware Solid apps.
 */
import {
  Contact as SharedContact,
  personSubject,
  VCARD,
  VCARD_HAS_EMAIL,
  VCARD_HAS_TELEPHONE,
  VCARD_INDIVIDUAL,
  VCARD_NOTE,
  VCARD_ORGANIZATION_NAME,
  VCARD_URL,
} from "@jeswr/solid-task-model";
import type { DatasetCore } from "@rdfjs/types";
import {
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  TermAs,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { createStore, type ProductivityStore, type StoreConfig } from "./productivity-store.js";

/** The RDF class a contact is stamped + registered with. */
export const CONTACT_CLASS = VCARD_INDIVIDUAL;

/** Container slug under the pod root. */
export const CONTACTS_SLUG = "contacts/";

const PREFIXES = { vcard: VCARD } as const;

/** A contact as the UI works with it (plain, serialisable). */
export interface Contact {
  /** Full name — `vcard:fn`. */
  fn: string;
  organization?: string;
  /** Email address (bare, no `mailto:`) — `vcard:hasEmail`. */
  email?: string;
  /** Phone number (bare, no `tel:`) — `vcard:hasTelephone`. */
  phone?: string;
  /** Free-text note — `vcard:note`. */
  note?: string;
  /**
   * The contact's WebID, if known — `vcard:url` (the Solid contacts
   * convention). Lets a contact be selected in the people-picker and feed
   * sharing/group membership. Bare IRI, no scheme stripping.
   */
  webId?: string;
}

/** Typed `@rdfjs/wrapper` view of a single contact's subject. */
export class ContactDoc extends SharedContact {
  get fn(): string | undefined {
    return this.name;
  }
  set fn(v: string | undefined) {
    this.name = v;
  }
  /** LiteralAs.string would otherwise display a blank node ID or an IRI. */
  private isLiteral(predicate: string): boolean {
    return OptionalFrom.subjectPredicate(this, predicate, TermAs.instance(TermWrapper))?.termType === "Literal";
  }
  get organizationName(): string | undefined {
    return this.isLiteral(VCARD_ORGANIZATION_NAME) ? this.organization?.trim() || undefined : undefined;
  }
  get noteText(): string | undefined {
    return this.isLiteral(VCARD_NOTE) ? this.note : undefined;
  }
  /** `vcard:hasEmail` as a `mailto:` IRI (raw, scheme included). */
  get emailUri(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_HAS_EMAIL, NamedNodeAs.string);
  }
  set emailUri(v: string | undefined) {
    OptionalAs.object(this, VCARD_HAS_EMAIL, v, NamedNodeFrom.string);
  }
  /** `vcard:hasTelephone` as a `tel:` IRI (raw, scheme included). */
  get phoneUri(): string | undefined {
    return OptionalFrom.subjectPredicate(this, VCARD_HAS_TELEPHONE, NamedNodeAs.string);
  }
  set phoneUri(v: string | undefined) {
    OptionalAs.object(this, VCARD_HAS_TELEPHONE, v, NamedNodeFrom.string);
  }
  override get webId(): string | undefined {
    return super.webId;
  }
  override set webId(v: string | undefined) {
    OptionalAs.object(this, VCARD_URL, v, NamedNodeFrom.string);
  }
}

/** Keep PM's original #it subject when present. DAV cards use #this. */
function contactSubject(url: string, dataset: DatasetCore): ContactDoc {
  const local = new ContactDoc(`${url}#it`, dataset, DataFactory);
  return local.isIndividual ? local : new ContactDoc(personSubject(url), dataset, DataFactory);
}

/** Strip a `mailto:`/`tel:` scheme for display; `undefined` passes through. */
export function stripScheme(uri: string | undefined): string | undefined {
  if (!uri) return undefined;
  const m = /^(?:mailto|tel):(.*)$/i.exec(uri);
  if (!m) return uri;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    // Malformed percent-encoding (e.g. an imported value like `bad%ZZ@y.z`) must
    // not throw — that would make the whole contact fail to parse and vanish
    // from the list. Fall back to the raw scheme-stripped value.
    return m[1];
  }
}

/** Wrap a bare email in a `mailto:` IRI; `undefined`/empty passes through. */
export function toMailto(email: string | undefined): string | undefined {
  const v = email?.trim();
  return v ? `mailto:${v}` : undefined;
}

/**
 * Wrap a bare phone in a `tel:` IRI. Spaces are removed (RFC 3966 disallows
 * them in the URI), but the leading `+` and digits are preserved.
 */
export function toTel(phone: string | undefined): string | undefined {
  const v = phone?.trim();
  if (!v) return undefined;
  return `tel:${v.replace(/[^\d+]/g, "")}`;
}

/** Parse a contact document into a {@link Contact}, or `undefined` if not one. */
export function parseContact(
  itemUrl: string,
  dataset: DatasetCore,
): Contact | undefined {
  const doc = contactSubject(itemUrl, dataset);
  if (!doc.types.has(CONTACT_CLASS)) return undefined;
  return {
    fn: doc.fn ?? "",
    organization: doc.organizationName,
    email: stripScheme(doc.emails[0]),
    phone: stripScheme(doc.phones[0]),
    note: doc.noteText,
    webId: doc.webId,
  };
}

/** Serialise a {@link Contact} into a fresh dataset rooted at `${itemUrl}#it`. */
export function buildContact(itemUrl: string, contact: Contact): Store {
  const store = new Store();
  const doc = new ContactDoc(`${itemUrl}#it`, store, DataFactory).mark();
  doc.fn = contact.fn || undefined;
  doc.organization = contact.organization?.trim() || undefined;
  doc.emailUri = toMailto(contact.email);
  doc.phoneUri = toTel(contact.phone);
  doc.note = contact.note || undefined;
  doc.webId = contact.webId?.trim() || undefined;
  return store;
}

/** The store config — wires the typed parse/build into the shared CRUD. */
export const CONTACTS_CONFIG: StoreConfig<Contact> = {
  containerSlug: CONTACTS_SLUG,
  forClass: CONTACT_CLASS,
  prefixes: PREFIXES,
  parse: parseContact,
  build: buildContact,
  edit(url, data, dataset, current) {
    const doc = contactSubject(url, dataset);
    if (data.fn !== current.fn) doc.fn = data.fn || undefined;
    if (data.note !== current.note) doc.note = data.note || undefined;
    // An older caller omitting the key leaves the organization untouched.
    if ("organization" in data && data.organization !== current.organization) {
      doc.organization = data.organization?.trim() || undefined;
    }
    // Leave structured values intact on unrelated edits. The form owns
    // only the primary address and number, even on a multi-value DAV card.
    const structured = doc.id === personSubject(url);
    if (data.email !== current.email) {
      const email = toMailto(data.email);
      if (structured || doc.emails.length > 1) doc.setEmails([...(email ? [email] : []), ...doc.emails.slice(1)]);
      else doc.emailUri = email;
    }
    if (data.phone !== current.phone) {
      const phone = toTel(data.phone);
      if (structured || doc.phones.length > 1) doc.setPhones([...(phone ? [phone] : []), ...doc.phones.slice(1)]);
      else doc.phoneUri = phone;
    }
    if (data.webId !== current.webId) {
      const webId = data.webId?.trim() || undefined;
      if (structured) doc.setWebId(webId);
      else doc.webId = webId;
    }
  },
};

/** Build a Contacts store bound to the active pod + WebID. */
export function contactsStore(opts: {
  podRoot: string;
  webId: string;
  /** Final document URL from the session profile load. */
  profileDocumentUrl?: string;
  fetchImpl?: typeof fetch;
}): ProductivityStore<Contact> {
  return createStore(CONTACTS_CONFIG, opts);
}
