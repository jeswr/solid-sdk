// AUTHORED-BY Claude Opus 5.5
// The requester's side of an access request (suite shell §6 "Request access"): write one ODRL
// request to the resource owner's ldp:inbox, in exactly the shape `listRequests()` projects and
// `decide()` approves. The requester's session credentials never leave the target's storage.
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { isHttpIri } from "@jeswr/rdf-serialize";
import { policyToRdf } from "@jeswr/solid-odrl";
import { resolveStorageDescription } from "@jeswr/storage-capabilities";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { roleFor } from "./acl.js";
import { agentUrl, httpUrl, publicHttpsUrl, publicTransport, read, transport } from "./http.js";
import type { RequestMode } from "./inbox.js";
import { set, turtle } from "./rdf.js";
import { DCT, DPV, FOAF, LDP } from "./vocab.js";

/** Longest requester-written text a request carries, in UTF-16 code units. */
export const MAX_REQUEST_TEXT = 1000;

export type AccessRequestErrorCode = "invalid" | "no-inbox" | "forbidden" | "failed";

/** Why an access request was not sent. Nothing was written unless `code` is "failed". */
export class AccessRequestError extends Error {
  constructor(
    readonly code: AccessRequestErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AccessRequestError";
  }
}

export interface RequestAccessOptions {
  /**
   * The requester's session fetch. Storage discovery reads stay on the target's origin; the owner
   * profile and the inbox POST use it only inside the target's own storage root (as its storage
   * description establishes it, never an assumed origin root).
   */
  fetch: typeof fetch;
  /** The requester's WebID: the request's assignee. */
  webId: string;
  /** The resource access is asked for (no query or fragment). */
  target: string;
  /** Requested modes; must include read or write (an append-only request can't be approved). */
  modes: readonly RequestMode[];
  /** The owner's WebID. Without it, the target storage's description names the owner. */
  owner?: string;
  /** The owner's inbox, when the caller already knows it; skips owner discovery. */
  inbox?: string;
  /**
   * Unauthenticated transport for an owner profile or inbox on another origin; forced to
   * `credentials: "omit"` and `redirect: "error"`, and those URLs must be public HTTPS. Without it,
   * an owner or inbox elsewhere refuses with `no-inbox`. In Node pass a DNS-checking fetch.
   */
  publicFetch?: typeof fetch;
  /** Free text, or a DPV purpose IRI; recorded as dpv:hasPurpose. */
  purpose?: string;
  /** A note to the owner; recorded as dct:description. */
  message?: string;
  /** The requester's display name, as notification-local foaf:name (proves nothing). */
  requesterName?: string;
  now?: () => Date;
  signal?: AbortSignal;
}

export interface RequestAccessResult {
  /** The inbox the request was written to. */
  inbox: string;
  /** The created request, when the server reported its Location. */
  url: string | null;
}

const MODES: ReadonlySet<string> = new Set<RequestMode>(["read", "write", "append"]);

function invalid(message: string): never {
  throw new AccessRequestError("invalid", message);
}

function text(value: string | undefined, name: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_REQUEST_TEXT) invalid(`The ${name} is too long`);
  return trimmed;
}

function plainUrl(value: string, name: string): URL {
  let url: URL;
  try {
    url = new URL(httpUrl(value));
  } catch {
    return invalid(`The ${name} is not a usable web address`);
  }
  if (url.search || url.hash) invalid(`The ${name} can't have a query or fragment`);
  return url;
}

/** Only the target's own origin may see the session's credentials. */
export function originOnly(fetchFn: typeof fetch, origin: string): typeof fetch {
  return (input, init) => {
    if (!isWithinPodScope(origin, new Request(input).url))
      return Promise.reject(new Error("Credentials stay on the target's origin"));
    return fetchFn(input, init);
  };
}

/** The one unambiguous NamedNode ldp:inbox on the exact owner subject. */
function inboxOf(profile: DatasetCore, owner: string): string | undefined {
  const inboxes = [
    ...profile.match(DataFactory.namedNode(owner), DataFactory.namedNode(LDP.inbox)),
  ].map((quad) => quad.object);
  const [inbox] = inboxes;
  return inboxes.length === 1 && inbox?.termType === "NamedNode" ? inbox.value : undefined;
}

/**
 * Write an access request for `target` into its owner's ldp:inbox (an LDN POST of Turtle).
 * The request is an ODRL Offer whose rules assign `modes` on `target` to `webId`, the shape
 * `listRequests()` lists and `decide()` approves. It discovers the inbox from `inbox`, else the
 * owner's profile (`owner`, else the target storage description's solid:owner). The session fetch
 * reads discovery on the target's origin and writes only inside the target's storage root;
 * anything elsewhere goes through `publicFetch` or not at all.
 * Discovery and validation fail closed before any write.
 */
export async function requestAccess(options: RequestAccessOptions): Promise<RequestAccessResult> {
  const webId = (() => {
    try {
      return agentUrl(options.webId);
    } catch {
      return invalid("Your account ID is not a usable web address");
    }
  })();
  const target = plainUrl(options.target, "resource").href;
  const modes = [...new Set(options.modes)];
  if (modes.some((mode) => !MODES.has(mode))) invalid("Unknown access mode");
  try {
    roleFor(modes);
  } catch {
    invalid("Ask to view or to edit");
  }
  const purpose = text(options.purpose, "purpose");
  const message = text(options.message, "message");
  const requesterName = text(options.requesterName, "name");
  const origin = new URL("/", target).href;
  // Discovery reads (HEAD/GET) stay on the target's origin.
  const discovery = transport(originOnly(options.fetch, origin), options.signal);
  const publicFetch = options.publicFetch && publicTransport(options.publicFetch, options.signal);

  // The target's own storage, as its server describes it. Credentials go only inside it: on a
  // multi-pod origin, an owner-written profile could otherwise point the session at the
  // requester's own pod or a third party's container (a confused-deputy write).
  let description: Awaited<ReturnType<typeof resolveStorageDescription>> | undefined;
  try {
    description = await resolveStorageDescription(target, {
      fetch: discovery,
      cache: createMemoryCache(),
      ...(options.signal && { signal: options.signal }),
    });
  } catch {
    options.signal?.throwIfAborted();
  }
  const storage =
    description !== undefined && !description.evidence?.includes("assumed-origin-root")
      ? description.root
      : undefined;
  /** The transport allowed to reach `url`: the session inside the target's storage, else public. */
  const via = (url: string): typeof fetch | undefined => {
    if (storage !== undefined && isWithinPodScope(storage, url)) return discovery;
    if (publicFetch === undefined) return undefined;
    try {
      publicHttpsUrl(url);
      return publicFetch;
    } catch {
      return undefined;
    }
  };

  let inbox = options.inbox;
  if (inbox === undefined) {
    const owner = options.owner ?? description?.owner ?? undefined;
    if (owner === undefined || !isHttpIri(owner))
      throw new AccessRequestError("no-inbox", "The owner of this storage can't be found");
    const profileFetch = via(owner);
    if (profileFetch === undefined)
      throw new AccessRequestError("no-inbox", "The owner's profile is outside this storage");
    let profile: Awaited<ReturnType<typeof read>>;
    try {
      profile = await read(owner, profileFetch);
    } catch (cause) {
      options.signal?.throwIfAborted();
      throw new AccessRequestError("no-inbox", "The owner's profile can't be read", { cause });
    }
    inbox = profile ? inboxOf(profile.dataset, owner) : undefined;
    if (inbox === undefined)
      throw new AccessRequestError("no-inbox", "The owner has no inbox for requests");
  }
  let inboxUrl: URL;
  try {
    inboxUrl = plainUrl(inbox, "owner's inbox");
  } catch (cause) {
    throw new AccessRequestError("no-inbox", "The owner's inbox is not usable", { cause });
  }
  if (!inboxUrl.pathname.endsWith("/"))
    throw new AccessRequestError("no-inbox", "The owner's inbox is not a container");
  inbox = inboxUrl.href;
  const post = via(inbox);
  if (post === undefined)
    throw new AccessRequestError("no-inbox", "The owner's inbox is outside this storage");

  // The request's own IRI is unknown until the inbox names it: write it as the relative `<>`
  // by serializing against a fresh base inside the inbox, which no other term can equal.
  const self = new URL(`.request-${crypto.randomUUID()}`, inbox).href;
  const dataset = new Store(
    policyToRdf({
      id: self,
      type: "Offer",
      assignee: webId,
      permissions: modes.map((mode) => ({
        type: "permission" as const,
        action: mode,
        target,
        assignee: webId,
      })),
    }),
  );
  set(dataset, self, DCT.created, (options.now ?? (() => new Date()))());
  if (purpose !== undefined) set(dataset, self, DPV.hasPurpose, purpose, isHttpIri(purpose));
  if (message !== undefined) set(dataset, self, DCT.description, message);
  if (requesterName !== undefined) set(dataset, webId, FOAF.name, requesterName);
  const body = await turtle(dataset, self);

  let response: Response;
  try {
    response = await post(inbox, {
      method: "POST",
      headers: { "content-type": "text/turtle" },
      body,
    });
  } catch (cause) {
    options.signal?.throwIfAborted();
    throw new AccessRequestError("failed", "The request couldn't be delivered", { cause });
  }
  if (response.status === 401 || response.status === 403)
    throw new AccessRequestError("forbidden", "The owner's inbox doesn't accept requests from you");
  if (!response.ok)
    throw new AccessRequestError(
      "failed",
      `The request couldn't be delivered (${response.status})`,
    );
  const location = response.headers.get("location");
  let url: string | null = null;
  if (location !== null) {
    try {
      const created = new URL(location, inbox).href;
      url = isWithinPodScope(inbox, created) ? created : null;
    } catch {
      url = null;
    }
  }
  return { inbox, url };
}
