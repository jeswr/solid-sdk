// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import type { RdfReadResult, ReadResult, StorageClient } from "@jeswr/storage-client";
import { isAuxiliaryResource, StorageError } from "@jeswr/storage-client";
import { canonicalize } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { deadline, documentUrl, error, requireScoped, scoped, throwIfAborted } from "./common.js";
import type { Resource } from "./rdf.js";
import {
  addRegistration,
  CLASS,
  CONTAINER,
  emptyDocument,
  INDEX,
  INSTANCE,
  indexDataset,
  LISTED,
  markIndex,
  PREFS,
  PRIVATE,
  PUBLIC,
  pointer,
  registrationData,
  removeRegistration,
  resource,
  serialize,
  TYPE,
  UNLISTED,
} from "./rdf.js";
import type { FoundRegistration, TypeIndexOptions, TypeSource } from "./types.js";

// Hoisted (not inline) for bundler-lexer safety; no `g`/`y` flag, so no shared `lastIndex` state.
const STRONG_ETAG_PATTERN = /^"[\x21\x23-\x7E\x80-\xFF]*"$/;
const EVERYONE_READS_PATTERN = /public="[^"]*\bread\b/i;
/** Answers to a request without a sign-in that say the document is not for everyone. */
const REFUSED = [401, 403, 404];
const MAX_DOCUMENTS = 64;
const MAX_RESULTS = 10_000;

function missing(cause: unknown): boolean {
  return cause instanceof StorageError && cause.code === "not-found" && cause.status === 404;
}

/** Request-local memoisation: shared pointers and multiple requested classes never re-fetch. */
function reader(storage: StorageClient, signal: AbortSignal) {
  const cache = new Map<string, Promise<RdfReadResult | undefined>>();
  return (url: string) => {
    const key = documentUrl(requireScoped(storage, url));
    let pending = cache.get(key);
    if (!pending) {
      if (cache.size >= MAX_DOCUMENTS) throw error("invalid-response", storage.root);
      pending = storage.readRdf(key, { signal }).catch((cause) => {
        if (missing(cause)) return undefined;
        throw cause;
      });
      cache.set(key, pending);
    }
    return pending;
  };
}

/** Inspect mutation destinations before reading their RDF or changing any documents. */
function mutationReader(storage: StorageClient, signal: AbortSignal) {
  const read = reader(storage, signal);
  const observations = new Map<string, Promise<ReadResult | undefined>>();
  const destinations = new Set<string>();
  function observe(url: string) {
    let pending = observations.get(url);
    if (!pending) {
      pending = storage.head(url, { signal, revalidate: true }).catch((cause) => {
        if (missing(cause)) return undefined;
        throw cause;
      });
      observations.set(url, pending);
    }
    return pending;
  }
  return async (url: string) => {
    if (url.includes("?")) throw error("bad-request", storage.root, "PUT");
    if (isAuxiliaryResource(url)) throw error("invalid-response", storage.root, "PUT");
    const parent = new URL(".", url).href;
    if (storage.isWithinStorage(parent)) await observe(parent);
    await observe(url);
    destinations.add(url);
    for (const target of destinations) {
      for (const pending of observations.values()) {
        const observed = await pending;
        if (observed && isAuxiliaryResource(target, observed))
          throw error("invalid-response", storage.root, "PUT");
      }
    }
    const document = await read(url);
    if (document && document.url !== url) throw error("invalid-response", storage.root, "PUT");
    return document;
  };
}

function rawCount(subject: Resource, predicate: string): number {
  return subject.dataset.match(
    subject.node,
    DataFactory.namedNode(predicate),
    undefined,
    DataFactory.defaultGraph(),
  ).size;
}

export function solidIndex(
  storage: StorageClient,
  profile: string,
  {
    ownerOnlyInside,
    fetch: signedIn,
    publicFetch,
  }: Pick<TypeIndexOptions, "fetch" | "publicFetch"> &
    Required<Pick<TypeIndexOptions, "ownerOnlyInside">>,
) {
  const normalized = requireScoped(storage, profile);
  const profileUrl = documentUrl(normalized);
  if (!isSafeAbsoluteIri(storage.root) || !isSafeAbsoluteIri(profile)) {
    throw error("scope", storage.root);
  }

  // RDF resolves <#José> against the transport URL without percent-encoding the
  // fragment. Prefer the supplied IRI and never mix links from different subjects.
  const hash = profile.indexOf("#");
  const resolved = hash < 0 ? profileUrl : profileUrl + profile.slice(hash);
  const subjects = [...new Set([profile, resolved, normalized])];

  function profileResource(document: RdfReadResult, fallback = profile): Resource {
    if (subjects.length === 1) return resource(document, profile);
    const subject = subjects.find(
      (iri) =>
        document.dataset.match(DataFactory.namedNode(iri), null, null, DataFactory.defaultGraph())
          .size > 0,
    );
    return resource(document, subject ?? fallback);
  }

  function links(subject: Resource, predicate: string, strict = false): string[] {
    const values = [...pointer(subject, predicate, true)];
    const urls = values.map((value) => scoped(storage, value));
    if (
      strict &&
      (urls.some((value) => !value) || values.length !== rawCount(subject, predicate))
    ) {
      throw error("scope", storage.root);
    }
    return [
      ...new Set(urls.filter((value): value is string => value !== undefined).map(documentUrl)),
    ];
  }

  /**
   * Documents to read, keyed by URL (fragment-insensitive), private before public: legacy direct
   * profile pointers, then preferences pointers, then public. Fail closed: a document that the
   * profile's public pointers also name is `public`, never `private`, whatever `sources` is (the
   * profile is already read, so this costs no request). Excluded kinds are never fetched; the
   * preferences document is read only when private is requested.
   */
  async function discovery(read: ReturnType<typeof reader>, sources: Set<TypeSource>) {
    const card = await read(profileUrl);
    if (!card) throw error("not-found", profileUrl);
    const owner = profileResource(card);
    const listed = new Set(links(owner, PUBLIC));
    const indexes = new Map<string, "private" | "public">();
    if (sources.has("private")) {
      const hidden = links(owner, PRIVATE);
      for (const url of links(owner, PREFS)) {
        const preferences = await read(url);
        if (!preferences) continue;
        const subject = profileResource(preferences);
        // SolidOS also records public links in preferences. Check every public
        // alias before deciding whether any of the private links can be used.
        for (const index of links(subject, PUBLIC)) listed.add(index);
        hidden.push(...links(subject, PRIVATE));
      }
      for (const index of hidden) if (!listed.has(index)) indexes.set(index, "private");
    }
    if (sources.has("public")) for (const index of listed) indexes.set(index, "public");
    return { indexes };
  }

  async function findAll(
    classes: string[],
    sources: Set<TypeSource>,
    callerSignal?: AbortSignal,
  ): Promise<Map<string, FoundRegistration[]>> {
    const output = new Map(classes.map((iri) => [iri, [] as FoundRegistration[]]));
    // Neither Solid index requested (e.g. only "lws-search"): no request, not even the profile.
    if (output.size === 0 || !(sources.has("private") || sources.has("public"))) return output;
    const wanted = new Map<string, Map<string, FoundRegistration>>();
    for (const iri of classes) wanted.set(canonicalize(iri), new Map());
    const read = reader(storage, deadline(callerSignal));
    const { indexes } = await discovery(read, sources);
    // The cap counts distinct locations per class, as before sources existed.
    const distinct = new Map<string, Set<string>>();
    let count = 0;
    for (const [url, source] of indexes) {
      throwIfAborted(callerSignal, url);
      const document = await read(url);
      if (!document) continue;
      if (source === "private" && resource(document, url).iris(TYPE).includes(LISTED)) continue;
      for (const reg of indexDataset(document).registrations) {
        const data = registrationData(reg);
        for (const iri of data.forClass ?? []) {
          const targets = wanted.get(canonicalize(iri));
          if (!targets) continue;
          for (const value of [...(data.instance ?? []), ...(data.instanceContainer ?? [])]) {
            const target = scoped(storage, value);
            if (!target) continue;
            // One entry per (source, location): never merged across sources.
            const key = `${source} ${target}`;
            if (targets.has(key)) continue;
            const seen = distinct.get(canonicalize(iri)) ?? new Set<string>();
            distinct.set(canonicalize(iri), seen);
            if (!seen.has(target)) {
              seen.add(target);
              if (++count > MAX_RESULTS) throw error("invalid-response", storage.root);
            }
            targets.set(key, { location: target, source });
          }
        }
      }
    }
    for (const iri of output.keys())
      output.set(iri, [
        ...(wanted.get(canonicalize(iri)) as Map<string, FoundRegistration>).values(),
      ]);
    return output;
  }

  const owns = (allow: Awaited<ReturnType<StorageClient["head"]>>["allow"]) =>
    Boolean(allow?.write && allow.control);

  /** Only a plain `true` from the check counts. */
  const judgedOwnerOnly = async (container: string, signal: AbortSignal, document?: string) =>
    (await ownerOnlyInside(container, signal, document)) === true;

  /**
   * Refuse to bootstrap unless the session shows Write and Control on the storage root. On a root
   * anyone may list, a session that signs requests only after a 401 is answered as anonymous, and
   * storage-client then reports no `allow` at all. The root's own access document settles it when
   * its answer shows those modes. A server that never reports `allow` (Community Solid Server with
   * ACP) leaves the question to `ownerOnlyInside`. Returns whether the root itself was silent.
   */
  async function requireOwner(signal: AbortSignal): Promise<boolean> {
    const root = await storage.head(storage.root, { signal });
    if (owns(root.allow)) return false;
    const document = root.links.get("acl")?.[0]?.target;
    if (root.allow === null && document !== undefined && storage.isWithinStorage(document)) {
      let silent = false;
      try {
        const { allow } = await storage.head(document, { signal });
        if (owns(allow)) return true;
        silent = allow === null;
      } catch (cause) {
        if (![401, 403, 404].includes((cause as Partial<StorageError>)?.status as number))
          throw cause;
      }
      if (silent && (await judgedOwnerOnly(storage.root, signal))) return true;
    }
    throw error("forbidden", storage.root, "PUT");
  }

  /** Whether a private document is open to everyone. Throws when `publicFetch` can't settle it. */
  async function openToEveryone(url: string, signal: AbortSignal): Promise<boolean> {
    const init = { method: "HEAD", redirect: "manual", signal } as const;
    if (publicFetch) {
      const { ok, status } = await publicFetch(url, { ...init, credentials: "omit" });
      if (!ok && !REFUSED.includes(status)) throw error("forbidden", url, "PUT");
      return ok;
    }
    // No answer here is no evidence, as from a server that sends no such header.
    const head = await signedIn?.(url, init).catch(() => undefined);
    return EVERYONE_READS_PATTERN.test(head?.headers.get("wac-allow") ?? "");
  }

  /**
   * Makes a private document without its contents. A session that signs every request sees its own
   * access in a folder everyone can read as well, so only the document itself shows who reads it.
   */
  async function saveBlank(document: RdfReadResult, signal: AbortSignal): Promise<void> {
    await save(document, true, signal, true);
    let refusal: unknown = error("forbidden", document.url, "PUT");
    try {
      if (!(await openToEveryone(document.url, signal))) return;
    } catch (cause) {
      refusal = cause;
    }
    try {
      // Also after the caller stopped, which may be why the check failed.
      const signal = deadline();
      // Not something else that came in its place.
      const { etag } = await storage.head(document.url, { signal, revalidate: true });
      if (etag) await storage.delete(document.url, { ifMatch: etag, signal });
    } catch {
      // An empty document may stay. The next registration checks it again before filling it.
    }
    throw refusal;
  }

  async function save(
    document: RdfReadResult,
    fresh: boolean,
    signal: AbortSignal,
    secret = false,
  ) {
    if (!fresh) {
      if (!document.etag || !STRONG_ETAG_PATTERN.test(document.etag)) {
        throw error("precondition-required", document.url, "PUT");
      }
      await storage.writeRdf(document.url, document.dataset, {
        ifMatch: document.etag,
        contentType: "text/turtle",
        signal,
      });
      return;
    }
    const anonymous = await requireOwner(signal);
    const parent = new URL(".", document.url).href;
    try {
      await storage.head(parent, { signal });
    } catch (cause) {
      if (!missing(cause)) throw cause;
      // Only the conventional settings directory is bootstrapped; arbitrary linked parents
      // are never created implicitly.
      if (parent !== new URL("settings/", storage.root).href) throw cause;
      await storage.create(storage.root, null, { kind: "container", name: "settings", signal });
    }
    // Such a session gets its own `allow` only where an anonymous request is refused. Without one
    // here, the root passes its public access on and a private document would be public too, unless
    // the server never reports one and `ownerOnlyInside` finds the folder to be the owner's alone.
    if (secret && anonymous) {
      const { allow } = await storage.head(parent, { signal });
      if (
        !owns(allow) &&
        !(allow === null && (await judgedOwnerOnly(parent, signal, document.url)))
      )
        throw error("forbidden", document.url, "PUT");
    }
    // Keep named creates for adapters that handle conventional settings files.
    // Linked URLs can contain characters such as ":" that name encoding changes.
    const name = decodeURIComponent(document.url.slice(parent.length));
    await storage.create(parent, await serialize(document), {
      ...(parent + encodeURIComponent(name) === document.url
        ? { name }
        : { exactUrl: document.url }),
      contentType: "text/turtle",
      signal,
    });
  }

  function single(urls: string[]): string | undefined {
    if (urls.length > 1) throw error("conflict", storage.root);
    return urls[0];
  }

  async function mutate(
    iri: string,
    target: string,
    container: boolean,
    visibility: "private" | "public",
    remove: boolean,
    callerSignal?: AbortSignal,
  ) {
    const signal = deadline(callerSignal);
    /** Private documents that were seen not to be open to everyone. */
    const checked = new Set<string>();
    /** Whether to make this private document empty first, to see who can read it. */
    const unchecked = (url: string) =>
      visibility === "private" && Boolean(publicFetch ?? signedIn) && !checked.has(url);
    for (let attempt = 0; ; attempt++) {
      throwIfAborted(callerSignal, profileUrl, remove ? "DELETE" : "PUT");
      try {
        const read = mutationReader(storage, signal);
        const card = await read(profileUrl);
        if (!card) throw error("not-found", profileUrl);
        const owner = profileResource(card);
        const predicate = visibility === "public" ? PUBLIC : PRIVATE;
        let host = card;
        let hostOwner = owner;
        let hostFresh = false;
        /** Private documents that are there, and are to hold or lead to what is added. */
        const present: string[] = [];
        const direct = single(links(owner, predicate, true));
        const linkedPrefs = single(links(owner, PREFS, true));
        const usePrefs = visibility === "private" && !direct;
        const preferencesUrl =
          linkedPrefs ??
          (usePrefs && !remove ? new URL("settings/prefs.ttl", storage.root).href : undefined);
        if (preferencesUrl === profileUrl) throw error("conflict", profileUrl);
        const preferences = preferencesUrl ? await read(preferencesUrl) : undefined;
        const preferencesOwner = preferences
          ? profileResource(preferences, owner.value)
          : undefined;
        const fromPrefs = preferencesOwner ? links(preferencesOwner, predicate, true) : [];
        // A legacy card and a SolidOS preferences file can name the same document.
        // Never update just one of two different destinations.
        let url = single([...new Set(direct ? [direct, ...fromPrefs] : fromPrefs)]);
        if (!url && remove) return;
        url ??= new URL(`settings/${visibility}TypeIndex.ttl`, storage.root).href;
        const other = visibility === "private" ? PUBLIC : PRIVATE;
        const opposite = new Set(links(owner, other));
        if (preferencesOwner)
          for (const value of links(preferencesOwner, other)) opposite.add(value);
        if (url === profileUrl || url === preferencesUrl || opposite.has(url))
          throw error("conflict", url);
        if (usePrefs && preferencesUrl) {
          if (opposite.has(preferencesUrl)) throw error("conflict", preferencesUrl);
          hostFresh = preferences === undefined;
          if (preferences) present.push(preferences.url);
          host = preferences ?? emptyDocument(preferencesUrl);
          hostOwner = profileResource(host, owner.value);
        }
        const existing = await read(url);
        if (!existing && remove) return;
        if (existing) present.unshift(url);
        if (!existing && unchecked(url)) {
          const blank = emptyDocument(url);
          markIndex(blank, visibility);
          await saveBlank(blank, signal);
          checked.add(url);
          // It is there now, so the next pass fills it like any other.
          attempt--;
          continue;
        }
        const document = existing ?? emptyDocument(url);
        const docSubject = resource(document, url);
        const types = docSubject.iris(TYPE);
        if (
          existing &&
          (!types.includes(INDEX) || types.includes(visibility === "private" ? LISTED : UNLISTED))
        ) {
          throw error("conflict", url);
        }
        // Turtle writes must not collapse foreign named graphs into the default graph.
        for (const quad of document.dataset)
          if (quad.graph.termType !== "DefaultGraph") throw error("not-rdf", url);
        const matching = [...indexDataset(document).registrations].filter((reg) => {
          const data = registrationData(reg);
          return (
            data.forClass?.some((value) => canonicalize(value) === iri) &&
            (container ? data.instanceContainer : data.instance)?.some(
              (value) => scoped(storage, value) === target,
            )
          );
        });
        // Keep a preferences-only public link where it was found. Do not
        // publish a pointer from a private document on the WebID card.
        const linked = direct === url || fromPrefs.includes(url);
        if (publicFetch && !remove && (matching.length === 0 || !linked))
          for (const document of present.filter(unchecked)) {
            if (await openToEveryone(document, signal)) throw error("forbidden", document, "PUT");
            checked.add(document);
          }
        let changed = false;
        if (remove) {
          for (const reg of matching) {
            if (
              rawCount(reg, CLASS) !== 1 ||
              rawCount(reg, INSTANCE) + rawCount(reg, CONTAINER) !== 1
            ) {
              throw error("conflict", url);
            }
            // Delete only the registration contract; preserve third-party annotations.
            removeRegistration(reg, container);
            changed = true;
          }
        } else if (matching.length === 0) {
          let subject: string;
          do {
            subject = `${url}#registration-${crypto.randomUUID()}`;
          } while (document.dataset.match(DataFactory.namedNode(subject)).size > 0);
          addRegistration(document, subject, iri, target, container);
          changed = true;
        }
        if (!existing) {
          markIndex(document, visibility);
        }
        if (changed) await save(document, !existing, signal, visibility === "private");
        if (remove) return;
        if (!linked) {
          if (hostFresh && unchecked(host.url)) {
            await saveBlank(host, signal);
            checked.add(host.url);
            attempt--;
            continue;
          }
          pointer(hostOwner, predicate).add(url);
          await save(host, hostFresh, signal, visibility === "private");
        }
        if (preferencesUrl && !linkedPrefs) {
          pointer(owner, PREFS).add(preferencesUrl);
          await save(card, false, signal);
        }
        return;
      } catch (cause) {
        const retry =
          cause instanceof StorageError &&
          (cause.code === "precondition-failed" || cause.code === "conflict");
        if (!retry) throw cause;
        // A caller that aborted during the attempt gets the abort, not the conflict it would retry.
        throwIfAborted(callerSignal, profileUrl, remove ? "DELETE" : "PUT");
        if (attempt >= 2) throw cause;
      }
    }
  }

  return { findAll, mutate };
}
