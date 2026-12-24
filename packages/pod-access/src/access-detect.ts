// AUTHORED-BY Claude Sonnet 5.5
import { parseRdf } from "@jeswr/fetch-rdf";
import { StorageError } from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import { ACL, ACP, parent, RDF } from "./rdf.js";
import { boundedBody, scoped } from "./roles/http.js";
import type { AccessClientOptions } from "./types.js";

type Storage = AccessClientOptions["storage"];
type Head = Awaited<ReturnType<Storage["head"]>>;

const RDF_ACCEPT = "text/turtle, application/ld+json;q=0.9";
const STRONG_OR_WEAK_ETAG = /^(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"$/;
const MODE_NAMES = ["Read", "Write", "Append", "Control"];
const MAX_ANCESTORS = 64;
const MAX_QUADS = 10_000;

/** Why the access-control model could not be decided. Never carries URLs, text or server messages. */
export type UndecidedReason =
  | "unsupported-protocol"
  | "no-wac-evidence"
  | "out-of-scope"
  | "no-permission"
  | "unreadable"
  | "no-access-link"
  | "ambiguous-link"
  | "no-access-document"
  | "invalid-document"
  | "mixed-models"
  | "unrecognised-document"
  | "ambiguous-dialect";

/** Closed result of {@link detectAccessControl}. `accessDocument` is the document whose vocabulary decided the model. */
export type DetectedAccessControl =
  | { model: "wac"; accessDocument: string }
  | { model: "acp"; dialect: "css" | "ess"; accessDocument: string }
  | { model: "undecided"; reason: UndecidedReason };

/** The error `checkOwnerOnly` throws for a conflicting explicit option; see {@link isOwnerOnlyConflictError}. */
export interface OwnerOnlyConflict extends Error {
  readonly name: "OwnerOnlyConflictError";
  readonly aspect: "model" | "dialect";
  readonly explicit: string;
  readonly shown: string;
}

// A plain Error branded privately (like PolicyTooComplex): the package exports no class
// whose prototype a caller could mutate, and the brand cannot be forged by name.
const conflicts = new WeakSet<object>();

/**
 * Thrown by `checkOwnerOnly` when an explicitly supplied `accessModel` or `acpDialect`
 * contradicts what the access document (or its link relation) itself shows. It is never resolved
 * silently in favour of either side; the message carries no document text.
 */
export function ownerOnlyConflict(
  aspect: "model" | "dialect",
  explicit: string,
  shown: string,
): OwnerOnlyConflict {
  const error = new Error(
    `Explicit ${aspect} "${explicit}" conflicts with what the pod shows ("${shown}")`,
  ) as Error & { -readonly [K in keyof OwnerOnlyConflict]: OwnerOnlyConflict[K] };
  error.name = "OwnerOnlyConflictError";
  error.aspect = aspect;
  error.explicit = explicit;
  error.shown = shown;
  conflicts.add(error);
  return error;
}

/** Identify the conflict error `checkOwnerOnly` throws. */
export function isOwnerOnlyConflictError(error: unknown): error is OwnerOnlyConflict {
  return typeof error === "object" && error !== null && conflicts.has(error);
}

/** Settle with `promise`, or reject with `signal.reason` as soon as it aborts. */
export async function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let abort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
  });
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/** A view of `storage` whose HEADs and reads carry `signal`. */
export function signalled(storage: Storage, signal: AbortSignal): Storage {
  return {
    ...storage,
    protocol: storage.protocol,
    root: storage.root,
    features: storage.features,
    isWithinStorage: storage.isWithinStorage.bind(storage),
    head: (url, options) => storage.head(url, { ...options, signal }),
    read: (url, options) => storage.read(url, { ...options, signal }),
  } as Storage;
}

/**
 * Run `walk` over `storage`, or over a view whose requests carry `signal` when one is given:
 * once the signal aborts this rejects with its reason, even when a request ignores it, and a
 * request the signal cancelled (which the walk may read as a refusal) still reports the abort.
 */
export async function withSignal<T>(
  storage: Storage,
  signal: AbortSignal | undefined,
  walk: (storage: Storage) => Promise<T>,
): Promise<T> {
  if (!signal) return walk(storage);
  signal.throwIfAborted();
  const result = await untilAborted(walk(signalled(storage, signal)), signal);
  signal.throwIfAborted();
  return result;
}

/**
 * Server-side evidence of WAC enforcement: storage-client reported a non-null `allow` for the
 * resource's HEAD. That needs a well-formed WAC-Allow header whose `user` group grants every mode
 * or a mode `public` lacks; a header showing only the anonymous view (`user` within `public`, as
 * on a publicly readable resource under reactive authentication) is no evidence. The header's
 * modes are never trusted as permissions. Missing evidence only ever withholds a WAC
 * `private: true` verdict; it never hides a non-owner grant.
 */
export const hasWacEvidence = (head: Head) => Boolean(head.allow);

/** What the folders above an ACP pod give the public inside it. */
export type AboveThePod = "closed" | "public" | "unknown";

/** What the checks of one sweep have already read. Opaque: create it, pass it, drop it. */
export interface OwnerOnlySweep {
  /** @internal */
  readonly heads: Map<string, Promise<Head>>;
  /** @internal */
  readonly documents: Map<string, Promise<Awaited<ReturnType<typeof loadAccessDocument>>>>;
  /** @internal */
  readonly above: Map<string, Promise<AboveThePod>>;
  /** Headers asked for ahead of the document, a 404 included. @internal */
  readonly documentHeads: Map<string, Promise<Head>>;
}

/** Read `url` once per sweep; after a failure, read it again. */
export function shared<T>(
  known: Map<string, Promise<T>>,
  url: string,
  load: () => Promise<T>,
): Promise<T> {
  const existing = known.get(url);
  if (existing) return existing;
  const loading = load();
  known.set(url, loading);
  loading.catch(() => known.delete(url));
  return loading;
}

/** Reads for one walk alone. It is never handed to another check, or to a check's second walk. */
export const walkReads = (): OwnerOnlySweep => ({
  heads: new Map(),
  documents: new Map(),
  above: new Map(),
  documentHeads: new Map(),
});

/**
 * Ask for the headers of `urls` and of their access documents at once, for a walk that is about
 * to need them one after another. It decides nothing and reads no policy: the walk still takes
 * each answer in its own order, through the same checks, and reads only the document it reaches.
 */
export function readAhead(storage: Storage, urls: Iterable<string>, reads: OwnerOnlySweep): void {
  for (const url of urls)
    void shared(reads.heads, url, () => storage.head(url, { revalidate: true }))
      .then(async (head) => {
        const found = locate(head, storage, storage.root);
        if ("problem" in found || reads.documents.has(found.endpoint)) return;
        const { endpoint } = found;
        const asked =
          reads.documentHeads.get(endpoint) ?? storage.head(endpoint, { revalidate: true });
        reads.documentHeads.set(endpoint, asked);
        // Only an answer is kept, absence included: after any other failure the walk asks again.
        asked.catch((error: unknown) => {
          if (!(error instanceof StorageError && error.status === 404))
            reads.documentHeads.delete(endpoint);
        });
        await asked;
      })
      .catch(() => {
        // An absent access document, or a failure the walk refuses if it gets here.
      });
}

/** The containers above `url`, nearest first, that a walk starting there can still reach. */
export function containersAbove(url: string, root: string): string[] {
  const urls: string[] = [];
  for (let at = parent(url, root); at !== undefined; at = parent(at, root)) {
    if (urls.length === MAX_ANCESTORS - 1) break;
    urls.push(at);
  }
  return urls;
}

/** The one access document a resource advertises, or why none can be used. */
export function locate(
  head: Head,
  storage: Storage,
  root: string,
):
  | { endpoint: string; acpLink: boolean }
  | { problem: "no-access-link" | "ambiguous-link" | "out-of-scope" } {
  const acpLink = head.links.has(`${ACP}accessControl`);
  const endpoints = [
    ...new Set(
      [...(head.links.get("acl") ?? []), ...(head.links.get(`${ACP}accessControl`) ?? [])].map(
        (link) => link.target,
      ),
    ),
  ];
  if (endpoints.length === 0) return { problem: "no-access-link" };
  if (endpoints.length > 1) return { problem: "ambiguous-link" };
  try {
    const endpoint = scoped(endpoints[0] as string, root, true);
    if (storage.isWithinStorage(endpoint)) return { endpoint, acpLink };
  } catch {
    // Off-origin, out-of-root or non-canonical.
  }
  return { problem: "out-of-scope" };
}

/**
 * Revalidate then read one access document through the storage view: a strong or weak validator
 * must bind the body, the body is drained through the 1 MiB cap and parsed with `@jeswr/fetch-rdf`
 * (at most 10,000 quads). `undefined` only when a revalidated HEAD is 404; every other failure
 * throws, and a GET failure after an existing HEAD is never absence.
 */
export async function loadAccessDocument(
  storage: Storage,
  endpoint: string,
  ahead?: OwnerOnlySweep["documentHeads"],
): Promise<{ dataset: DatasetCore; head: Head } | undefined> {
  let head: Head;
  try {
    // Taken once: a later attempt to load this document asks for its headers again.
    const asked = ahead?.get(endpoint);
    ahead?.delete(endpoint);
    head = await (asked ?? storage.head(endpoint, { revalidate: true }));
  } catch (error) {
    if (error instanceof StorageError && error.status === 404) return undefined;
    throw error;
  }
  if (
    head.url !== endpoint ||
    head.status !== 200 ||
    head.etag === null ||
    !STRONG_OR_WEAK_ETAG.test(head.etag)
  )
    throw new TypeError("Unusable access document");
  const read = await storage.read(endpoint, { accept: RDF_ACCEPT });
  const text = await boundedBody(read, endpoint);
  if (
    read.url !== endpoint ||
    read.status !== 200 ||
    read.etag !== head.etag ||
    read.contentType === null
  )
    throw new TypeError("Unusable access document");
  const dataset = await parseRdf(text, read.contentType, {
    baseIRI: endpoint,
    maxQuads: MAX_QUADS,
  });
  return { dataset, head };
}

/**
 * Which access-control vocabulary the document shows: WAC authorizations, ACP terms (or an ACP
 * access-control link relation), both, or neither. Content only; never a host name or URL shape.
 */
export function shownModel(
  dataset: DatasetCore,
  acpLink: boolean,
): "wac" | "acp" | "mixed" | "none" {
  const acp =
    acpLink ||
    [...dataset].some(
      (q) =>
        q.predicate.value.startsWith(ACP) ||
        (q.object.termType === "NamedNode" && q.object.value.startsWith(ACP)),
    );
  const wac =
    dataset.match(
      null,
      DataFactory.namedNode(`${RDF}type`),
      DataFactory.namedNode(`${ACL}Authorization`),
    ).size > 0;
  if (acp && wac) return "mixed";
  return acp ? "acp" : wac ? "wac" : "none";
}

/**
 * The ACP dialects the document shows. Both servers name modes acl:*, so ordinary rules show
 * neither. They differ in who may change the rules: CSS gives that with the mode acl:Control, ESS
 * with policies for the access document itself (acp:access and its member forms). The old acp:*
 * mode names have only ever been used by ESS.
 */
function dialectSigns(dataset: DatasetCore): { css: boolean; ess: boolean } {
  const has = (name: string, object?: string) =>
    dataset.match(
      null,
      DataFactory.namedNode(ACP + name),
      object ? DataFactory.namedNode(object) : null,
    ).size > 0;
  return {
    css: has("allow", `${ACL}Control`),
    ess:
      ["access", "memberAccess", "accessMembers"].some((name) => has(name)) ||
      ["allow", "deny"].some((name) => MODE_NAMES.some((mode) => has(name, ACP + mode))),
  };
}

/** The one ACP dialect the document shows; `undefined` when it shows none, or both. */
export function shownDialect(dataset: DatasetCore): "css" | "ess" | undefined {
  const { css, ess } = dialectSigns(dataset);
  return css === ess ? undefined : css ? "css" : "ess";
}

/**
 * Determine the access-control model, and for ACP the dialect, for `url` from the resource's
 * access-control link relation and the access document it names, walking to the nearest
 * ancestor access document when the resource has none. An ACP document whose rules are the same in
 * both dialects leaves the dialect to the nearest folder above that shows one. Every read goes through the storage view's
 * bounded, redirect-refusing, scope-checked HEAD/read. It never guesses from host names or URL
 * shapes, and decides WAC only when the resource's HEAD carried a WAC-Allow header. It never
 * throws: anything it cannot establish is `undecided` with a reason, a 401/403 as
 * `no-permission`. The one exception is `signal`: every HEAD and access-document read carries it,
 * and once it aborts detection rejects with its reason, even when a request ignores it.
 */
export async function detectAccessControl(options: {
  storage: Storage;
  url: string;
  signal?: AbortSignal | undefined;
}): Promise<DetectedAccessControl> {
  return withSignal(options.storage, options.signal, (storage) => detect(storage, options.url));
}

/**
 * {@link detectAccessControl} without a signal, sharing its reads with the rest of a sweep.
 * `walked` receives each resource it examined.
 */
export async function detect(
  storage: Storage,
  url: string,
  sweep: OwnerOnlySweep = walkReads(),
  walked: string[] = [],
): Promise<DetectedAccessControl> {
  let evidence = false;
  /** The ACP document that decides the model, when only a folder above can show the dialect. */
  let nearest: string | undefined;
  const undecided = (reason: UndecidedReason): DetectedAccessControl => ({
    model: "undecided",
    reason,
  });
  try {
    if (storage.protocol !== "solid") return undecided("unsupported-protocol");
    const root = storage.root;
    try {
      scoped(root, root);
      scoped(url, root);
    } catch {
      return undecided("out-of-scope");
    }
    let current: string | undefined = url;
    for (let depth = 0; current !== undefined && depth < MAX_ANCESTORS; depth++) {
      const target: string = current;
      walked.push(target);
      const head = await shared(sweep.heads, target, () =>
        storage.head(target, { revalidate: true }),
      );
      if (head.url !== current || head.status !== 200) return undecided("unreadable");
      if (current === url) evidence = hasWacEvidence(head);
      const found = locate(head, storage, root);
      if ("problem" in found) return undecided(found.problem);
      const document = await shared(sweep.documents, found.endpoint, () =>
        loadAccessDocument(storage, found.endpoint, sweep.documentHeads),
      );
      if (!document) {
        if (found.acpLink) return undecided("no-access-document");
        // Nothing of its own: whatever decides is above, so ask for all of that together.
        if (depth === 0) readAhead(storage, containersAbove(current, root), sweep);
        current = parent(current, root);
        continue;
      }
      const shown = shownModel(document.dataset, found.acpLink);
      if (shown === "mixed") return undecided("mixed-models");
      if (nearest !== undefined && shown === "wac") return undecided("mixed-models");
      if (shown === "none") return undecided("unrecognised-document");
      // A document's vocabulary shows what someone wrote, not what the server enforces: an
      // ACP server advertises its ACRs with rel="acl" too. WAC needs the server's own say-so.
      if (shown === "wac" && !evidence) return undecided("no-wac-evidence");
      if (shown === "wac") return { model: "wac", accessDocument: found.endpoint };
      nearest ??= found.endpoint;
      const { css, ess } = dialectSigns(document.dataset);
      if (css && ess) return undecided("ambiguous-dialect");
      if (css || ess)
        return { model: "acp", dialect: css ? "css" : "ess", accessDocument: nearest };
      current = parent(current, root);
    }
    if (nearest !== undefined) return undecided("ambiguous-dialect");
    return undecided("no-access-document");
  } catch (error) {
    if (error instanceof StorageError)
      return undecided([401, 403].includes(error.status ?? 0) ? "no-permission" : "unreadable");
    return undecided("invalid-document");
  }
}
