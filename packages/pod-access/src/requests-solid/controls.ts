// AUTHORED-BY Claude Opus 5.6
// What a request may never let somebody edit: the documents that say who the owner is and who may
// open their things. Some are known by their place, some because the owner's profile links to them,
// and the rest by what they hold.

import { parseRdf, SUPPORTED_RDF_MEDIA_TYPES } from "@jeswr/fetch-rdf";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import { RequestControlDocumentError } from "./errors.js";
import {
  MAX_LISTING_BYTES,
  publicTransport,
  read,
  readProfile,
  scoped,
  transport,
} from "./http.js";
import { childrenOf } from "./inbox.js";
import { values } from "./rdf.js";
import { ACL, LDP, PIM, RDF, SOLID } from "./vocab.js";

const PREFERENCES = "http://www.w3.org/ns/pim/space#preferencesFile";
const SEE_ALSO = "http://www.w3.org/2000/01/rdf-schema#seeAlso";
const ACP = "http://www.w3.org/ns/solid/acp#";
const TERMS = "http://www.w3.org/ns/solid/terms#";
const VCARD = "http://www.w3.org/2006/vcard/ns#";
const GROUPS: readonly string[] = [`${VCARD}Group`, "http://xmlns.com/foaf/0.1/Group"];
const ASSIGNEES = "http://www.w3.org/2005/01/wf/flow#assigneeGroup";

/** Most documents of a folder that are looked at before editing it is approved. */
export const MAX_CHECKED_DOCUMENTS = 500;
const LOOKUPS = 8;

const CONTROL_TYPES: readonly string[] = [
  ACL.Authorization,
  `${ACP}AccessControlResource`,
  `${ACP}AccessControl`,
  `${ACP}Policy`,
  `${ACP}Matcher`,
  `${TERMS}TypeIndex`,
  SOLID.TypeRegistration,
];
/** Statements that only a profile or a preferences file makes. */
const CONTROL_LINKS: readonly string[] = [
  `${TERMS}oidcIssuer`,
  SOLID.publicTypeIndex,
  SOLID.privateTypeIndex,
  PREFERENCES,
  PIM.storage,
  LDP.inbox,
];

/**
 * Whether a document decides who somebody is or who may open what: access rules, Type Indexes,
 * profiles, and groups of people, which a server may give access to (`acl:agentGroup`). The people
 * a task can be given to (`wf:assigneeGroup`) are a group in their project's own document, so a
 * project isn't one of these for having them.
 */
export function isControlDocument(dataset: DatasetCore): boolean {
  const iri = DataFactory.namedNode;
  if (CONTROL_TYPES.some((type) => dataset.match(null, iri(RDF.type), iri(type)).size > 0))
    return true;
  if (CONTROL_LINKS.some((link) => dataset.match(null, iri(link)).size > 0)) return true;
  const typesOf = (subject: Parameters<DatasetCore["match"]>[0]) =>
    [...dataset.match(subject, iri(RDF.type))].map(({ object }) => object.value);
  const groups = [
    ...GROUPS.flatMap((type) => [...dataset.match(null, iri(RDF.type), iri(type))]),
    // A server reads the members of anything named as a group, whatever type it is given. One with
    // a type of its own, such as a chat room, is that thing.
    ...[...dataset.match(null, iri(`${VCARD}hasMember`))].filter(
      ({ subject }) => typesOf(subject).length === 0,
    ),
  ];
  return groups.some(({ subject }) => dataset.match(null, iri(ASSIGNEES), subject).size === 0);
}

export interface ControlOptions {
  fetch: typeof fetch;
  webId: string;
  storage: string;
  publicFetch?: typeof fetch;
  signal?: AbortSignal;
}

/**
 * The documents and folders the owner's profile and preferences link to: their inbox, Type Indexes,
 * preferences and further profile documents. Rejects when the profile can't be read, so nothing is
 * approved on a guess.
 */
export async function linkedControls(options: ControlOptions): Promise<string[]> {
  const fetchFn = transport(options.fetch, options.signal);
  const publicFetch = options.publicFetch && publicTransport(options.publicFetch, options.signal);
  const profile = await readProfile(options.webId, options.storage, fetchFn, publicFetch);
  if (!profile) return [];
  const linked = (dataset: DatasetCore, predicates: readonly string[]) =>
    predicates
      .flatMap((predicate) => values(dataset, options.webId, predicate))
      .filter((url) => {
        try {
          return Boolean(decodeURIComponent(new URL(scoped(options.storage, url)).pathname));
        } catch {
          return false;
        }
      });
  const indexes = [SOLID.publicTypeIndex, SOLID.privateTypeIndex];
  const found = linked(profile.dataset, [LDP.inbox, PREFERENCES, SEE_ALSO, ...indexes]);
  for (const url of linked(profile.dataset, [PREFERENCES])) {
    const preferences = await read(url, fetchFn);
    if (preferences) found.push(...linked(preferences.dataset, indexes));
  }
  return found;
}

/** Refuses a document that `isControlDocument`, or one that says it is RDF and can't be read as it. */
async function assertPlain(url: string, fetchFn: typeof fetch): Promise<void> {
  const head = await fetchFn(url, { method: "HEAD" });
  // Whatever is missing is reported as missing by the checks on the grant itself.
  if (head.status === 404 || head.status === 410) return;
  if (!head.ok) throw new Error(`Checking what would be shared failed (${head.status})`);
  const type = head.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!(SUPPORTED_RDF_MEDIA_TYPES as readonly string[]).includes(type)) return;
  const response = await fetchFn(url, { headers: { accept: type } });
  if (!response.ok) throw new Error(`Checking what would be shared failed (${response.status})`);
  let dataset: DatasetCore;
  try {
    dataset = await parseRdf(await response.text(), response.headers.get("content-type"), {
      baseIRI: url,
    });
  } catch {
    // No server reads rules or members from a document that doesn't parse, but this can't tell
    // why it didn't.
    throw new RequestControlDocumentError(url);
  }
  if (isControlDocument(dataset)) throw new RequestControlDocumentError(url);
}

/**
 * Before somebody may edit `target`: neither it nor, for a folder, anything in it is a document that
 * controls access or identity. A folder with more documents than can be looked at is refused.
 */
export async function assertEditable(target: string, options: ControlOptions): Promise<void> {
  const fetchFn = transport(options.fetch, options.signal, MAX_LISTING_BYTES);
  if (!target.endsWith("/")) return assertPlain(target, fetchFn);
  const documents: string[] = [];
  const folders = [target];
  for (const folder of folders) {
    const listing = await read(folder, fetchFn);
    if (!listing) continue;
    for (const child of childrenOf(listing.dataset, folder)) {
      const url = scoped(folder, child);
      // A rules or description document belongs to its own resource, whose access it follows.
      if (/\.(?:acl|acr|meta)$/i.test(url)) continue;
      if (url === folder || folders.includes(url)) continue;
      (url.endsWith("/") ? folders : documents).push(url);
      if (folders.length + documents.length > MAX_CHECKED_DOCUMENTS)
        throw new RangeError("Too many files to share");
    }
  }
  let next = 0;
  await Promise.all(
    Array.from({ length: LOOKUPS }, async () => {
      while (next < documents.length) await assertPlain(documents[next++] as string, fetchFn);
    }),
  );
}
