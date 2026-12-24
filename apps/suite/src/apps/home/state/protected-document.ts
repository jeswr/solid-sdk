// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { NS } from "@jeswr/suite-vocab";
import { TermAs } from "@rdfjs/wrapper";
import { classifySubject } from "../lib/model/classify";
import {
  type DomainItem,
  documentRecords,
  isWorkbookIndex,
  resourceUrl,
} from "../lib/model/discovery";
import { inStorage, readResource, subjectOf } from "../lib/model/rdf";
import type { HomeSession } from "./use-domain-items";

const SPACE = "http://www.w3.org/ns/pim/space#";
/** Account infrastructure: removing one of these documents breaks sign-in or discovery. */
const INFRASTRUCTURE_TYPES = new Set([
  `${NS.SOLID}TypeIndex`,
  `${NS.SOLID}TypeRegistration`,
  `${NS.SOLID}StorageDescription`,
  `${SPACE}Storage`,
  `${SPACE}ConfigurationFile`,
  `${NS.VCARD}AddressBook`,
]);
/** Statements that only a profile, preferences file or storage description carries. */
const INFRASTRUCTURE_PREDICATES = new Set([
  `${NS.SOLID}oidcIssuer`,
  `${NS.SOLID}privateTypeIndex`,
  `${NS.SOLID}publicTypeIndex`,
  `${SPACE}preferencesFile`,
  `${SPACE}storage`,
]);
/** The links a WebID profile uses to reach its settings. */
const PROFILE_LINKS = [
  `${NS.SOLID}publicTypeIndex`,
  `${NS.SOLID}privateTypeIndex`,
  `${SPACE}preferencesFile`,
];
const WELL_KNOWN = [
  "settings/prefs.ttl",
  "settings/privateTypeIndex.ttl",
  "settings/publicTypeIndex.ttl",
  ".well-known/solid",
  // Contacts finds everyone in the address book through these three.
  "contacts/book.ttl",
  "contacts/people.ttl",
  "contacts/groups.ttl",
];

/**
 * Whole-document deletion is never offered for a document that holds another card's record, or
 * another imported record (one stamped with `prov:wasGeneratedBy` or `prov:wasAttributedTo`) whether or not
 * Home has a card for its type, or for account infrastructure. Not covered: an unstamped sibling
 * of a type Home doesn't recognise, and records whose IRI lies outside the document. The WebID
 * profile backs both the Identity and Contact details cards: their fields are
 * removed through the edit form, never by deleting the profile document.
 */
export function protectedDocument(item: DomainItem, storage: string, webId?: string): boolean {
  const url = resourceUrl(item.url);
  if (webId !== undefined && url === resourceUrl(webId)) return true;
  // Contact details are always an aggregate of the profile's own linked nodes.
  if (item.dataType?.id === "contact-details") return true;
  // A workbook is a whole folder: without this one document Sheets could no longer open the rest.
  if (isWorkbookIndex(item)) return true;
  if (WELL_KNOWN.some((path) => url === resourceUrl(new URL(path, storage).href))) return true;
  // Any other card discovery shows for this document (blank-node records included).
  if (
    item.dataType?.id !== "files" &&
    documentRecords(item.dataset, url, webId, 1).some(
      ({ node }) => !TermAs.term(node).equals(item.subject),
    )
  )
    return true;
  for (const quad of item.dataset) {
    if (INFRASTRUCTURE_PREDICATES.has(quad.predicate.value)) return true;
    if (quad.predicate.value === `${NS.RDF}type` && INFRASTRUCTURE_TYPES.has(quad.object.value))
      return true;
    // DELETE removes every subject. A sibling record must survive an action on this card.
    // File cards carry their container's dataset rather than the file's own contents.
    if (
      item.dataType?.id !== "files" &&
      quad.subject.termType === "NamedNode" &&
      resourceUrl(quad.subject.value) === url &&
      !quad.subject.equals(item.subject) &&
      // An imported record of a type Home shows no card for is still a record: it has no card
      // of its own to be deleted from, so this card's delete must not take it along.
      (quad.predicate.value === `${NS.PROV}wasGeneratedBy` ||
        quad.predicate.value === `${NS.PROV}wasAttributedTo` ||
        (quad.predicate.value === `${NS.RDF}type` &&
          classifySubject(subjectOf(item.dataset, quad.subject), webId).dataType))
    )
      return true;
  }
  return false;
}

/** HTTP Link header targets for a relation; RDF is never parsed this way. */
function linkTargets(headers: Headers, base: string, relations: readonly string[]): string[] {
  const targets: string[] = [];
  for (const part of (headers.get("link") ?? "").split(/,(?=\s*<)/)) {
    const target = /^\s*<([^>]+)>/.exec(part)?.[1];
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(part);
    const rels = (rel?.[1] ?? rel?.[2] ?? "").split(/\s+/);
    if (target && rels.some((value) => relations.includes(value)))
      targets.push(resourceUrl(new URL(target, base).href));
  }
  return targets;
}

/**
 * Infrastructure need not carry a type of its own: settings are found by the
 * profile's links, and the storage description by the storage root's Link header.
 * An external profile is read without credentials and without following redirects.
 * Any read other than "not found" fails closed by throwing.
 */
export async function linkedProtectedDocument(
  session: HomeSession,
  target: string,
): Promise<boolean> {
  target = resourceUrl(target);
  const profileUrl = resourceUrl(session.webId);
  if (target === profileUrl) return true;
  const profileFetch: typeof fetch = inStorage(profileUrl, session.storageUrl)
    ? session.fetch
    : (input, init) => globalThis.fetch(input, { ...init, credentials: "omit", redirect: "error" });
  try {
    const profile = await readResource(profileFetch, profileUrl);
    const owner = subjectOf(profile.dataset, session.webId);
    if (
      PROFILE_LINKS.flatMap((predicate) => owner.iris(predicate)).some(
        (url) => resourceUrl(url) === target,
      )
    )
      return true;
  } catch (error) {
    if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
  }
  const root = await session.fetch(session.storageUrl, { method: "HEAD", redirect: "error" });
  return linkTargets(root.headers, session.storageUrl, [
    `${NS.SOLID}storageDescription`,
    "describedby",
  ]).includes(target);
}
