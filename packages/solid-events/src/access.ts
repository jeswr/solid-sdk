// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  ACP,
  type AccessClient,
  type AccessGrant,
  type AcpDialect,
  checkOwnerOnly,
  createAccessClient,
  detectAccessControl,
} from "@jeswr/pod-access";
import { type PrivateAccessSession, readAccessModes, setGrants } from "@jeswr/pod-access/roles";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { isCoverOf, ownCover } from "./cover.js";
import { EVENT_STATUS, type EventData, guestListAvailable, type InviteeData } from "./model.js";

/** The HTTP client lowercases Link relations. Preserve conflicting targets
 * for pod-access to reject, including conflicts with rel="acl". */
export function eventStorage(storage: StorageClient): StorageClient {
  const relation = `${ACP}accessControl`;
  const head: StorageClient["head"] = async (url, options) => {
    const response = await storage.head(url, options);
    const typed = response.links.get(relation.toLowerCase());
    if (!typed) return response;
    const links = new Map(response.links);
    links.set(relation, typed.concat(links.get(relation) ?? []));
    return { ...response, links };
  };
  return new Proxy(storage, {
    get(target, key) {
      if (key === "head") return head;
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** ESS separates ACR management from resource Control. The sharing editor
 * cannot preserve that management, so reject it before even creating a draft. */
export function sharing(storage: StorageClient, acpDialect?: AcpDialect) {
  if (storage.protocol !== "solid")
    throw new Error("This invitation layout currently needs a Solid pod");
  const access = createAccessClient({ storage, acpDialect });
  const model = access.model();
  if (model !== "wac" && !(model === "acp" && acpDialect === "css"))
    throw new Error("Event sharing requires WAC or ACP with a trusted CSS dialect");
  return access;
}

export async function checkEventRoot(
  storage: StorageClient,
  session: PrivateAccessSession,
  acpDialect?: AcpDialect,
) {
  const root = storage.root;
  if (sharing(storage, acpDialect).model() === "wac") {
    const detected = await detectAccessControl({ storage, url: root });
    if (acpDialect !== undefined && detected.model !== "wac")
      throw new Error("Cannot confirm WAC at the storage root");
    if (
      detected.model === "acp" ||
      (detected.model === "undecided" &&
        ["mixed-models", "ambiguous-link", "ambiguous-dialect"].includes(detected.reason))
    )
      throw new Error("The storage root contradicts WAC discovery");
    return;
  }
  const verdict = await checkOwnerOnly({
    storage,
    url: root,
    ownerWebId: session.webId,
    acpDialect,
    // A default CSS pod lets anyone list the root itself, which is not passed on.
    forNewMember: true,
  });
  if (verdict.private) return;
  throw new Error("Cannot verify the pod's ACP rules for events");
}

/** Seal (when the caller just created it) or verify owner-only access, through pod-access.
 * This package delegates policy writes to pod-access using the trusted host configuration.
 * A container the caller did not create
 * is verified and never rewritten, so access another application configured is not replaced.
 * A document the caller just created gets its own owner-only policy (so it can later be shared
 * on its own); any other document is only verified. */
export async function sealNewResource(
  storage: StorageClient,
  session: PrivateAccessSession,
  target: string,
  options: { created: boolean; acpDialect?: AcpDialect },
): Promise<void> {
  const { acpDialect } = options;
  const access = sharing(storage, acpDialect);
  const owner = session.webId;
  if (options.created) {
    const sealed = await setGrants(
      [target],
      [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: target }],
      {
        fetch: session.fetch,
        root: session.storageUrl,
        webId: owner,
        kind: target.endsWith("/") ? "folder" : "resource",
        ownOnly: true,
        model: access.model() === "acp" ? "acp" : "wac",
        ...(access.model() === "acp" && { implementation: acpDialect }),
      },
    );
    if (sealed.failed.length)
      throw new Error("Couldn't protect the invitation storage as owner-only");
  }
  const verdict = await checkOwnerOnly({ storage, url: target, ownerWebId: owner, acpDialect });
  if (!verdict.private) throw new Error("The invitation storage isn't owner-only");
}

type Agent = { public: true } | string;

/** Who an invitation is shared with: the public for link invitations, else the named WebIDs. */
function audienceOf(event: EventData, invitees: readonly InviteeData[]): Agent[] {
  return event.visibility === "link"
    ? [{ public: true }]
    : invitees.flatMap((i) => (i.webId && i.webId !== event.organizer ? [i.webId] : []));
}
const isPublic = (agent: unknown) =>
  typeof agent === "object" && agent !== null && ("public" in agent || "authenticated" in agent);

function requireOrganizer(grants: readonly AccessGrant[], owner: string) {
  const modes = new Set(grants.filter((g) => g.agent === owner).flatMap((g) => g.modes));
  if (!modes.has("control") || !modes.has("write") || !modes.has("read"))
    throw new Error("Cannot confirm organiser control");
}

/** Check both targets before any state change or compensating revocation.
 * The sharing editor lists local grants only. The private parent proof also
 * covers all additive ancestor member controls up to the storage root. */
export async function preflightAccess(
  storage: StorageClient,
  session: PrivateAccessSession,
  url: string,
  event: EventData,
  acpDialect: AcpDialect | undefined,
  widening?: readonly InviteeData[],
) {
  const access = sharing(storage, acpDialect);
  const acp = access.model() === "acp";
  const replies = new URL("rsvps/", url).href;
  if (acp) {
    const folder = new URL(".", url).href;
    await sealNewResource(storage, session, folder, { created: false, acpDialect });
    const inherited = await readAccessModes(folder, {
      fetch: session.fetch,
      root: storage.root,
      model: "acp",
      implementation: acpDialect,
    });
    // Local grants combine both scopes. The folder's member policy must
    // independently retain manager access on each child.
    const owner = inherited.members.find(
      ({ agent }) => agent.type === "webid" && agent.id === session.webId,
    );
    if (!owner?.modes.includes("control"))
      throw new Error("Cannot confirm inherited organiser control");
  }
  const cover = await storedCover(storage, url, event);
  for (const target of cover ? [url, replies, cover] : [url, replies]) {
    const detected = await detectAccessControl({ storage, url: target });
    // A public WAC link may answer HEAD anonymously. Allow that fallback only
    // without an ACP dialect, since WAC-shaped RDF alone cannot prove enforcement.
    const matches = acp
      ? detected.model === "acp" && detected.dialect === acpDialect
      : detected.model === "wac" ||
        (acpDialect === undefined &&
          detected.model === "undecided" &&
          detected.reason === "no-wac-evidence");
    if (!matches)
      throw new Error("Cannot confirm matching access models for the invitation and replies");
    if (!acp) continue;
    const grants = await access.grants(target);
    requireOrganizer(grants, session.webId);
    const others = grants.filter((g) => g.agent !== session.webId);
    if (
      others.some(
        (g) => g.id === session.webId || g.modes.includes("write") || g.modes.includes("control"),
      )
    )
      throw new Error("Cannot safely edit these invitation grants");
    if (!widening) continue;
    checkAudience(others, event, audienceOf(event, widening), target === replies, "before");
    // The editor lists a rule once even if active on both scopes. Check any
    // existing Append separately before re-sharing a scheduled invitation.
    if (others.some((g) => g.modes.includes("append"))) {
      const { members } = await readAccessModes(replies, {
        root: storage.root,
        fetch: session.fetch,
        model: "acp",
        implementation: acpDialect,
      });
      if (
        members.some(
          ({ agent, modes }) =>
            (agent.type !== "webid" || agent.id !== session.webId) && modes.includes("append"),
        )
      )
        throw new Error("Reply Append must not be inherited");
    }
  }
}

function checkAudience(
  grants: readonly AccessGrant[],
  event: EventData,
  audience: readonly Agent[],
  replies: boolean,
  phase: "before" | "after",
  /** Whose grants must be there afterwards; all of the audience unless only some were added. */
  granted: readonly Agent[] = audience,
) {
  const read = !replies || guestListAvailable(event);
  const append = replies && event.eventStatus === EVENT_STATUS.scheduled;
  const keys = (agents: readonly Agent[]) =>
    new Set(agents.map((agent) => (typeof agent === "string" ? agent : null)));
  const invited = keys(audience);
  const readers = new Set<string | null>();
  const appenders = new Set<string | null>();
  for (const { agent, modes, id } of grants) {
    const key = typeof agent === "string" ? agent : null;
    if ((typeof agent !== "string" && !("public" in agent)) || !invited.has(key) || !id)
      throw new Error("Unexpected access outside the invitation audience");
    for (const mode of modes) {
      if (mode === "read" && read) readers.add(key);
      else if (mode === "append" && append) appenders.add(key);
      else throw new Error("Unexpected access outside the invitation audience");
    }
  }
  if (
    phase === "after" &&
    [...keys(granted)].some((key) => (read && !readers.has(key)) || (append && !appenders.has(key)))
  )
    throw new Error("Cannot confirm all invitation grants");
}

/** Fail closed unless the reply container is exactly what the invitation promises: nobody but
 * the organiser has more than Append, and only named invitees may Read, only for a visible list.
 * The public (or anyone holding the link) never reads a raw RSVP. */
async function assertReplyAccess(
  access: AccessClient,
  replies: string,
  event: EventData,
  audience: readonly Agent[],
  granted: readonly Agent[],
): Promise<void> {
  const grants = await access.grants(replies);
  if (access.model() === "acp") {
    requireOrganizer(grants, event.organizer);
    return checkAudience(
      grants.filter((g) => g.agent !== event.organizer),
      event,
      audience,
      true,
      "after",
      granted,
    );
  }
  const readers = new Set(
    guestListAvailable(event) ? audience.filter((a): a is string => typeof a === "string") : [],
  );
  for (const grant of grants) {
    if (grant.agent === event.organizer) continue;
    const extra = grant.modes.filter((mode) => mode !== "append");
    if (!extra.length) continue;
    if (
      isPublic(grant.agent) ||
      typeof grant.agent !== "string" ||
      !readers.has(grant.agent) ||
      extra.some((mode) => mode !== "read")
    )
      throw new Error("The reply container would be readable beyond its intended audience");
  }
}

/** Grant Read on the invitation and its own cover photo, and Append on the reply container only.
 * The public (a link invitation) never gets Read on the reply container or its replies, and a
 * guest list is never served from raw replies to link holders. Named invitees get inherited
 * Read for a visible guest list; Append is never inherited by replies.
 * Callers must have committed the published state first and revoke on failure.
 * `added`: grant only these invitees, who must be among `invitees`; nobody else's access is
 * renewed, and the rest of the list only says whose existing access is expected. */
export async function publishAccess(
  storage: StorageClient,
  eventUrl: string,
  event: EventData,
  invitees: readonly InviteeData[],
  acpDialect?: AcpDialect,
  added: readonly InviteeData[] = invitees,
): Promise<void> {
  const access = sharing(storage, acpDialect);
  const audience = audienceOf(event, invitees);
  const granted = audienceOf(event, added);
  const replies = new URL("rsvps/", eventUrl).href;
  const cover = await storedCover(storage, eventUrl, event);
  for (const agent of granted) {
    // Configure reply access before exposing the invitation.
    if (event.eventStatus === EVENT_STATUS.scheduled)
      await access.share(replies, { agent, modes: ["append"] }, {});
    if (guestListAvailable(event) && !isPublic(agent))
      await access.share(replies, { agent, modes: ["read"] }, { inherit: true });
    await access.share(eventUrl, { agent, modes: ["read"] }, {});
    // The photo opens last, so that it is never open to somebody whom the invitation isn't.
    if (cover) await access.share(cover, { agent, modes: ["read"] }, {});
  }
  await assertReplyAccess(access, replies, event, audience, granted);
  if (cover) {
    const grants = await access.grants(cover);
    requireOrganizer(grants, event.organizer);
    checkAudience(
      grants.filter((g) => g.agent !== event.organizer),
      event,
      audience,
      false,
      "after",
      granted,
    );
  }
  if (access.model() === "acp") {
    const grants = await access.grants(eventUrl);
    requireOrganizer(grants, event.organizer);
    checkAudience(
      grants.filter((g) => g.agent !== event.organizer),
      event,
      audience,
      false,
      "after",
      granted,
    );
    await confirmParent(storage, eventUrl, event.organizer, acpDialect);
  }
}

const documentsOf = (eventUrl: string) => [eventUrl, new URL("rsvps/", eventUrl).href];
/** Whether there is nothing at an address; fails when that can't be told. */
export const isGone = (storage: StorageClient, url: string): Promise<boolean> =>
  storage.head(url).then(
    () => false,
    (error: unknown) => {
      if (error instanceof StorageError && error.code === "not-found") return true;
      throw error;
    },
  );
const agentKey = (agent: AccessGrant["agent"]) => JSON.stringify(agent);

/** The event's own cover photo, if it names one and the file is there. */
async function storedCover(storage: StorageClient, url: string, { image }: EventData) {
  const cover = ownCover({ url, image });
  return cover && !(await isGone(storage, cover)) ? cover : undefined;
}
/** Every cover photo in an event's folder: also one that a failed edit left, or didn't tidy up. */
export async function coversIn(storage: StorageClient, eventUrl: string): Promise<string[]> {
  const covers: string[] = [];
  try {
    for await (const { url } of storage.listAll(new URL(".", eventUrl).href, { revalidate: true }))
      if (isCoverOf(eventUrl, url)) covers.push(url);
  } catch (error) {
    if (!(error instanceof StorageError) || error.code !== "not-found") throw error;
  }
  return covers;
}
/** Who has access of their own to a cover photo. One that is gone, or that has no rules of its
 * own yet, is covered by the event's private folder. */
async function coverGrants(access: AccessClient, cover: string): Promise<readonly AccessGrant[]> {
  try {
    return await access.grants(cover);
  } catch (error) {
    if (error instanceof StorageError && error.code === "not-found") return [];
    throw error;
  }
}

/** Everyone but the organiser who has access of their own to the invitation, its replies or its
 * cover photo. A
 * draft should have none, but a publication that failed part way can leave some behind. */
export async function othersWithAccess(
  storage: StorageClient,
  eventUrl: string,
  owner: string,
  acpDialect?: AcpDialect,
): Promise<AccessGrant["agent"][]> {
  const access = sharing(storage, acpDialect);
  const read = async (url: string) => {
    try {
      return await access.grants(url);
    } catch (error) {
      // A deletion that stopped half way takes the replies first: nobody has access to nothing.
      if (url.endsWith("/") && (await isGone(storage, url))) return [];
      throw error;
    }
  };
  const covers = await coversIn(storage, eventUrl);
  const grants = await Promise.all([
    ...documentsOf(eventUrl).map(read),
    ...covers.map((cover) => coverGrants(access, cover)),
  ]);
  return grants.flat().flatMap(({ agent }) => (agent === owner ? [] : [agent]));
}

/** Another tab changing the same access document makes a revocation fail; look again and retry. */
const WITHDRAWAL_PASSES = 3;

/** Take away every grant that `leaving` picks on the event's documents, then re-read them to confirm
 * that none is left. The organiser's own access is never picked or touched: a rule that also
 * holds anyone who stays is left alone, so the confirmation fails instead. */
async function withdraw(
  storage: StorageClient,
  eventUrl: string,
  owner: string,
  leaving: (agent: AccessGrant["agent"]) => boolean,
  acpDialect?: AcpDialect,
  /** Withdraw from this cover photo alone. */
  only?: string,
): Promise<void> {
  const access = sharing(storage, acpDialect);
  const acp = access.model() === "acp";
  // If the folder can't be listed, access to the invitation and replies is still withdrawn.
  const covers = only ? [only] : await coversIn(storage, eventUrl).catch(() => undefined);
  const photos = new Set(covers);
  const grantsOn = (url: string) =>
    photos.has(url) ? coverGrants(access, url) : access.grants(url);
  const left = ({ agent }: AccessGrant) => agent !== owner && leaving(agent);
  const targets = [...photos, ...(only ? [] : documentsOf(eventUrl))];
  for (let pass = 0; pass < WITHDRAWAL_PASSES; pass++) {
    for (const url of targets) {
      // If one document is unavailable, still withdraw access on the other.
      const grants = await grantsOn(url).catch(() => []);
      const going = grants.filter(left);
      const ids = new Set(grants.map(({ id }) => id));
      const kept = new Set(grants.filter((grant) => !left(grant)).map(({ id }) => id));
      // A string selects a rule by its id before an agent by its IRI, so an agent named like a
      // rule could remove the organiser's. ACP policies name one agent and are revoked by id; a
      // WAC rule can name several, and revoking by agent keeps the others in it.
      const keys = acp
        ? going.flatMap(({ id }) => (id && id !== owner && !kept.has(id) ? [id] : []))
        : going.flatMap(({ agent }) => {
            const key = typeof agent === "object" && "group" in agent ? agent.group : agent;
            return typeof key === "string" && ids.has(key) ? [] : [key];
          });
      for (const key of new Map(keys.map((key) => [JSON.stringify(key), key])).values())
        await access.revoke(url, key).catch(() => undefined);
    }
    let remaining = false;
    for (const url of targets) {
      const grants = await grantsOn(url);
      if (acp && !(photos.has(url) && !grants.length)) requireOrganizer(grants, owner);
      if (grants.some(left)) remaining = true;
    }
    if (!remaining && covers) return;
  }
  throw new Error("Couldn't confirm that access was withdrawn");
}

/** Give a new cover photo of a published event exactly the readers that its invitation has now,
 * among those it is meant for. The invitation is read again until both agree, because another tab
 * may stop sharing it, or take somebody off, meanwhile. If that fails, nobody else has the photo. */
export async function shareCover(
  storage: StorageClient,
  eventUrl: string,
  event: EventData,
  invitees: readonly InviteeData[],
  acpDialect?: AcpDialect,
): Promise<void> {
  const cover = await storedCover(storage, eventUrl, event);
  if (!cover) return;
  const access = sharing(storage, acpDialect);
  const owner = event.organizer;
  const readers = async (url: string) =>
    new Set(
      (await access.grants(url))
        .filter(({ agent, modes }) => agent !== owner && modes.includes("read"))
        .map(({ agent }) => agentKey(agent)),
    );
  const audience = audienceOf(event, invitees);
  try {
    for (let pass = 0; pass < WITHDRAWAL_PASSES; pass++) {
      const invited = await readers(eventUrl);
      const wanted = audience.filter((agent) => invited.has(agentKey(agent)));
      const keys = new Set(wanted.map(agentKey));
      const now = await readers(cover);
      const missing = wanted.filter((agent) => !now.has(agentKey(agent)));
      const extra = [...now].filter((key) => !keys.has(key));
      if (!missing.length && !extra.length) return;
      if (extra.length)
        await withdraw(
          storage,
          eventUrl,
          owner,
          (agent) => !keys.has(agentKey(agent)),
          acpDialect,
          cover,
        );
      for (const agent of missing) await access.share(cover, { agent, modes: ["read"] }, {});
    }
    throw new Error("Couldn't confirm who can see the photo");
  } catch (cause) {
    await withdraw(storage, eventUrl, owner, () => true, acpDialect, cover);
    throw cause;
  }
}

/** Leave an event's documents to the organiser alone: whoever an invitation was shared with, on the
 * guest list or not, in public, or as a group. Throws when it cannot confirm that; the caller
 * then reports that sharing must be checked. */
export async function revokeAccess(
  storage: StorageClient,
  eventUrl: string,
  owner: string,
  acpDialect?: AcpDialect,
): Promise<void> {
  await withdraw(storage, eventUrl, owner, () => true, acpDialect);
  if (sharing(storage, acpDialect).model() === "acp")
    await confirmParent(storage, eventUrl, owner, acpDialect);
}

/** Withdraw some named guests from an invitation that stays shared with everyone else. */
export async function revokeGuests(
  storage: StorageClient,
  eventUrl: string,
  owner: string,
  webIds: readonly string[],
  acpDialect?: AcpDialect,
): Promise<void> {
  await withdraw(
    storage,
    eventUrl,
    owner,
    (agent) => typeof agent === "string" && webIds.includes(agent),
    acpDialect,
  );
}

/** Withdraw those of `seen` who are not on the guest list of an invitation for named guests. Read
 * who has access first and the list afterwards: someone being added is listed before being let in. */
export async function revokeUnlisted(
  storage: StorageClient,
  eventUrl: string,
  owner: string,
  seen: readonly AccessGrant["agent"][],
  list: readonly InviteeData[],
  acpDialect?: AcpDialect,
): Promise<void> {
  const listed = new Set(list.map((guest) => guest.webId));
  const unlisted = new Set(
    seen.filter((agent) => typeof agent !== "string" || !listed.has(agent)).map(agentKey),
  );
  if (unlisted.size)
    await withdraw(storage, eventUrl, owner, (agent) => unlisted.has(agentKey(agent)), acpDialect);
}

async function confirmParent(
  storage: StorageClient,
  eventUrl: string,
  ownerWebId: string,
  acpDialect?: AcpDialect,
) {
  const result = await checkOwnerOnly({
    storage,
    url: new URL(".", eventUrl).href,
    ownerWebId,
    acpDialect,
  });
  if (!result.private) throw new Error("Couldn't confirm inherited access was private");
}

/** Remove public (and any signed-in) Read from the reply container, as an older version may
 * have granted the public a visible guest list. Only those agents lose Read: the organiser and
 * every named agent keep whatever access they have. Public Append keeps its own rule; a mixed
 * rule is re-issued as Append only. A rule that also covers the organiser or another agent
 * cannot be revoked by id without taking their access too, so the repair refuses. A no-op when
 * nothing legacy is present. Used to repair link invitations on edit. */
export async function withdrawReplyRead(
  storage: StorageClient,
  eventUrl: string,
  event: Pick<EventData, "organizer" | "eventStatus">,
  acpDialect?: AcpDialect,
): Promise<void> {
  const access = sharing(storage, acpDialect);
  const replies = new URL("rsvps/", eventUrl).href;
  const legacy = (grants: Awaited<ReturnType<typeof access.grants>>) =>
    grants.filter((grant) => isPublic(grant.agent) && grant.modes.includes("read"));
  const all = await access.grants(replies);
  const rules = legacy(all);
  if (!rules.length) return;
  if (rules.some((grant) => !grant.id)) throw new Error("Cannot safely identify reply grants");
  const shared = new Set(
    all.filter((grant) => !isPublic(grant.agent) && grant.id).map((grant) => grant.id),
  );
  if (rules.some((grant) => grant.id && shared.has(grant.id)))
    throw new Error("Cannot safely withdraw reply Read shared with the owner or another agent");
  for (const grant of new Map(rules.map((g) => [g.id, g])).values()) {
    await access.revoke(replies, grant.id as string);
    if (grant.modes.includes("append") && event.eventStatus === EVENT_STATUS.scheduled)
      await access.share(replies, { agent: grant.agent, modes: ["append"] }, {});
  }
  if (legacy(await access.grants(replies)).length)
    throw new Error("Couldn't confirm that reply Read access was withdrawn");
}

/** Revoke each Append rule by id, retaining separate owner and guest Read rules. */
export async function closeReplies(
  storage: StorageClient,
  eventUrl: string,
  owner: string,
  acpDialect?: AcpDialect,
): Promise<void> {
  const access = sharing(storage, acpDialect);
  const replies = new URL("rsvps/", eventUrl).href;
  const rules = await access.grants(replies);
  const ownerRules = new Set(
    rules.filter((grant) => grant.agent === owner).map((grant) => grant.id),
  );
  const grants = rules.filter((grant) => grant.agent !== owner && grant.modes.includes("append"));
  if (grants.some((grant) => grant.modes.length !== 1))
    throw new Error("Cannot safely revoke mixed reply grants");
  if (grants.some((grant) => grant.id && ownerRules.has(grant.id)))
    throw new Error("Cannot safely revoke reply grants shared with the owner");
  if (grants.some((grant) => !grant.id)) throw new Error("Cannot safely identify reply grants");
  for (const id of new Set(grants.map((grant) => grant.id)))
    await access.revoke(replies, id as string);
  if (access.model() === "acp") {
    const current = await access.grants(replies);
    requireOrganizer(current, owner);
    if (current.some((g) => g.agent !== owner && g.modes.some((mode) => mode !== "read")))
      throw new Error("Couldn't confirm replies were closed");
  }
}
