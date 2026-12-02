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
  type PkgAddressWithheld,
  PkgBudget,
  PkgBudgetError,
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

export interface FormFillFetchOptions {
  /** Defaults to Turtle. */
  readonly accept?: string;
  /** Aborts the request and its body read. */
  readonly signal?: AbortSignal;
  /** Stop reading, and answer `limited`, once the body exceeds this many bytes. */
  readonly maxBytes?: number;
}

/**
 * `status` and `contentType` are needed only for PKG reads: without a status a failed
 * read cannot be told from an absent PKG, so it fails closed.
 */
export type FormFillFetch = (
  url: string,
  authenticated: boolean,
  options?: FormFillFetchOptions,
) => Promise<{
  ok: boolean;
  text: string;
  url: string;
  status?: number;
  contentType?: string;
  /** The body was cut off at `maxBytes`; `text` is empty. */
  limited?: boolean;
}>;

/**
 * The profile's own `pim:storage` roots on pod origins; anything else is never contacted.
 * A value that is not a usable storage URL is ignored, so it can never break contact fill.
 */
function pkgStorages(webId: string, quads: Quad[], podOrigins: ReadonlySet<string>): string[] {
  const storages = new Set<string>();
  for (const q of quads) {
    if (
      q.subject.value !== webId ||
      q.predicate.value !== PIM_STORAGE ||
      q.object.termType !== 'NamedNode' ||
      !URL.canParse(q.object.value)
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
  return [...storages].sort();
}

interface PkgResult {
  readonly address: PkgAddress;
  readonly withheld?: PkgAddressWithheld;
}

/**
 * Read the personal knowledge graph under `<storage>private/pkg/` (design D5).
 *
 * - `undefined`: no storage has a PKG. Only a non-redirected 404 or 410 on the container
 *   says so (or a profile that names no storage on a pod origin, which is a documented
 *   limit: such a pod's PKG is not discovered). Address then comes from vCard as before.
 * - Otherwise a PKG exists, or may exist, and is the ONLY source of address: the one
 *   qualifying fact (`qualifyingPkgAddress`), or an empty address when none qualifies.
 *   There is no vCard fallback, because the profile may still carry the address a PKG
 *   fact was retracted or superseded to replace.
 * - Fail closed, with a reason for the preview: if the PKG's existence or any of its
 *   resources cannot be established, the address is empty. `unreadable`: any other
 *   status (403 and 401 included: "may not read" is not "does not exist"), a network
 *   error, a redirect, an unexpected media type, malformed RDF, a broken envelope, or
 *   more valid storages than `PKG_LIMITS.storages`. `over-budget`: the document, byte,
 *   quad or time cap of `PKG_LIMITS`. An unread resource may retract a fact that looks
 *   current.
 *
 * Every request is an authenticated GET to a URL built here from a storage root on a pod
 * origin: the two containers and their immediate `<uuid>.trig` members. Every member is
 * read, whatever it is about. Bodies are cut off at the remaining byte budget while
 * streaming (concurrent reads may each use what remains; the parse then enforces the
 * total), and the deadline aborts requests in flight. Contact fields are never affected.
 */
async function loadPkgAddress(
  webId: string,
  storages: readonly string[],
  fetchDocument: FormFillFetch,
  now: () => number,
): Promise<PkgResult | undefined> {
  if (!storages.length) return undefined;
  const budget = new PkgBudget();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new PkgBudgetError());
      // In-flight requests and body reads stop; late completions start nothing further.
      controller.abort();
    }, PKG_LIMITS.milliseconds);
  });
  const get = async (url: string, accept: string) => {
    if (controller.signal.aborted) throw new PkgBudgetError();
    const result = await fetchDocument(url, true, {
      accept,
      signal: controller.signal,
      maxBytes: budget.remainingBytes,
    });
    if (result.limited) throw new PkgBudgetError();
    // A redirected answer, whatever its status, is not about the resource this reader chose.
    if (result.url.split('#')[0] !== url) throw new Error('PKG read redirected');
    return result;
  };
  const read = async (): Promise<PkgResult | undefined> => {
    // Dropping the tail could skip the storage that holds a retraction.
    if (storages.length > PKG_LIMITS.storages) throw new Error('Too many storages');
    const nanopubs: PkgNanopub[] = [];
    let present = false;
    for (const storage of storages) {
      const root = new URL('private/pkg/', storage).href;
      const probe = await get(root, TURTLE);
      if (!probe.ok && (probe.status === 404 || probe.status === 410)) continue;
      if (!probe.ok) throw new Error('PKG is unreadable');
      present = true;
      // `NanopubStore.container`. A PKG without it holds no facts.
      const container = new URL('mcp/', root).href;
      const listing = await get(container, TURTLE);
      if (!listing.ok && listing.status === 404) continue;
      if (!listing.ok) throw new Error('PKG is unreadable');
      const files = pkgNanopubFiles(container, listing.text, budget);
      if (nanopubs.length + files.length > PKG_LIMITS.documents) throw new PkgBudgetError();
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
    return present ? { address: qualifyingPkgAddress(nanopubs) ?? EMPTY_PKG_ADDRESS } : undefined;
  };
  try {
    return await Promise.race([read(), deadline]);
  } catch (error) {
    return {
      address: EMPTY_PKG_ADDRESS,
      withheld: error instanceof PkgBudgetError ? 'over-budget' : 'unreadable',
    };
  } finally {
    clearTimeout(timer);
    // Also stops sibling reads of a batch whose first failure ended the read.
    controller.abort();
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
    // An unparseable link is ignored like any other unusable one.
    if (!URL.canParse(q.object.value)) continue;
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
  const pkg = await loadPkgAddress(webId, storages, fetchDocument, now);
  if (!pkg) return data;
  return {
    contact: data.contact,
    address: pkg.address,
    ...(pkg.withheld ? { addressWithheld: pkg.withheld } : {}),
  };
}
