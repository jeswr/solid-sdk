// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  type ChallengeBinding,
  CredentialBoundary,
  describes,
  type HttpOptions,
  head,
  isWithin,
  parseLinks,
  secureDocumentFetch,
  selfIdentifiedSolidRoot,
} from "@jeswr/reactive-authentication";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Parser, Store } from "n3";
import { type ResourceGrant, ResourceGrantError } from "./grants.js";
import { injectedFetchFailure } from "./injected-fetch.js";
import { isLoopback, sameServer, secureUrl, storageEndpointPaths } from "./options.js";
import type { PodAuthOptions, StorageDiscovery } from "./types.js";

const PIM = "http://www.w3.org/ns/pim/space#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
/** At most this many same-origin description roots are probed per storage identifier. */
const MAX_DESCRIPTION_ROOTS = 8;
const LWS_STORAGE = "https://www.w3.org/ns/lws#storage";
const SOLID_STORAGE_DESCRIPTION = "http://www.w3.org/ns/solid/terms#storageDescription";
/** At most this many ancestor containers of the WebID document are probed by HEAD. */
const MAX_ANCESTORS = 10;

/** A canonical container URL (path ends in "/", no query, fragment or credentials), else undefined. */
function containerOf(candidate: string): string | undefined {
  try {
    const url = new URL(candidate);
    if (
      url.username !== "" ||
      url.password !== "" ||
      url.search !== "" ||
      url.hash !== "" ||
      !url.pathname.endsWith("/") ||
      url.href !== candidate
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** The containers that hold `document` on its own origin, nearest first, ending at the origin root. */
function ancestorContainers(document: URL): string[] {
  const containers: string[] = [];
  let path = document.pathname;
  if (!path.endsWith("/")) path = path.slice(0, path.lastIndexOf("/") + 1);
  for (;;) {
    containers.push(document.origin + path);
    if (path === "/") return containers;
    path = path.slice(0, path.slice(0, -1).lastIndexOf("/") + 1);
  }
}

/** Whether `server` is `document`'s origin without its first hostname label. */
const hostnameAbove = (document: URL, server: URL) =>
  server.protocol === document.protocol &&
  server.port === document.port &&
  document.hostname.slice(document.hostname.indexOf(".") + 1) === server.hostname &&
  document.hostname !== server.hostname;

/** Why a storage description gave no roots: `transient` (network, 5xx, 429) or anything else. */
type DescriptionFailure = "transient" | "invalid";

/** A status that says nothing about the resource and may succeed later. */
const transientStatus = (status: number) => status >= 500 || status === 429;

/** {@link storageDescriptionRoots}, but reporting why nothing could be read. */
async function readStorageDescription(
  storage: string,
  http: Pick<HttpOptions, "fetch">,
  options: { allowInsecureLoopback?: boolean; signal: AbortSignal },
): Promise<string[] | DescriptionFailure> {
  let response: Response;
  try {
    const url = secureUrl(storage, options.allowInsecureLoopback === true, "storage description");
    response = await http.fetch!(url, {
      headers: { accept: "application/lws+cid, text/turtle;q=0.9" },
      credentials: "omit",
      redirect: "error",
      signal: options.signal,
    });
    if (transientStatus(response.status)) return "transient";
    if (!response.ok || !describes(response, url.href)) return "invalid";
  } catch (error) {
    // A refusal by the host's transport is a typed failure, not "no roots": the caller must not
    // treat the WebID as learned. The supplied transport buffers the body before returning, so
    // the parse below can never observe a refusal.
    if (injectedFetchFailure(error) !== undefined) throw error;
    // Network failures (and redirects refused by `redirect: "error"`) may succeed later.
    return "transient";
  }
  try {
    if (
      response.headers.get("content-type")?.includes("json") ||
      response.headers.get("content-type")?.includes("application/lws+cid")
    ) {
      const document = await response.json();
      const includes = (value: unknown, type: string) =>
        value === type || (Array.isArray(value) && value.includes(type));
      if (document?.id !== storage || !includes(document.type, "Storage")) return "invalid";
      return (Array.isArray(document.service) ? document.service : [])
        .filter((service: { type?: unknown } | null) => includes(service?.type, "StorageRoot"))
        .map((service: { serviceEndpoint?: unknown }) => service.serviceEndpoint)
        .filter((root: unknown): root is string => typeof root === "string");
    }
    const dataset = new Store(new Parser({ baseIRI: storage }).parse(await response.text()));
    return dataset
      .getSubjects(DataFactory.namedNode(RDF_TYPE), DataFactory.namedNode(`${PIM}Storage`), null)
      .filter((subject) => subject.termType === "NamedNode")
      .map((subject) => subject.value);
  } catch {
    return "invalid";
  }
}

/**
 * The storage roots a storage description advertises, read without credentials or redirects:
 * an LWS (`application/lws+cid`) description's `StorageRoot` services, or a Turtle description's
 * `pim:Storage` subjects. Any failure yields no roots. Advertised roots are claims only; callers
 * must still confirm each root (pod-auth's `learn()` requires a same-origin container that
 * confirms itself by HEAD) or require it to lie inside an existing grant.
 */
export async function storageDescriptionRoots(
  storage: string,
  http: Pick<HttpOptions, "fetch">,
  options: { allowInsecureLoopback?: boolean; signal: AbortSignal },
): Promise<string[]> {
  const roots = await readStorageDescription(storage, http, options);
  return typeof roots === "string" ? [] : roots;
}

/**
 * The engine's head() reports every failure as undefined. This wraps a transport so a host refusal
 * seen during such a probe can be rethrown afterwards instead of being read as "no answer".
 */
function refusalProbe(http: HttpOptions) {
  let refusal: unknown;
  const probe: HttpOptions = {
    ...http,
    fetch: async (input, init) => {
      try {
        return await http.fetch!(input, init);
      } catch (error) {
        refusal ??= injectedFetchFailure(error);
        throw error;
      }
    },
  };
  return {
    http: probe,
    /** Throws the first refusal the probe saw, if any. */
    rethrow: () => {
      if (refusal !== undefined) throw refusal;
    },
  };
}

/** Identity assertions authorize roots. Resource responses can only narrow that authority. */
export function createBoundary(
  options: Pick<PodAuthOptions, "boundary" | "allowInsecureLoopback">,
  http: HttpOptions,
) {
  const insecure = options.allowInsecureLoopback === true;
  const eligible = (value: string | URL) => {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || (insecure && url.protocol === "http:" && isLoopback(url))) &&
      (options.boundary?.eligible?.(url) ?? true)
    );
  };
  const fixed = new CredentialBoundary(options.boundary?.roots, { allowInsecureHttp: insecure });
  // Read and validated once here, so later mutation (or a getter) cannot add or swap grants.
  const storageEndpoints = storageEndpointPaths(options.boundary?.storageEndpoints);
  const automaticRoots = options.boundary?.automatic !== false;
  let automatic = new CredentialBoundary([], { allowInsecureHttp: insecure });
  // Configured server endpoints on a verified storage's origin, mapped to that storage root.
  let endpoints = new Map<string, string>();
  let learnedWebId: string | undefined;
  let learned: StorageDiscovery | undefined;
  let learnedSignal: AbortSignal | undefined;
  let epoch = 0;
  // Resources on other storages the user chose to open with this account (grantResource). They
  // receive credentials like a storage, but are never roots: no AS trust, storages() or login context.
  let consented = new CredentialBoundary([], { allowInsecureHttp: insecure });
  let grants: readonly ResourceGrant[] = Object.freeze([]);
  const grantListeners = new Set<() => void>();
  const setGrants = (next: readonly ResourceGrant[]) => {
    consented = new CredentialBoundary(
      next.map((grant) => grant.root),
      { allowInsecureHttp: insecure },
    );
    grants = Object.freeze([...next]);
    for (const listener of [...grantListeners]) {
      try {
        listener();
      } catch {
        // Observers cannot interrupt credential policy or other observers.
      }
    }
  };
  // Grants end with the session generation they were made in, even when no roots were learned.
  let grantLifetime: AbortSignal | undefined;
  const endGrants = () => {
    grantLifetime = undefined;
    if (grants.length > 0) setGrants([]);
  };
  const clear = () => {
    ++epoch;
    grantLifetime?.removeEventListener("abort", endGrants);
    grantLifetime = undefined;
    learnedSignal?.removeEventListener("abort", clear);
    learnedSignal = undefined;
    automatic = new CredentialBoundary([], { allowInsecureHttp: insecure });
    endpoints = new Map();
    learned = undefined;
    learnedWebId = undefined;
    if (grants.length > 0) setGrants([]);
  };
  const roots = () => [...new Set([...fixed.entries, ...automatic.entries])];
  const owns = (url: string | URL) => fixed.allows(url) || automatic.allows(url);
  const allows = (url: string | URL) => eligible(url) && (owns(url) || consented.allows(url));
  // Authorization-server trust and LWS audiences consider own storage only, never a grant: a
  // grant's server must not relay a UMA ticket or LWS challenge for the user's own resources.
  const allowsOwn = (url: string | URL) => eligible(url) && owns(url);
  const withinGrants = (url: string | URL) => {
    try {
      return eligible(url) && consented.allows(url);
    } catch {
      return false;
    }
  };
  // Grant exclusions recognize DNS aliases. Credential attachment still requires the exact origin.
  const contains = (root: URL, target: URL) =>
    sameServer(root, target) &&
    (root.pathname === target.pathname ||
      (root.pathname.endsWith("/") && target.pathname.startsWith(root.pathname)));
  /** Validates a requested grant without network access; throws {@link ResourceGrantError}. */
  const grantRoot = (value: string): string => {
    let url: URL;
    try {
      if (typeof value !== "string") throw new TypeError("not a string");
      url = new URL(value);
    } catch {
      throw new ResourceGrantError("invalid-url");
    }
    // Only the canonical spelling is accepted: no normalization, credentials, query or fragment.
    if (
      url.href !== value ||
      url.hostname.endsWith(".") ||
      /[?#\\]/.test(value) ||
      url.username !== "" ||
      url.password !== "" ||
      url.pathname.includes("//") ||
      !eligible(url)
    )
      throw new ResourceGrantError("invalid-url");
    try {
      // Rejects encoded separators and dots, exactly as the credential boundary does.
      new CredentialBoundary([url], { allowInsecureHttp: insecure });
    } catch {
      throw new ResourceGrantError("invalid-url");
    }
    if (url.pathname === "/") throw new ResourceGrantError("origin-wide");
    if (
      owns(url) ||
      [...roots(), ...endpoints.keys()].some((root) => {
        const own = new URL(root);
        return contains(own, url) || contains(url, own);
      })
    )
      throw new ResourceGrantError("own-storage");
    return value;
  };
  // Exchanges may use only origins already vouched for, including configured AS roots.
  const trustsOrigin = (url: string | URL) =>
    roots().some((root) => eligible(root) && new URL(root).origin === new URL(url).origin);
  const add = (boundary: CredentialBoundary, root: string) => {
    try {
      if (eligible(root)) boundary.add(root);
    } catch {
      // Invalid identity assertions never become credential destinations.
    }
  };
  const descriptionRoots = (storage: string, signal: AbortSignal) =>
    storageDescriptionRoots(storage, http, { allowInsecureLoopback: insecure, signal });
  type ServerDeclared = Exclude<StorageDiscovery, { source: "profile" }>;
  const none = (
    reason: Exclude<Extract<StorageDiscovery, { source: "none" }>["reason"], "storage-ineligible">,
  ): ServerDeclared => ({ source: "none", reason });
  /**
   * The storage the server that served the WebID document declares for it, for profiles without
   * `pim:storage`. Every request is credential-free and unredirected, and learning nothing is
   * always the fallback: evidence may narrow a root, never widen one. Nothing is learned after any
   * redirect of the profile fetch (same-origin included), or when the profile response is not a
   * plain description of the document with at most one same-origin storage description link.
   * The ancestor containers of the document (at most ten, on the WebID's origin, each holding the
   * WebID document) are probed nearest first, and the first decisive answer ends the walk:
   * - a container whose HEAD (2xx, 401 or 403) self-identifies as `pim:Storage` is the storage,
   *   so a nearer storage always wins over a broader one the description claims;
   * - a container the document's single same-origin Solid storage description claims as
   *   `pim:Storage` is the storage when its HEAD withholds metadata (401/403, a private root);
   *   a readable claimed container that does not self-identify contradicts the description;
   * - a readable container that neither self-identifies nor is claimed is passed;
   * - an unreadable (401/403) unclaimed container may itself be the storage: only the document's
   *   own container is passed;
   * - anything else (404, redirect, 5xx, 429, network failure) ends the walk with nothing.
   * Once any container has been passed, the walk may be above the user's own storage, so it
   * accepts only a nested pod under a server storage (CSS 7 `default.json`): a container that
   * self-identifies on a 2xx response, is not itself claimed, is not the origin root, and lies
   * strictly inside a container the description does claim. Any claimed container or typed
   * origin root past a passed one fails closed, except the pod of a WebID document at the
   * conventional `<pod>/profile/card` (CSS 7 `file.json`, whose new pods have a private
   * `/profile/` and no `pim:storage`): there the passed container is the pod's profile folder
   * rather than a pod, so a root is accepted when it is the only claimed container holding the
   * document and its description is served from inside it.
   * A server that gives every pod a hostname of its own (CSS `subdomain.json`) describes itself on
   * the hostname above, which says nothing about this pod. That description is not read. It shows
   * that this origin is one pod rather than a shared server, so the origin root is accepted for a
   * WebID document at the conventional `<origin>/profile/card` when it self-identifies on a 2xx
   * response and nothing nearer does.
   * A description that cannot be read, claims no container holding the document, or contradicts
   * itself learns nothing; discovery never falls back from a failed description to the walk.
   */
  const serverDeclaredStorage = async (
    webId: URL,
    document: URL,
    response: Response,
    redirected: boolean,
    signal: AbortSignal,
  ): Promise<ServerDeclared> => {
    const webIdDocument = new URL(webId);
    webIdDocument.hash = "";
    if (
      redirected ||
      response.redirected ||
      document.origin !== webId.origin ||
      document.href !== webIdDocument.href
    )
      return none("profile-redirected");
    // Every candidate holds the WebID document itself, not just the document that was served.
    const ancestors = ancestorContainers(document)
      .filter((root) => isWithin(document, root) && isWithin(webIdDocument, root))
      .slice(0, MAX_ANCESTORS);
    // Ambiguous description evidence is reported rather than silently ignored.
    if (!describes(response, document.href)) return none("storage-unconfirmed");
    const descriptions = parseLinks(response.headers.get("link"), document.href).filter(
      (link) => link.rel === SOLID_STORAGE_DESCRIPTION,
    );
    const ownHostname =
      descriptions.length === 1 && hostnameAbove(document, new URL(descriptions[0]!.href));
    if (
      descriptions.length > 1 ||
      (!ownHostname && descriptions.some((link) => new URL(link.href).origin !== document.origin))
    )
      return none("storage-unconfirmed");
    const description = ownHostname ? undefined : descriptions[0]?.href;
    let claimed = new Set<string>();
    if (description !== undefined) {
      const roots = await readStorageDescription(description, http, {
        allowInsecureLoopback: insecure,
        signal,
      });
      signal.throwIfAborted();
      if (roots === "transient") return none("discovery-failed");
      if (roots === "invalid") return none("storage-unconfirmed");
      claimed = new Set(roots.map(containerOf).filter((root) => root !== undefined));
      // The description names storages, but none of them holds the document.
      if (!ancestors.some((root) => claimed.has(root))) return none("storage-unconfirmed");
    }
    const origin = `${document.origin}/`;
    const holders = ancestors.filter((root) => claimed.has(root));
    const conventionalPod = (root: string) =>
      root !== origin &&
      document.href === `${root}profile/card` &&
      holders.length === 1 &&
      holders[0] === root &&
      description !== undefined &&
      isWithin(new URL(description), root);
    let passed = false;
    for (const [index, root] of ancestors.entries()) {
      const probe = refusalProbe(http);
      const confirmation = await head(root, { http: probe.http, signal });
      // A refused ancestor HEAD fails discovery typed; it is never "discovery-failed".
      probe.rethrow();
      signal.throwIfAborted();
      if (confirmation === undefined || transientStatus(confirmation.status))
        return none("discovery-failed");
      const unreadable = confirmation.status === 401 || confirmation.status === 403;
      if (!describes(confirmation, root) || !(confirmation.ok || unreadable))
        return none("storage-unconfirmed");
      const isClaimed = claimed.has(root);
      if (selfIdentifiedSolidRoot(root, confirmation) !== undefined) {
        const named = parseLinks(confirmation.headers.get("link"), root).filter(
          (link) => link.rel === SOLID_STORAGE_DESCRIPTION,
        );
        if (descriptions.length > 0 && named.some((l) => l.href !== descriptions[0]!.href))
          return none("storage-unconfirmed");
        // The origin root is a shared server storage, never learned as one user's boundary.
        if (root === origin)
          return ownHostname &&
            named.length > 0 &&
            confirmation.ok &&
            document.href === `${origin}profile/card`
            ? { source: "storage-type", root }
            : none("no-storage-declared");
        if (!passed || conventionalPod(root))
          return { source: isClaimed ? "storage-description" : "storage-type", root };
        // Past a container that might itself be (or sit inside) the user's storage, only a
        // nested pod under a broader claimed server storage is accepted.
        const nestedPod =
          confirmation.ok &&
          !isClaimed &&
          root !== origin &&
          ancestors.slice(index + 1).some((broader) => claimed.has(broader));
        return nestedPod ? { source: "storage-type", root } : none("no-storage-declared");
      }
      if (isClaimed) {
        if (!unreadable) return none("storage-unconfirmed");
        return (passed && !conventionalPod(root)) || root === origin
          ? none("no-storage-declared")
          : { source: "storage-description", root };
      }
      if (unreadable && (index !== 0 || root === origin)) return none("no-storage-declared");
      passed = true;
    }
    return none("no-storage-declared");
  };
  const trustAuthorizationServer = ({
    authorizationServer,
    resource,
  }: {
    authorizationServer: URL;
    resource: URL;
  }) => allowsOwn(resource) && trustsOrigin(authorizationServer);
  const trustLws = async (
    { authorizationServer, realm, resource }: ChallengeBinding,
    signal: AbortSignal,
  ) => {
    signal.throwIfAborted();
    if (!trustAuthorizationServer({ authorizationServer, resource })) return false;
    if (
      (realm.href.endsWith("/") || realm.href === resource.href) &&
      allowsOwn(realm) &&
      isWithin(resource, realm)
    )
      return true;
    // A description can identify an audience only inside an existing grant; it cannot add roots.
    if (realm.origin !== resource.origin) return false;
    const descriptions = await descriptionRoots(realm.href, signal);
    signal.throwIfAborted();
    return descriptions.some(
      (root) => root.endsWith("/") && allowsOwn(root) && isWithin(resource, root),
    );
  };
  return {
    roots,
    /** Credential roots that are storages, without the configured server endpoints. */
    storages: () => roots().filter((root) => !endpoints.has(root)),
    /** How the learned WebID's automatic roots were found, or why there are none; unset otherwise. */
    discovery: (): StorageDiscovery | undefined => learned,
    allows,
    // No per-request discovery, including ancestor HEADs or self-asserted pim:Storage types. The
    // only discovery is learn()'s, anchored to the WebID document's origin and ancestors.
    isCandidate: (_url: string | URL) => false,
    trustAuthorizationServer,
    /**
     * A UMA authorization server for this resource: on the resource's own origin, or an
     * explicitly configured root's origin. Another learned storage's origin never qualifies.
     */
    trustUmaAuthorizationServer: (binding: { authorizationServer: URL; resource: URL }) =>
      trustAuthorizationServer(binding) &&
      (binding.authorizationServer.origin === binding.resource.origin ||
        fixed.entries.some(
          (root) => eligible(root) && new URL(root).origin === binding.authorizationServer.origin,
        )),
    trustLws,
    exchangeHttp: {
      ...http,
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method === "POST" && !trustsOrigin(request.url))
          throw new Error("Credential exchange endpoint is not trusted");
        return await http.fetch!(new Request(request, { redirect: "error" }));
      },
    } satisfies HttpOptions,
    learn: async (webId: string | undefined, signal: AbortSignal, lifetime = signal) => {
      if (!automaticRoots) return;
      if (webId === undefined) {
        clear();
        return;
      }
      if (learnedWebId === webId) return;
      const started = epoch;
      let hops = 0;
      // secureDocumentFetch follows redirects itself; count every hop it requests.
      const { response, url } = await secureDocumentFetch(new URL(webId), "text/turtle", signal, {
        ...http,
        fetch: (input, init) => {
          ++hops;
          return http.fetch!(input, init);
        },
      });
      if (!response.ok) throw new Error("WebID storage discovery failed");
      const dataset = new Store(new Parser({ baseIRI: url.href }).parse(await response.text()));
      const agent = new TermWrapper(webId, dataset, DataFactory);
      const storages = [
        ...SetFrom.subjectPredicate(
          agent,
          `${PIM}storage`,
          NamedNodeAs.string,
          NamedNodeFrom.string,
        ),
      ];
      const next = new CredentialBoundary([], { allowInsecureHttp: insecure });
      let discovery: StorageDiscovery = { source: "profile" };
      if (storages.length === 0) {
        // The profile names no storage (CSS 7 default profiles): only the server that served the
        // WebID document may declare one, and only a container that holds that document.
        const declared = await serverDeclaredStorage(
          new URL(webId),
          url,
          response,
          hops > 1,
          signal,
        );
        discovery = declared;
        if (declared.source !== "none") {
          add(next, declared.root);
          if (!next.allows(declared.root))
            discovery = { source: "none", reason: "storage-ineligible", declaredBy: "server" };
        }
      }
      for (const storage of storages) {
        add(next, storage);
        // Solid roots are containers. Non-container identifiers may be LWS/Solid descriptions.
        if (next.allows(storage) && !storage.endsWith("/")) {
          const candidates = new CredentialBoundary([], { allowInsecureHttp: insecure });
          for (const root of await descriptionRoots(storage, signal)) add(candidates, root);
          const identifier = new URL(storage);
          const sameOrigin = candidates.entries
            .filter((root) => root.endsWith("/") && new URL(root).origin === identifier.origin)
            .slice(0, MAX_DESCRIPTION_ROOTS);
          for (const root of sameOrigin) {
            // A description cannot grant an ancestor or sibling by itself. The same-origin
            // container must bind back to this LWS identifier, or identify itself as Solid
            // storage and either contain the identifier or name it as its storage description.
            const probe = refusalProbe(http);
            const confirmation = await head(root, { http: probe.http, signal });
            probe.rethrow();
            if (confirmation === undefined || !describes(confirmation, root)) continue;
            const links = parseLinks(confirmation.headers.get("link"), root);
            const only = (rel: string) => {
              const matching = links.filter((link) => link.rel === rel);
              return matching.length === 1 && matching[0]!.href === identifier.href;
            };
            if (
              only(LWS_STORAGE) ||
              (selfIdentifiedSolidRoot(root, confirmation) !== undefined &&
                (isWithin(identifier, root) || only(SOLID_STORAGE_DESCRIPTION)))
            )
              add(next, root);
          }
        }
      }
      if (discovery.source === "profile" && next.entries.length === 0)
        discovery = { source: "none", reason: "storage-ineligible", declaredBy: "profile" };
      const nextEndpoints = new Map<string, string>();
      const verified = [...next.entries];
      for (const root of verified)
        for (const path of storageEndpoints) {
          // Built on the storage's own origin; validation rejected "//", "@", "..", "?" and "#".
          const endpoint = new URL(path, root).href;
          // A verified storage or fixed root keeps its own identity and grant; it is never an alias.
          if (
            nextEndpoints.has(endpoint) ||
            verified.includes(endpoint) ||
            fixed.entries.includes(endpoint)
          )
            continue;
          add(next, endpoint);
          // Use the grant of the root (verified or fixed) that contains the endpoint, else the
          // first verified storage on its origin.
          const owner =
            [...verified, ...fixed.entries]
              .filter((storage) => storage.endsWith("/") && isWithin(new URL(endpoint), storage))
              .sort((a, b) => b.length - a.length)[0] ?? root;
          if (next.entries.includes(endpoint)) nextEndpoints.set(endpoint, owner);
        }
      signal.throwIfAborted();
      lifetime.throwIfAborted();
      if (started !== epoch) throw new Error("Credential boundary changed during discovery");
      learnedSignal?.removeEventListener("abort", clear);
      automatic = next;
      endpoints = nextEndpoints;
      learned = discovery;
      learnedWebId = webId;
      learnedSignal = lifetime;
      lifetime.addEventListener("abort", clear, { once: true });
    },
    clear,
    /** Increments whenever learned roots and grants are cleared (logout, supersession). */
    generation: () => epoch,
    grantRoot,
    /**
     * Adds a consented grant after {@link grantRoot}'s checks pass again, unless the boundary was
     * cleared since `started` or the session generation's `lifetime` ended (which later ends
     * every grant). `protocol` names the issuer, its discovery documents and endpoints: a grant
     * may not contain them, nor any dot-prefixed path segment (CSS's `.oidc`, `.account`,
     * `.well-known`, at any depth) on the issuer's origin.
     * A URL already covered by a grant returns that grant unchanged; with `exact`, only a grant
     * whose root is this same URL does, and any other is recorded beside the ones covering it.
     */
    consent: (
      value: string,
      created: number,
      protocol: { issuer: string; endpoints: readonly string[] },
      started: number,
      lifetime: AbortSignal,
      exact = false,
    ): ResourceGrant => {
      if (started !== epoch || lifetime.aborted) throw new ResourceGrantError("signed-out");
      const root = grantRoot(value);
      const url = new URL(root);
      const issuer = new URL(protocol.issuer);
      // Treat a path-based issuer as a container for its account and protocol routes.
      issuer.pathname = issuer.pathname.replace(/\/?$/, "/");
      if (
        [protocol.issuer, ...protocol.endpoints].some((endpoint) =>
          contains(url, new URL(endpoint)),
        ) ||
        (sameServer(url, issuer) && url.pathname.includes("/.")) ||
        (issuer.pathname !== "/" && contains(issuer, url))
      )
        throw new ResourceGrantError("protocol-endpoint");
      const existing = grants.find(
        (grant) =>
          grant.root === root || (!exact && grant.root.endsWith("/") && isWithin(root, grant.root)),
      );
      if (existing !== undefined) return existing;
      const grant = Object.freeze({ root, origin: url.origin, created });
      if (grantLifetime !== lifetime) {
        grantLifetime?.removeEventListener("abort", endGrants);
        grantLifetime = lifetime;
        lifetime.addEventListener("abort", endGrants, { once: true });
      }
      setGrants([...grants, grant]);
      return grant;
    },
    /** Removes the grant with exactly this root; true when one was removed. */
    revoke: (root: string) => {
      if (!grants.some((grant) => grant.root === root)) return false;
      setGrants(grants.filter((grant) => grant.root !== root));
      return true;
    },
    grants: () => grants,
    withinGrants,
    /** Own storage (configured or verified roots), never a grant. Synchronous. */
    allowsOwn,
    /**
     * The one address above an own storage that may be asked about: a random name in the folder
     * that holds the storage. It joins no boundary here, so nothing else gains credentials.
     * `"none"`: the storage is at its origin's root, with no folder above. Undefined: `root` is
     * not exactly a storage learned for the WebID (a configured root, a server endpoint or a grant
     * is not one), or `boundary.eligible` refuses the address.
     */
    aboveStorage: (root: string): URL | "none" | undefined => {
      if (containerOf(root) !== root || endpoints.has(root) || !automatic.entries.includes(root))
        return undefined;
      if (new URL(root).pathname === "/") return "none";
      const name = new URL(`../${crypto.randomUUID()}`, root);
      return eligible(name) ? name : undefined;
    },
    /** Inside a grant and outside own storage: requests from here must not follow redirects. */
    confined: (url: string | URL) => withinGrants(url) && !owns(url),
    /** Whether a context key names a consented grant rather than a storage root. */
    consented: (key: string) => grants.some((grant) => grant.root === key),
    /** Observes grant changes for the life of this boundary. */
    onGrants: (listener: () => void) => {
      grantListeners.add(listener);
    },
    contextKey: async (request: Request) => {
      const url = new URL(request.url);
      url.hash = "";
      const best = [...roots(), ...consented.entries]
        .filter((r) =>
          r.endsWith("/")
            ? isWithin(url, r)
            : new URL(r).origin === url.origin && new URL(r).pathname === url.pathname,
        )
        .sort((a, b) => b.length - a.length)[0];
      // A storage endpoint uses its storage's grant rather than a separate authorization.
      return best === undefined ? url.href : (endpoints.get(best) ?? best);
    },
  };
}

/** The `storageDiscovery` field of an identity snapshot, omitted when nothing was learned. */
export function storageDiscoveryOf(boundary: { discovery(): StorageDiscovery | undefined }): {
  storageDiscovery?: StorageDiscovery;
} {
  const discovery = boundary.discovery();
  return discovery === undefined ? {} : { storageDiscovery: Object.freeze({ ...discovery }) };
}
