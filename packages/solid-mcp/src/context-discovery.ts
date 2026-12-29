// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { createTypeIndex } from "@jeswr/pod-type-index";
import { parseWacAllow } from "@jeswr/storage-capabilities";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { canonicalize, NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory as df, Store } from "n3";
import { SHARED_CONTEXT_PATH } from "./agent-layout.js";
import { podScopedUrlOrUndefined, requirePodScopedUrl } from "./auth.js";
import { parseBoundedRdf, serializeBoundedTurtle } from "./bounded-rdf.js";
import { MAX_CONTENT_BYTES, mediaType } from "./content.js";
import { advertisesAcp, requireAcpPrivate, verifyContextAcl } from "./context-access.js";
import { strongWriteEtag } from "./generic-mutation.js";
import { MemoryNode, status } from "./memory-context.js";
import {
  connectorHealthArea,
  requireGenericPodAccess,
  type WithheldPlaces,
} from "./personal-data.js";
import { withPodDataAccess } from "./pod-operation.js";
import type { PodPort, PodReadResult } from "./pod-port.js";

export { SHARED_CONTEXT_PATH };
export const SHARED_CONTEXT_CLASS = "https://jeswr.org/ns/agent#SharedContext";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const PREFS = "http://www.w3.org/ns/pim/space#preferencesFile";
const TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const PRIVATE = `${SOLID}privateTypeIndex`;
const PUBLIC = `${SOLID}publicTypeIndex`;
const encoder = new TextEncoder();

export type ContextDiscoveryReason =
  | "ambiguous_registration"
  | "registration_outside_pod"
  | "registration_container"
  | "malformed_registration"
  | "pointer_acl_untrusted"
  | "type_index_unreadable";

/** Fixed diagnostics: never expose a value from an untrusted registration. */
export class ContextDiscoveryError extends Error {
  constructor(readonly reason: ContextDiscoveryReason) {
    super(reason);
  }
}
function fail(reason: ContextDiscoveryReason): never {
  throw new ContextDiscoveryError(reason);
}
const documentUrl = (value: string) => {
  const url = new URL(value);
  url.hash = "";
  return url.href;
};

/** A strict private-index view over the current PodPort. The general client intentionally
 * drops unsafe hints and combines public/private indexes; this capability validates first
 * and hides public pointers so neither behaviour can cause a context fallback.
 */
export function contextTypeIndex(
  pod: PodPort,
  setup?: {
    create(
      url: string,
      body: Uint8Array,
      type: string,
      container: boolean,
    ): Promise<{ etag?: string }>;
    replacePointer(url: string, body: Uint8Array, ifMatch: string): Promise<{ etag?: string }>;
  },
) {
  const profileUrl = documentUrl(pod.webId);
  const profileReadUrl =
    podScopedUrlOrUndefined({ podRoot: pod.root }, profileUrl) !== undefined
      ? profileUrl
      : pod.webId;
  const preferences = new Set<string>();
  const indexes = new Set<string>();
  const publicPointers = new Map<string, import("@rdfjs/types").Term[]>();
  let matches = 0;
  let discovered: string | undefined;
  const pointer = (value: string) => {
    try {
      const url = requirePodScopedUrl({ podRoot: pod.root }, value);
      if (new URL(url).hash || new URL(url).pathname.endsWith("/")) fail("type_index_unreadable");
      return url;
    } catch {
      return fail("type_index_unreadable");
    }
  };
  const iris = (node: MemoryNode, predicate: string) =>
    [...node.terms(predicate)].map((term) => {
      if (term.termType !== "NamedNode") fail("malformed_registration");
      return term.value;
    });
  function inspect(dataset: Store, url: string) {
    for (const quad of dataset)
      if (quad.graph.termType !== "DefaultGraph") fail("type_index_unreadable");
    if (url === profileUrl || preferences.has(url)) {
      const owner = new MemoryNode(pod.webId, dataset, df);
      // The private-only view retains the RDF profile, but removes public discovery pointers.
      publicPointers.set(url, [...owner.terms(`${SOLID}publicTypeIndex`)]);
      owner.terms(`${SOLID}publicTypeIndex`).clear();
      if (url === profileUrl) {
        for (const value of iris(owner, PREFS)) preferences.add(pointer(value));
        if (preferences.size > 1) fail("ambiguous_registration");
      }
      for (const value of iris(owner, PRIVATE)) indexes.add(pointer(value));
      if (indexes.size > 1) fail("ambiguous_registration");
      // The general client memoizes by URL. Reject role aliases before its cache can
      // reuse an unvalidated profile/preferences graph as a private index.
      if (
        preferences.has(profileUrl) ||
        [...indexes].some((index) => index === profileUrl || preferences.has(index))
      )
        fail("type_index_unreadable");
    } else {
      if (!new MemoryNode(url, dataset, df).terms(TYPE).has(df.namedNode(`${SOLID}TypeIndex`)))
        fail("type_index_unreadable");
      for (const subject of dataset.getSubjects(null, null, null)) {
        const reg = new MemoryNode(subject, dataset, df);
        if (
          !iris(reg, `${SOLID}forClass`).some((iri) => canonicalize(iri) === SHARED_CONTEXT_CLASS)
        )
          continue;
        if (!reg.terms(TYPE).has(df.namedNode(`${SOLID}TypeRegistration`)))
          fail("malformed_registration");
        if (iris(reg, `${SOLID}forClass`).length !== 1) fail("malformed_registration");
        if (reg.terms(`${SOLID}instanceContainer`).size) fail("registration_container");
        const targets = iris(reg, `${SOLID}instance`);
        if (targets.length !== 1)
          fail(targets.length > 1 ? "ambiguous_registration" : "malformed_registration");
        const value = targets[0] as string;
        let target: string;
        try {
          target = requirePodScopedUrl({ podRoot: pod.root }, value);
        } catch {
          return fail("registration_outside_pod");
        }
        const parsed = new URL(target);
        if (parsed.hash || target !== value) fail("malformed_registration");
        if (parsed.pathname.endsWith("/")) fail("registration_container");
        // Count entries as well as locations; duplicate registrations are ambiguous too.
        if (++matches > 1) fail("ambiguous_registration");
        discovered = target;
      }
    }
  }
  const unsupported = (): never => {
    throw new Error("Unsupported context-index operation");
  };
  // No backend discovery occurs here: this is an RDF-document adapter, even for a portable
  // port. All actual reads/writes stay on that port, preserving its exact-create support.
  const unknown = <T>(detail: T) => ({ state: "unknown" as const, evidence: "PodPort", detail });
  const features: StorageClient["features"] = {
    protocol: "solid",
    liveUpdates: unknown({ channels: [] }),
    realtimeCollab: unknown({ protocols: [] }),
    serverSearch: unknown({}),
    typeIndex: unknown({ mode: "client" }),
    accessRequests: unknown({ profiles: [] }),
    accessGrants: unknown({ profiles: [] }),
    accessControl: unknown({ model: "none" }),
    versioning: unknown({}),
    trash: unknown({}),
    move: unknown({ native: false, containers: false, preservesIdentifier: null }),
    patch: unknown({ formats: {} }),
    resumableUploads: unknown(undefined),
    recursiveDelete: unknown(undefined),
    pagination: unknown(undefined),
    rdfConneg: unknown({ formats: ["text/turtle"] }),
  };
  const missing = (url: string) =>
    new StorageError("not-found", { url, method: "GET", status: 404 });
  async function verifyPointer(url: string, raw: PodReadResult) {
    try {
      if (
        raw.isContainer ||
        (raw.url && raw.url !== url) ||
        !(await verifyContextAcl(pod, url, raw))
      )
        fail("pointer_acl_untrusted");
    } catch {
      fail("pointer_acl_untrusted");
    }
  }
  async function write(
    url: string,
    dataset: DatasetCore | Iterable<import("@rdfjs/types").Quad>,
    ifMatch: string,
  ) {
    if (!setup || !strongWriteEtag(ifMatch))
      throw new Error("Context registration requires a strong ETag");
    // Register re-reads on conflicts. A foreign concurrent registration must stop setup.
    if (discovered && discovered !== new URL(SHARED_CONTEXT_PATH, pod.root).href)
      fail("ambiguous_registration");
    // Existing pointer documents belong to the owner. Verify their effective ACLs;
    // setup must never tighten or replace ACLs on resources it did not create.
    if (url !== profileUrl) {
      try {
        await verifyPointer(url, await pod.read(pointer(url), { redirect: "error" }));
      } catch {
        fail("pointer_acl_untrusted");
      }
    }
    const saved = new Store([...dataset]);
    for (const term of publicPointers.get(url) ?? [])
      new MemoryNode(pod.webId, saved, df).terms(`${SOLID}publicTypeIndex`).add(term);
    const body = encoder.encode(serializeBoundedTurtle(saved));
    const result =
      url === profileUrl
        ? await pod.write(pointer(url), body, "text/turtle", { ifMatch })
        : await setup.replacePointer(pointer(url), body, ifMatch);
    return { url, etag: result.etag ?? null, created: false };
  }
  const storage: StorageClient = {
    root: pod.root,
    protocol: "solid",
    features,
    isWithinStorage: (value) =>
      value === pod.webId ||
      value === profileUrl ||
      podScopedUrlOrUndefined({ podRoot: pod.root }, value) !== undefined,
    async readRdf(url) {
      const profile = url === profileUrl;
      let raw: PodReadResult;
      try {
        raw = await withPodDataAccess(pod, "profile-discovery", () =>
          // Request an in-pod profile by its document URL (fragments are never sent); an
          // off-pod WebID keeps the port's exact-identity exception.
          pod.read(profile ? profileReadUrl : pointer(url), {
            accept: "text/turtle",
            redirect: "error",
          }),
        );
      } catch (error) {
        // Linked preferences/indexes must be readable, including on 404. Only unlinked
        // conventional bootstrap destinations may be created by the registration client.
        if (
          setup &&
          !profile &&
          !preferences.has(url) &&
          !indexes.has(url) &&
          status(error) === 404
        )
          throw missing(url);
        return fail("type_index_unreadable");
      }
      if (
        raw.isContainer ||
        (raw.url && documentUrl(raw.url) !== url) ||
        raw.body.byteLength > MAX_CONTENT_BYTES
      )
        fail("type_index_unreadable");
      let dataset: Store;
      try {
        dataset = await parseBoundedRdf(
          new TextDecoder("utf-8", { fatal: true }).decode(raw.body),
          raw.contentType,
          url,
        );
      } catch {
        return fail("type_index_unreadable");
      }
      if (setup && url === new URL("settings/prefs.ttl", pod.root).href) preferences.add(url);
      // The client may read documents again during a retry; reset per index observation.
      if (!profile && !preferences.has(url)) {
        matches = 0;
        discovered = undefined;
      }
      inspect(dataset, url);
      // Profiles are expected to be public; private discovery pointers need proven
      // owner-only mutation authority even when the eventual context ACL is safe.
      if (!profile) await verifyPointer(url, raw);
      return { url, etag: raw.etag ?? null, contentType: "text/turtle", dataset };
    },
    writeRdf: (url, dataset, opts) => write(url, dataset, opts.ifMatch),
    async create(parent, body, opts) {
      if (!setup || !opts?.name) return unsupported();
      const url = requirePodScopedUrl(
        { podRoot: pod.root },
        new URL(encodeURIComponent(opts.name), parent).href +
          (opts.kind === "container" ? "/" : ""),
      );
      const bytes =
        body === null
          ? new Uint8Array()
          : typeof body === "string"
            ? encoder.encode(body)
            : body instanceof Uint8Array
              ? body
              : unsupported();
      const result = await setup.create(
        url,
        bytes,
        opts.contentType ?? "text/turtle",
        opts.kind === "container",
      );
      return { url, etag: result.etag ?? null, created: true };
    },
    async head(url) {
      const target = requirePodScopedUrl({ podRoot: pod.root }, url);
      // pod-type-index inspects every mutation destination's Link evidence for auxiliary
      // resources, so expose the port's governing associations as storage-client links.
      const metadata = target === pod.root || pod.head ? await pod.head?.(target) : undefined;
      if (metadata?.aclError) throw new Error("acl_unverifiable");
      const links = new Map<string, { target: string; params: Record<string, string> }[]>();
      const add = (rel: string, value: string) =>
        links.set(rel, [...(links.get(rel) ?? []), { target: value, params: {} }]);
      if (metadata?.acl) add("acl", metadata.acl);
      for (const value of metadata?.acr ?? []) add("acr", value);
      for (const value of metadata?.describedby ?? []) add("describedby", value);
      const observed = {
        url: target,
        links,
        metadataUrl: metadata?.describedby?.[0] ?? null,
        contentType: null,
      };
      if (target === pod.root) {
        // Bootstrap must retain the Type Index client's root Write+Control precondition.
        const user = parseWacAllow(metadata?.wacAllow ?? "")?.user ?? [];
        // Servers with ACP may send no such header. There the rules must give the root to the
        // owner alone; whether this session may write to it, the server decides.
        const proven = !!metadata && metadata.wacAllow === undefined && advertisesAcp(metadata);
        if (proven) await requireAcpPrivate(pod, target);
        return {
          ...observed,
          allow: {
            write: proven || user.includes("write"),
            control: proven || user.includes("control"),
          },
        } as unknown as Awaited<ReturnType<StorageClient["head"]>>;
      }
      try {
        await pod.read(target, { redirect: "error" });
      } catch (error) {
        if (status(error) === 404) throw missing(url);
        throw error;
      }
      return { ...observed, allow: null } as unknown as Awaited<ReturnType<StorageClient["head"]>>;
    },
    list: unsupported,
    listAll: unsupported,
    read: unsupported,
    write: unsupported,
    patch: unsupported,
    move: unsupported,
    delete: unsupported,
    metadata: unsupported,
    setMetadata: unsupported,
    parentOf: unsupported,
  };
  const client = createTypeIndex({ storage, features, profile: pod.webId });
  return {
    protectedUrls: () => [...preferences, ...indexes],
    async discover() {
      return (await client.find(SHARED_CONTEXT_CLASS))[0];
    },
    async register(url: string) {
      matches = 0;
      discovered = undefined;
      try {
        await client.register(SHARED_CONTEXT_CLASS, { instance: url }, { index: "private" });
      } finally {
        noteRegistrationWrite();
      }
    },
  };
}

/** Nothing is registered, or nothing can be known without an owner. */
export const NONE_REGISTERED: WithheldPlaces = { contexts: [], health: [], healthIndexes: [] };

let registrationWrites = 0;
/**
 * Count a write this process made that could change what the owner's private Type Index
 * registers (a registration, or any generic write or delete). Cached withholding lists
 * discovered before the latest such write are discarded.
 */
export function noteRegistrationWrite(): void {
  registrationWrites += 1;
}
/** @internal The number of registration-affecting writes so far, for cache validation. */
export function registrationWriteCount(): number {
  return registrationWrites;
}

/** The owner's profile could not be read, so no private Type Index can be consulted. */
export class ProfileUnavailableError extends Error {
  constructor() {
    super("profile unavailable");
  }
}

// AUTHORED-BY Claude Opus 5.6
/** Classes whose registered places hold health data: the Suite's own, and those health_query knows. */
const HEALTH_NAMESPACES = [NS.HEALTH, NS.HEALTH_DIET, NS.POD_HEALTH, "http://hl7.org/fhir/"];
function isHealthClass(iri: string): boolean {
  const known = canonicalize(iri);
  return (
    known === `${NS.SCHEMA}MedicalCondition` || HEALTH_NAMESPACES.some((ns) => known.startsWith(ns))
  );
}

/**
 * Every place the owner's Type Indexes register that generic tools withhold: what the private
 * index could select as the shared context, and what any index registers for health data. Read
 * permissively (sst-ofi follow-up). Strict discovery refuses ambiguous, container, malformed,
 * outside-pod and ACL-untrusted registrations; generic reads still have to withhold what such a
 * registration names. This view follows every preferences and private-index pointer the profile
 * and preferences carry inside the pod (off-pod pointers are skipped, as search seeding skips
 * them), through the pod-scoped redirects search seeding follows, and returns
 * each `solid:instance` and `solid:instanceContainer` of any registration `forClass`
 * SharedContext (canonical or a legacy alias) or a health class, and the health folder of any
 * connector (whatever class it registers: a Fitbit reading is a schema:PropertyValue). A public index is read for health
 * only: a shared context registered there is never selected. A missing pointer document (404/410) registers
 * nothing. A profile that cannot be read throws ProfileUnavailableError; any other read or parse
 * failure throws, because what that document registers cannot be known. The result only ever
 * widens what generic reads refuse; it never selects a context for `context_read`.
 */
export async function registeredCandidates(pod: PodPort): Promise<WithheldPlaces> {
  const read = async (url: string): Promise<Store | undefined> => {
    let raw: PodReadResult;
    try {
      raw = await withPodDataAccess(pod, "profile-discovery", () =>
        pod.read(url, { accept: "text/turtle, application/ld+json;q=0.9" }),
      );
    } catch (error) {
      if ([404, 410].includes(status(error) ?? 0)) return undefined;
      throw error;
    }
    if (raw.body.byteLength > MAX_CONTENT_BYTES) throw new Error("context candidates too large");
    return parseBoundedRdf(
      new TextDecoder("utf-8", { fatal: true }).decode(raw.body),
      mediaType(raw.contentType || "text/turtle"),
      raw.url ?? url,
    );
  };
  const named = (node: MemoryNode, predicate: string) =>
    [...node.terms(predicate)].flatMap((term) =>
      term.termType === "NamedNode" ? [documentUrl(term.value)] : [],
    );
  // Read the profile as strict discovery does: an off-pod WebID keeps its exact identity.
  const profileUrl = documentUrl(pod.webId);
  let profile: Store | undefined;
  try {
    profile = await read(
      podScopedUrlOrUndefined({ podRoot: pod.root }, profileUrl) !== undefined
        ? profileUrl
        : pod.webId,
    );
  } catch {
    throw new ProfileUnavailableError();
  }
  if (!profile) return NONE_REGISTERED;
  const owner = new MemoryNode(pod.webId, profile, df);
  // Pointers outside the pod (normal for an off-pod WebID whose preferences or index live on the
  // WebID host) are skipped, as search seeding skips them: pod.read refuses them, and neither
  // this server nor context_read can reach what they register. An in-pod pointer that cannot be
  // read still fails closed.
  const inPod = (urls: string[]) =>
    urls.flatMap((url) => podScopedUrlOrUndefined({ podRoot: pod.root }, url) ?? []);
  const indexes = new Set(inPod(named(owner, PRIVATE)));
  // Search seeding skips a public pointer into a protected area too: nothing there is an index.
  const publicOnes = (node: MemoryNode) =>
    inPod(named(node, PUBLIC)).filter((url) => {
      try {
        requireGenericPodAccess(pod, url, false, true);
        return true;
      } catch {
        return false;
      }
    });
  const publicIndexes = new Set(publicOnes(owner));
  for (const preferences of new Set(inPod(named(owner, PREFS)))) {
    const dataset = await read(preferences);
    if (!dataset) continue;
    const node = new MemoryNode(pod.webId, dataset, df);
    for (const index of inPod(named(node, PRIVATE))) indexes.add(index);
    for (const index of publicOnes(node)) publicIndexes.add(index);
  }
  const contexts = new Set<string>();
  const health = new Set<string>();
  const healthIndexes = new Set<string>();
  for (const index of new Set([...indexes, ...publicIndexes])) {
    const dataset = await read(index);
    if (!dataset) continue;
    for (const subject of dataset.getSubjects(null, null, null)) {
      const reg = new MemoryNode(subject, dataset, df);
      const classes = [...reg.terms(`${SOLID}forClass`)].map((term) => term.value);
      const kinds: Set<string>[] = [];
      if (indexes.has(index) && classes.some((iri) => canonicalize(iri) === SHARED_CONTEXT_CLASS))
        kinds.push(contexts);
      if (classes.some(isHealthClass)) {
        kinds.push(health);
        healthIndexes.add(index);
      }
      // Any value, named or literal, that resolves to a URL is withheld: over-withholding is safe.
      for (const predicate of [`${SOLID}instance`, `${SOLID}instanceContainer`])
        for (const term of reg.terms(predicate)) {
          try {
            const place = new URL(term.value, index).href;
            for (const kind of kinds) kind.add(place);
            // Its path is refused whatever its class. Naming the folder here also protects the
            // access rules that govern it, wherever the server keeps them.
            const area = connectorHealthArea(pod, place);
            if (area) health.add(area);
          } catch {
            // Not a usable URL: it cannot name a pod document.
          }
        }
    }
  }
  return { contexts: [...contexts], health: [...health], healthIndexes: [...healthIndexes] };
}
