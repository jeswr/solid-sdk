// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
/** The sole projection from caller-authorized PodPort data to public pod output. */
import { isContainerUrl } from "@jeswr/guarded-fetch";
import { PrivateWriteError } from "@jeswr/pkg-memory";
import {
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  RequiredAs,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { podScopedUrlOrUndefined, requirePodScopedUrl, requirePodScopedWriteUrl } from "./auth.js";
import { parseBoundedRdf, serializeBoundedTurtle } from "./bounded-rdf.js";
import { listedContainer } from "./container-listing.js";
import { requireContainerCreationBody } from "./container-mutation.js";
import { MAX_CONTENT_BYTES, mediaType, RDF_MEDIA_TYPES, resourceTitle } from "./content.js";
import {
  contextTypeIndex,
  NONE_REGISTERED,
  noteRegistrationWrite,
  ProfileUnavailableError,
  registeredCandidates,
  registrationWriteCount,
  SHARED_CONTEXT_PATH,
} from "./context-discovery.js";
import { EverydayToolError } from "./everyday/error.js";
import {
  AUXILIARY_MUTATION_DENIED,
  MUTATION_DISCOVERY_UNAVAILABLE,
  requireDataMutationMetadata,
  requireDataMutationPath,
  requireWriteConditions,
  WRITE_CONFLICT,
  WRITE_ETAG_REQUIRED,
} from "./generic-mutation.js";
import {
  governingAuxiliaries,
  HEALTH_DATA_DENIED,
  PERSONAL_DATA_DENIED,
  requireAuxiliaryMutationAccess,
  requireContextMutationAccess,
  requireGenericPodAccess,
  requireRegisteredReadAccess,
  TYPE_INDEX_UNREADABLE,
  type WithheldPlaces,
} from "./personal-data.js";
import type { PodChild, SearchMatch } from "./pod.js";
import {
  podReadMode,
  withPodDataAccess,
  withPodReadLimits,
  withPodReadMode,
} from "./pod-operation.js";
import {
  isFetchPodRead,
  type PodConditions,
  type PodHeadResult,
  type PodPort,
  type PodReadOptions,
  type PodReadResult,
} from "./pod-port.js";

const LDP = "http://www.w3.org/ns/ldp#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const CONTAINER_ACCEPT = "text/turtle, application/ld+json;q=0.9, application/lws+json;q=0.8";

class ListedResource extends TermWrapper {
  set name(value: string) {
    RequiredAs.object(this, "http://purl.org/dc/terms/title", value, LiteralFrom.string);
  }
  set size(value: number) {
    RequiredAs.object(this, "http://www.w3.org/ns/posix/stat#size", value, LiteralFrom.integer);
  }
  set modified(value: Date) {
    RequiredAs.object(this, "http://purl.org/dc/terms/modified", value, LiteralFrom.dateTime);
  }
  get types() {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  get contains() {
    return SetFrom.subjectPredicate(
      this,
      `${LDP}contains`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}

function documentUrl(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  return parsed.href;
}

/**
 * One operation, one caller/purpose-bound port. Successful reads authorize output;
 * list entries and search hits are only candidates. Never retain this object
 * on a server or recover the port's underlying transport. In particular, a later
 * request must see decorators installed after server construction.
 */
export class PodOutput {
  private readonly authorized = new Set<string>();
  private readonly decisions = new Map<string, boolean>();

  constructor(
    private readonly pod: PodPort,
    private readonly personal = false,
    // Structured writers own their target layout; generic model mutations must discover context.
    private readonly contextGuard = true,
  ) {}

  private target(url: string, mutation = false): string {
    if (!this.personal) requireGenericPodAccess(this.pod, url, mutation);
    return (mutation ? requirePodScopedWriteUrl : requirePodScopedUrl)(
      { podRoot: this.pod.root },
      url,
    );
  }

  private operation<T>(operation: () => T): T {
    return withPodDataAccess(this.pod, this.personal, operation);
  }

  /** Scope and personal-area filtering for listings and Type Index discovery. */
  candidate(url: string): string | undefined {
    const scoped = podScopedUrlOrUndefined({ podRoot: this.pod.root }, url);
    if (!scoped) return undefined;
    try {
      return this.target(scoped);
    } catch {
      return undefined;
    }
  }

  /** Metadata inspection never authorizes disclosure of resource contents. */
  async head(url: string): Promise<PodHeadResult> {
    return withPodReadLimits(async () => {
      const target = this.target(url);
      return (await this.operation(() => this.pod.head?.(target))) ?? {};
    });
  }

  async read(url: string, options?: PodReadOptions): Promise<PodReadResult> {
    return withPodReadLimits(async () => {
      const target = this.target(url);
      const result = await this.operation(() => this.pod.read(target, options));
      // Portable ports bound their own backend allocations. Fetch can cap their
      // already-authorized bytes at output; projection checks require a full,
      // bounded result. Native fetch prefixes may carry one overflow byte.
      const cap = MAX_CONTENT_BYTES + (podReadMode() === "fetch" ? 1 : 0);
      if (podReadMode() !== "fetch-complete" && result.body.byteLength > cap)
        throw new Error("Resource exceeds the bounded read limit.");
      const finalUrl = this.target(result.url ?? target);
      if (options?.redirect === "error" && finalUrl !== target)
        throw new Error("Refusing a resource redirect");
      let output = result;
      // A redirect/alias is a separate resource, subject to the same purpose check.
      if (!isFetchPodRead(this.pod.read) && documentUrl(finalUrl) !== documentUrl(target)) {
        const final = await this.operation(() => this.pod.read(finalUrl, options));
        this.target(final.url ?? finalUrl);
        if (podReadMode() !== "fetch-complete" && final.body.byteLength > cap)
          throw new Error("Resource exceeds the bounded read limit.");
        if (documentUrl(final.url ?? finalUrl) !== documentUrl(finalUrl))
          throw new Error("pod-scope violation: ambiguous resource alias");
        // The canonical read is authoritative: a decorator may redact it differently.
        output = {
          ...final,
          url: finalUrl,
          ...(result.isContainer || final.isContainer ? { isContainer: true } : {}),
        };
      }
      // RDF can identify a slashless container alias even when the backend has
      // no URL/type metadata. Check that identity before authorizing descriptions
      // or filename-only search hits; ordinary document links remain untouched.
      if (!this.personal && RDF_MEDIA_TYPES.has(mediaType(output.contentType))) {
        try {
          const dataset = await parseBoundedRdf(
            new TextDecoder().decode(output.body),
            mediaType(output.contentType),
            finalUrl,
          );
          const identity = listedContainer(dataset, finalUrl);
          if (identity) this.target(identity);
        } catch (error) {
          if (isWithheld(error)) throw error;
          // Parsing/output paths own malformed/oversized RDF. A successful raw
          // read can still authorize a filename, as with other non-RDF data.
        }
      }
      this.authorized.add(documentUrl(target));
      this.authorized.add(documentUrl(finalUrl));
      return output;
    });
  }

  private async allows(url: string): Promise<boolean> {
    const scoped = this.candidate(url);
    if (!scoped) return false;
    const doc = documentUrl(scoped);
    if (this.authorized.has(doc)) return true;
    const previous = this.decisions.get(doc);
    if (previous !== undefined) return previous;
    try {
      await withPodReadMode(isFetchPodRead(this.pod.read) ? "authorization" : "complete", () =>
        this.read(doc),
      );
      this.decisions.set(doc, true);
      return true;
    } catch {
      this.decisions.set(doc, false);
      return false;
    }
  }

  /** Explicit resource envelopes only; document contents never enter this check. */
  async resource<T extends { url: string }>(resource: T): Promise<T | undefined> {
    return withPodReadLimits(async () =>
      (await this.allows(resource.url)) ? resource : undefined,
    );
  }

  async children(url: string): Promise<PodChild[]> {
    return withPodReadLimits(async () => {
      const target = this.target(url);
      // Names alone can disclose what a registered place holds, so check before listing it.
      const places = this.personal ? NONE_REGISTERED : await withheldPlaces(this.pod);
      requireRegisteredReadAccess(target, places);
      if (!this.authorized.has(documentUrl(target)))
        await this.read(target, { accept: CONTAINER_ACCEPT });
      const children: PodChild[] = [];
      for (const entry of await this.candidates(target)) {
        const scoped = podScopedUrlOrUndefined({ podRoot: this.pod.root }, entry.url);
        if (!scoped || withheld(scoped, places) || !(await this.allows(scoped))) continue;
        children.push({
          url: scoped,
          name: entry.name ?? resourceTitle(scoped),
          isContainer: entry.isContainer,
          type: entry.type ?? [],
          ...(entry.mimeType === undefined ? {} : { mimeType: entry.mimeType }),
          ...(entry.size === undefined ? {} : { size: entry.size }),
          ...(entry.modified === undefined ? {} : { modified: entry.modified }),
        });
      }
      return children;
    });
  }

  /** Discovery is untrusted: omit protected entries before any candidate read. */
  async candidates(url: string): Promise<PodChild[]> {
    const target = this.target(url);
    const children: PodChild[] = [];
    for (const entry of await this.operation(() => this.pod.list(target))) {
      const scoped = this.candidate(entry.url);
      if (!scoped) continue;
      children.push({
        ...entry,
        url: scoped,
        name: entry.name ?? resourceTitle(scoped),
        type: entry.type ?? [],
      });
    }
    return children;
  }

  private async contextMutation(url: string): Promise<void> {
    if (this.personal || !this.contextGuard || !this.pod.webId) return;
    try {
      await withPodReadLimits(async () => {
        const index = contextTypeIndex(this.pod);
        const conventional = new URL(SHARED_CONTEXT_PATH, this.pod.root).href;
        let context: string | undefined;
        let discovered = true;
        try {
          context = await index.discover();
        } catch {
          // Failed discovery already makes context_read refuse, so a write elsewhere cannot
          // steer the context. Keep denying everything discovery identified (pointers read
          // so far, the profile and the conventional path) and let unrelated targets proceed.
          discovered = false;
        }
        const protectedUrls = [
          ...index.protectedUrls(),
          context ?? conventional,
          ...(discovered ? [] : [conventional]),
        ];
        const profile = podScopedUrlOrUndefined(
          { podRoot: this.pod.root },
          this.pod.webId.split("#")[0] as string,
        );
        if (!discovered && profile) protectedUrls.push(profile);
        // Asked together, as in governingAuxiliaries: any failure still denies the mutation.
        const answers = await Promise.all(
          [...new Set(protectedUrls)].map(async (target) => this.pod.head?.(target)),
        );
        for (const metadata of answers) {
          if (metadata?.aclError) throw new Error(PERSONAL_DATA_DENIED);
          // Protect every governing association (WAC ACL, ACP ACRs, describedby, linkset).
          const auxiliaries = metadata?.auxiliaryResources ?? [
            ...(metadata?.acl ? [metadata.acl] : []),
            ...(metadata?.acr ?? []),
            ...(metadata?.describedby ?? []),
          ];
          for (const auxiliary of auxiliaries)
            protectedUrls.push(requirePodScopedUrl({ podRoot: this.pod.root }, auxiliary));
        }
        requireContextMutationAccess(this.pod, url, protectedUrls);
      });
    } catch {
      throw new Error(PERSONAL_DATA_DENIED);
    }
  }

  /** Registered health data, and the indexes registering it, can't be changed; returns the places. */
  private async healthMutation(url: string): Promise<readonly string[]> {
    if (!this.contextGuard) return [];
    let places: WithheldPlaces;
    try {
      places = await withheldPlaces(this.pod);
    } catch {
      // As for the shared context: replacing anything still needs a version from a read, and
      // reads refuse while the registrations are unknown.
      return [];
    }
    requireContextMutationAccess(this.pod, url, places.healthIndexes);
    try {
      requireContextMutationAccess(this.pod, url, places.health);
    } catch {
      throw new Error(HEALTH_DATA_DENIED);
    }
    return places.health;
  }

  async write(
    url: string,
    body: Uint8Array,
    contentType: string,
    cond: PodConditions,
    guard?: (
      send: () => Promise<{ etag?: string }>,
      metadata?: PodHeadResult,
    ) => Promise<{ etag?: string }>,
  ) {
    return this.mutate(url, async (target) => {
      let metadata: PodHeadResult | undefined;
      if (!this.personal) {
        metadata = await this.mutationMetadata(target);
        requireWriteConditions(cond);
        if (cond.ifNoneMatch === "*" && metadata.exists === true)
          throw new Error(WRITE_ETAG_REQUIRED);
        await requireContainerCreationBody(target, body, contentType);
      }
      try {
        const send = () => this.pod.write(target, body, contentType, cond);
        return await (guard ? guard(send, metadata) : send());
      } finally {
        noteRegistrationWrite();
      }
    });
  }

  async delete(url: string, cond?: PodConditions): Promise<void> {
    return this.mutate(url, async (target) => {
      if (!this.personal) await this.mutationMetadata(target);
      try {
        return await this.pod.delete(target, cond);
      } finally {
        noteRegistrationWrite();
      }
    });
  }

  private async mutate<T>(url: string, operation: (target: string) => Promise<T>): Promise<T> {
    const target = this.target(url, true);
    if (this.personal) return this.operation(() => operation(target));
    // Generic mutations must not touch the discovered shared context or its ACL.
    await this.contextMutation(target);
    const health = await this.healthMutation(target);
    let auxiliaries: ReadonlySet<string>;
    try {
      // Discovery inspects protected metadata internally, without disclosing its contents.
      auxiliaries = await withPodReadLimits(() =>
        withPodDataAccess(this.pod, true, () => governingAuxiliaries(this.pod, health)),
      );
    } catch {
      throw new Error(PERSONAL_DATA_DENIED);
    }
    requireAuxiliaryMutationAccess(target, auxiliaries);
    requireDataMutationPath(url);
    // Keep the discovered governing associations active through metadata and mutation.
    return withPodDataAccess(this.pod, false, () => operation(target), auxiliaries);
  }

  private async mutationMetadata(target: string): Promise<PodHeadResult> {
    requireDataMutationPath(target);
    try {
      return await withPodReadLimits(async () => {
        const parent = new URL(new URL(target).pathname.endsWith("/") ? "../" : ".", target).href;
        if (!this.pod.head) throw new Error();
        // Use the current port and data-access context, including decorators.
        const { pod } = this;
        const [metadata, parentMetadata] = await Promise.all([
          pod.head?.(target),
          pod.head?.(this.target(parent)),
        ]);
        if (!metadata || !parentMetadata) throw new Error();
        requireDataMutationMetadata(target, metadata);
        requireDataMutationMetadata(target, parentMetadata);
        return metadata;
      });
    } catch (error) {
      if (error instanceof Error && error.message === AUXILIARY_MUTATION_DENIED) throw error;
      throw new Error(MUTATION_DISCOVERY_UNAVAILABLE);
    }
  }

  /** A search name, snippet and URL are one authorized resource description. */
  async match(match: SearchMatch): Promise<SearchMatch> {
    const permitted = await this.resource(match);
    if (!permitted) throw new Error("purpose denied");
    return permitted;
  }

  /** Rebuild membership and server-managed descriptions for authorized children only. */
  private async container(url: string): Promise<Store> {
    const children = await this.children(url);
    const dataset = new Store();
    const container = new ListedResource(url, dataset, DataFactory);
    for (const type of ["Resource", "Container", "BasicContainer"]) container.types.add(LDP + type);
    for (const child of children) {
      container.contains.add(child.url);
      const resource = new ListedResource(child.url, dataset, DataFactory);
      resource.types.add(`${LDP}Resource`);
      for (const type of child.type) resource.types.add(type);
      resource.name = child.name;
      if (child.size !== undefined) resource.size = child.size;
      if (child.modified !== undefined) resource.modified = new Date(child.modified);
      if (child.isContainer) {
        resource.types.add(`${LDP}Container`);
        resource.types.add(`${LDP}BasicContainer`);
      }
    }
    return dataset;
  }

  async containerRdf(
    url: string,
    read: PodReadResult,
    dataset?: Store,
  ): Promise<Store | undefined> {
    return withPodReadLimits(async () => {
      this.target(url);
      const finalUrl = this.target(read.url ?? url);
      // Recognize containers before interpreting or returning any server-rendered body.
      const identity = dataset && listedContainer(dataset, finalUrl);
      const containerAddress = (address: string) =>
        isContainerUrl(address) ||
        new URL(address).pathname === new URL(this.pod.root).pathname.slice(0, -1);
      // Either end of an alias, response type links, and RDF membership identify
      // a container. Never interpret a non-RDF listing as ordinary document data.
      if (containerAddress(url) || containerAddress(finalUrl) || read.isContainer || identity) {
        const containerUrl = identity ? this.target(identity) : finalUrl;
        if (!(await this.allows(containerUrl))) throw new Error("purpose denied");
        return this.container(containerUrl);
      }
      return undefined;
    });
  }

  async rdf(url: string, read: PodReadResult, dataset: Store): Promise<Store> {
    // An authorized document owns all of its links, literals and descriptions.
    return (await this.containerRdf(url, read, dataset)) ?? dataset;
  }

  /** All byte/text resource paths use this before choosing an MCP representation. */
  async representation(url: string, read: PodReadResult): Promise<PodReadResult> {
    return withPodReadLimits(async () => {
      const contentType = mediaType(read.contentType);
      let projected = await this.containerRdf(url, read);
      if (!projected && RDF_MEDIA_TYPES.has(contentType)) {
        const dataset = await parseBoundedRdf(
          new TextDecoder().decode(read.body),
          contentType,
          read.url ?? url,
        );
        projected = await this.containerRdf(url, read, dataset);
      }
      return projected
        ? {
            body: new TextEncoder().encode(serializeBoundedTurtle(projected)),
            contentType: "text/turtle",
            ...(read.url ? { url: read.url } : {}),
          }
        : read;
    });
  }
}

/**
 * Every document the owner's private Type Index registers as the shared context, and every place
 * any of their Type Indexes registers for health data, wherever they live. The conventional `agent/context/` path is reserved by every generic operation; a
 * registration elsewhere must not let generic reads bypass context_read's ACL checks and
 * redaction (sst-ofi). Withholding fails closed: it does not depend on strict discovery, which
 * refuses ambiguous, container, malformed or outside-pod registrations and untrusted pointer
 * ACLs, but reads the private Type Index permissively and withholds every instance any
 * SharedContext registration names. When a preferences or private-index document the profile
 * names cannot be read (other than 404/410), this throws a fixed diagnostic of its own so
 * the caller refuses. Without an owner WebID, or when the profile itself cannot be read, there is
 * no private Type Index to consult and nothing is withheld beyond the reserved path.
 */
export async function withheldPlaces(pod: PodPort, session: object = pod): Promise<WithheldPlaces> {
  if (!pod.webId) return NONE_REGISTERED;
  const cached = contextDiscoveryCache.get(session);
  const now = Date.now();
  if (
    cached &&
    cached.root === pod.root &&
    cached.webId === pod.webId &&
    cached.writes === registrationWriteCount() &&
    now >= cached.at &&
    now - cached.at < CONTEXT_DISCOVERY_TTL_MS
  )
    return cached.places;
  contextDiscoveryCache.delete(session);
  const writes = registrationWriteCount();
  let places: WithheldPlaces;
  try {
    places = Object.freeze(await withPodReadLimits(() => registeredCandidates(pod)));
  } catch (error) {
    if (error instanceof ProfileUnavailableError) return NONE_REGISTERED;
    throw new Error(TYPE_INDEX_UNREADABLE);
  }
  // A write that landed during discovery may have changed the index after it was read.
  if (writes === registrationWriteCount())
    contextDiscoveryCache.set(session, {
      root: pod.root,
      webId: pod.webId,
      at: now,
      writes,
      places,
    });
  return places;
}

/**
 * How long one session reuses a completed discovery of its registered shared contexts
 * ("cache context-withholding discovery"). Only a complete discovery is reused: a refusal
 * (any unreadable in-pod pointer or index) and an unreadable profile are never cached, so
 * every such call reads again and still fails closed. A write or delete through this server,
 * or a context registration, discards every cached list at once. A registration another client
 * adds is honoured at the latest when the window ends.
 */
export const CONTEXT_DISCOVERY_TTL_MS = 10_000;
const contextDiscoveryCache = new WeakMap<
  object,
  { root: string; webId: string; at: number; writes: number; places: WithheldPlaces }
>();

const isWithheld = (error: unknown) =>
  error instanceof Error && [PERSONAL_DATA_DENIED, HEALTH_DATA_DENIED].includes(error.message);
function withheld(url: string, places: WithheldPlaces): boolean {
  try {
    requireRegisteredReadAccess(url, places);
    return false;
  } catch {
    return true;
  }
}

/** Refuse generic disclosure of a registered place (request or final URL). */
export async function withholdRegistered(
  pod: PodPort,
  urls: readonly (string | undefined)[],
  session: object = pod,
): Promise<void> {
  // What the address alone rules out is refused before anything is requested.
  for (const url of urls) if (url !== undefined) requireGenericPodAccess(pod, url);
  const places = await withheldPlaces(pod, session);
  for (const url of urls) if (url !== undefined) requireRegisteredReadAccess(url, places);
}

/** Fixed setup diagnostics. They name configuration and fixed pod paths, never values. */
export const MEMORY_LOCK_UNCONFIRMED =
  "The pod did not confirm ownership of the memory write lock. Check the lock before trying again.";
export const MEMORY_LOCK_BUSY =
  "The memory write lock is in use. Wait before trying again. If this continues, ask the pod owner to check the lock.";
export const MEMORY_LOCK_RELEASE_UNCONFIRMED =
  "Your memory change was saved, but the pod did not confirm release of the memory write lock. Do not repeat this change. Check the lock before saving more.";
export const MEMORY_REMOVAL_UNCONFIRMED =
  "The pod did not confirm that the memory was removed. Check the memory before trying again.";
export const CLIENT_IRI_REQUIRED =
  "Personal tools require a configured client IRI: set SOLID_MCP_CLIENT_IRI (or config clientIri) for the stdio CLI, or clientInfo.clientId when embedding the server";
export const POLICY_MISSING =
  "Personal data policy missing: private/pkg/mcp-policy.ttl does not exist and this call cannot create it. Call memory_remember once on a writable server (readOnly:false) to create the default policy";
export const CHAT_ACP_UNVERIFIED =
  "Chat protection unavailable. Ask the pod owner to check that the ACP rules for the chat and its parent folders allow only the owner, then try again.";
// AUTHORED-BY Claude Opus 5.5
/** chat_save refused by solid-chat-interop's typed ChatRepairPendingError (sst-7427).
 * Fixed strings: the reason and the owner's next step, never a URL or chat text. */
export const CHAT_REPAIR_REQUIRED =
  "Chat repair pending (CHAT_REPAIR_PENDING, reason repair-required): this conversation has an unfinished archive redaction repair, so chat_save writes nothing. The pod owner runs `solid-capture redact-archive` (ChatWriter.migrateRedaction()) to finish it, then retries chat_save.";
// Review dec16-L6 finding 6: the reader is usually an agent, so this names no reset method or
// call signature; the owner-only procedure lives in the solid-chat-interop README.
export const CHAT_RESET_REQUIRED =
  'Chat repair pending (CHAT_REPAIR_PENDING, reason reset-required): this conversation\'s archive redaction repair is stale and cannot finish, so chat_save writes nothing. Only the pod owner can resolve it. Ask the pod owner; see the solid-chat-interop README, "Resetting a stale repair".';

/** Map solid-chat-interop's ChatRepairPendingError by its stable code and reason
 * (not instanceof: a second package instance must map the same way). */
function chatRepairPendingMessage(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const { code, reason } = error as { code?: unknown; reason?: unknown };
  if (code !== "CHAT_REPAIR_PENDING") return undefined;
  return reason === "reset-required" ? CHAT_RESET_REQUIRED : CHAT_REPAIR_REQUIRED;
}

/** Public diagnostics are fixed strings: backend errors may contain rejected values. */
export function podOutputError(error: unknown): Error {
  if (error instanceof PrivateWriteError) return new PrivateWriteError(error.removed);
  // Composed for the assistant by the everyday tools, never from a backend error.
  if (error instanceof EverydayToolError) return error;
  const repair = chatRepairPendingMessage(error);
  if (repair) return new Error(repair);
  const message = error instanceof Error ? error.message : String(error);
  if ([CLIENT_IRI_REQUIRED, POLICY_MISSING, CHAT_ACP_UNVERIFIED].includes(message))
    return new Error(message);
  if ([PERSONAL_DATA_DENIED, HEALTH_DATA_DENIED, TYPE_INDEX_UNREADABLE].includes(message))
    return new Error(message);
  if (message === "Shared chat ACL documents cannot be replaced")
    return new Error(
      "Chat protection unavailable. Ask the pod owner to give this chat item its own private access rules without changing access to other items, then try again.",
    );
  if (
    [
      "Audit protection unavailable",
      "Memory protection unavailable",
      "Chat protection unavailable",
    ].includes(message)
  )
    return new Error(
      `${message}. Ask the pod owner to check that the folder and its contents are private and the server can read the access rules, then try again.`,
    );
  if (
    [
      MEMORY_LOCK_UNCONFIRMED,
      MEMORY_LOCK_BUSY,
      MEMORY_LOCK_RELEASE_UNCONFIRMED,
      MEMORY_REMOVAL_UNCONFIRMED,
    ].includes(message)
  )
    return new Error(message);
  if (
    [
      AUXILIARY_MUTATION_DENIED,
      MUTATION_DISCOVERY_UNAVAILABLE,
      WRITE_ETAG_REQUIRED,
      WRITE_CONFLICT,
    ].includes(message)
  )
    return new Error(message);
  if (/purpose denied/i.test(message)) return new Error("purpose denied");
  if (/grant denied/i.test(message)) return new Error("grant denied");
  if (/pod-scope/i.test(message)) return new Error("pod-scope violation");
  if (/read-only|write disabled/i.test(message))
    return new Error("write disabled: server is read-only");
  if (/redirect/i.test(message)) return new Error("Refusing a resource redirect");
  if (/unauthenticated|forbidden|HTTP (401|403)/i.test(message))
    return new Error("unauthenticated/forbidden — supply an authenticated fetch");
  if (["offline", "unreadable", "Non-finite JSON numbers are unsupported."].includes(message))
    return new Error(message);
  return new Error("Pod operation failed");
}
