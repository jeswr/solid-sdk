// AUTHORED-BY GPT-6.3 Astra
import { parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch } from "@jeswr/guarded-fetch";
import { containedResources } from "@jeswr/ldp-container";
import { ACP, checkOwnerOnly, createOwnerOnlySweep } from "@jeswr/pod-access";
import {
  LDP,
  type PolicyEvidence,
  publicHttpsUrl,
  publicTransport,
  readPolicyEvidence,
  SOLID,
  verifyStorageOwner,
} from "@jeswr/pod-access/requests-solid";
import {
  isGrantableTarget,
  type RoleGrant,
  readGrants,
  sealAccess,
  setGrants,
  unsealAccess,
} from "@jeswr/pod-access/roles";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { eventStorage } from "./access.js";
import { EVENT_STATUS, entities, validateEvent } from "./model.js";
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
  /** After losing the final log DELETE response, verify that only empty private
   * folders remain. Without a guard this is a read-only inspection. */
  emptyFolders(guard?: HostingGuard): Promise<void>;
}

type Model = PolicyEvidence["model"];
const managerModes = "append control read write";
const parent = (url: string) => new URL(url.endsWith("/") ? ".." : ".", url).href;
const suffixFor = (model: Model) => (model === "wac" ? ".acl" : ".acr");
const containerType = '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"';

function requireAccess(ok: unknown, message = "Couldn't verify hosted event access"): asserts ok {
  if (!ok) throw new Error(message);
}
function strong(etag: string | null): string {
  requireAccess(
    etag !== null && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag),
    "A strong ETag is required",
  );
  return etag;
}
function named(webId: string, role: RoleGrant["role"]): RoleGrant {
  return { agent: { type: "webid", id: webId }, role, inherited: false, source: "" };
}
function ownFile({ url, etag, control, policyEtag, model }: PolicyEvidence): HostedFile {
  return { url, etag, control, policyEtag: strong(policyEtag), model };
}

function sameFile(given: HostedFile, actual: HostedFile) {
  requireAccess(
    given.url === actual.url &&
      given.control === actual.control &&
      given.model === actual.model &&
      given.etag === actual.etag &&
      given.policyEtag === actual.policyEtag,
    "The file or its permissions changed",
  );
}

// Require the complete selection, including modes which have no corresponding
// role. A resource editor is never a manager and a reply writer gets only Append.
function otherAccounts(proof: PolicyEvidence, owner: string, modes: string) {
  requireAccess(!proof.sealed && !proof.securing && proof.policyEtag !== null);
  if (proof.url.endsWith("/")) privateModes(proof.members, owner);
  const others: string[] = [];
  for (const row of proof.resource) {
    requireAccess(row.agent.type === "webid");
    if (row.agent.id === owner) continue;
    requireAccess(row.modes.join(" ") === modes, "Unexpected hosted event permissions");
    others.push(account(row.agent.id));
  }
  return others.sort();
}

type GuestList = GuestRights["guests"];
function sameGuests(expected: GuestList, actual: GuestList) {
  const left = new Map(actual.map(({ webId, role }) => [webId, role]));
  requireAccess(expected.length === left.size);
  for (const { webId, role } of expected)
    requireAccess(left.get(webId) === role && left.delete(webId), "The guest list changed");
}

function sameAudience(expected: GuestRights, actual: GuestRights) {
  sameFile(expected.invitation, actual.invitation);
  sameFile(expected.replies, actual.replies);
  sameGuests(expected.guests, actual.guests);
}

function outstanding(pending: readonly HostingWrite[], target: string, control: string) {
  const versions = new Set<string>();
  for (const write of pending) {
    if (!write.grant || (write.target !== target && write.url !== control)) continue;
    requireAccess(write.target === target && write.url === control && write.method === "PUT");
    versions.add(strong(write.ifMatch));
  }
  return versions;
}
function confirmClosed(
  pending: readonly HostingWrite[],
  target: string,
  model: Model,
  proof?: PolicyEvidence,
) {
  const versions = outstanding(pending, target, target + suffixFor(model));
  if (proof)
    requireAccess(
      proof.sealed && !proof.securing && !versions.has(strong(proof.policyEtag)),
      "Finish removal",
    );
}

function privateName(paths: HostingPaths, url: string) {
  return (
    (url.startsWith(paths.invitees) &&
      /^guest-[\w-]{22,128}\.ttl$/.test(url.slice(paths.invitees.length))) ||
    (url.startsWith(paths.hosting) &&
      /^history-[\w-]{22,128}\.ttl$/.test(url.slice(paths.hosting.length)))
  );
}
function replyName(paths: HostingPaths, url: string) {
  return (
    url.startsWith(paths.replies) &&
    /^[\w~-][\w.~-]{0,254}$/.test(url.slice(paths.replies.length)) &&
    isGrantableTarget(url, paths.replies)
  );
}
function inLayout(paths: HostingPaths, url: string) {
  return (
    [
      parent(paths.base),
      paths.base,
      paths.folder,
      paths.hosting,
      paths.log,
      paths.invitees,
      paths.eventUrl,
      paths.replies,
    ].includes(url) ||
    privateName(paths, url) ||
    replyName(paths, url) ||
    (url.startsWith(paths.hosting) &&
      /^[\w-]{22,128}\/(?:(?:brief|request)\.ttl)?$/.test(url.slice(paths.hosting.length)))
  );
}

// A listing is a veto, never a source of deletions. Snapshot and validate the
// exact names from the owner's recorded plan before the first await.
function deletionLayout(paths: HostingPaths, plan: HostedDeletion | "empty") {
  const logEtag = plan === "empty" ? null : strong(plan.logEtag);
  const invitationEtag = plan === "empty" ? null : strong(plan.invitationEtag);
  const assignments = plan === "empty" ? [] : Array.from(plan.assignmentIds, paths.assignment);
  const guests = plan === "empty" ? [] : [...plan.inviteeUrls];
  const answers = plan === "empty" ? [] : [...plan.replyUrls];
  const archives = plan === "empty" ? [] : [...plan.historyUrls];
  requireAccess(
    guests.every((url) => url.startsWith(paths.invitees) && privateName(paths, url)) &&
      archives.every((url) => url.startsWith(paths.hosting) && privateName(paths, url)) &&
      answers.every((url) => replyName(paths, url)),
    "Unexpected deletion target",
  );
  const helpers = new Set(assignments.flatMap(({ brief, request }) => [brief, request]));
  const children = [
    ...assignments.flatMap(({ brief, request, folder }) => [brief, request, folder]),
    ...archives,
    ...guests,
    ...answers,
    paths.invitees,
    paths.replies,
  ];
  const order = [...children, paths.eventUrl, paths.log, paths.hosting, paths.folder];
  requireAccess(new Set(order).size === order.length);
  const folders = new Map<string, Set<string>>();
  for (const url of order) {
    if (url.endsWith("/")) folders.set(url, new Set());
  }
  for (const url of order) folders.get(parent(url))?.add(url);
  return { logEtag, invitationEtag, helpers, children, order, folders };
}

function requestMethod(init?: RequestInit) {
  return init?.method ?? "GET";
}

// The only reads permitted above storage are the exact CSS ancestor walk. Access
// documents must have been advertised before they can be used to grant any rights.
function transport({ storageRoot, fetch }: EventsRepositoryOptions): typeof globalThis.fetch {
  const origin = `${new URL(storageRoot).origin}/`;
  const send = createPodScopedFetch(origin, { fetch, maxRedirects: 0 });
  const above = new Set<string>();
  for (let folder = storageRoot; folder !== origin; ) {
    folder = parent(folder);
    above.add(folder);
    above.add(`${folder}.acr`);
  }
  return async (input, init = {}) => {
    const url = String(input);
    const method = requestMethod(init);
    const reading = method === "HEAD" || method === "GET";
    if (!reading || !above.has(url)) requireAccess(assertWithinPodScope(storageRoot, url) === url);
    const headers = new Headers(init.headers);
    // The sole untrusted writer may have replaced the request's media type.
    // Its HEAD must still return the actual version for conditional clearing.
    headers.set(
      "accept",
      method === "HEAD" && url.endsWith("/request.ttl") ? "*/*" : "text/turtle",
    );
    const timeout = AbortSignal.timeout(15_000);
    const response = await send(url, {
      ...init,
      headers,
      cache: "no-store",
      redirect: "error",
      signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    });
    const location = response.headers.get("location");
    requireAccess(
      !response.redirected &&
        (!response.url || response.url === url) &&
        (location === null || (method === "PUT" && location === url)),
      "Unexpected response address",
    );
    requireAccess(!response.headers.has("content-range"), "Incomplete hosted file");
    if (response.ok)
      requireAccess(
        reading ? response.status === 200 : [200, 201, 204, 205].includes(response.status),
      );
    return response;
  };
}

// All snapshots are bounded before buffering or cloning. A request file may be
// arbitrarily large. Never read it while revoking its writer.
async function turtleBody(response: Response, limit: number) {
  requireAccess(
    response.status === 200 &&
      /^text\/turtle\s*(;|$)/i.test(response.headers.get("content-type") ?? ""),
  );
  // Fetch decodes compressed bodies. A length on the unencoded response must
  // describe all bytes observed, including for an otherwise empty document.
  const declared = response.headers.get("content-length");
  const complete = (length: number) =>
    requireAccess(
      declared === null || response.headers.has("content-encoding") || String(length) === declared,
      "Incomplete hosted file",
    );
  const reader = response.body?.getReader();
  if (!reader) {
    complete(0);
    return "";
  }
  let length = 0;
  let text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        complete(length);
        return text + decoder.decode();
      }
      length += value.byteLength;
      requireAccess(length <= limit, "Hosted file is too large");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

async function emptyFile(io: typeof fetch, proof: Pick<HostedFile, "url" | "etag">) {
  const response = await io(proof.url);
  requireAccess(
    response.headers.get("etag") === proof.etag && !(await turtleBody(response, 1024)).trim(),
    "Expected the same empty file",
  );
}

async function checkedGraph(io: typeof fetch, url: string, etag: string) {
  const response = await io(url);
  requireAccess(response.headers.get("etag") === etag, "The stored version changed");
  const raw = await turtleBody(response, 1_048_576);
  return parseRdf(raw, "text/turtle", { baseIRI: url, maxQuads: 25_000 });
}

// Read pointers on this WebID only. A public index must never also be used as
// the private destination, even if its current access rules happen to be private.
function pointers(graph: Awaited<ReturnType<typeof checkedGraph>>, owner: string, name: string) {
  const result: string[] = [];
  for (const q of graph) {
    requireAccess(q.graph.termType === "DefaultGraph");
    if (q.subject.value === owner && q.predicate.value === name) {
      requireAccess(q.object.termType === "NamedNode");
      result.push(q.object.value.split("#")[0] as string);
    }
  }
  return result;
}

// A skipped, non-canonical or paged member is not proof of an empty folder.
async function list(io: typeof fetch, url: string, allowed: ReadonlySet<string>) {
  const response = await io(url);
  const etag = strong(response.headers.get("etag"));
  const parameters = (response.headers.get("link") ?? "").replace(/<[^<>]*>/g, "");
  requireAccess(!/\bnext\b/i.test(parameters));
  const raw = await turtleBody(response, 2 * 1024 * 1024);
  const dataset = await parseRdf(raw, "text/turtle", { baseIRI: url, maxQuads: 50_000 });
  const members = containedResources(dataset, url);
  let count = 0;
  for (const q of dataset) {
    if (q.predicate.value !== LDP.contains) continue;
    requireAccess(q.subject.value === url && q.graph.termType === "DefaultGraph");
    count++;
  }
  requireAccess(count === members.length && count <= 2048);
  const present = new Set<string>();
  for (const member of members) {
    requireAccess(
      member.termType === "NamedNode" && allowed.has(member.id),
      "Another file is in the hosted event folder",
    );
    present.add(member.id);
  }
  return { present, etag };
}

// Share duplicate HEADs and control reads only inside one read-only observation.
// Never carry a response over a write, an account check or a separate decision.
function readSet(io: typeof fetch): typeof fetch {
  const answers = new Map<string, Promise<Response>>();
  return async (input, init) => {
    const key = `${requestMethod(init)} ${String(input)}`;
    let answer = answers.get(key);
    if (!answer) {
      answer = io(input, init).then(async (response) => {
        if (init?.method === "HEAD" || !response.ok) return response;
        return new Response(await turtleBody(response, 1_048_576), { headers: response.headers });
      });
      answers.set(key, answer);
    }
    return (await answer).clone();
  };
}

// Every writer, including the role engine, must use exactly this one precondition,
// resource and method. An unexpected second effect never borrows the first guard.
function conditional(io: typeof fetch, write: HostingWrite, guard: HostingGuard): typeof fetch {
  let sent = false;
  return async (input, init = {}) => {
    const method = requestMethod(init);
    if (method === "HEAD" || method === "GET") return io(input, init);
    const headers = new Headers(init.headers);
    requireAccess(
      !sent &&
        method === write.method &&
        String(input) === write.url &&
        headers.get("if-match") === write.ifMatch &&
        headers.get("if-none-match") === (write.ifMatch === null ? "*" : null),
      "Unexpected hosted write",
    );
    sent = true;
    await guard({ ...write });
    return io(input, init);
  };
}

async function changeFile(io: typeof fetch, guard: HostingGuard, write: HostingWrite, body = "") {
  const { url, method, ifMatch } = write;
  const response = await conditional(
    io,
    write,
    guard,
  )(url, {
    method,
    headers: {
      ...(ifMatch === null ? { "if-none-match": "*" } : { "if-match": strong(ifMatch) }),
      ...(method === "PUT" && {
        "content-type": "text/turtle",
        ...(url.endsWith("/") && { link: containerType }),
      }),
    },
    ...(method === "PUT" && { body }),
  });
  requireAccess(response.ok, `Hosted write failed (${response.status})`);
}

function privateModes(modes: PolicyEvidence["resource"], owner: string) {
  const [row] = modes;
  requireAccess(
    modes.length === 1 &&
      row?.agent.type === "webid" &&
      row.agent.id === owner &&
      row.modes.join(" ") === managerModes,
    "Expected organiser-only access",
  );
}

// Exact raw modes and checkOwnerOnly are independent checks. In particular a root
// can have a public listing while everything it passes on must be private.
async function observation(
  options: EventsRepositoryOptions,
  io: typeof fetch,
  pinned: Model | undefined,
) {
  const { storageRoot, owner, acpDialect, storage: supplied } = options;
  const fetch = readSet(io);
  const storage = eventStorage(createSolidBackend({ root: storageRoot, fetch }));
  const head = await fetch(storageRoot, { method: "HEAD" });
  requireAccess(
    (head.headers.get("x-solid-demo-access-control") === "none") === Boolean(options.demo),
  );
  const { links } = await storage.head(storageRoot);
  const endpoint = (links.get("acl") ?? links.get(`${ACP}accessControl`))?.[0]?.target;
  const model: Model = endpoint === `${storageRoot}.acl` ? "wac" : "acp";
  requireAccess(
    endpoint === storageRoot + suffixFor(model) &&
      (model === "wac" || acpDialect === "css") &&
      (!pinned || pinned === model),
    "Expected WAC or trusted CSS ACP",
  );
  if (supplied)
    requireAccess(
      supplied.root === storageRoot &&
        supplied.protocol === "solid" &&
        supplied.features.accessControl.detail.model === model,
      "The session storage changed",
    );
  const sweep = createOwnerOnlySweep();
  const proofs = new Map<string, Promise<PolicyEvidence>>();
  function evidence(url: string) {
    let proof = proofs.get(url);
    if (!proof) {
      proof = readPolicyEvidence(url, {
        owner,
        model,
        storageRoot,
        fetch,
        ...(model === "acp" && { acpDialect: "css" }),
      });
      proofs.set(url, proof);
    }
    return proof;
  }
  async function privateResource(url: string, forNewMember = false) {
    const proof = await evidence(url);
    if (!forNewMember) privateModes(proof.resource, owner);
    if (url.endsWith("/")) privateModes(proof.members, owner);
    const result = await checkOwnerOnly({
      storage,
      ownerWebId: owner,
      url,
      accessModel: model,
      acpDialect,
      forNewMember,
      sweep,
      publicFetch: publicTransport(createPodScopedFetch(storageRoot)),
    });
    requireAccess(result.private, "Couldn't verify private storage");
    return proof;
  }
  const boundary = await privateResource(storageRoot, true);
  requireAccess(
    boundary.resource.every(
      ({ agent, modes }) =>
        (agent.type === "webid" && agent.id === owner) || modes.join(" ") === "read",
    ),
  );
  async function parents(url: string) {
    for (let folder = parent(url); folder !== storageRoot; folder = parent(folder))
      await privateResource(folder);
  }
  return { model, evidence, privateResource, parents, fetch };
}
type Observation = Awaited<ReturnType<typeof observation>>;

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
  options = { ...options };
  const { storageRoot, owner } = options;
  const io = transport(options);
  let pinned: Model | undefined;
  async function inspect() {
    const view = await observation(options, io, pinned);
    pinned ??= view.model;
    requireAccess(pinned === view.model);
    return view;
  }
  const roleOptions = (model: Model) => ({
    model,
    root: model === "acp" ? `${new URL(storageRoot).origin}/` : storageRoot,
    webId: owner,
    implementation: "css" as const,
  });

  // A create-only PUT reserves an empty name. Prove inheritance before the
  // reservation and again before installing an independent manager-only policy.
  async function reserve(url: string, guard: HostingGuard, resume = false) {
    const view = await inspect();
    await view.parents(url);
    const head = await io(url, { method: "HEAD" });
    const control = url + suffixFor(view.model);
    if (resume && head.ok) {
      const actual = await view.privateResource(url);
      if (actual.policyEtag) return actual;
      if (url.endsWith("/")) await list(io, url, new Set());
      else await emptyFile(io, actual);
    } else {
      requireAccess(head.status === 404, "That name is already in use or unavailable");
      requireAccess((await io(control)).status === 404, "That name already has access rules");
      await changeFile(io, guard, { target: url, url, method: "PUT", ifMatch: null });
    }
    const current = await inspect();
    await current.parents(url);
    const inherited = await current.privateResource(url);
    requireAccess(inherited.policyEtag === null, "Unexpected access rules");
    const effect: HostingWrite = { method: "PUT", url: control, target: url, ifMatch: null };
    const roles = {
      ...roleOptions(current.model),
      kind: url.endsWith("/") ? ("folder" as const) : ("resource" as const),
      fetch: conditional(io, effect, guard),
    };
    const expected = await readGrants(url, { ...roles, fetch: current.fetch });
    const result = await setGrants([url], [named(owner, "manager")], {
      ...roles,
      expected,
      ownOnly: true,
    });
    if (result.failed.length) throw result.failed[0]?.error;
    const final = await inspect();
    await final.parents(url);
    const proof = await final.privateResource(url);
    requireAccess(proof.policyEtag && !proof.sealed && !proof.securing);
    return proof;
  }
  // A response may have been lost at any create. Only finish the exact prefix
  // of this reservation, with no guests, assignments or replies. If both files
  // exist, return their current versions for the caller to compare with its log.
  async function prepareEvent(guard: HostingGuard) {
    await reserve(parent(paths.base), guard, true);
    await reserve(paths.base, guard, true);
    const ordered = [
      paths.folder,
      paths.hosting,
      paths.invitees,
      paths.replies,
      eventUrl,
      paths.log,
    ];
    const existing = new Set<string>();
    if ((await io(paths.folder, { method: "HEAD" })).ok) {
      const view = await inspect();
      await view.parents(paths.folder);
      existing.add(paths.folder);
      for (const folder of [paths.folder, paths.hosting, paths.invitees, paths.replies]) {
        if (!existing.has(folder)) continue;
        const proof = await view.privateResource(folder);
        const children = new Set(ordered.filter((entry) => parent(entry) === folder));
        const { present, etag } = await list(io, folder, children);
        requireAccess(proof.etag === etag);
        for (const entry of present) existing.add(entry);
      }
      requireAccess(
        ordered.slice(0, existing.size).every((url) => existing.has(url)),
        "Couldn't confirm the unfinished draft",
      );
      if (existing.has(eventUrl) && !existing.has(paths.log))
        await emptyFile(io, await view.privateResource(eventUrl));
    }
    for (const url of ordered) await reserve(url, guard, existing.has(url));
    const final = await inspect();
    await final.parents(paths.log);
    const invitation = ownFile(await final.privateResource(eventUrl));
    const log = ownFile(await final.privateResource(paths.log));
    return { invitation, log };
  }
  async function preparePrivate(url: string, guard: HostingGuard) {
    requireAccess(privateName(paths, url));
    return ownFile(await reserve(url, guard));
  }

  async function guestView(view: Observation): Promise<GuestRights> {
    await view.parents(eventUrl);
    await view.privateResource(paths.hosting);
    await view.privateResource(paths.log);
    await view.privateResource(paths.invitees);
    const invitation = await view.evidence(eventUrl);
    const replies = await view.evidence(paths.replies);
    const readers = otherAccounts(invitation, owner, "read");
    const writers = new Set(otherAccounts(replies, owner, "append"));
    const guests = readers.map((webId) => ({
      webId,
      role: writers.delete(webId) ? ("commenter" as const) : ("viewer" as const),
    }));
    requireAccess(!writers.size, "Unexpected reply access");
    return { invitation: ownFile(invitation), replies: ownFile(replies), guests };
  }
  async function guestRights() {
    return guestView(await inspect());
  }

  // An old conditional grant may still land even when the right is absent.
  // Write back the exact checked policy, keeping other guests and seals intact.
  // In either caller a retained ETag fails the subsequent readback.
  async function invalidateGrant(view: Observation, file: HostedFile, guard: HostingGuard) {
    const { url, control, policyEtag } = file;
    const response = await view.fetch(control);
    requireAccess(response.headers.get("etag") === policyEtag);
    await changeFile(
      io,
      guard,
      {
        method: "PUT",
        target: url,
        url: control,
        ifMatch: policyEtag,
      },
      await turtleBody(response, 1_048_576),
    );
  }

  async function setGuestRights(
    webId: string,
    role: GuestRole | null,
    expected: GuestRights,
    guard: HostingGuard,
    pending: readonly HostingWrite[] = [],
  ) {
    requireAccess(
      account(webId) !== owner && (role === null || role === "viewer" || role === "commenter"),
    );
    const given: GuestRights = {
      invitation: { ...expected.invitation },
      replies: { ...expected.replies },
      guests: expected.guests.map((guest) => ({ ...guest })),
    };
    const saved = pending.map((write) => ({ ...write }));
    let view = await inspect();
    let current = await guestView(view);
    sameAudience(given, current);
    const selection = new Map(current.guests.map((g) => [g.webId, g.role]));
    const old = selection.get(webId);
    const widening = role !== null && (!old || (old === "viewer" && role === "commenter"));
    requireAccess(!widening || !saved.length, "Finish withdrawal before granting access");
    const blocked = {
      invitation: outstanding(saved, eventUrl, current.invitation.control),
      replies: outstanding(saved, paths.replies, current.replies.control),
    };

    // Each transition changes at most one document. The role engine reads the
    // same two policies as the raw proof, then compares its entire version token.
    async function transition(which: "invitation" | "replies", next: GuestRole | null) {
      const file = current[which];
      const changed = (selection.get(webId) ?? null) !== next;
      if (!changed && !blocked[which].has(file.policyEtag)) return;
      const effect: HostingWrite = {
        method: "PUT",
        target: file.url,
        url: file.control,
        ifMatch: file.policyEtag,
        ...(widening && next && { grant: next }),
      };
      if (changed) {
        if (next === null) selection.delete(webId);
        else selection.set(webId, next);
        const options = {
          ...roleOptions(view.model),
          kind: "document" as const,
          commentsContainer: paths.replies,
        };
        const before = await readGrants(eventUrl, { ...options, fetch: view.fetch });
        const grants = [
          named(owner, "manager"),
          ...Array.from(selection, ([id, role]) => named(id, role)),
        ];
        const result = await setGrants([eventUrl], grants, {
          ...options,
          expected: before,
          fetch: conditional(io, effect, async (step) => {
            // A role version binds policy documents, not the content that will
            // become readable or the replies that may have arrived meanwhile.
            if (step.grant) sameAudience(current, await guestRights());
            await guard(step);
          }),
        });
        if (result.failed.length) throw result.failed[0]?.error;
      } else await invalidateGrant(view, file, guard);

      view = await inspect();
      const actual = await guestView(view);
      sameGuests(
        Array.from(selection, ([webId, role]) => ({ webId, role })),
        actual.guests,
      );
      const other = which === "invitation" ? "replies" : "invitation";
      sameFile(current[other], actual[other]);
      requireAccess(
        current.invitation.etag === actual.invitation.etag &&
          file.policyEtag !== actual[which].policyEtag &&
          !blocked[which].has(actual[which].policyEtag),
        "Check guest access again",
      );
      current = actual;
    }
    if (widening) {
      if (!old) await transition("invitation", "viewer");
      if (role === "commenter") await transition("replies", "commenter");
    } else {
      // An in-flight Append must be invalidated before dropping Read.
      await transition(
        "replies",
        old === "commenter" && role !== "commenter" ? "viewer" : (old ?? null),
      );
      await transition("invitation", role);
    }
    return current;
  }

  async function checkPrivate(url: string) {
    requireAccess(inLayout(paths, url));
    const view = await inspect();
    // A guest can append directly to the collection, never to a stored answer.
    if (replyName(paths, url)) await guestView(view);
    else await view.parents(url);
    const proof = await view.privateResource(url);
    if (url.startsWith(paths.invitees) && url !== paths.invitees && view.model === "acp")
      ownFile(proof);
    return proof.etag;
  }
  // This instance can make the offer only once, with the two versions returned
  // by its own reservation. Recovery on another device can only close it.
  const offers = new Map<string, AssignmentRights>();
  async function prepareAssignment(id: string, guard: HostingGuard) {
    const assignment = paths.assignment(id);
    await reserve(assignment.folder, guard);
    const brief = ownFile(await reserve(assignment.brief, guard));
    const request = ownFile(await reserve(assignment.request, guard));
    offers.set(id, { brief: { ...brief }, request: { ...request } });
    return { brief, request };
  }

  async function assignmentState(id: string, webId: string, phase: "empty" | "request" | "live") {
    requireAccess(account(webId) !== owner);
    const assignment = paths.assignment(id);
    const view = await inspect();
    await view.parents(assignment.brief);
    requireAccess(
      !(await guestView(view)).guests.some((guest) => guest.webId === webId),
      "An invited guest can't also be a co-host",
    );
    const brief = await view.evidence(assignment.brief);
    const request = await view.evidence(assignment.request);
    const reader = otherAccounts(brief, owner, "read");
    const writer = otherAccounts(request, owner, "append read write");
    if (phase === "live") requireAccess(reader.length === 1 && reader[0] === webId);
    else {
      await view.privateResource(brief.url);
      await emptyFile(io, brief);
    }
    if (phase !== "empty") requireAccess(writer.length === 1 && writer[0] === webId);
    else {
      await view.privateResource(request.url);
      await emptyFile(io, request);
    }
    return { brief, request };
  }
  async function assignmentRights(id: string, webId: string) {
    const { brief, request } = await assignmentState(id, webId, "live");
    return { brief: ownFile(brief), request: ownFile(request) };
  }
  async function assignmentPolicy(
    proof: PolicyEvidence,
    guard: HostingGuard,
    grant?: { webId: string; role: "editor" | "viewer" },
  ) {
    const { url, control, policyEtag, model, version } = proof;
    const effect: HostingWrite = {
      target: url,
      url: control,
      method: "PUT",
      ifMatch: policyEtag,
      ...(grant && { grant: grant.role }),
    };
    const selection = [named(owner, "manager")];
    if (grant) selection.push(named(grant.webId, grant.role));
    const result = await setGrants([url], selection, {
      ...roleOptions(model),
      expected: { [url]: version },
      ownOnly: true,
      securing: !grant,
      fetch: conditional(io, effect, guard),
    });
    if (result.failed.length) throw result.failed[0]?.error;
  }
  async function grantAssignment(
    id: string,
    webId: string,
    expected: AssignmentRights,
    guard: HostingGuard,
  ) {
    const receipt = offers.get(id);
    requireAccess(receipt, "Use a fresh co-host invitation");
    offers.delete(id);
    sameFile(receipt.brief, expected.brief);
    sameFile(receipt.request, expected.request);
    function reviewed(
      phase: "empty" | "request",
      previous: Awaited<ReturnType<typeof assignmentState>>,
    ) {
      return async (step: HostingWrite) => {
        // The two control PUTs are independent. Verify both files, their
        // parents and their roles at the last point before recording each one.
        const current = await assignmentState(id, webId, phase);
        for (const key of ["brief", "request"] as const) {
          sameFile(ownFile(previous[key]), ownFile(current[key]));
          requireAccess(previous[key].version === current[key].version);
        }
        await guard(step);
      };
    }
    const before = await assignmentState(id, webId, "empty");
    sameFile(receipt.brief, ownFile(before.brief));
    sameFile(receipt.request, ownFile(before.request));
    await assignmentPolicy(before.request, reviewed("empty", before), { webId, role: "editor" });
    const after = await assignmentState(id, webId, "request");
    sameFile(receipt.brief, ownFile(after.brief));
    requireAccess(
      receipt.request.policyEtag !== after.request.policyEtag &&
        receipt.request.etag === after.request.etag,
    );
    await assignmentPolicy(after.brief, reviewed("request", after), { webId, role: "viewer" });
    const granted = await assignmentRights(id, webId);
    requireAccess(
      receipt.brief.policyEtag !== granted.brief.policyEtag &&
        receipt.brief.etag === granted.brief.etag &&
        receipt.request.etag === granted.request.etag &&
        granted.request.policyEtag === after.request.policyEtag,
    );
    return granted;
  }

  async function exists(url: string, model: Model) {
    const head = await io(url, { method: "HEAD" });
    if (head.ok) return true;
    // Absence alone says nothing about the surviving authority at the old name.
    requireAccess(
      head.status === 404 && (await io(url + suffixFor(model))).status === 404,
      "Couldn't verify removal",
    );
    return false;
  }
  async function closing(url: string) {
    const view = await inspect();
    const folder = parent(url);
    await view.parents(folder);
    const directory = await exists(folder, view.model);
    if (directory) await view.privateResource(folder);
    if (!(await exists(url, view.model))) return { view };
    requireAccess(directory);
    return { view, proof: await view.evidence(url) };
  }
  async function privateAssignment(view: Observation, proof: PolicyEvidence) {
    // A named ACR can itself carry the SDK's seal. The generic checker rejects
    // metadata on that node. Only readPolicyEvidence verifies the exact marker,
    // checks the remaining closed CSS graph and accounts for every ancestor.
    // All parents have independently passed checkOwnerOnly in this observation.
    if (proof.model === "acp" && (proof.sealed || proof.securing)) {
      privateModes(proof.resource, owner);
      strong(proof.policyEtag);
    } else await view.privateResource(proof.url);
  }
  async function revoke(url: string, guard: HostingGuard, pending: readonly HostingWrite[]) {
    const versions: (string | null)[] = [];
    const initial = await closing(url);
    const first = initial.proof;
    if (!first) return versions;
    let view = initial.view;
    let proof = first;
    if (first.sealed && first.resource.length > 1) {
      // The observed permissions contradict the seal. Remove only this invalid
      // marker before restarting securing, otherwise both markers would coexist.
      // This changes no rights. An interruption leaves an ordinary withdrawal.
      const prior = ownFile(first);
      const write: HostingWrite = {
        method: "PUT",
        target: url,
        url: prior.control,
        ifMatch: prior.policyEtag,
      };
      await unsealAccess(url, {
        ...roleOptions(first.model),
        fetch: conditional(io, write, guard),
      });
      versions.push(prior.policyEtag);
      const latest = await closing(url);
      requireAccess(
        latest.proof && !latest.proof.sealed && latest.proof.policyEtag !== prior.policyEtag,
      );
      view = latest.view;
      proof = latest.proof;
    }
    if ((!proof.sealed && !proof.securing) || proof.resource.length > 1) {
      await assignmentPolicy(proof, guard);
      versions.push(proof.policyEtag);
      return versions;
    }
    // A previous attempt already narrowed the policy. A mark by itself proves
    // nothing. Verify before proceeding even if that attempt lost its response.
    await privateAssignment(view, proof);
    if (proof.sealed && outstanding(pending, url, proof.control).has(strong(proof.policyEtag))) {
      await invalidateGrant(view, ownFile(proof), guard);
      versions.push(proof.policyEtag);
    }
    return versions;
  }
  async function clearAndSeal(
    url: string,
    guard: HostingGuard,
    replaced: readonly (string | null)[],
  ) {
    const { view, proof } = await closing(url);
    if (!proof) return;
    await privateAssignment(view, proof);
    requireAccess(!replaced.includes(proof.policyEtag), "The old policy version is still live");
    if (proof.sealed) return;
    requireAccess(proof.securing);
    const previous = ownFile(proof);
    await changeFile(io, guard, { method: "PUT", target: url, url, ifMatch: previous.etag });
    const checked = await inspect();
    await checked.parents(url);
    const cleared = await checked.evidence(url);
    await privateAssignment(checked, cleared);
    requireAccess(
      cleared.securing &&
        cleared.policyEtag === previous.policyEtag &&
        cleared.etag !== previous.etag,
    );
    await emptyFile(io, cleared);
    const effect: HostingWrite = {
      method: "PUT",
      target: url,
      url: previous.control,
      ifMatch: previous.policyEtag,
    };
    await sealAccess(url, { ...roleOptions(cleared.model), fetch: conditional(io, effect, guard) });
    return previous.policyEtag;
  }
  async function confirmFile(
    url: string,
    pending: readonly HostingWrite[],
    replaced: readonly (string | null)[] = [],
  ) {
    const { view, proof } = await closing(url);
    confirmClosed(pending, url, view.model, proof);
    if (proof) {
      requireAccess(!replaced.includes(proof.policyEtag), "The old policy version is still live");
      await privateAssignment(view, proof);
      await emptyFile(io, proof);
    }
  }
  async function checkRetired(id: string, pending: readonly HostingWrite[] = []) {
    const { brief, request } = paths.assignment(id);
    const saved = pending.map((entry) => ({ ...entry }));
    for (const url of [brief, request]) await confirmFile(url, saved);
  }
  async function retireAssignment(
    id: string,
    guard: HostingGuard,
    pending: readonly HostingWrite[] = [],
  ) {
    const { brief, request } = paths.assignment(id);
    offers.delete(id);
    const saved = pending.map((entry) => ({ ...entry }));
    // Try both withdrawals before reading back content. Failure on one file
    // must neither leave the other untouched nor be reported as success.
    const failures = new Map<string, unknown>();
    const narrowed = new Map<string, (string | null)[]>();
    for (const url of [brief, request]) {
      try {
        narrowed.set(url, await revoke(url, guard, saved));
      } catch (cause) {
        failures.set(url, cause);
      }
    }
    for (const [url, versions] of narrowed) {
      try {
        const replaced = await clearAndSeal(url, guard, versions);
        if (replaced !== undefined) versions.push(replaced);
      } catch (cause) {
        failures.set(url, cause);
      }
    }
    for (const [url, versions] of narrowed) {
      if (failures.has(url)) continue;
      try {
        await confirmFile(url, saved, versions);
      } catch (cause) {
        failures.set(url, cause);
      }
    }
    if (failures.size) {
      const remaining = [...failures.keys()].map((url) =>
        url === brief ? "briefing access" : "request access",
      );
      throw new AggregateError(failures.values(), `Finish removal of ${remaining.join(" and ")}`);
    }
  }

  async function invitation(etag: string) {
    const dataset = await checkedGraph(io, eventUrl, etag);
    const data = entities.Event.parse(eventUrl, dataset);
    requireAccess(
      data &&
        data.organizer === owner &&
        !data.guestListVisible &&
        data.visibility === "invitees" &&
        entities.Event.build(eventUrl, data).equals(dataset),
      "Check the original invitation and its organiser",
    );
    validateEvent(data, data);
    return data;
  }

  // Register only in the owner's own private settings. Prove both the existing
  // documents and the policy a missing document would receive before creation.
  async function indexLayout(removing = false) {
    const profile = owner.split("#")[0] as string;
    requireAccess(isGrantableTarget(profile, storageRoot, ["events", "hosted"]));
    const settings = `${storageRoot}settings/`;
    const view = await inspect();
    const card = await view.evidence(profile);
    requireAccess(
      card.resource.every(
        ({ agent, modes }) =>
          (agent.type === "webid" && agent.id === owner) || modes.join(" ") === "read",
      ),
    );
    const body = await checkedGraph(view.fetch, profile, card.etag);
    const listed = pointers(body, owner, SOLID.publicTypeIndex);
    const privateLinks = pointers(body, owner, SOLID.privateTypeIndex);
    const linked = pointers(body, owner, "http://www.w3.org/ns/pim/space#preferencesFile");
    requireAccess(linked.length <= 1);
    const linkedByProfile = linked.length > 0 || privateLinks.length > 0;
    const versions = new Map<string, string | null>([[profile, card.etag]]);
    async function optional(url: string) {
      requireAccess(
        url === settings ||
          (parent(url) === settings &&
            !url.endsWith("/") &&
            isGrantableTarget(url, settings) &&
            !listed.includes(url)),
        "Check the private Type Index address",
      );
      const existsNow = await exists(url, view.model);
      if (existsNow && url !== settings) requireAccess(versions.get(settings));
      const version = existsNow ? (await view.privateResource(url)).etag : null;
      versions.set(url, version);
      return version;
    }
    await optional(settings);
    if (linked.length || !privateLinks.length) {
      const prefs = linked[0] ?? `${settings}prefs.ttl`;
      const etag = await optional(prefs);
      if (etag) {
        const preferences = await checkedGraph(view.fetch, prefs, etag);
        privateLinks.push(...pointers(preferences, owner, SOLID.privateTypeIndex));
      }
    }
    requireAccess(new Set(privateLinks).size <= 1);
    const conventional = `${settings}privateTypeIndex.ttl`;
    const index = privateLinks[0] ?? conventional;
    requireAccess(!versions.has(index));
    const version = await optional(index);
    let referencesEvent = false;
    if (removing) {
      // Discovery alone cannot distinguish a completed unregister from a
      // disconnected preferences file. Check the original conventional name
      // even after a restart. Never write to an unlinked index to repair it.
      for (const url of new Set([index, conventional])) {
        const etag = url === index ? version : await optional(url);
        if (!etag) continue;
        const graph = await checkedGraph(view.fetch, url, etag);
        for (const q of graph) {
          if (q.predicate.value !== SOLID.instance || q.object.value !== eventUrl) continue;
          requireAccess(
            url === index && linkedByProfile && privateLinks.length,
            "Reconnect the private Type Index before deleting this event",
          );
          referencesEvent = true;
        }
      }
    }
    return { index, settings, profile, versions, referencesEvent, model: view.model };
  }

  async function updateRegistration(
    operation: "add" | "remove" | "check-absent",
    guard: HostingGuard,
    reviewedIndex?: string,
  ) {
    const removing = operation !== "add";
    const initial = await indexLayout(removing);
    if (removing) requireAccess(initial.index === reviewedIndex, "The private Type Index changed");
    // Even on an SDK conflict retry a different profile, preferences file or
    // Type Index cannot inherit the permission to update the reviewed one.
    const { profile, index, settings, versions, model } = initial;
    const head = new Set([storageRoot, storageRoot + suffixFor(model), parent(profile)]);
    const fetch: typeof globalThis.fetch = async (input, init = {}) => {
      const url = String(input);
      const method = requestMethod(init);
      if (method === "HEAD" && head.has(url)) return io(input, init);
      requireAccess(versions.has(url));
      if (method === "HEAD") return io(input, init);
      if (method === "GET") {
        // Discovery can legitimately skip a missing document. It must never
        // skip an existing one or use a truncated graph to replace its contents.
        const response = await io(input, init);
        if (response.status === 404 && versions.get(url) === null) return response;
        strong(response.headers.get("etag"));
        return new Response(await turtleBody(response, 1_048_576), { headers: response.headers });
      }
      requireAccess(
        method === "PUT" && (operation === "add" || (operation === "remove" && url === index)),
      );
      const fresh = await indexLayout();
      const version = fresh.versions.get(url);
      requireAccess(
        fresh.index === index && version !== undefined && (url !== settings || version === null),
      );
      return conditional(io, { method, url, target: url, ifMatch: version }, guard)(input, init);
    };
    const storage = eventStorage(createSolidBackend({ root: storageRoot, fetch }));
    const registry = createTypeIndex({
      storage,
      features: storage.features,
      profile: owner,
      fetch,
      ownerOnlyInside: async (folder, signal, document) => {
        signal.throwIfAborted();
        const now = await indexLayout();
        return (
          folder === storageRoot ||
          (folder === settings && document !== undefined && now.versions.get(document) === null)
        );
      },
    });
    const type = entities.Event.typeIri;
    const location = { instance: eventUrl };
    if (operation === "remove") await registry.unregister(type, location, { index: "private" });
    if (operation === "add") await registry.register(type, location, { index: "private" });
    const final = await indexLayout(removing);
    requireAccess(final.index === index && !final.referencesEvent);
    const found = await registry.findRegistrations(type, { sources: ["private"] });
    requireAccess(
      found.some((entry) => entry.location === eventUrl && entry.source === "private") ===
        (operation === "add"),
      "Couldn't confirm the private Type Index change",
    );
  }
  async function cleanup(plan: HostedDeletion | "empty", confirmation?: HostingGuard) {
    const { logEtag, invitationEtag, helpers, children, order, folders } = deletionLayout(
      paths,
      plan,
    );
    async function checked(view: Observation, url: string) {
      if (helpers.has(url)) {
        const proof = await view.evidence(url);
        confirmClosed([], url, view.model, proof);
        await privateAssignment(view, proof);
        await emptyFile(io, proof);
        return proof;
      }
      const proof = await view.privateResource(url);
      if (
        url === paths.replies ||
        url === eventUrl ||
        (url.startsWith(paths.invitees) && url !== paths.invitees && view.model === "acp")
      )
        ownFile(proof);
      if (url === paths.log) requireAccess(proof.etag === logEtag, "The deletion decision changed");
      if (url === eventUrl) {
        requireAccess(proof.etag === invitationEtag, "The invitation changed");
        const data = await invitation(invitationEtag);
        requireAccess(
          data.publication === "draft" || data.eventStatus === EVENT_STATUS.cancelled,
          "Withdraw guest access or cancel first",
        );
      }
      return proof;
    }

    // Inspect the complete tree, top down. HEAD every expected child even if
    // not listed. An orphan ACL, a hidden entry or an incomplete listing stops
    // the operation before the first DELETE.
    const frozen = new Map<string, PolicyEvidence>();
    const listed = new Set<string>();
    const before = await inspect();
    await before.parents(paths.folder);
    for (const url of order.reverse()) {
      const present = await exists(url, before.model);
      requireAccess(url === paths.folder || present === listed.has(url), "Incomplete event folder");
      if (!present) continue;
      const proof = await checked(before, url);
      frozen.set(url, proof);
      const allowed = folders.get(url);
      if (allowed) {
        const listing = await list(io, url, allowed);
        requireAccess(proof.etag === listing.etag);
        for (const child of listing.present) listed.add(child);
      }
    }
    const logged = frozen.has(paths.log);
    if (!logged) requireAccess(!frozen.has(eventUrl), "Missing deletion decision");
    if (!logged || !frozen.has(eventUrl))
      requireAccess(
        children.every((url) => !frozen.has(url)),
        "Unfinished deletion without its invitation",
      );
    const registration = await indexLayout(true);
    if (plan === "empty") {
      // With no log there is no authority to remove a registration or any
      // event data. Only the final two directories can remain.
      requireAccess(!logged && !frozen.has(eventUrl) && !registration.referencesEvent);
      if (!confirmation) {
        requireAccess(frozen.has(paths.folder));
        return;
      }
    }
    requireAccess(confirmation);
    const guard = confirmation;

    async function discard(url: string) {
      const previous = frozen.get(url);
      if (!previous) return;
      const view = await inspect();
      await view.parents(url);
      if (frozen.has(paths.log)) {
        await view.parents(paths.log);
        await checked(view, paths.log);
      }
      const current = await checked(view, url);
      requireAccess(
        previous.policyEtag === current.policyEtag,
        "Permissions changed during deletion",
      );
      if (folders.has(url)) {
        // Removing its children changed the folder ETag. Take the version from
        // a fresh, complete listing only after proving it is empty.
        const empty = await list(io, url, new Set());
        requireAccess(current.etag === empty.etag);
      } else requireAccess(current.etag === previous.etag, "A file changed during deletion");
      await changeFile(io, guard, { method: "DELETE", url, target: url, ifMatch: current.etag });
      requireAccess(!(await exists(url, view.model)), "Couldn't verify deletion");
      frozen.delete(url);
    }

    async function remaining() {
      for (const folder of [paths.folder, paths.hosting]) {
        if (!frozen.has(folder)) continue;
        const expected = new Set([...frozen.keys()].filter((url) => parent(url) === folder));
        const { present } = await list(io, folder, expected);
        requireAccess(present.size === expected.size);
      }
    }

    for (const url of children) await discard(url);
    await remaining();
    await discard(eventUrl);
    // Until unregister is confirmed the log is the route back to this event,
    // including after a lost invitation DELETE response.
    await updateRegistration(logged ? "remove" : "check-absent", guard, registration.index);
    await remaining();
    await discard(paths.log);
    await discard(paths.hosting);
    await discard(paths.folder);
  }

  async function register(guard: HostingGuard) {
    const before = await guestRights();
    await invitation(before.invitation.etag);
    await updateRegistration("add", guard);
    sameAudience(before, await guestRights());
  }

  return Object.freeze({
    paths,
    prepareEvent,
    preparePrivate,
    checkPrivate,
    register,
    guestRights,
    setGuestRights,
    prepareAssignment,
    grantAssignment,
    assignmentRights,
    retireAssignment,
    checkRetired,
    deleteHostedEvent: (plan: HostedDeletion, guard: HostingGuard) => cleanup(plan, guard),
    emptyFolders: (guard?: HostingGuard) => cleanup("empty", guard),
  });
}
