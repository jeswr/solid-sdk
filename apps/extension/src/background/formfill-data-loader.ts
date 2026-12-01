// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
import { parseRdfSync, type Quad } from '@jeswr/fetch-rdf';
import { Writer } from 'n3';
import { type FormFillData, readFormFillData } from './core/formfill-data';
import {
  EMPTY_PKG_ADDRESS,
  PKG_LIMITS,
  type PkgAddress,
  PkgBudget,
  type PkgNanopub,
  pkgNanopubFiles,
  qualifyingPkgAddress,
  readPkgNanopub,
} from './core/formfill-pkg';
import { isValidClientIdUrl } from './core/origin-policy';
import { BUFFERED_RDF_LIMITS } from './core/rdf-limits';

const VCARD = 'http://www.w3.org/2006/vcard/ns#';
const LINKS = new Set([
  ...[
    'hasAddress',
    'hasEmail',
    'hasTelephone',
    'hasName',
    'hasOrganizationName',
    'hasAddressBook',
    'inAddressBook',
  ].map((p) => `${VCARD}${p}`),
  'http://schema.org/address',
  'https://schema.org/address',
  'http://www.w3.org/ns/solid/terms#publicAddressBook',
  'http://www.w3.org/ns/solid/terms#privateAddressBook',
]);

const PIM_STORAGE = 'http://www.w3.org/ns/pim/space#storage';
const TURTLE = 'text/turtle';
/** `NanopubStore.get()` reads TriG or its byte-preserving octet-stream fallback. */
const TRIG = 'application/trig, application/octet-stream;q=0.9';
const TRIG_TYPES = new Set(['application/trig', 'application/octet-stream']);

/**
 * `accept` defaults to Turtle. `status` and `contentType` are needed only for PKG reads:
 * without a status a failed read cannot be told from an absent PKG, so it fails closed.
 */
export type FormFillFetch = (
  url: string,
  authenticated: boolean,
  accept?: string,
) => Promise<{ ok: boolean; text: string; url: string; status?: number; contentType?: string }>;

/** The profile's own `pim:storage` roots on pod origins; anything else is never contacted. */
function pkgStorages(webId: string, quads: Quad[], podOrigins: ReadonlySet<string>): string[] {
  const storages = new Set<string>();
  for (const q of quads) {
    if (
      q.subject.value !== webId ||
      q.predicate.value !== PIM_STORAGE ||
      q.object.termType !== 'NamedNode'
    )
      continue;
    const url = new URL(q.object.value);
    if (
      isValidClientIdUrl(url.href) &&
      podOrigins.has(url.origin) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname.endsWith('/')
    )
      storages.add(url.href);
  }
  return [...storages].sort().slice(0, PKG_LIMITS.storages);
}

/**
 * Read the personal knowledge graph under `<storage>private/pkg/` (design D5).
 *
 * - `undefined`: no storage has a PKG (the container answers 403, 404 or 410, or the
 *   profile names no storage on a pod origin). Address then comes from vCard as before.
 * - Otherwise a PKG exists and is the ONLY source of address: the one qualifying fact
 *   (`qualifyingPkgAddress`), or an empty address when none qualifies. There is no vCard
 *   fallback in that case, because the profile may still carry the address a PKG fact
 *   was retracted or superseded to replace.
 * - Fail closed: if the PKG's existence or any of its resources cannot be established
 *   (another status, a network error, a redirect, an unexpected media type, malformed
 *   RDF, a broken envelope, or the document, byte, quad or time budget of `PKG_LIMITS`),
 *   the address is empty too. An unread resource may retract a fact that looks current.
 *
 * Every request is an authenticated GET to a URL built here from a storage root on a pod
 * origin: the two containers and their immediate `<uuid>.trig` members. Contact fields
 * are never affected.
 */
async function loadPkgAddress(
  webId: string,
  storages: readonly string[],
  fetchDocument: FormFillFetch,
  now: () => number,
): Promise<PkgAddress | undefined> {
  if (!storages.length) return undefined;
  const budget = new PkgBudget();
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new Error('PKG time budget exceeded'));
    }, PKG_LIMITS.milliseconds);
  });
  const get = async (url: string, accept: string) => {
    // A late completion starts no further request and its result is discarded.
    if (expired) throw new Error('PKG time budget exceeded');
    const result = await fetchDocument(url, true, accept);
    // A redirected read is not the resource this reader chose.
    if (result.ok && result.url.split('#')[0] !== url) throw new Error('PKG read redirected');
    return result;
  };
  const read = async (): Promise<PkgAddress | undefined> => {
    const nanopubs: PkgNanopub[] = [];
    let present = false;
    for (const storage of storages) {
      const root = new URL('private/pkg/', storage).href;
      const probe = await get(root, TURTLE);
      if (!probe.ok && (probe.status === 403 || probe.status === 404 || probe.status === 410))
        continue;
      if (!probe.ok) throw new Error('PKG is unreadable');
      present = true;
      // `NanopubStore.container`. A PKG without it holds no facts.
      const container = new URL('mcp/', root).href;
      const listing = await get(container, TURTLE);
      if (!listing.ok && listing.status === 404) continue;
      if (!listing.ok) throw new Error('PKG is unreadable');
      const files = pkgNanopubFiles(container, listing.text, budget);
      if (nanopubs.length + files.length > PKG_LIMITS.documents)
        throw new Error('PKG document budget exceeded');
      for (let i = 0; i < files.length; i += PKG_LIMITS.concurrency) {
        const documents = await Promise.all(
          files.slice(i, i + PKG_LIMITS.concurrency).map(async (file) => {
            const document = await get(file.url, TRIG);
            const type = document.contentType?.split(';')[0].trim().toLowerCase() ?? '';
            if (!document.ok || !TRIG_TYPES.has(type)) throw new Error('PKG is unreadable');
            return { file, text: document.text };
          }),
        );
        // Parsed in listing order, so the shared budget is spent deterministically.
        for (const { file, text } of documents)
          nanopubs.push(readPkgNanopub(file, text, webId, now(), budget));
      }
    }
    return present ? (qualifyingPkgAddress(nanopubs) ?? EMPTY_PKG_ADDRESS) : undefined;
  };
  try {
    return await Promise.race([read(), deadline]);
  } catch {
    return EMPTY_PKG_ADDRESS;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Public profile is credential-free. Only explicit profile links on pod origins get private
 * reads. When the profile's storage has a personal knowledge graph, address comes only from
 * it (`loadPkgAddress`); contact fields always come from the profile and address book.
 */
export async function loadFormFillData(
  webId: string,
  podOrigins: ReadonlySet<string>,
  fetchDocument: FormFillFetch,
  now: () => number = Date.now,
): Promise<FormFillData> {
  if (!isValidClientIdUrl(webId)) throw new Error('Profile address is unavailable.');
  const publicDocument = await fetchDocument(webId, false);
  if (!publicDocument.ok) throw new Error('Could not load your profile.');
  const quads: Quad[] = [];
  parseRdfSync(publicDocument.text, {
    ...BUFFERED_RDF_LIMITS,
    baseIRI: publicDocument.url.split('#')[0],
    format: 'text/turtle',
    onQuad: (quad) => quads.push(quad),
  });
  const storages = pkgStorages(webId, quads, podOrigins);
  const links = new Set<string>();
  for (const q of quads) {
    if (
      q.subject.value !== webId ||
      !LINKS.has(q.predicate.value) ||
      q.object.termType !== 'NamedNode'
    )
      continue;
    const url = new URL(q.object.value);
    url.hash = '';
    const profileUrl = new URL(webId);
    profileUrl.hash = '';
    if (url.href !== profileUrl.href && isValidClientIdUrl(url.href) && podOrigins.has(url.origin))
      links.add(url.href);
  }
  // Bounded, one-hop discovery. No crawling other contacts or arbitrary profile-supplied hosts.
  for (const url of [...links].slice(0, 8)) {
    const document = await fetchDocument(url, true);
    if (document.ok)
      parseRdfSync(document.text, {
        ...BUFFERED_RDF_LIMITS,
        baseIRI: document.url.split('#')[0],
        format: 'text/turtle',
        onQuad: (quad) => quads.push(quad),
      });
  }
  const turtle = await new Promise<string>((resolve, reject) => {
    const writer = new Writer();
    writer.addQuads(quads);
    writer.end((error, result) => (error ? reject(error) : resolve(result)));
  });
  const data = readFormFillData(webId, turtle, publicDocument.url.split('#')[0]);
  const pkgAddress = await loadPkgAddress(webId, storages, fetchDocument, now);
  return pkgAddress ? { contact: data.contact, address: pkgAddress } : data;
}
