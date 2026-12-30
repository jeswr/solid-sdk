// AUTHORED-BY GPT-6.3 Astra
import { publicHttpsUrl, verifyStorageOwner } from "@jeswr/pod-access/requests-solid";
import type { EventsRepositoryOptions } from "./repository.js";

const idPattern = /^[A-Za-z0-9_-]{22,128}$/;
function identifier(id: string) {
  if (typeof id !== "string" || !idPattern.test(id))
    throw new TypeError("Invalid hosted event identifier");
  return id;
}

function safeRoot(root: string) {
  if (
    !/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?\/(?:[A-Za-z0-9._~-]+\/)*$/.test(root) ||
    root.includes("./")
  )
    return false;
  return URL.canParse(root) && new URL(root).href === root;
}

function account(webId: string) {
  const parsed = new URL(publicHttpsUrl(webId));
  if (
    parsed.href !== webId ||
    parsed.hostname.endsWith(".") ||
    /^https:\/\/(?:www\.w3\.org\/ns\/(?:solid\/acp#|auth\/acl#|odrl\/2\/All)|xmlns\.com\/foaf\/0\.1\/Agent)/.test(
      webId,
    )
  )
    throw new TypeError("Use an individual HTTPS WebID");
  return webId;
}

/** All addresses are documents or slash-terminated folders, never RDF subject IRIs. */
export interface HostingPaths {
  base: string;
  folder: string;
  eventUrl: string;
  invitees: string;
  replies: string;
  hosting: string;
  log: string;
  assignment(id: string): { folder: string; brief: string; request: string };
}

/** Derive hosted/events/<id>/ and its fixed children. Use fresh random IDs
 * (e.g. crypto.randomUUID()) of 22–128 ASCII letters, digits, "-" or "_". */
export function hostingPaths(storageRoot: string, eventId: string): HostingPaths {
  if (!safeRoot(storageRoot)) throw new TypeError("Expected a canonical HTTPS storage root");
  const base = `${storageRoot}hosted/events/`;
  const folder = `${base}${identifier(eventId)}/`;
  const hosting = `${folder}hosting/`;
  return Object.freeze({
    base,
    folder,
    hosting,
    eventUrl: `${folder}index.ttl`,
    invitees: `${folder}invitees/`,
    replies: `${folder}rsvps/`,
    log: `${hosting}owner.ttl`,
    assignment(id: string) {
      const folder = `${hosting}${identifier(id)}/`;
      return { folder, brief: `${folder}brief.ttl`, request: `${folder}request.ttl` };
    },
  });
}

export interface HostedTarget {
  storageRoot: string;
  eventId: string;
  eventUrl: string;
  /** Present only for an exact briefing URL. */
  assignmentId?: string;
}

/** Lexical recognition only. Refuse aliases, fragments, queries and every path
 * except a hosted invitation or briefing. Never treat the parsed root as trusted. */
export function hostedTarget(url: string): HostedTarget | undefined {
  const parts =
    /^(https:\/\/.+\/)hosted\/events\/([\w-]{22,128})\/(?:index\.ttl|hosting\/([\w-]{22,128})\/brief\.ttl)$/.exec(
      url,
    );
  if (!parts || !safeRoot(parts[1] as string)) return undefined;
  const storageRoot = parts[1] as string;
  const eventId = parts[2] as string;
  const assignmentId = parts[3];
  const { eventUrl } = hostingPaths(storageRoot, eventId);
  return { storageRoot, eventId, eventUrl, ...(assignmentId && { assignmentId }) };
}

/** Public, unauthenticated check before opening with an account. Returns undefined
 * if the exact URL, storage boundary or WebID cannot be verified. Compare owner
 * to the offer and stored organiser, including the fragment. */
export async function verifyHostedOwner(
  url: string,
  publicFetch: typeof fetch,
  signal?: AbortSignal,
): Promise<(HostedTarget & { owner: string }) | undefined> {
  const target = hostedTarget(url);
  if (!target) return undefined;
  const evidence = await verifyStorageOwner(url, { publicFetch, ...(signal && { signal }) });
  return evidence?.storageRoot === target.storageRoot
    ? { ...target, owner: evidence.owner }
    : undefined;
}

/** A JSON-safe record of an effect. null means create-only. For policy writes
 * url is the control document and target is the protected resource. Save each
 * widening (grant present) before sending it, until confirmed or invalidated. */
export interface HostingWrite {
  method: "PUT" | "DELETE";
  target: string;
  url: string;
  ifMatch: string | null;
  grant?: "viewer" | "commenter" | "editor";
}

/** Called immediately before each mutation. Check the session, log the step and
 * refuse stale or closing decisions by throwing. During initial reservation only
 * the session exists. After deleting the log only empty folder cleanup remains. */
export type HostingGuard = (write: HostingWrite) => void | Promise<void>;

/** JSON-safe readback. etag is the resource validator, policyEtag is its own
 * policy's. Never send the policy data to a helper or guest. */
export interface HostedFile {
  url: string;
  etag: string;
  control: string;
  policyEtag: string;
  model: "wac" | "acp";
}

export interface AssignmentRights {
  brief: HostedFile;
  request: HostedFile;
}

export type GuestRole = "viewer" | "commenter";
export interface GuestRights {
  invitation: HostedFile;
  replies: HostedFile;
  /** Actual named rights, excluding the owner. Compare to the log and every
   * InviteAction before widening. The folder only grants direct Append. */
  guests: readonly { webId: string; role: GuestRole }[];
}

/** Frozen when the owner records deletion. Supply exact known child URLs,
 * never a fresh catch-all folder listing. Missing children are allowed on retry. */
export interface HostedDeletion {
  logEtag: string;
  invitationEtag: string;
  assignmentIds: readonly string[];
  inviteeUrls: readonly string[];
  replyUrls: readonly string[];
  historyUrls: readonly string[];
}

/**
 * Access and layout for one hosted invitation. The caller owns record contents,
 * log CAS, explicit decisions, exact guest/assignment membership checks and approval.
 * Any rejection leaves the operation unfinished. Inspect actual state, narrow on
 * failure and never replay a widening or reuse an assignment ID.
 */
export interface HostingAccess {
  readonly paths: HostingPaths;
  /** Create private folders and reserve empty index.ttl and owner.ttl. Write
   * the generated log and invitation with the returned strong file ETags. */
  prepareEvent(guard: HostingGuard): Promise<{ invitation: HostedFile; log: HostedFile }>;
  /** Reserve a fresh empty invitees/guest-<id>.ttl or hosting/history-<id>.ttl. */
  preparePrivate(url: string, guard: HostingGuard): Promise<HostedFile>;
  /** Verify an existing private file or folder and parents. Returns its strong
   * content ETag. Use before reading the log, guest records, history or replies. */
  checkPrivate(url: string): Promise<string>;
  /** Add only the canonical invitation to the private Type Index. */
  register(guard: HostingGuard): Promise<void>;
  /** Read and validate raw access on the invitation and reply folder. */
  guestRights(): Promise<GuestRights>;
  /** Change one approved guest against the complete snapshot. Stage Read before
   * Append and withdraw in reverse. null removes both. Pass outstanding grant
   * steps on narrowing to invalidate late writes, even if the role looks absent. */
  setGuestRights(
    webId: string,
    role: GuestRole | null,
    expected: GuestRights,
    guard: HostingGuard,
    pending?: readonly HostingWrite[],
  ): Promise<GuestRights>;
  /** Create a fresh private assignment folder and two empty manager-only files. */
  prepareAssignment(id: string, guard: HostingGuard): Promise<AssignmentRights>;
  /** Only on the original offer, using exactly prepareAssignment's result. Grants
   * the empty request and briefing, then verifies both. Write the redacted briefing
   * with the returned brief.etag. On failure mark closing and retire the assignment. */
  grantAssignment(
    id: string,
    webId: string,
    expected: AssignmentRights,
    guard: HostingGuard,
  ): Promise<AssignmentRights>;
  /** Verify the exact reader and sole other request writer before accepting input
   * or refreshing a briefing. Throws on missing, retired or unexpected access. */
  assignmentRights(id: string, webId: string): Promise<AssignmentRights>;
  /** After logging closing, revoke briefing then request, clear and seal both.
   * Does not need the request body. Safe to finish after interruption. */
  retireAssignment(
    id: string,
    guard: HostingGuard,
    pending?: readonly HostingWrite[],
  ): Promise<void>;
  /** Read-only confirmation including old grant preconditions and absent files. */
  checkRetired(id: string, pending?: readonly HostingWrite[]): Promise<void>;
  /** Only after logging deletion and completing all withdrawals. Refuses foreign
   * children and live grants. Deletes children, invitation, private registration,
   * log and empty folders in order. Repeat with the original plan to finish. */
  deleteHostedEvent(plan: HostedDeletion, guard: HostingGuard): Promise<void>;
}

/** Bind one canonical index.ttl under this session's hosted/events/ root. Pass
 * acpDialect: "css" only from trusted configuration. Guard fetch across sign-out.
 * Ordinary createEventsRepository stays confined to events/ and has no hosted mode. */
export function createHostingAccess(
  options: EventsRepositoryOptions,
  eventUrl: string,
): HostingAccess {
  const target = hostedTarget(eventUrl);
  if (!target || target.storageRoot !== options.storageRoot || target.assignmentId)
    throw new TypeError("Use an invitation in your hosted events folder");
  account(options.owner);
  const paths = hostingPaths(target.storageRoot, target.eventId);
  const unavailable = async (): Promise<never> => {
    throw new Error("Hosted events unavailable");
  };
  return Object.freeze({
    paths,
    prepareEvent: unavailable,
    preparePrivate: unavailable,
    checkPrivate: unavailable,
    register: unavailable,
    guestRights: unavailable,
    setGuestRights: unavailable,
    prepareAssignment: unavailable,
    grantAssignment: unavailable,
    assignmentRights: unavailable,
    retireAssignment: unavailable,
    checkRetired: unavailable,
    deleteHostedEvent: unavailable,
  });
}
