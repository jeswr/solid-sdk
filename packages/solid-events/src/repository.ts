// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY GPT-6.3 Astra
import { fetchRdf, parseRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import {
  assertWithinPodScope,
  createGuardedFetch,
  createPodScopedFetch,
  refuseRedirects,
  SsrfError,
} from "@jeswr/guarded-fetch";
import { readContainerMembers } from "@jeswr/ldp-container";
import type { AcpDialect } from "@jeswr/pod-access";
import { createNotify, roomInvitation } from "@jeswr/pod-access/notify";
import { createTypeIndex } from "@jeswr/pod-type-index";
import {
  createPodClient,
  isAuxiliaryResource,
  type PodClient,
  type StorageClient,
  StorageError,
  type WriteResult,
} from "@jeswr/storage-client";
import { discoveryScopedFetch, isExactChildUrl } from "@jeswr/storage-client/helpers";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import type { DataFactory } from "@rdfjs/types";
import {
  checkEventRoot,
  closeReplies,
  confirmPrivate,
  eventStorage,
  isGone,
  isPublicList,
  ordinaryDocument,
  othersWithAccess,
  preflightAccess,
  publishAccess,
  publishGuestList,
  revokeAccess,
  revokeGuests,
  revokeUnlisted,
  sealNewResource,
  sharing,
  withdrawReplyRead,
} from "./access.js";
import {
  type GuestList,
  guestListUrl,
  type ListedGuest,
  parseGuestList,
  sameGuests,
  serializeGuestList,
} from "./guest-list.js";
import {
  EVENT_STATUS,
  type EventData,
  entities,
  eventDocumentUrl,
  guestListAvailable,
  type InviteeData,
  RDF,
  type RsvpData,
  showsGuestList,
  validateEvent,
  validateInvitee,
  validateRsvp,
} from "./model.js";
import { buildEvent, parseEvent } from "./picture.js";
import type { Reply } from "./summary.js";

// Hosted invitations have their own repository and never use the ordinary sharing path.
export * from "./hosting-access.js";

const INVITATION_BYTES = 2 * 1024 * 1024;
const REPLY_BYTES = 64 * 1024;
const REPLY_LIST_BYTES = 2 * 1024 * 1024;
const LIST_CONCURRENCY = 8;
/** Another tab that keeps a guest list up to date can write it just before it is deleted. */
const REMOVAL_PASSES = 5;

function boundedBody(body: string, maxBytes: number) {
  if (new TextEncoder().encode(body).byteLength > maxBytes)
    throw new RangeError(`Document exceeds the ${maxBytes / 1024} KiB limit`);
  return body;
}
async function prepareInvitation(url: string, data: EventData, factory: DataFactory | undefined) {
  const graph = buildEvent(url, data, factory);
  const body = boundedBody(await entities.Event.storeToTurtle(graph), INVITATION_BYTES);
  return { graph, body };
}

type Publication = WriteResult & { graph: ReturnType<typeof entities.Event.build> };

function strongEtag(etag: string | null): etag is string {
  return etag !== null && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag);
}

async function publishedSnapshot(storage: StorageClient, url: string, publication: Publication) {
  let etag = publication.etag;
  if (publication.etagSource !== "response" || !strongEtag(etag)) {
    // HEAD may already reflect another writer. Check the complete RDF document,
    // including any triples outside the Event model.
    const signal = AbortSignal.timeout(12_000);
    const stored = await storage.read(url, {
      accept: "text/turtle, application/ld+json;q=0.9",
      headers: { "Cache-Control": "no-cache" },
      maxBytes: INVITATION_BYTES,
      signal,
    });
    const observed = await parseRdf(stored.body ?? "", stored.contentType, {
      baseIRI: url,
      maxBytes: INVITATION_BYTES,
      maxQuads: 10_000,
      signal,
    });
    if (!strongEtag(stored.etag) || !publication.graph.equals(observed)) return;
    etag = stored.etag;
  }
  // The caller may still be editing its input. Restore from the graph we actually sent.
  return { etag, event: parseEvent(url, publication.graph) };
}

export interface Invitation extends EventData {
  url: string;
  etag: string | null;
}
/** Returned by `create`: the invitation plus a recoverable discovery state. */
export interface CreatedInvitation extends Invitation {
  /** Set when the invitation could not be added to the private Type Index. The invitation is
   * saved and fully usable; `registerInTypeIndex` retries the discovery hint. */
  registrationWarning?: string;
}
/** A failed publication. Access was widened only after the state was committed, and has been
 * revoked and re-read; `sharingWithdrawn` is false only when that confirmation itself failed.
 * When `draftRestored` is false, reload to see whether the invitation is still published
 * or has been changed by another writer.
 * `operation` is `reshare` when sharing a published invitation again failed: no draft restore is
 * attempted then (`draftRestored` is always false) and the stored invitation is left as it is. */
export class PublicationError extends Error {
  readonly sharingWithdrawn: boolean;
  readonly draftRestored: boolean;
  readonly operation: "publish" | "reshare";
  constructor(
    sharingWithdrawn: boolean,
    cause: unknown,
    draftRestored = true,
    operation: "publish" | "reshare" = "publish",
  ) {
    super(
      operation === "reshare"
        ? reshareMessage(sharingWithdrawn)
        : publicationMessage(sharingWithdrawn, draftRestored),
      { cause },
    );
    this.name = "PublicationError";
    this.sharingWithdrawn = sharingWithdrawn;
    this.draftRestored = draftRestored;
    this.operation = operation;
  }
}
function reshareMessage(withdrawn: boolean): string {
  return withdrawn
    ? "Couldn't share the invitation again. Sharing was withdrawn, so nobody else can open it. The invitation itself wasn't changed. Try again."
    : "Couldn't share the invitation again, and couldn't confirm that sharing was withdrawn. The invitation itself wasn't changed. Try again, or stop sharing it.";
}
function publicationMessage(withdrawn: boolean, restored: boolean): string {
  if (withdrawn && restored)
    return "Couldn't publish the invitation. Sharing was withdrawn and it is a private draft.";
  if (withdrawn)
    return "Couldn't publish the invitation. Sharing was withdrawn. Reload to check if the invitation is still marked published.";
  return `Couldn't publish the invitation, and couldn't confirm that sharing was withdrawn, so some people may still be able to open it.${restored ? " It is a draft again: withdraw their access, or publish it again." : " It also couldn't be set back to a private draft: stop sharing it, or share it again."}`;
}
/** An edit that would close replies was not saved, but replies were already closed: narrowing
 * runs before the conditional write so it can never lag behind a committed cancellation. The
 * stored invitation is unchanged; if it should still accept replies, `reshare` reopens them. */
export class RepliesClosedError extends Error {
  constructor(cause: unknown) {
    // Only a 412 proves the write did not land; any other failure (a lost response) may have
    // committed it, so the message hedges.
    super(
      isConflict(cause)
        ? "Couldn't save your change because the invitation changed elsewhere, so it wasn't updated, but it has stopped accepting replies. Reload to see the latest version; if it should still accept replies, share it again."
        : "Couldn't confirm that your change was saved, so the invitation may not have been updated, but it has stopped accepting replies. Reload to see the latest version; if it should still accept replies, share it again.",
      { cause },
    );
    this.name = "RepliesClosedError";
  }
}
const changed = (url: string) =>
  new StorageError("precondition-failed", { url, method: "PUT", status: 412 });
function isConflict(cause: unknown): boolean {
  return cause instanceof StorageError && cause.code === "precondition-failed";
}
/** Stopping sharing failed. `sharingWithdrawn` true: the audience's access was withdrawn, but the
 * invitation could not then be marked as a private draft (e.g. another writer changed it); it may
 * still say it is shared until it is reloaded. `sharingWithdrawn` false: the withdrawal was tried,
 * but could not be confirmed. `drafted` is true when the invitation was nevertheless marked
 * as a private draft (a second withdrawal after that write failed); otherwise nothing was written. */
export class UnshareError extends Error {
  readonly sharingWithdrawn: boolean;
  readonly drafted: boolean;
  /** An edit was refused because of this: nothing of it was saved. */
  readonly unsaved: boolean;
  constructor(sharingWithdrawn: boolean, cause: unknown, drafted = false, unsaved = false) {
    super(
      sharingWithdrawn
        ? "Sharing was withdrawn from the invitation's audience, but it couldn't be marked as a private draft. Reload to see its latest version."
        : unsaved
          ? "Your changes to the event weren't saved, and it wasn't published. It is a private draft, but couldn't confirm that other people's access to it was withdrawn, so some people may still be able to open it. Try again."
          : drafted
            ? "The invitation is marked as a private draft, but couldn't confirm that sharing was withdrawn, so some people may still be able to open it. Try again."
            : "Couldn't confirm that sharing was withdrawn, so some people may still be able to open it. The invitation wasn't changed. Try again.",
      { cause },
    );
    this.name = "UnshareError";
    this.sharingWithdrawn = sharingWithdrawn;
    this.drafted = drafted;
    this.unsaved = unsaved;
  }
}
/** What is stored at a new invitation's address is not what an earlier attempt to save it left:
 * somebody else, or another save, has written it since. Nothing was changed. */
export class AddressTakenError extends Error {
  constructor() {
    super(
      "There is already an event at this address that was saved or changed somewhere else, so this wasn't saved. Open it from your list of events to see it.",
    );
    this.name = "AddressTakenError";
  }
}
/** Guests may only see each other's replies if everyone who replied knew that they would. */
export class EarlierRepliesError extends Error {
  constructor() {
    super(
      "Some people replied when only you could see their replies, so guests can't be shown each other's. Untick that, or duplicate the event to start with no replies.",
    );
    this.name = "EarlierRepliesError";
  }
}
/** Changing who is invited failed. `accessWithdrawn` is false when a guest who should have no
 * access may still have it, which the message tells the organiser to check. `listed` is false
 * when a removal got as far as taking them off the guest list. */
export class InviteesError extends Error {
  readonly operation: "add" | "remove";
  readonly accessWithdrawn: boolean;
  readonly listed: boolean;
  constructor(
    operation: "add" | "remove",
    accessWithdrawn: boolean,
    cause: unknown,
    listed = operation === "remove",
  ) {
    super(
      operation === "add"
        ? accessWithdrawn
          ? "Couldn't invite these people. They have no access to the invitation. Try again."
          : "Couldn't invite these people, and couldn't confirm that they have no access. Try again, or stop sharing the invitation to withdraw everyone's access."
        : accessWithdrawn
          ? "Their access was withdrawn, but they couldn't be taken off the guest list. Try again."
          : listed
            ? "Couldn't confirm that their access was withdrawn, so they are still on the guest list. Try again."
            : "They are off the guest list, but couldn't confirm that their access was withdrawn. Try again, or stop sharing the invitation to withdraw everyone's access.",
      { cause },
    );
    this.name = "InviteesError";
    this.operation = operation;
    this.accessWithdrawn = accessWithdrawn;
    this.listed = listed;
  }
}
/** Showing or hiding the guest list of a link invitation failed. When showing it fails, guests are
 * told that there is a list, but may not see one. When hiding it fails, `removed` says whether the
 * list itself is gone. */
export class GuestListError extends Error {
  readonly operation: "show" | "hide";
  readonly removed: boolean;
  /** `said`: the event says already that only the organiser sees the list. */
  constructor(operation: "show" | "hide", removed: boolean, cause: unknown, said = false) {
    super(
      operation === "show"
        ? "Couldn't show the guest list to your guests. Try again."
        : said
          ? "Couldn't confirm that the guest list was removed, so guests may still see it. Choose Repair guest access to try again."
          : removed
            ? "The guest list is removed, but the event still says that guests can see it. Try again."
            : "Couldn't confirm that the guest list was removed, so guests may still see it. Try again.",
      { cause },
    );
    this.name = "GuestListError";
    this.operation = operation;
    this.removed = removed;
  }
}
export interface EventsRepositoryOptions {
  fetch: typeof globalThis.fetch;
  storageRoot: string;
  owner: string;
  /** Trusted client for this account and storage root. Skips discovery outside demo mode. */
  storage?: StorageClient;
  /** From trusted deployment configuration only. Events supports CSS ACP. */
  acpDialect?: AcpDialect;
  /** Makes the terms of a guest list that link holders can see, and of a picture kept in an event.
   * Without it an event can have neither. */
  factory?: DataFactory;
  /** Explicit non-enforcing in-browser fixture; never enable for real storage. */
  demo?: boolean;
  onInvalidInvitation?: () => void;
  /** Saving a draft took away access that somebody had to it, and that this save doesn't give
   * them back: a draft is private, whoever shared it. Called even if the save then fails. */
  onAccessRemoved?: () => void;
  /** An editor can throw synchronously if a guest list has changed since review. Checked on
   * every read, including before removal, editing a published invitation and reconciling a publication. Only records
   * successfully added to a draft through this repository have addedToDraft set. */
  checkInvitees?: (
    eventUrl: string,
    guests: readonly (InviteeData & { addedToDraft: boolean })[],
  ) => void;
}

/** Read a foreign invitation through the caller's transport and the shared SSRF guard.
 * Demo transports are selected explicitly by the UI and never used on a real session. */
export async function readInvitation(
  fetch: typeof globalThis.fetch,
  url: string,
): Promise<Invitation> {
  const document = eventDocumentUrl(url);
  const result = await fetchRdf(document, { fetch });
  const event = parseEvent(document, result.dataset);
  if (!event) throw new TypeError("This isn't a supported invitation");
  validateEvent(event, event);
  return { ...event, url: document, etag: result.etag };
}
export function publicEventFetch(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return refuseRedirects(
    createGuardedFetch({ fetch, maxBytes: INVITATION_BYTES, timeoutMs: 12000 }),
  );
}

export interface ReplyReadOptions {
  /** Offset into `members` (or a fresh listing); each call reads at most 200 files. */
  offset?: number;
  /** The `members` snapshot of an earlier call: page it without re-listing the container.
   * Every URL is still checked against the event's reply container before it is read. */
  members?: readonly string[];
  /** Trusted deployment adapter for server-authenticated creator metadata.
   * Must verify the server's contract; arbitrary headers/RDF are not identity evidence. */
  authenticatedCreator?: (url: string, response: Response) => string | undefined;
}
export interface ReplyList {
  replies: Reply[];
  /** Files that were read and aren't replies to this event. */
  invalid: number;
  /** Files that couldn't be fetched: each may hold somebody's latest answer. */
  missed: number;
  total: number | null;
  nextOffset: number | null;
  listingLimited: boolean;
  /** Eligible reply file URLs of the listing this page indexes; pass back to load more. */
  members: string[];
}

async function replyMembers(fetch: typeof globalThis.fetch, container: string) {
  const listed = await readContainerMembers(fetch, container, {
    scope: container,
    maxBytes: REPLY_LIST_BYTES,
  });
  return (listed ?? []).map(({ url }) => url);
}
const replyFile = (url: string) =>
  !url.endsWith("/") && !url.endsWith(".acl") && !url.endsWith(".acr");

/** The guest's POST and the host's GET use the same clock. Without a valid
 * server timestamp, laterReply uses the click time in the reply. */
function replyReceipt(url: string, headers: Headers) {
  const modified = headers.get("last-modified");
  const receivedAt = modified ? new Date(modified) : undefined;
  return receivedAt && Number.isFinite(+receivedAt) ? { url, receivedAt } : { url };
}

/** Keep per-file failures separate from container access denial.
 * Solid listings have no ordering/offset contract: list once, then page that snapshot.
 * fetch-rdf's exported streaming reader supplies the byte cap (storage boundedText is internal). */
export async function readReplies(
  fetch: typeof globalThis.fetch,
  eventUrl: string,
  options: ReplyReadOptions = {},
): Promise<ReplyList> {
  const document = eventDocumentUrl(eventUrl);
  const container = new URL("rsvps/", document).href;
  const transport = refuseRedirects(fetch);
  const offset = options.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError("Invalid reply offset");
  let members: readonly string[] | undefined = options.members;
  if (!members) {
    try {
      members = await replyMembers(transport, container);
    } catch (error) {
      if (
        (error instanceof RdfFetchError && error.code === "PARSE_LIMIT") ||
        error instanceof SsrfError
      )
        return {
          replies: [],
          invalid: 0,
          missed: 0,
          total: null,
          nextOffset: null,
          listingLimited: true,
          members: [],
        };
      throw error;
    }
  }
  const files = members.filter(replyFile);
  const page = files.slice(offset, offset + 200);
  const replies: (Reply | undefined)[] = new Array(page.length);
  let invalid = 0;
  let missed = 0;
  async function read(url: string, index: number) {
    let answered = true;
    const asking: typeof globalThis.fetch = async (input, init) => {
      answered = false;
      const response = await transport(input, init);
      // Being told that a file is gone or closed is an answer too.
      answered = response.status < 500 && response.status !== 408 && response.status !== 429;
      return response;
    };
    try {
      assertWithinPodScope(container, url, { allowRoot: false });
      const result = await fetchRdf(url, { fetch: asking, maxBytes: REPLY_BYTES });
      // A POST Slug is a hint: the document URL and RDF subject may differ.
      // Discover subjects only; every field and type is read by the generated parser.
      const subjects = new Set(
        [...result.dataset]
          .filter(
            (q) =>
              q.subject.termType === "NamedNode" &&
              q.predicate.value === RDF.type &&
              q.object.termType === "NamedNode" &&
              q.object.value === entities.Rsvp.typeIri,
          )
          .map((q) => q.subject.value),
      );
      // Parse only the generated subject of its own document; other typed subjects are ignored.
      const parsed = [...subjects]
        .map((subject) => {
          const resource = new URL(subject);
          resource.hash = "";
          return entities.Rsvp.subject(resource.href) === subject
            ? entities.Rsvp.parse(resource.href, result.dataset)
            : undefined;
        })
        .filter((r) => r !== undefined);
      if (parsed.length !== 1) throw new TypeError("Expected one reply");
      const reply = parsed[0] as RsvpData;
      validateRsvp(reply);
      if (reply.event !== entities.Event.subject(document)) throw new TypeError("Unrelated reply");
      const creator = options.authenticatedCreator?.(url, result.response);
      replies[index] = {
        ...reply,
        ...replyReceipt(url, result.headers),
        ...(creator === reply.agent && creator ? { verifiedAgent: creator } : {}),
      };
    } catch {
      if (answered) invalid++;
      else missed++;
    }
  }
  // Each batch finishes before another starts; preserve listing order despite response races.
  for (let start = 0; start < page.length; start += 6)
    await Promise.all(page.slice(start, start + 6).map((member, i) => read(member, start + i)));
  return {
    replies: replies.filter((reply): reply is Reply => reply !== undefined),
    invalid,
    missed,
    total: files.length,
    nextOffset: offset + page.length < files.length ? offset + page.length : null,
    listingLimited: false,
    members: files,
  };
}

/** Append one immutable reply; changing a reply appends a newer one. No Read/Write grant needed.
 * A random receipt URL also identifies an optimistic reply before POST completes. */
export async function appendRsvp(
  fetch: typeof globalThis.fetch,
  event: Invitation,
  reply: RsvpData,
  // Last-Modified has only second precision. Keep the existing URL tiebreak in submission
  // order on pods that honour Slug, without using the claimed repliedAt as a server time.
  id: string = `r-${Date.now().toString().padStart(16, "0")}-${crypto.randomUUID()}`,
): Promise<Reply> {
  validateRsvp(reply);
  if (reply.event !== entities.Event.subject(event.url))
    throw new TypeError("Reply references another invitation");
  if (event.publication !== "published" || event.eventStatus !== EVENT_STATUS.scheduled)
    throw new Error("This invitation isn't accepting replies");
  if (!reply.agent && event.visibility !== "link")
    throw new Error("Sign in to reply to this invitation");
  const container = new URL("rsvps/", event.url).href;
  const url = new URL(`${encodeURIComponent(id)}.ttl`, container).href;
  // Re-project generated fields so transport-only identity evidence cannot survive a new POST.
  const safeReply = entities.Rsvp.parse(url, entities.Rsvp.build(url, reply)) as RsvpData;
  if (reply.guestKey) {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(reply.guestKey));
    safeReply.guestKey = `sha256:${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  }
  const response = await fetch(container, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "text/turtle", slug: `${encodeURIComponent(id)}.ttl` },
    body: boundedBody(await entities.Rsvp.serialize(url, safeReply), REPLY_BYTES),
  });
  if (!response.ok) throw new Error("Couldn't send your reply");
  const location = response.headers.get("location");
  if (!location) throw new Error("The pod did not return a reply location");
  const saved = assertWithinPodScope(container, new URL(location, container).href, {
    allowRoot: false,
  });
  if (new URL(saved).hash || new URL(saved).search || saved.endsWith("/"))
    throw new Error("The pod returned an invalid reply location");
  return { ...safeReply, ...replyReceipt(saved, response.headers) };
}

const webIdOf = (guest: InviteeData & { webId: string }) => guest.webId;
/** The people with a WebID among `guests` who are not on `list`. */
function notOn(list: readonly InviteeData[], guests: readonly InviteeData[]) {
  const known = new Set(list.map((guest) => guest.webId));
  return guests.filter(
    (guest): guest is InviteeData & { webId: string } => !!guest.webId && !known.has(guest.webId),
  );
}
/** Whether two versions of an invitation say the same, wherever they are stored. */
export function sameEvent(a: EventData, b: EventData): boolean {
  const build = (event: EventData) => entities.Event.build("https://same.invalid/event", event);
  return a.image === b.image && build(a).equals(build(b));
}
const guestKey = (guest: InviteeData) => guest.webId ?? `name:${guest.displayName}`;
const isMissing = (error: unknown) => error instanceof StorageError && error.code === "not-found";
/** Whether being on the guest list is what gives someone access. */
const sharedWithGuests = (event: EventData) =>
  event.publication === "published" && event.visibility === "invitees";

/** How long to wait for an earlier update of a guest list. A pod that never answers it must not keep
 * the host from hiding the list. */
const UPDATE_WAIT_MS = 12_000;
async function settledSoon(work: Promise<unknown> | undefined): Promise<boolean> {
  if (!work) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = await Promise.race([
    work.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), UPDATE_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  return settled;
}

export function createEventsRepository(options: EventsRepositoryOptions) {
  const { owner, storageRoot, demo } = options;
  let { acpDialect } = options;
  eventDocumentUrl(owner);
  const fetch = createPodScopedFetch(storageRoot, { fetch: options.fetch });
  const base = assertWithinPodScope(storageRoot, new URL("events/", storageRoot).href);
  const supplied = demo ? undefined : options.storage;
  if (supplied && supplied.root !== new URL(storageRoot).href)
    throw new TypeError("The supplied client must use the invitation storage root");
  let model = supplied?.features.accessControl.detail.model;
  let client: Promise<Pick<PodClient, "storage" | "features">> | undefined;
  const discover = () =>
    (client ??= (async () => {
      if (supplied) return { storage: supplied, features: supplied.features };
      if (!demo) {
        const scope = discoveryScopedFetch(storageRoot, options.fetch);
        return createPodClient({ fetch: scope.fetch, storage: storageRoot }).finally(scope.confine);
      }
      const response = await fetch(storageRoot, { method: "HEAD", redirect: "error" });
      if (response.headers.get("x-solid-demo-access-control") !== "none")
        throw new Error("The demo adapter requires the in-browser fixture");
      const initial = createSolidBackend({ fetch, root: storageRoot });
      const features = {
        ...initial.features,
        accessControl: {
          state: "available" as const,
          evidence: "explicit-demo-fixture",
          detail: { model: "wac" as const },
        },
      };
      return {
        storage: createSolidBackend({ fetch, root: storageRoot, features }),
        features,
      };
    })().catch((error: unknown) => {
      client = undefined;
      throw error;
    }));
  async function getClient() {
    const { storage, features } = await discover();
    // As the sharing roles do, take an ACP pod for a Community Solid Server; rules written
    // another server's way refuse.
    if (features.accessControl.detail.model === "acp") acpDialect ??= "css";
    const current = sharing(storage, acpDialect).model();
    model ??= current;
    if (current !== model) throw new Error("The invitation storage access model changed");
    return { storage: eventStorage(storage), features };
  }
  /** What was sent to make each new invitation, by id, until an answer said that it was saved.
   * Only a document that says one of these is an unfinished attempt of our own. */
  const attempts = new Map<string, { data: EventData; invitees: readonly InviteeData[] }[]>();
  /** Invitations whose guest list is being hidden: an update under way writes nothing more. */
  const hiding = new Set<string>();
  /** The last update of each event's guest list from here. The next one, and hiding the list, wait
   * for it: what it was about to write could otherwise arrive after they are done. */
  const listUpdates = new Map<string, Promise<unknown>>();
  const session = {
    fetch,
    storageUrl: storageRoot,
    webId: owner,
    mode: "solid",
  };
  const prepared = (url: string, data: EventData) => prepareInvitation(url, data, options.factory);
  // Never a copy the browser HTTP cache kept: a stale `published` body must not widen a draft,
  // nor a stale guest list give access back to someone who was removed.
  const fresh: typeof globalThis.fetch = (input, init) =>
    fetch(input, { ...init, cache: "no-store" });
  /** Make sure a private container exists. One this call creates is sealed through pod-access;
   * an existing one is only verified owner-only and never rewritten, unless it is what a lost
   * answer leaves: empty, and without any access rules of its own to replace. */
  async function container(
    storage: StorageClient,
    parent: string,
    name: string,
  ): Promise<{ url: string; isNew: boolean }> {
    if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new TypeError("Use a simple container identifier");
    const expected = assertWithinPodScope(base, new URL(`${name}/`, parent).href);
    let exists = true;
    try {
      await storage.head(expected);
    } catch (e) {
      if (!(e instanceof StorageError) || e.code !== "not-found") throw e;
      exists = false;
    }
    if (exists) {
      try {
        await sealNewResource(storage, session, expected, { created: false, acpDialect });
      } catch (error) {
        if (await hasRules(storage, expected)) throw error;
        const members = await readContainerMembers(fresh, expected, { scope: base });
        if (!members || members.length) throw error;
        await sealNewResource(storage, session, expected, { created: true, acpDialect });
      }
      return { url: expected, isNew: false };
    }
    const created = await storage.create(parent, null, { name, kind: "container" });
    // Only the per-event folder is a server-chosen identifier. All other
    // folder names are part of the invitation layout used by readers.
    if (
      created.url !== expected &&
      (parent !== base ||
        !created.url.endsWith("/") ||
        !isExactChildUrl(base, created.url) ||
        isAuxiliaryResource(created.url))
    )
      throw new Error("The pod changed a required invitation folder name");
    await sealNewResource(storage, session, created.url, { created: true, acpDialect });
    return { url: created.url, isNew: true };
  }
  /** Whether something has access rules of its own; fails when that can't be read. */
  async function hasRules(storage: StorageClient, url: string): Promise<boolean> {
    try {
      await sharing(storage, acpDialect).grants(url);
      return true;
    } catch (error) {
      if (!isMissing(error)) throw error;
      return false;
    }
  }
  /** Create a Turtle document whose subject is the location the server assigned. A Solid pod
   * honours the derived name; when the server chose another, the document is rewritten against
   * the assigned URL so its subject always matches where it lives. */
  async function createDocument(
    storage: StorageClient,
    parent: string,
    name: string,
    serialize: (url: string) => Promise<string>,
  ): Promise<{ url: string; etag: string | null }> {
    const derived = new URL(name, parent).href;
    const staged = sharing(storage, acpDialect).model() === "acp";
    const content = await serialize(derived);
    const created = await storage.create(parent, staged ? "" : content, {
      name,
      contentType: "text/turtle",
    });
    const url = assertWithinPodScope(parent, created.url, { allowRoot: false });
    if (
      new URL(url).hash ||
      new URL(url).search ||
      url.endsWith("/") ||
      new URL(".", url).href !== parent ||
      isAuxiliaryResource(url)
    )
      throw new Error("The pod returned an invalid document location");
    if (staged) {
      // Additive inheritance alone does not prove a new file private. Verify
      // the actual document before sending invitation or invitee details.
      let etag = created.etagSource === "response" ? created.etag : null;
      if (!strongEtag(etag)) {
        const empty = await storage.read(url, { maxBytes: 1 });
        if ((await empty.bytes()).length || !strongEtag(empty.etag))
          throw new Error("Cannot confirm an empty invitation document and its version");
        etag = empty.etag;
      }
      try {
        const body = url === derived ? content : await serialize(url);
        await sealNewResource(storage, session, url, { created: true, acpDialect });
        return await storage.write(url, body, { contentType: "text/turtle", ifMatch: etag });
      } catch (error) {
        await storage.delete(url, { ifMatch: etag }).catch(() => undefined);
        throw error;
      }
    }
    if (url === derived) return { url, etag: created.etag };
    const version = created.etag ?? (await storage.head(url)).etag;
    if (!version) throw new Error("A version is required to finish saving");
    const written = await storage.write(url, await serialize(url), {
      contentType: "text/turtle",
      ifMatch: version,
    });
    return { url, etag: written.etag };
  }
  /** Discovery metadata is best-effort: a failure never blocks, or undoes, the saved data. */
  async function register(
    storage: StorageClient,
    features: StorageClient["features"],
    instance: string,
  ): Promise<string | undefined> {
    try {
      await createTypeIndex({ storage, features, profile: owner, fetch }).register(
        entities.Event.typeIri,
        { instance },
        { index: "private" },
      );
      return undefined;
    } catch {
      return "This invitation is saved, but it couldn't be added to your private Type Index, so other apps may not find it.";
    }
  }
  /** Make access follow the stored guest list, which another tab or device may have changed since
   * `granted` was read: whoever has come off it loses what they were just given, and whoever is
   * new on it gets it. Repeats until a reading shows nobody new, so a change that lands during a
   * pass is seen by the next. A removal after the last reading withdraws access by itself,
   * because it finds the invitation published. */
  async function followGuestList(
    storage: StorageClient,
    url: string,
    data: EventData,
    granted: readonly InviteeData[],
  ): Promise<void> {
    if (data.visibility !== "invitees") {
      if (options.checkInvitees) await readInvitees(url, storage);
      return;
    }
    for (;;) {
      const listed = await readInvitees(url, storage);
      const left = notOn(listed, granted);
      if (left.length) await revokeGuests(storage, url, owner, left.map(webIdOf), acpDialect);
      const joined = notOn(granted, listed);
      if (!joined.length) return;
      await publishAccess(storage, url, data, listed, acpDialect, joined);
      granted = listed;
    }
  }
  /** Widen access only after publication. On failure try to revoke and confirm the audience's
   * grants are gone, then restore the draft if we can verify the published version. Someone another tab let in because it found
   * the invitation published loses that access too, once it is a draft again. */
  async function widen(
    storage: StorageClient,
    url: string,
    data: EventData,
    invitees: readonly InviteeData[],
    after: () => Promise<void>,
    publication?: Publication,
  ): Promise<void> {
    try {
      await publishAccess(storage, url, data, invitees, acpDialect);
      await followGuestList(storage, url, data, invitees);
      await after();
    } catch (cause) {
      const undo = () =>
        withdraw(storage, url).then(
          () => true,
          () => false,
        );
      let withdrawn = await undo();
      // A reshare has no publication write to undo.
      let restored = false;
      let restoring = false;
      if (publication) {
        try {
          const snapshot = await publishedSnapshot(storage, url, publication);
          if (snapshot?.event) {
            const { body } = await prepared(url, {
              ...snapshot.event,
              publication: "draft",
            });
            restoring = true;
            await storage.write(url, body, {
              contentType: "text/turtle",
              ifMatch: snapshot.etag,
            });
            restored = true;
          }
        } catch {
          // Report the failed conditional restore alongside the original failure.
        }
      }
      // Another tab that added a guest while this was published may have let them in since the
      // first withdrawal, and finished before the draft write (one that reads after it withdraws
      // by itself). This also gives a withdrawal that failed a second chance.
      if (restoring || !withdrawn) withdrawn = await undo();
      throw new PublicationError(
        withdrawn,
        cause,
        restored,
        publication === undefined ? "reshare" : "publish",
      );
    }
  }
  function listFactory(): DataFactory {
    if (!options.factory) throw new Error("A guest list needs an RDF data factory");
    return options.factory;
  }
  /** Delete the guest list that link holders can see, with whatever access it gave. */
  async function removeGuestList(storage: StorageClient, url: string): Promise<void> {
    const list = guestListUrl(url);
    for (let pass = 1; ; pass++)
      try {
        await discard(storage, list);
        break;
      } catch (error) {
        // Whatever it says by now, it goes. An update after that finds nothing to change.
        if (!isConflict(error) || pass === REMOVAL_PASSES) throw error;
      }
    if (!(await isGone(storage, list))) throw new Error("Couldn't confirm the guest list is gone");
  }
  /** Take the invitation, its replies and its guest list away from everyone but the organiser. Each
   * is tried whatever happens to the others. */
  async function withdraw(storage: StorageClient, url: string): Promise<void> {
    const results = await Promise.allSettled([
      removeGuestList(storage, url),
      revokeAccess(storage, url, owner, acpDialect),
    ]);
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }
  /** The stored guest list and its version, if everyone can read it. */
  async function storedGuestList(
    storage: StorageClient,
    url: string,
  ): Promise<{ list: GuestList; etag: string; open: boolean } | undefined> {
    const at = guestListUrl(url);
    try {
      const { dataset, etag } = await storage.readRdf(at, { revalidate: true });
      const list = options.factory && parseGuestList(url, dataset, options.factory);
      if (!list || !etag) return undefined;
      return { list, etag, open: await isPublicList(storage, at, owner, acpDialect) };
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }
  /** Tell guests again, now, of a list that the invitation speaks of but that isn't there: those who
   * answered while it was missing saw none, so it starts after them. */
  async function announceAgain(storage: StorageClient, event: Invitation): Promise<Invitation> {
    return (await storedGuestList(storage, event.url)) ? event : say(storage, event, true);
  }
  /** Make the guest list of a published link invitation that says it has one. It starts empty:
   * only guests who answer from now on, having been told, are ever put on it. One that is already
   * there keeps its start, and is made readable if it wasn't. */
  async function openGuestList(storage: StorageClient, event: Invitation): Promise<void> {
    const { url } = event;
    const factory = listFactory();
    const there = await storedGuestList(storage, url);
    if (there?.open) return;
    const at = guestListUrl(url);
    // Without a list, the invitation was only just written and told guests of it then. Both that
    // and the replies are dated by the server's clock, where it gives a date.
    const since = there?.list.since ?? (await storage.head(url)).lastModified ?? new Date();
    await removeGuestList(storage, url);
    const made = await createDocument(storage, new URL(".", url).href, "guest-list.ttl", () =>
      serializeGuestList(url, { since, guests: there?.list.guests ?? [] }, factory),
    );
    try {
      if (made.url !== at) throw new Error("The pod changed the guest list's name");
      if (sharing(storage, acpDialect).model() === "wac")
        await sealNewResource(storage, session, at, { created: true, acpDialect });
      await publishGuestList(storage, at, owner, acpDialect);
      // Hiding the list or stopping sharing meanwhile decides over this.
      const now = await readInvitation(fresh, url);
      if (now.publication !== "published" || !showsGuestList(now)) throw changed(url);
    } catch (error) {
      await discard(storage, made.url).catch(() => undefined);
      throw error;
    }
  }
  /** Bring the guest list document in line with what a published invitation says. The invitation
   * itself is saved and shared by now, so a failure is left for the organiser to repeat. */
  async function settleGuestList(storage: StorageClient, event: Invitation): Promise<void> {
    if (event.visibility !== "link") return;
    await (showsGuestList(event)
      ? openGuestList(storage, event)
      : removeGuestList(storage, event.url)
    ).catch(() => undefined);
  }
  /** Take a published invitation away from everyone but the organiser. A check that refuses first
   * doesn't stop the withdrawal: whatever can be taken away is. It then counts as closed only if
   * the same check passes afterwards and both documents are found to be the organiser's alone. */
  async function close(storage: StorageClient, url: string, data: EventData): Promise<void> {
    const check = () => preflightAccess(storage, session, url, data, acpDialect);
    const refused = await check().then(
      () => false,
      () => true,
    );
    await withdraw(storage, url);
    if (!refused) return;
    await check();
    await confirmPrivate(storage, url, owner, acpDialect);
  }
  /** Finish what a failed step of `create` or `remove` left undone: an invitation without its
   * reply folder, or either of them without access rules of its own, could never be edited, shared
   * or deleted again. Rules that exist are never touched, and new ones name the organiser alone. */
  async function mend(storage: StorageClient, url: string): Promise<void> {
    const replies = new URL("rsvps/", url).href;
    if (await isGone(storage, replies)) await container(storage, new URL(".", url).href, "rsvps");
    for (const target of [url, replies])
      if (!(await hasRules(storage, target)))
        await sealNewResource(storage, session, target, { created: true, acpDialect });
  }
  /** Withdraw whatever access others have to a draft, and say whose it was. Access is read before
   * the version: what is seen while the draft is unchanged is left over, not another tab's
   * publication under way. `editing`: a failure means that an edit isn't saved. */
  async function clearDraft(
    storage: StorageClient,
    url: string,
    etag: string,
    editing = false,
  ): Promise<Awaited<ReturnType<typeof othersWithAccess>>> {
    await mend(storage, url);
    try {
      const others = await othersWithAccess(storage, url, owner, acpDialect);
      const listed = !(await isGone(storage, guestListUrl(url)));
      if (!others.length && !listed) return others;
      if ((await storage.head(url)).etag !== etag) throw changed(url);
      await withdraw(storage, url);
      return others;
    } catch (cause) {
      if (isConflict(cause)) throw cause;
      throw new UnshareError(false, cause, true, editing);
    }
  }
  async function readFolder(folder: string): Promise<Invitation | undefined> {
    try {
      return await readInvitation(fetch, new URL("index.ttl", folder).href);
    } catch (error) {
      if (!(error instanceof RdfFetchError) || error.status !== 404) throw error;
    }
    const url = await documentIn(folder, fetch);
    return url ? readInvitation(fetch, url) : undefined;
  }
  /** Servers may choose a different name than index.ttl. Beside its guest list, an invitation folder
   * has one document. */
  async function documentIn(folder: string, transport: typeof globalThis.fetch) {
    const children = (await readContainerMembers(transport, folder, { scope: folder })) ?? [];
    const files = children
      .map(({ url }) => url)
      .filter((url) => !url.endsWith("/") && !url.endsWith(".acl") && !url.endsWith(".acr"));
    const usual = new URL("index.ttl", folder).href;
    if (files.includes(usual)) return usual;
    const others = files.filter((url) => url !== guestListUrl(usual));
    if (others.length > 1) throw new Error("Ambiguous invitation folder");
    return others[0];
  }
  /** The invitation an earlier attempt to create it left in its folder. A document that was never
   * filled, or only in part, is deleted, if it is still the version that was read. */
  async function leftIn(storage: StorageClient, folder: string): Promise<Invitation | undefined> {
    const url = await documentIn(folder, fresh);
    if (!url) return undefined;
    const stored = await storage.read(url, {
      accept: "text/turtle",
      headers: { "Cache-Control": "no-cache" },
      maxBytes: INVITATION_BYTES,
    });
    const body = await stored.text();
    let dataset: Awaited<ReturnType<typeof parseRdf>> | undefined;
    try {
      dataset = await parseRdf(body, stored.contentType, { baseIRI: url, maxQuads: 10_000 });
    } catch (error) {
      // Only broken Turtle is an unfinished write. Anything else is somebody's document.
      if ((error as RdfFetchError).code || !stored.contentType?.startsWith("text/turtle"))
        throw new AddressTakenError();
    }
    if (dataset?.size) {
      const event = parseEvent(url, dataset);
      if (!event) throw new AddressTakenError();
      return { ...event, url, etag: stored.etag };
    }
    if (!stored.etag) throw new Error("A version is required to start again");
    await storage.delete(url, { ifMatch: stored.etag });
    return undefined;
  }
  /** Bring an invitation that an earlier attempt saved, without our knowing, to what is wanted
   * now. Guests only come off if an earlier attempt put them on. */
  async function carryOn(
    { storage, features }: Awaited<ReturnType<typeof getClient>>,
    found: Invitation,
    earlier: readonly { invitees: readonly InviteeData[] }[],
    data: EventData,
    invitees: readonly InviteeData[],
  ): Promise<CreatedInvitation> {
    const { url } = found;
    await mend(storage, url);
    const registrationWarning = await register(storage, features, url);
    const resettled =
      data.visibility !== found.visibility || data.guestListVisible !== found.guestListVisible;
    if (found.publication === "published" && (resettled || data.publication === "draft"))
      found = await repository.unshare(found);
    const wanted = new Set(invitees.map(guestKey));
    const dropped = new Set(
      earlier
        .flatMap((attempt) => attempt.invitees.map(guestKey))
        .filter((key) => !wanted.has(key)),
    );
    const records = await inviteeRecords(url, storage);
    for (const { url: record, guest } of records)
      if (dropped.has(guestKey(guest)))
        if (guest.webId) await repository.removeInvitee(found, guest.webId);
        else await discard(storage, record);
    const listed = new Set(records.map(({ guest }) => guestKey(guest)));
    const missing = invitees.filter((guest) => !listed.has(guestKey(guest)));
    if (missing.length) await repository.addInvitees(found, missing);
    let saved = found;
    if (!sameEvent(found, data)) saved = await change(found, data);
    else if (found.publication === "draft") await clearDraft(storage, url, found.etag as string);
    // It says published, but nobody knows how far letting the guests in got.
    if (found.publication === "published") saved = await repository.reshare(saved);
    return { ...saved, ...(registrationWarning && { registrationWarning }) };
  }
  async function readInvitees(eventUrl: string, storage: StorageClient): Promise<InviteeData[]> {
    return (await inviteeRecords(eventUrl, storage)).map(({ guest }) => guest);
  }
  const draftAdditions = new Set<string>();
  async function inviteeRecords(eventUrl: string, storage: StorageClient) {
    const records = await storedInvitees(eventUrl, storage);
    options.checkInvitees?.(
      eventUrl,
      records.map(({ url, guest }) => ({ ...guest, addedToDraft: draftAdditions.has(url) })),
    );
    return records;
  }
  async function storedInvitees(
    eventUrl: string,
    storage: StorageClient,
  ): Promise<{ url: string; guest: InviteeData }[]> {
    const container = assertWithinPodScope(base, new URL("invitees/", eventUrl).href);
    const verify =
      model === "acp"
        ? (url: string) => sealNewResource(storage, session, url, { created: false, acpDialect })
        : undefined;
    try {
      await verify?.(container);
    } catch (error) {
      // A deletion that stopped half way has taken the list.
      if (await isGone(storage, container)) return [];
      throw error;
    }
    const members = await readContainerMembers(fresh, container, { scope: base });
    if (!members) return [];
    const result: { url: string; guest: InviteeData }[] = [];
    for (const { url } of members) {
      if (url.endsWith(".ttl")) {
        try {
          await verify?.(url);
        } catch (error) {
          // A record gets its rules before its content, so one without any is what a lost answer
          // left, and names nobody.
          if (await hasRules(storage, url)) throw error;
          continue;
        }
        const read = await fetchRdf(url, { fetch: fresh });
        const guest = entities.Invitee.parse(url, read.dataset);
        if (guest?.event === entities.Event.subject(eventUrl)) result.push({ url, guest });
      }
    }
    return result;
  }
  /** The stored invitation behind the caller's snapshot. Sharing decisions are made from what is
   * stored, never the snapshot, and refused when it has changed since. */
  async function judged(existing: Invitation, action: string) {
    existing = { ...existing };
    ordinaryDocument(base, existing.url);
    if (existing.organizer !== owner)
      throw new TypeError(`Only the organiser can ${action} this invitation`);
    if (!existing.etag) throw new Error(`A version is required to ${action} this invitation`);
    const client = await getClient();
    const stored = await readInvitation(fresh, existing.url);
    if (stored.etag !== existing.etag) throw changed(existing.url);
    if (stored.organizer !== owner)
      throw new TypeError(`Only the organiser can ${action} this invitation`);
    return { ...client, stored };
  }
  /** A draft, which only the organiser can open, may still change who it is for. */
  async function change(existing: Invitation, data: EventData): Promise<Invitation> {
    data = { ...data };
    existing = { ...existing };
    // A legacy schedule can only come from this exact stored version. The caller's
    // copy (even with the right ETag) is not evidence that it was already there.
    if (data.repeats) existing = (await judged(existing, "edit")).stored;
    validateEvent(data, existing);
    ordinaryDocument(base, existing.url);
    if (data.organizer !== owner || existing.organizer !== owner)
      throw new TypeError("Only the organiser can edit this invitation");
    if (
      (existing.publication !== "draft" &&
        (data.visibility !== existing.visibility ||
          data.guestListVisible !== existing.guestListVisible)) ||
      (existing.publication === "published" && data.publication !== "published")
    )
      throw new Error("Sharing settings are fixed while an invitation is published");
    if (!existing.etag) throw new Error("A version is required to edit");
    const { storage } = await getClient();
    // Reject a stale edit before applying any access side effects.
    const current = await storage.head(existing.url);
    if (current.etag !== existing.etag) throw changed(existing.url);
    const { body, graph } = await prepared(existing.url, data);
    if (guestListAvailable(data) && !guestListAvailable(existing)) {
      const replies = new URL("rsvps/", existing.url).href;
      const sent = (await readContainerMembers(fresh, replies, { scope: base })) ?? [];
      if (sent.some(({ url }) => !isAuxiliaryResource(url))) throw new EarlierRepliesError();
    }
    const publishing = existing.publication === "draft" && data.publication === "published";
    const invitees = publishing ? await readInvitees(existing.url, storage) : [];
    // Nobody keeps access to a draft, whether a failed publication gave it to them or somebody
    // did outside Events, and whether the draft is published now or stays private.
    if (existing.publication === "draft") {
      const others = await clearDraft(storage, existing.url, existing.etag, true);
      const returning = (agent: (typeof others)[number]) =>
        publishing &&
        (data.visibility === "link"
          ? typeof agent === "object" && "public" in agent
          : invitees.some((guest) => guest.webId === agent));
      if (!others.every(returning)) options.onAccessRemoved?.();
    }
    await preflightAccess(storage, session, existing.url, existing, acpDialect);
    // Narrowing is safe before the commit: close replies, and withdraw any public guest-list
    // Read an earlier version granted on a link invitation.
    const narrowing =
      data.eventStatus !== EVENT_STATUS.scheduled && existing.publication === "published";
    // Only an edit away from scheduled closes replies that were open (L5): an edit to an
    // already cancelled invitation closes nothing new, and reshare would not reopen them.
    const closing = narrowing && existing.eventStatus === EVENT_STATUS.scheduled;
    if (narrowing) await closeReplies(storage, existing.url, owner, acpDialect);
    if (existing.publication === "published" && existing.visibility === "link")
      await withdrawReplyRead(storage, existing.url, data, acpDialect);
    // Guest changes don't advance the invitation's ETag. Ask again after the access checks,
    // before writing anything the current guests could read.
    if (options.checkInvitees && existing.publication === "published")
      await readInvitees(existing.url, storage);
    let published: Awaited<ReturnType<StorageClient["write"]>>;
    try {
      published = await storage.write(existing.url, body, {
        contentType: "text/turtle",
        ifMatch: existing.etag,
      });
    } catch (cause) {
      // Replies were closed for an edit that was not saved (e.g. another writer won the
      // race). That fails safe, but tell the organiser how to reopen them (sst-9j7g).
      if (closing) throw new RepliesClosedError(cause);
      throw cause;
    }
    // A reshare that read the scheduled state before this write may have re-granted reply
    // Append after the first close and finished before the write. Close again now that the
    // new status is committed (a reshare that reads after the write revokes by itself).
    if (narrowing) await closeReplies(storage, existing.url, owner, acpDialect);
    if (!publishing) return readInvitation(fetch, existing.url);
    // The published state is committed; widen access only now and revoke on any failure.
    let result: Invitation | undefined;
    await widen(
      storage,
      existing.url,
      data,
      invitees,
      async () => {
        result = await readInvitation(fetch, existing.url);
      },
      { ...published, graph },
    );
    await settleGuestList(storage, result as Invitation);
    return result as Invitation;
  }
  async function hide(existing: Invitation): Promise<Invitation> {
    const { storage, stored } = await judged(existing, "hide the guest list of");
    if (stored.visibility !== "link")
      throw new Error("Only a link invitation's guest list can be hidden this way");
    try {
      await removeGuestList(storage, stored.url);
    } catch (cause) {
      throw new GuestListError("hide", false, cause);
    }
    if (!stored.guestListVisible) return stored;
    let saved: Invitation;
    try {
      saved = await say(storage, stored, false);
    } catch (cause) {
      throw new GuestListError("hide", true, cause);
    }
    try {
      // Another tab may have made it again while the invitation still said so.
      await removeGuestList(storage, stored.url);
    } catch (cause) {
      throw new GuestListError("hide", false, cause, true);
    }
    return saved;
  }
  async function writeGuestList(
    event: Invitation,
    guests: (list: GuestList) => readonly ListedGuest[],
    ensureCurrent?: (present?: ReadonlySet<string>) => void,
  ): Promise<GuestList | undefined> {
    const { storage } = await getClient();
    const there = await storedGuestList(storage, event.url);
    if (!there?.open) return undefined;
    const list = { ...there.list, guests: [...guests(there.list)] };
    const body = sameGuests(list.guests, there.list.guests)
      ? undefined
      : await serializeGuestList(event.url, list, listFactory());
    // Another device may have received or removed a reply before this tab read the
    // public list. Its ETag alone can't catch either change, even when clearing it.
    let present: Set<string> | undefined;
    if (body !== undefined && ensureCurrent) {
      const container = new URL("rsvps/", event.url).href;
      present = new Set((await replyMembers(fresh, container)).filter(replyFile));
    }
    // The list and reply URLs can both be unchanged after the host moves a meeting.
    // Check even a no-op so the caller can regenerate an out-of-date list.
    const { stored } = await judged(event, "update the guest list for");
    if (hiding.has(event.url) || stored.publication !== "published" || !showsGuestList(stored))
      return undefined;
    if (body === undefined) return there.list;
    // The host may have deleted a reply or started a newer update during serialization.
    ensureCurrent?.(present);
    const { created } = await storage.write(guestListUrl(event.url), body, {
      contentType: "text/turtle",
      ifMatch: there.etag,
    });
    // Hidden from another tab since it was read? Some servers (Community Solid Server) take a
    // write that asks for a certain version when the document is gone, and make it anew. Others
    // say the same of any write: then the event still says that there is a list, and it is open.
    let now: Invitation | undefined;
    let shown = false;
    try {
      now = await readInvitation(fresh, event.url);
      shown =
        !created ||
        (showsGuestList(now) && (await storedGuestList(storage, event.url))?.open === true);
    } catch (cause) {
      // The event may be gone too. Nothing says that a list made anew should be there.
      if (!created) throw cause;
    }
    if (now && shown) {
      // The invitation may have changed while the list was on its way, and an update that ran
      // in between can have found nothing to correct. Then the caller makes the list again.
      if (now.etag !== stored.etag) throw changed(event.url);
      return list;
    }
    await removeGuestList(storage, event.url);
    return undefined;
  }
  /** Change only whether an invitation says that its guests can see who is coming. */
  async function say(
    storage: StorageClient,
    { url, etag, ...data }: Invitation,
    guestListVisible: boolean,
  ): Promise<Invitation> {
    const { body } = await prepared(url, {
      ...data,
      guestListVisible,
      modified: new Date(),
    });
    await storage.write(url, body, { contentType: "text/turtle", ifMatch: etag as string });
    return readInvitation(fresh, url);
  }
  async function discard(storage: StorageClient, url: string, recursive = false) {
    try {
      // Never the version of a copy that the browser kept.
      const { etag } = await storage.head(url, { revalidate: true });
      if (!etag) throw new Error("A version is required to delete this");
      await storage.delete(url, { ifMatch: etag, recursive });
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  const repository = {
    base,
    /** Every invitation that can be read. `onUnread` is told each folder that couldn't be, so that
     * a caller can keep what it knew of it: one failed read doesn't mean the invitation is gone. */
    async list(onUnread?: (folder: string) => void): Promise<Invitation[]> {
      const members = await readContainerMembers(fetch, base, { scope: base });
      if (!members) return [];
      const folders = members.map(({ url }) => url).filter((url) => url.endsWith("/"));
      // Results keep the listing's order, whichever read finishes first.
      const events: (Invitation | undefined)[] = [];
      let next = 0;
      const worker = async () => {
        while (next < folders.length) {
          const index = next++;
          const folder = folders[index] as string;
          try {
            events[index] = await readFolder(folder);
          } catch {
            onUnread?.(folder);
            options.onInvalidInvitation?.();
          }
        }
      };
      await Promise.all(Array.from({ length: LIST_CONCURRENCY }, worker));
      return events.filter((event) => event !== undefined);
    },
    /** Save a new invitation, with its guest list first: until the invitation document is written
     * there is no event, so one that failed part way never shows up without some of its guests.
     * After a failure, repeat it with the same `id`: it finishes what the earlier attempts left,
     * with whatever was changed since, and never makes a second event. An invitation deleted only
     * in part is put back in the same way. */
    async create(
      data: EventData,
      invitees: readonly InviteeData[] = [],
      id: string = crypto.randomUUID(),
    ): Promise<CreatedInvitation> {
      // Keep publication and the subsequent widening on one audience even
      // if the caller continues editing the form while requests are pending.
      data = { ...data };
      invitees = invitees.map((guest) => ({ ...guest }));
      // Never tell guests of a list that can't be made.
      if (showsGuestList(data) && !options.factory) data = { ...data, guestListVisible: false };
      validateEvent(data);
      if (data.organizer !== owner)
        throw new TypeError("The organiser must be the signed-in account");
      const client = await getClient();
      const { storage, features } = client;
      await checkEventRoot(storage, session, acpDialect);
      const earlier = attempts.get(id) ?? [];
      const tries = [...earlier, { data, invitees }];
      attempts.set(id, tries);
      // Each container is sealed when created here and otherwise only verified owner-only, so
      // invitation content is never written under public inheritance.
      await container(storage, storageRoot, "events");
      const { url: folder, isNew } = await container(storage, base, id);
      const draft = { ...data, publication: "draft" as const };
      const expected = new URL("index.ttl", folder).href;
      if (!isNew) {
        const found = await leftIn(storage, folder);
        if (found) {
          const ours = tries.some(
            (attempt) =>
              sameEvent(found, attempt.data) ||
              sameEvent(found, { ...attempt.data, publication: "draft" }),
          );
          if (!ours) throw new AddressTakenError();
          const saved = await carryOn(client, found, earlier, data, invitees);
          attempts.delete(id);
          return saved;
        }
        await discard(storage, new URL("invitees/", folder).href, true);
      }
      await container(storage, folder, "rsvps");
      const { url: guests } = await container(storage, folder, "invitees");
      const savedInvitees = invitees.map((i) => ({
        ...i,
        event: entities.Event.subject(expected),
      }));
      for (const invitee of savedInvitees) validateInvitee(invitee);
      const records: { url: string; etag: string | null }[] = [];
      for (const [index, invitee] of savedInvitees.entries())
        records.push(
          await createDocument(storage, guests, `guest-${index}.ttl`, (url) =>
            entities.Invitee.serialize(url, invitee),
          ),
        );
      const created = await createDocument(
        storage,
        folder,
        "index.ttl",
        async (url) => (await prepared(url, draft)).body,
      );
      if (storage.features.accessControl.detail.model === "wac")
        await sealNewResource(storage, session, created.url, { created: true });
      // The reply folder may be one that an earlier attempt made and never closed.
      if (!isNew) await mend(storage, created.url);
      // A server that chose another address for the invitation: its guests must name that one, or
      // they would silently be missing.
      if (created.url !== expected)
        try {
          for (const [index, invitee] of savedInvitees.entries()) {
            invitee.event = entities.Event.subject(created.url);
            const { url, etag } = records[index] as (typeof records)[number];
            await storage.write(url, await entities.Invitee.serialize(url, invitee), {
              contentType: "text/turtle",
              ifMatch: etag ?? ((await storage.head(url)).etag as string),
            });
          }
        } catch (error) {
          await discard(storage, created.url).catch(() => undefined);
          throw error;
        }
      const registrationWarning = await register(storage, features, created.url);
      if (data.publication === "published") {
        await preflightAccess(storage, session, created.url, draft, acpDialect, savedInvitees);
        // Commit the published state first; widen access only afterwards, and revoke on failure.
        const current = created.etag ? created : await storage.head(created.url);
        if (!current.etag) throw new Error("A version is required to publish");
        const { body, graph } = await prepared(created.url, data);
        const published = await storage.write(created.url, body, {
          contentType: "text/turtle",
          ifMatch: current.etag,
        });
        let result: Invitation | undefined;
        await widen(
          storage,
          created.url,
          data,
          savedInvitees,
          async () => {
            result = await readInvitation(fetch, created.url);
          },
          { ...published, graph },
        );
        await settleGuestList(storage, result as Invitation);
        attempts.delete(id);
        return { ...(result as Invitation), ...(registrationWarning && { registrationWarning }) };
      }
      const saved = await readInvitation(fetch, created.url);
      attempts.delete(id);
      return { ...saved, ...(registrationWarning && { registrationWarning }) };
    },
    /** Retry the private Type Index hint for a saved invitation; resolves to a warning on failure. */
    async registerInTypeIndex(event: Invitation): Promise<string | undefined> {
      const url = ordinaryDocument(base, event.url);
      const { storage, features } = await getClient();
      await checkEventRoot(storage, session, acpDialect);
      return register(storage, features, url);
    },
    /** The stored invitation, never a copy the browser kept. */
    read(url: string): Promise<Invitation> {
      return readInvitation(fresh, assertWithinPodScope(base, url));
    },
    update: (existing: Invitation, data: EventData): Promise<Invitation> => change(existing, data),
    /** Let anyone with the link open an invitation that was for named guests. It is withdrawn from
     * everyone and made a private draft first, then published to the public: a failure part way
     * leaves it more private, never less. The guests keep their places on the list, but no longer
     * read each other's replies, which link holders never do. Who is coming stays hidden until
     * `showGuestList`, because those who answered so far agreed to tell the guests only. */
    async openToLink(existing: Invitation): Promise<Invitation> {
      const { stored } = await judged(existing, "share");
      if (
        stored.publication !== "published" ||
        stored.visibility === "link" ||
        stored.eventStatus !== EVENT_STATUS.scheduled
      )
        throw new Error("Only a published invitation for named guests can be opened to its link");
      const draft = await repository.unshare(stored);
      const { url: _url, etag: _etag, ...data } = draft;
      try {
        return await change(draft, {
          ...data,
          visibility: "link",
          guestListVisible: false,
          publication: "published",
          modified: new Date(),
        });
      } catch (cause) {
        if (cause instanceof PublicationError || cause instanceof UnshareError) throw cause;
        throw new PublicationError(true, cause);
      }
    },
    /** Share a published invitation again, e.g. after a failed publication could not restore its
     * private draft state. Explicit and organiser-only: an edit never widens a published invitation. */
    async reshare(existing: Invitation): Promise<Invitation> {
      const { storage, stored } = await judged(existing, "share");
      if (stored.publication !== "published")
        throw new Error("Only a published invitation can be shared again");
      const seen =
        stored.visibility === "invitees"
          ? await othersWithAccess(storage, stored.url, owner, acpDialect)
          : [];
      const invitees = await readInvitees(stored.url, storage);
      // Sharing again puts access right both ways: someone who came off the list while their
      // access couldn't be withdrawn loses it here.
      if (seen.length)
        try {
          await revokeUnlisted(storage, stored.url, owner, seen, invitees, acpDialect);
        } catch (cause) {
          throw new PublicationError(false, cause, false, "reshare");
        }
      await preflightAccess(storage, session, stored.url, stored, acpDialect, invitees);
      let result: Invitation | undefined;
      await widen(storage, stored.url, stored, invitees, async () => {
        const again = await readInvitation(fresh, stored.url);
        if (again.etag !== stored.etag || again.publication !== "published")
          throw changed(stored.url);
        result = again;
      });
      if (stored.visibility === "link" && !stored.guestListVisible) {
        await removeGuestList(storage, stored.url).catch((cause) => {
          throw new GuestListError("hide", false, cause, true);
        });
        return result as Invitation;
      }
      let saved = result as Invitation;
      if (showsGuestList(saved))
        try {
          saved = await announceAgain(storage, saved);
        } catch {
          // As when the list can't be made: it stays missing until this is repeated.
          return saved;
        }
      await settleGuestList(storage, saved);
      return saved;
    },
    /** Delete one reply from the organiser's pod. An earlier one in the same name counts again. */
    async removeReply(event: Invitation, reply: string): Promise<void> {
      const url = ordinaryDocument(base, event.url);
      const replies = new URL("rsvps/", url).href;
      const at = assertWithinPodScope(replies, reply, { allowRoot: false });
      const { storage } = await getClient();
      await discard(storage, at);
      if (!(await isGone(storage, at))) throw new Error("Couldn't confirm that the reply is gone");
    },
    /** Whether anyone but the organiser has access to the invitation or its replies. For a draft
     * that means a failed publication left some, which `unshare` withdraws. */
    async isShared(event: Invitation): Promise<boolean> {
      const url = ordinaryDocument(base, event.url);
      const { storage } = await getClient();
      return (
        (await othersWithAccess(storage, url, owner, acpDialect)).length > 0 ||
        !(await isGone(storage, guestListUrl(url)))
      );
    },
    /** Let everyone with the link see who is coming, by name and answer. The invitation says so
     * first, and only then is there a list, which starts empty: guests who answered before were
     * told that only the organiser sees it. `updateGuestList` fills it. Doing it again repairs a
     * list that is missing. */
    async showGuestList(existing: Invitation): Promise<Invitation> {
      const { storage, stored } = await judged(existing, "show the guest list of");
      if (stored.publication !== "published" || stored.visibility !== "link")
        throw new Error("Only a published link invitation can show its guest list this way");
      listFactory();
      if (!stored.guestListVisible)
        try {
          // One that hiding left behind names people who were told since that nobody sees them.
          await removeGuestList(storage, stored.url);
        } catch (cause) {
          throw new GuestListError("show", false, cause);
        }
      let saved = stored.guestListVisible ? stored : await say(storage, stored, true);
      try {
        if (saved === stored) saved = await announceAgain(storage, stored);
        await openGuestList(storage, saved);
      } catch (cause) {
        throw new GuestListError("show", false, cause);
      }
      return saved;
    },
    /** Take the guest list away from everyone: the list is deleted and confirmed gone, and then the
     * invitation stops saying that there is one. */
    async hideGuestList(existing: Invitation): Promise<Invitation> {
      hiding.add(existing.url);
      try {
        await settledSoon(listUpdates.get(existing.url));
        return await hide(existing);
      } finally {
        hiding.delete(existing.url);
      }
    },
    /** The list as guests can see it, or undefined when they can't see one. */
    async guestList(event: Invitation): Promise<GuestList | undefined> {
      const url = ordinaryDocument(base, event.url);
      const { storage } = await getClient();
      const there = await storedGuestList(storage, url);
      return there?.open ? there.list : undefined;
    },
    /** Write who is coming to a list that guests can see. `guests` is given what the list says now,
     * and returns what it should say. Never makes a list: one that was taken away stays away, and one
     * that is being hidden is left to go. `ensureCurrent` can throw to stop an obsolete write
     * immediately before it goes out, including one that follows a slow earlier write.
     * It receives the URLs still in the replies folder. */
    async updateGuestList(
      event: Invitation,
      guests: (list: GuestList) => readonly ListedGuest[],
      ensureCurrent?: (present?: ReadonlySet<string>) => void,
    ): Promise<GuestList | undefined> {
      event = { ...event };
      ordinaryDocument(base, event.url);
      const before = listUpdates.get(event.url);
      let waited = true;
      const update = (async () => {
        waited = await settledSoon(before);
        return writeGuestList(event, guests, ensureCurrent);
      })();
      const done = Promise.allSettled([update, before]).then(async () => {
        // The earlier one may have written its older names after this one looked.
        if (!waited) await Promise.allSettled([writeGuestList(event, guests, ensureCurrent)]);
      });
      listUpdates.set(event.url, done);
      return update;
    },
    /** Stop sharing a published invitation after creation (sst-4dzw): withdraw the audience's
     * access and confirm it is gone, then record the invitation as a private draft. Explicit and
     * organiser-only, judged from the stored invitation. A draft can be published again later.
     * On a draft it withdraws whatever access a failed publication left. */
    async unshare(existing: Invitation): Promise<Invitation> {
      const { storage, stored } = await judged(existing, "stop sharing");
      const { url, etag, ...data } = stored;
      if (stored.publication !== "published") {
        await clearDraft(storage, url, etag as string);
        const after = await readInvitation(fresh, url);
        if (after.etag !== etag) throw changed(url);
        return after;
      }
      // Narrow first: once access is confirmed withdrawn, a failed state write only leaves an
      // invitation that says it is shared while its audience can't open it (Share again repairs
      // it).
      try {
        await close(storage, url, data);
      } catch (cause) {
        throw new UnshareError(false, cause);
      }
      const { body } = await prepared(url, { ...data, publication: "draft" });
      try {
        await storage.write(url, body, { contentType: "text/turtle", ifMatch: etag as string });
      } catch (cause) {
        throw new UnshareError(true, cause);
      }
      // A reshare that read the published state before the draft write may have granted access
      // again after the first withdrawal and finished before the write: withdraw again now that
      // the draft is committed (a reshare that reads after the write refuses by itself) (L3).
      try {
        await withdraw(storage, url);
      } catch (cause) {
        throw new UnshareError(false, cause, true);
      }
      return readInvitation(fetch, url);
    },
    invitees: async (event: Invitation) =>
      readInvitees(ordinaryDocument(base, event.url), (await getClient()).storage),
    /** Invite more people after creation. Their records are saved first, so nobody ever has access
     * without being on the guest list. On a published invitation for named guests, exactly the new
     * people are then given what publishing gives; nobody else's access is renewed or changed.
     * If that fails, their access is withdrawn and their records are removed again. */
    async addInvitees(
      existing: Invitation,
      guests: readonly InviteeData[],
    ): Promise<InviteeData[]> {
      guests = guests.map((guest) => ({ ...guest }));
      const { storage, stored } = await judged(existing, "invite people to");
      const { url } = stored;
      const known = await readInvitees(url, storage);
      const taken = new Set([owner, ...known.map((guest) => guest.webId)]);
      const added = guests
        .filter((guest) => !guest.webId || (!taken.has(guest.webId) && taken.add(guest.webId)))
        .map((guest) => ({ ...guest, event: entities.Event.subject(url) }));
      if (!added.length) return known;
      for (const guest of added) validateInvitee(guest);
      if (sharedWithGuests(stored))
        await preflightAccess(storage, session, url, stored, acpDialect, known);
      const { url: folder } = await container(storage, new URL(".", url).href, "invitees");
      const saved: string[] = [];
      const all = [...known, ...added];
      try {
        for (const guest of added)
          saved.push(
            (
              await createDocument(storage, folder, `guest-${crypto.randomUUID()}.ttl`, (at) =>
                entities.Invitee.serialize(at, guest),
              )
            ).url,
          );
        // A draft may have been published elsewhere from the list as it was before these joined.
        const current = sharedWithGuests(stored) ? stored : await readInvitation(fresh, url);
        if (!sharedWithGuests(current)) {
          if (options.checkInvitees && current.publication === "draft")
            for (const record of saved) draftAdditions.add(record);
          return all;
        }
        await publishAccess(storage, url, current, all, acpDialect, added);
        // Someone else's removal of these people, or an edit that overlapped (stop sharing,
        // cancel), decides over this one.
        const listed = await readInvitees(url, storage);
        const left = notOn(listed, added);
        if (left.length) await revokeGuests(storage, url, owner, left.map(webIdOf), acpDialect);
        const again = await readInvitation(fresh, url);
        if (again.etag !== current.etag) throw changed(url);
        return all.filter((guest) => !left.some((gone) => gone === guest));
      } catch (cause) {
        const webIds = notOn([], added).map(webIdOf);
        // Once listed, a publication elsewhere may have let them in, even if this was a draft.
        const exposed =
          stored.visibility === "invitees" && (sharedWithGuests(stored) || saved.length > 0);
        const withdraw = async () => {
          if (exposed) await revokeGuests(storage, url, owner, webIds, acpDialect);
        };
        try {
          await withdraw();
          for (const guest of saved) await discard(storage, guest).catch(() => undefined);
          await withdraw();
        } catch {
          // If the first withdrawal failed their records stay, so removing them covers them.
          throw new InviteesError("add", false, cause);
        }
        throw new InviteesError("add", true, cause);
      }
    },
    /** Take someone off the guest list. Their access is withdrawn and confirmed gone before the
     * record is deleted, on a draft too, where a failed publication may have left some, and withdrawn once more afterwards, because a publication or reshare that
     * read the list before the deletion may have granted it since. On a link invitation only the
     * record goes: anyone with the link can still open it. Replies they sent are kept. */
    async removeInvitee(existing: Invitation, webId: string): Promise<InviteeData[]> {
      const { storage, stored } = await judged(existing, "remove people from");
      const { url } = stored;
      if (webId === owner) throw new TypeError("The organiser can't be removed");
      const listed = stored.visibility === "invitees";
      const records = await inviteeRecords(url, storage);
      try {
        if (listed) {
          await mend(storage, url);
          await preflightAccess(storage, session, url, stored, acpDialect);
          await revokeGuests(storage, url, owner, [webId], acpDialect);
        }
      } catch (cause) {
        throw new InviteesError("remove", false, cause);
      }
      try {
        const theirs = records.filter(({ guest }) => guest.webId === webId);
        for (const record of theirs) await discard(storage, record.url);
      } catch (cause) {
        throw new InviteesError("remove", true, cause);
      }
      try {
        // It may have been published or shared again meanwhile, from the list they were still on.
        if (listed) await revokeGuests(storage, url, owner, [webId], acpDialect);
      } catch (cause) {
        throw new InviteesError("remove", false, cause, false);
      }
      return records.map(({ guest }) => guest).filter((guest) => guest.webId !== webId);
    },
    /** Delete a private draft or a cancelled invitation, with its replies and guest list. A
     * cancelled one that is still shared is unshared first. The invitation document goes last, so
     * a deletion that stops half way still shows it and can be repeated. */
    async remove(existing: Invitation): Promise<void> {
      const { storage, features, stored } = await judged(existing, "delete");
      const { url, etag, ...data } = stored;
      if (data.publication === "published" && data.eventStatus !== EVENT_STATUS.cancelled)
        throw new Error("Cancel this event or stop sharing it before deleting it");
      const folder = new URL(".", url).href;
      const parts = [
        guestListUrl(url),
        new URL("rsvps/", url).href,
        new URL("invitees/", url).href,
      ];
      const members = (await readContainerMembers(fetch, folder, { scope: base })) ?? [];
      if (
        members.some(
          (member) =>
            member.url !== url && !parts.includes(member.url) && !/\.ac[lr]$/.test(member.url),
        )
      )
        throw new Error("This event's folder holds other files, so it wasn't deleted");
      if (data.publication === "published")
        try {
          await mend(storage, url);
          await close(storage, url, data);
        } catch (cause) {
          throw new UnshareError(false, cause);
        }
      for (const part of parts) await discard(storage, part, true);
      await storage.delete(url, { ifMatch: etag as string });
      // Nothing is left to show or to find: tidying up is best effort.
      await discard(storage, folder).catch(() => undefined);
      try {
        await createTypeIndex({ storage, features, profile: owner, fetch }).unregister(
          entities.Event.typeIri,
          { instance: url },
          { index: "private" },
        );
      } catch {
        // A leftover hint names nothing that can be read.
      }
    },
    async notify(event: Invitation, webIds: readonly string[]) {
      const url = ordinaryDocument(base, event.url);
      const notify = createNotify({
        fetch: options.fetch,
        webId: owner,
        ownStorageRoots: [options.storageRoot],
      });
      return Promise.all(
        // No name or date: an inbox can be readable by others, and the invitation says them.
        webIds.map((webId) =>
          notify(webId, {
            ...roomInvitation(url),
            summary: "You're invited to an event",
            actor: owner,
          }),
        ),
      );
    },
  };
  return repository;
}
