// AUTHORED-BY Claude Opus 5.5
// The requester's side of an access request (SDK-APP-06; suite shell §6 "Request access"): POST
// one ODRL access request (an as:Offer) to the owner's LDN inbox, in the shape `listRequests()`
// projects and `decide()` approves. This is the only code path that builds and sends a request.
// The requester's session credentials never leave the targets' described storage root.

import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { isHttpIri } from "@jeswr/rdf-serialize";
import { policyToRdf } from "@jeswr/solid-odrl";
import { resolveStorageDescription } from "@jeswr/storage-capabilities";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import type { DatasetCore } from "@rdfjs/types";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { roleFor } from "./acl.js";
import { agentUrl, httpUrl, publicHttpsUrl, publicTransport, read, transport } from "./http.js";
import type { RequestMode } from "./inbox.js";
import { set, turtle, values } from "./rdf.js";
import { ACCM, DCT, DPV, FOAF, LDP, PIM, RDF } from "./vocab.js";

/** Longest purpose or requester name a request may carry, in UTF-16 code units (after trim). */
export const MAX_PURPOSE_LENGTH = 500;
/** Longest note to the owner (`message`) a request may carry, in UTF-16 code units (after trim). */
export const MAX_REQUEST_TEXT = 1000;
/** Most data types plus targets one request may name. */
export const MAX_REQUEST_TARGETS = 100;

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

export interface SolidAccessRequest {
  /**
   * The owner whose inbox receives the request (their WebID). Without it, the storage description
   * of the targets' storage names the owner (needs `targets` and a session `fetch`).
   */
  owner?: string;
  /** The requesting agent's WebID: the ODRL assignee. */
  requester: string;
  /** Requester's display name, kept in the notification only (proves nothing). */
  requesterName?: string;
  /** Data classes (resolved by the owner's Type Index); fragments allowed. */
  dataTypes?: readonly string[];
  /** Exact resource URLs (no query or fragment). */
  targets?: readonly string[];
  /** Requested modes; must include read or write (an append-only request can't be approved). */
  modes: readonly RequestMode[];
  /** A purpose IRI (an ODRL constraint) or short text (DPV hasPurpose). */
  purpose?: string;
  /** A note to the owner; recorded as dct:description. */
  message?: string;
  /** Requested end of access; must be in the future. */
  expiresAt?: Date;
}

export interface RequestOptions {
  /**
   * Unauthenticated transport for an owner profile or inbox outside the targets' storage (forced
   * to `credentials: "omit"` and `redirect: "error"`; those URLs must be public HTTPS). The inbox
   * must accept public Append, as Solid inboxes do. In Node pass a DNS-checking fetch.
   */
  publicFetch?: typeof fetch;
  /**
   * The requester's session fetch. Storage discovery reads stay on the first target's origin; the
   * owner profile and the inbox POST use it only inside the targets' own storage root (as its
   * storage description establishes it, never an assumed origin root).
   */
  fetch?: typeof fetch;
  /** The owner's inbox, when already known; otherwise discovered from the owner's profile. */
  inbox?: string;
  now?: () => Date;
  signal?: AbortSignal;
}

export interface RequestResult {
  /** The inbox the request was written to. */
  inbox: string;
  /** The created notification, only when the server's Location is inside the inbox. */
  url?: string;
}

const AS_OFFER = "https://www.w3.org/ns/activitystreams#Offer";
const AS_ACTOR = "https://www.w3.org/ns/activitystreams#actor";
/** The new document's own IRI while it is built; serialised as `<>`. Never accepted as input. */
const RESERVED = "https://pod-access.invalid/";
const SELF = `${RESERVED}request/self`;
const MODES: ReadonlySet<string> = new Set<RequestMode>(["read", "write", "append"]);

function invalid(message: string): never {
  throw new AccessRequestError("invalid", message);
}

function text(value: string | undefined, name: string, max: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") invalid(`The ${name} must be text`);
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (trimmed.length > max) invalid(`The ${name} is too long`);
  return trimmed;
}

function iri(value: string, name: string): string {
  try {
    httpUrl(value);
  } catch {
    invalid(`The ${name} is not a usable web address`);
  }
  if (value.startsWith(RESERVED)) invalid(`The ${name} is reserved`);
  return value;
}

/**
 * An http(s) URL with no query or fragment (a target resource or an inbox), normalised so the
 * written IRI is the one every scope check sees (no dot segments, lower-case host).
 */
function plainUrl(value: string, name: string): string {
  const url = new URL(iri(value, name));
  if (url.search || url.hash) invalid(`The ${name} can't have a query or fragment`);
  return url.href;
}

interface Validated {
  owner: string | undefined;
  requester: string;
  dataTypes: string[];
  targets: string[];
  body: (now: Date) => Promise<string>;
}

/** Validate everything a request carries; throws `AccessRequestError("invalid")`. */
function validate(req: SolidAccessRequest): Validated {
  const requester = (() => {
    try {
      return agentUrl(req.requester);
    } catch {
      return invalid("The requester's WebID is not a usable web address");
    }
  })();
  if (requester.startsWith(RESERVED)) invalid("The requester's WebID is reserved");
  const owner = req.owner === undefined ? undefined : iri(req.owner, "owner's WebID");
  const dataTypes = [...new Set((req.dataTypes ?? []).map((type) => iri(type, "data type")))];
  const targets = [...new Set((req.targets ?? []).map((target) => plainUrl(target, "resource")))];
  const all = [...dataTypes, ...targets];
  if (all.length === 0 || all.length > MAX_REQUEST_TARGETS)
    invalid(`A request names 1-${MAX_REQUEST_TARGETS} data types or resources`);
  const modes = [...new Set(req.modes)];
  if (modes.some((mode) => !MODES.has(mode))) invalid("Unknown access mode");
  try {
    roleFor(modes);
  } catch {
    invalid("Ask to view or to edit");
  }
  const expiresAt = req.expiresAt;
  if (
    expiresAt !== undefined &&
    (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime()))
  )
    invalid("The requested expiry is not a valid date");
  const purpose = text(req.purpose, "purpose", MAX_PURPOSE_LENGTH);
  const purposeIri =
    purpose !== undefined && isHttpIri(purpose) ? iri(purpose, "purpose") : undefined;
  const message = text(req.message, "message", MAX_REQUEST_TEXT);
  const requesterName = text(req.requesterName, "name", MAX_PURPOSE_LENGTH);

  const body = async (now: Date): Promise<string> => {
    if (expiresAt !== undefined && expiresAt.getTime() <= now.getTime())
      invalid("The requested expiry is in the past");
    const constraints = [
      ...(purposeIri
        ? [{ leftOperand: "purpose" as const, operator: "eq" as const, rightOperand: purposeIri }]
        : []),
      ...(expiresAt
        ? [
            {
              leftOperand: "dateTime" as const,
              operator: "lteq" as const,
              rightOperand: expiresAt.toISOString(),
            },
          ]
        : []),
    ];
    const dataset = new Store(
      policyToRdf({
        id: SELF,
        type: "Offer",
        assignee: requester,
        permissions: all.flatMap((target) =>
          modes.map((action) => ({
            type: "permission" as const,
            action,
            target,
            assignee: requester,
            ...(constraints.length && { constraints }),
          })),
        ),
      }),
    );
    const self = new TermWrapper(SELF, dataset, DataFactory);
    SetFrom.subjectPredicate(self, RDF.type, NamedNodeAs.string, NamedNodeFrom.string).add(
      AS_OFFER,
    );
    const classes = SetFrom.subjectPredicate(
      self,
      ACCM.dataClass,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
    for (const type of dataTypes) classes.add(type);
    set(dataset, SELF, AS_ACTOR, requester, true);
    set(dataset, SELF, ACCM.status, ACCM.Pending, true);
    set(dataset, SELF, DCT.created, now);
    if (purpose !== undefined && purposeIri === undefined)
      set(dataset, SELF, DPV.hasPurpose, purpose);
    if (message !== undefined) set(dataset, SELF, DCT.description, message);
    if (requesterName !== undefined) set(dataset, requester, FOAF.name, requesterName);
    return turtle(dataset, SELF);
  };
  return { owner, requester, dataTypes, targets, body };
}

/**
 * Build the request's Turtle (the request is the relative `<>`); exported for tests and for apps
 * that deliver it themselves. Throws `AccessRequestError("invalid")` exactly as `request()` does.
 */
export async function requestTurtle(req: SolidAccessRequest, now: Date): Promise<string> {
  return validate(req).body(now);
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

/** Storage roots sit at the top of a host or just below it: `/`, `/alice/`, `/people/alice/`. */
const MAX_ROOT_CANDIDATES = 3;

/**
 * The owner of the storage that holds every target, for a server whose refusals and storage
 * description name nobody (Community Solid Server 7). Each folder above the targets that may be the
 * storage, outermost first so nobody who can write further down answers for it, is tried by its
 * conventional profile, `<root>profile/card#me`, read without credentials. It counts only when that
 * profile itself says its storage is exactly that folder. Undefined when none does.
 */
async function ownerFromProfile(
  targets: readonly string[],
  root: string | undefined,
  publicFetch: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<{ owner: string; dataset: DatasetCore } | undefined> {
  const anchor = new URL(targets[0] as string);
  const folders = anchor.pathname.split("/").slice(0, -1);
  const roots =
    root === undefined
      ? folders
          .slice(0, MAX_ROOT_CANDIDATES)
          .map((_, depth) => `${anchor.origin}${folders.slice(0, depth + 1).join("/")}/`)
      : [root];
  for (const candidate of roots) {
    if (!targets.every((target) => isWithinPodScope(candidate, target))) continue;
    const document = `${candidate}profile/card`;
    const owner = `${document}#me`;
    try {
      const profile = await read(publicHttpsUrl(document), publicFetch);
      if (profile && values(profile.dataset, owner, PIM.storage).includes(candidate))
        return { owner, dataset: profile.dataset };
    } catch {
      signal?.throwIfAborted();
    }
  }
  return undefined;
}

/** An inbox usable for an LDN POST: an http(s) container with no query or fragment. */
function inboxUrl(value: string): string {
  let url: string;
  try {
    url = new URL(plainUrl(value, "owner's inbox")).href;
  } catch (cause) {
    throw new AccessRequestError("no-inbox", "The owner's inbox is not usable", { cause });
  }
  if (!url.endsWith("/"))
    throw new AccessRequestError("no-inbox", "The owner's inbox is not a container");
  return url;
}

/**
 * POST an access request to the owner's LDN inbox: an ODRL Offer whose rules assign `modes` on
 * every data type and target to the requester, the shape `listRequests()` lists and `decide()`
 * approves. The inbox is `options.inbox`, else the single NamedNode `ldp:inbox` of the owner's
 * profile (`req.owner`, else the targets' storage description's solid:owner, else, read only with
 * `publicFetch`, the conventional profile of that storage when it names the storage itself). The session
 * `fetch`, when given, reads storage discovery on the first target's origin and reads the profile
 * and POSTs only inside the targets' described storage root; anything elsewhere goes through
 * `publicFetch` or not at all. Validation and discovery fail closed before the single write.
 * The result names the created notification only when the Location is inside the inbox.
 */
export async function request(
  req: SolidAccessRequest,
  options: RequestOptions,
): Promise<RequestResult> {
  const valid = validate(req);
  const body = await valid.body((options.now ?? (() => new Date()))());
  // A caller-supplied inbox is checked before any I/O, too.
  const given = options.inbox === undefined ? undefined : inboxUrl(options.inbox);
  const publicFetch = options.publicFetch && publicTransport(options.publicFetch, options.signal);

  // The targets' own storage, as its server describes it. Credentials go only inside it: on a
  // multi-pod origin, an owner-written profile could otherwise point the session at the
  // requester's own pod or a third party's container (a confused-deputy write).
  let session: typeof fetch | undefined;
  let storage: string | undefined;
  let describedOwner: string | undefined;
  const [anchor] = valid.targets;
  if (options.fetch !== undefined && anchor !== undefined) {
    session = transport(originOnly(options.fetch, new URL("/", anchor).href), options.signal);
    let description: Awaited<ReturnType<typeof resolveStorageDescription>> | undefined;
    try {
      description = await resolveStorageDescription(anchor, {
        fetch: session,
        cache: createMemoryCache(),
        ...(options.signal && { signal: options.signal }),
      });
    } catch {
      options.signal?.throwIfAborted();
    }
    // Every target must sit in the one described storage; otherwise trust none of it.
    if (description && valid.targets.every((t) => isWithinPodScope(description.root, t))) {
      describedOwner = description.owner ?? undefined;
      if (!description.evidence?.includes("assumed-origin-root")) storage = description.root;
    }
  }
  /** The credential-free transport, only for a public HTTPS `url`. */
  const viaPublic = (url: string): typeof fetch | undefined => {
    if (publicFetch === undefined) return undefined;
    try {
      publicHttpsUrl(url);
      return publicFetch;
    } catch {
      return undefined;
    }
  };
  /** The transport allowed to reach `url`: the session inside the targets' storage, else public. */
  const via = (url: string): typeof fetch | undefined =>
    session !== undefined && storage !== undefined && isWithinPodScope(storage, url)
      ? session
      : viaPublic(url);

  let inbox = given;
  // A caller-supplied inbox is trusted; a discovered one may use the session only when the
  // storage's own description names the owner whose profile names it. A caller-supplied owner the
  // storage doesn't vouch for could otherwise steer the session into a container of its choosing.
  let reach = via;
  if (inbox === undefined) {
    let owner = valid.owner ?? describedOwner;
    const named =
      owner === undefined && publicFetch !== undefined && anchor !== undefined
        ? await ownerFromProfile(valid.targets, storage, publicFetch, options.signal)
        : undefined;
    owner ??= named?.owner;
    if (owner === undefined || !isHttpIri(owner))
      throw new AccessRequestError("no-inbox", "The owner of this storage can't be found");
    if (owner !== describedOwner) reach = viaPublic;
    const profileFetch = reach(owner);
    if (profileFetch === undefined)
      throw new AccessRequestError("no-inbox", "The owner's profile is outside this storage");
    let profile: { dataset: DatasetCore } | null;
    try {
      profile = named ?? (await read(owner, profileFetch));
    } catch (cause) {
      options.signal?.throwIfAborted();
      throw new AccessRequestError("no-inbox", "The owner's profile can't be read", { cause });
    }
    const found = profile ? inboxOf(profile.dataset, owner) : undefined;
    if (found === undefined)
      throw new AccessRequestError("no-inbox", "The owner has no inbox for requests");
    inbox = inboxUrl(found);
  }
  const post = reach(inbox);
  if (post === undefined)
    throw new AccessRequestError("no-inbox", "The owner's inbox is outside this storage");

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
  if (location === null) return { inbox };
  let url: string;
  try {
    url = httpUrl(new URL(location, inbox).href);
  } catch {
    return { inbox };
  }
  // A member of the inbox: never the inbox itself, its slashless alias or a query on it.
  return isWithinPodScope(inbox, url, { allowRoot: false }) ? { inbox, url } : { inbox };
}
