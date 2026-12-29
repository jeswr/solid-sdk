// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
/**
 * The history of answered access requests, from the owner's records: the folder
 * `@jeswr/pod-access/requests-solid` seals (`settings/access-records/`) and writes one DPV consent
 * receipt per decision into, each approval joined to the ODRL grant it records. Revoking an active
 * grant removes the recipient's role from every recorded place through `@jeswr/pod-access/roles`
 * `removeGrant`, then marks the grant revoked and the receipt withdrawn, so the audit trail says
 * when access ended.
 */

import { ACCM, DCT, DPV as DPV_TERMS, requireStrongEtag } from "@jeswr/pod-access/requests-solid";
import {
  grantsWithRoles,
  isGrantableTarget,
  type RemoveCopiedGrantsCursor,
  readAccessModes,
  readScopedGrants,
  removeCopiedGrants,
  removeGrant,
} from "@jeswr/pod-access/roles";
import type { DatasetCore, Term } from "@rdfjs/types";
import { LiteralFrom, NamedNodeFrom, RequiredAs } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { encodeRef } from "../../../../lib/refs";
import { httpUrl, inStorage, readResource, serializeTurtle, subjectOf } from "../model/rdf";
import { podScoped, readRecordsDataset, recordsFrom } from "./records";
import type { GrantRecord } from "./types";
import { ACL, ODRL, UnsupportedAccessError } from "./vocab";
import { aclLink, loadPermissions } from "./walk";

const ROLE_RANK: Readonly<Record<"viewer" | "editor", number>> = { viewer: 0, editor: 1 };

export type HistoryStatus = "granted" | "approving" | "denied" | "revoked" | "unknown";

/** The ODRL grant an approval recorded: the exact places it shared and the role they got. */
export interface HistoryGrant {
  url: string;
  targets: string[];
  role: "viewer" | "editor";
  /** The role the approval set on each place. */
  targetRoles: Record<string, "viewer" | "editor">;
  revokedAt?: string;
}

/** One answered request, from its consent receipt. */
export interface HistoryEntry {
  receipt: string;
  status: HistoryStatus;
  recipient?: string;
  purpose?: GrantRecord["purpose"];
  decidedAt?: string;
  revokedAt?: string;
  /** Recorded only; WAC and ACP roles don't end access on their own. */
  expiresAt?: string;
  grant?: HistoryGrant;
}

/** An approval whose access is still in place, so it can be revoked from the history. */
export type ActiveHistoryEntry = HistoryEntry & {
  status: "granted";
  recipient: string;
  grant: HistoryGrant;
};

const STATUS: Readonly<Record<string, HistoryStatus>> = {
  [DPV_TERMS.ConsentGiven]: "granted",
  [DPV_TERMS.ConsentRefused]: "denied",
  [DPV_TERMS.ConsentWithdrawn]: "revoked",
};
/** The owner's decision records (written by pod-access) that name an approval still being applied. */
const OUTCOME = `${ACCM.ns}outcome`;
const EDIT_ACTIONS = new Set([`${ODRL}write`, `${ODRL}modify`, `${ACL}Write`]);
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

function firstDate(values: readonly string[]): string | undefined {
  const value = values.find((candidate) => Number.isFinite(Date.parse(candidate)));
  return value === undefined ? undefined : new Date(value).toISOString();
}

/** The policy's assignees, on the policy itself or on any of its permissions. */
function assignees(dataset: DatasetCore, url: string): string[] {
  const policy = subjectOf(dataset, url);
  return [
    ...new Set([
      ...policy.iris(`${ODRL}assignee`),
      ...policy
        .objects(`${ODRL}permission`)
        .flatMap((rule) => subjectOf(dataset, rule).iris(`${ODRL}assignee`)),
    ]),
  ];
}

function grantOf(dataset: DatasetCore, url: string): HistoryGrant | undefined {
  const policy = subjectOf(dataset, url);
  if (!policy.types.includes(`${ODRL}Agreement`)) return undefined;
  const targetRoles: Record<string, "viewer" | "editor"> = {};
  for (const permission of policy.objects(`${ODRL}permission`)) {
    const rule = subjectOf(dataset, permission);
    const edits = rule.iris(`${ODRL}action`).some((action) => EDIT_ACTIONS.has(action));
    for (const target of rule.iris(`${ODRL}target`))
      if (edits || targetRoles[target] === undefined)
        targetRoles[target] = edits ? "editor" : "viewer";
  }
  const revokedAt = firstDate(policy.texts(ACCM.revokedAt));
  return {
    url,
    targets: Object.keys(targetRoles).sort(),
    role: Object.values(targetRoles).includes("editor") ? "editor" : "viewer",
    targetRoles,
    ...(revokedAt && { revokedAt }),
  };
}

/** Ids of the grants whose approval is recorded as pinned but not yet applied everywhere. */
function approvingGrantIds(dataset: DatasetCore): Set<string> {
  const ids = new Set<string>();
  for (const quad of dataset.match(
    null,
    DataFactory.namedNode(OUTCOME),
    DataFactory.literal("approving"),
  ))
    if (quad.subject.termType === "NamedNode")
      for (const id of subjectOf(dataset, quad.subject).texts(ACCM.grantId)) ids.add(id);
  return ids;
}

/** One entry per consent receipt, most recently decided first. */
export function historyFrom(dataset: DatasetCore): HistoryEntry[] {
  const records = recordsFrom(dataset);
  const approving = approvingGrantIds(dataset);
  const receipts = new Map<string, Term>();
  for (const quad of dataset.match(
    null,
    DataFactory.namedNode(RDF_TYPE),
    DataFactory.namedNode(DPV_TERMS.ConsentRecord),
  ))
    if (quad.subject.termType === "NamedNode") receipts.set(quad.subject.value, quad.subject);
  const entries: HistoryEntry[] = [];
  for (const [url, term] of receipts) {
    const node = subjectOf(dataset, term);
    const recipient = node.iris(DPV_TERMS.hasRecipient)[0];
    const grantUrl = node.iris(ACCM.grantRef)[0];
    const grant = grantUrl === undefined ? undefined : grantOf(dataset, grantUrl);
    const record = records.get(url);
    const decidedAt = firstDate(node.texts(DCT.created));
    const revokedAt = firstDate(node.texts(ACCM.revokedAt)) ?? grant?.revokedAt;
    const expiresAt = firstDate(node.texts(DPV_TERMS.hasExpiryTime)) ?? record?.expiresAt;
    let status = STATUS[node.iris(DPV_TERMS.hasConsentStatus)[0] ?? ""] ?? "unknown";
    // A grant marked revoked whose receipt wasn't flipped yet has still ended.
    if (status === "granted" && grant?.revokedAt) status = "revoked";
    // The receipt is written before access is applied. While the approval is unfinished it is
    // not a settled "Shared" state, and finishing it later would re-grant anything removed now.
    else if (
      status === "granted" &&
      grantUrl !== undefined &&
      subjectOf(dataset, grantUrl)
        .texts(ACCM.grantId)
        .some((id) => approving.has(id))
    )
      status = "approving";
    entries.push({
      receipt: url,
      status,
      ...(recipient && { recipient }),
      ...(record?.purpose && { purpose: record.purpose }),
      ...(decidedAt && { decidedAt }),
      ...(revokedAt && { revokedAt }),
      ...(expiresAt && { expiresAt }),
      ...(grant && { grant }),
    });
  }
  return entries.sort(
    (a, b) =>
      (Date.parse(b.decidedAt ?? "") || 0) - (Date.parse(a.decidedAt ?? "") || 0) ||
      a.receipt.localeCompare(b.receipt),
  );
}

/** The owner's records folder: the only place a receipt or a grant record is trusted from. */
export function recordsFolder(storage: string): string {
  return new URL("settings/access-records/", storage).href;
}

/**
 * The records folder isn't proven to be the owner's alone, so nothing in it is evidence of what
 * the owner answered: anyone who can write there could have listed a real share as an approval.
 */
export class HistoryUntrustedError extends Error {
  override name = "HistoryUntrustedError";
  constructor() {
    super("The access records folder couldn't be confirmed as private");
  }
}

/** Says whether a folder is readable and writable by the owner alone. Fails closed. */
export type OwnerOnlyCheck = (folder: string) => Promise<boolean>;

async function requireOwnerOnly(storage: string, ownerOnly: OwnerOnlyCheck): Promise<void> {
  let confirmed = false;
  try {
    confirmed = await ownerOnly(recordsFolder(storage));
  } catch {
    // A check that couldn't run proves nothing.
  }
  if (!confirmed) throw new HistoryUntrustedError();
}

/**
 * Before an entry's records are changed: both the receipt and the grant must be documents directly
 * inside the records folder, and the folder must pass the owner-only check.
 */
export async function assertTrustedRecords(
  entry: Pick<ActiveHistoryEntry, "receipt" | "grant">,
  storage: string,
  ownerOnly: OwnerOnlyCheck,
): Promise<void> {
  const folder = recordsFolder(storage);
  for (const url of [entry.receipt, entry.grant.url]) {
    const name = url.startsWith(folder) ? url.slice(folder.length).split("#")[0] : "";
    // `.`/`..` (or their encodings) would resolve to the folder or above it, and an encoded
    // separator to somewhere a decoding server reads as another path.
    if (!name || /[/?\\]|%(2e|2f|5c)/i.test(name) || name === "." || name === "..")
      throw new HistoryUntrustedError();
  }
  await requireOwnerOnly(storage, ownerOnly);
}

/**
 * The answered requests in the owner's records. With `ownerOnly`, records are believed only when
 * the folder holding them passes that check; an absent or empty folder has nothing to believe.
 */
export async function readAccessHistory(
  fetch: typeof globalThis.fetch,
  storage: string,
  options: { ownerOnly?: OwnerOnlyCheck } = {},
): Promise<HistoryEntry[]> {
  const entries = historyFrom(await readRecordsDataset(fetch, storage));
  if (entries.length && options.ownerOnly) await requireOwnerOnly(storage, options.ownerOnly);
  return entries;
}

export function isActiveGrant(entry: HistoryEntry): entry is ActiveHistoryEntry {
  return (
    entry.status === "granted" &&
    entry.recipient !== undefined &&
    entry.grant !== undefined &&
    entry.grant.revokedAt === undefined &&
    entry.grant.targets.length > 0
  );
}

/** The grant record no longer says what the history showed: nothing was changed. */
export class HistoryChangedError extends Error {
  override name = "HistoryChangedError";
  constructor(message = "This access record changed; refresh before trying again") {
    super(message);
  }
}

/** The approval is still being applied: removing access now could be undone by finishing it. */
export class HistoryUnfinishedError extends Error {
  override name = "HistoryUnfinishedError";
  constructor(
    message = "This approval isn't finished yet. Finish approving the request first, or change access in Permissions",
  ) {
    super(message);
  }
}

/** Some places kept their access. The grant stays active, so revoking can be tried again. */
export class HistoryRevokeError extends Error {
  override name = "HistoryRevokeError";
  constructor(
    readonly removed: readonly string[],
    readonly failed: readonly { url: string; error: unknown }[],
    /** Places that no longer exist: nothing is left to remove there. */
    readonly gone: readonly string[] = [],
  ) {
    super("Some of this access couldn't be removed");
  }
}

/** What a completed revoke did to each recorded place. */
export interface RevokeOutcome {
  /** Places where the recipient's direct role was taken off. */
  removed: readonly string[];
  /** Places that no longer exist (deleted), so there was nothing to remove. */
  alreadyGone: readonly string[];
  /**
   * Places inside a shared folder that had their own copy of the approval's access (WAC copies a
   * folder's rules into an item when the item is first shared on its own); the copies are removed.
   */
  copiesRemoved: readonly string[];
  /**
   * Places inside a shared folder where the recipient still has access of their own, not from
   * this approval (shared with them directly, say). The approval counts as revoked; this access is
   * left for the owner to change in Permissions.
   */
  stillHeld: readonly string[];
  /**
   * Places another active approval also gives the same recipient: their access there is left in
   * place, and goes when the last such approval is revoked.
   */
  keptForOther: readonly string[];
  /**
   * Places another active approval also gives the same recipient, but with a weaker role than
   * this one did: the stronger role is removed in full, so the weaker access goes too until the
   * place is shared again.
   */
  endedForOther: readonly string[];
  /**
   * Shared folders whose look inside was still going when the batch limit
   * (`MAX_COPY_BATCHES`) stopped it, so copies of this approval's access may be left further in.
   * The approval counts as revoked; "Check for leftover access" or Permissions finishes these. A
   * copy that couldn't be removed, or a listing that couldn't be read, fails the revoke instead.
   */
  unfinished: readonly string[];
  /**
   * Shared folders not looked inside because another active approval gives the same recipient a
   * place inside them: a copy there can't be told apart from that approval's access. They are
   * left until that approval is revoked too.
   */
  insideOther: readonly string[];
}

/** A folder could not be checked all the way down, so copies of its access may be left. */
export class IncompleteFolderCheckError extends Error {
  override name = "IncompleteFolderCheckError";
  constructor(cause?: unknown) {
    super("Not everything inside this folder could be checked", { cause });
  }
}

export interface RevokeHistoryOptions {
  fetch: typeof globalThis.fetch;
  webId: string;
  storage: string;
  now?: () => Date;
  /** Places looked at per `removeCopiedGrants` call inside a shared folder (its default: 1000). */
  maxResources?: number;
}

/** Resumed calls per shared folder before the look inside it is reported unfinished. */
export const MAX_COPY_BATCHES = 100;

/** Overestimate overlap on stores which fold case or percent-encoded names. */
function folded(url: string): string {
  const { pathname } = new URL(url);
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // A malformed escape is compared as written.
  }
  return path.normalize("NFC").toUpperCase().toLowerCase();
}

/** Approvals never share the storage root or the owner's settings; refuse such a record. */
function revocable(target: string, storage: string): boolean {
  const settings = new URL("settings/", storage).href;
  return inStorage(target, storage) && target !== storage && !target.startsWith(settings);
}

/** Change one record document under its current ETag, re-reading after a lost race. */
async function updateRecord(
  fetch: typeof globalThis.fetch,
  url: string,
  edit: (dataset: Store) => boolean,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const current = await readResource(fetch, url);
    requireStrongEtag(current.etag);
    const dataset = new Store([...current.dataset]);
    if (!edit(dataset)) return;
    const response = await fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": current.etag as string },
      body: await serializeTurtle(dataset),
    });
    if (response.ok) return;
    if (response.status !== 412 || attempt === 2)
      throw new Error(`The access record couldn't be saved (${response.status})`);
  }
}

/** The place couldn't be read well enough to say whether the recipient still has access. */
class TargetUnreadableError extends Error {
  override name = "TargetUnreadableError";
}

/** A place answered 404 or 410, but something says it (or its access) is still there. */
class UncorroboratedGoneError extends TargetUnreadableError {
  override name = "UncorroboratedGoneError";
}

const isGone = (status: number) => status === 404 || status === 410;

/**
 * A 404 or 410 alone does not prove a place is gone: a server may answer 404 to conceal a
 * resource, keep an orphan access document, or sit behind a proxy with a transient 404. The place
 * counts as gone only when its advertised access document is absent too and its parent folder is
 * readable and no longer lists it (or, up to the storage root, the parent is itself gone in the
 * same corroborated way). Anything else throws, so the place is reported as not removed.
 */
async function corroborateGone(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
  response: Response,
): Promise<void> {
  const acl = aclLink(response.headers, url);
  if (acl) {
    const status = (await fetch(acl, { method: "HEAD" })).status;
    if (!isGone(status))
      throw new UncorroboratedGoneError(`The access document still answers ${status}`);
  }
  const parent = new URL(url.endsWith("/") ? "../" : "./", url).href;
  if (url === storage || !inStorage(parent, storage))
    throw new UncorroboratedGoneError("The storage root answered as gone");
  try {
    const listing = await readResource(fetch, parent);
    if (subjectOf(listing.dataset, parent).contains.includes(url))
      throw new UncorroboratedGoneError("The folder above still lists it");
  } catch (error) {
    const status = (error as { status?: unknown }).status;
    if (error instanceof UncorroboratedGoneError || typeof status !== "number" || !isGone(status))
      throw error;
    const head = await fetch(parent, { method: "HEAD" });
    if (!isGone(head.status)) throw new UncorroboratedGoneError(`HTTP ${head.status}`);
    await corroborateGone(fetch, storage, parent, head);
  }
}

/**
 * A place that was deleted has no access left to remove; anything else unreadable is unknown.
 * A 404/410 must be corroborated (see {@link corroborateGone}) before it counts as deleted.
 */
async function probe(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
): Promise<"present" | "gone" | { error: unknown }> {
  try {
    const response = await fetch(url, { method: "HEAD" });
    const status = response.status;
    if (isGone(status)) {
      await corroborateGone(fetch, storage, url, response);
      return "gone";
    }
    return status >= 200 && status < 300
      ? "present"
      : { error: new TargetUnreadableError(`HTTP ${status}`) };
  } catch (error) {
    return { error };
  }
}

/** Whether `place`'s own policy gives `agent` any access, whatever its modes. Fails closed. */
async function holdsDirectAccess(
  fetch: typeof globalThis.fetch,
  storage: string,
  webId: string,
  place: string,
  agent: string,
): Promise<boolean> {
  // Only the place's own policy matters, so the records folder is not read once per place.
  const snapshot = await loadPermissions({
    fetch,
    storage,
    webId,
    resource: place,
    records: "skip",
  });
  if (snapshot.failures.length || snapshot.truncated) throw new TargetUnreadableError();
  return snapshot.rows.some(
    (row) =>
      row.id === agent &&
      row.lines.some((line) =>
        line.resources.some((resource) => resource.url === place && !resource.inherited),
      ),
  );
}

/**
 * Revoke an approval from the history. The grant is re-read first and must still name the same
 * recipient and places. Each place's current direct role for the recipient must still be exactly
 * the role the approval set; if it was changed since (someone edited it in Permissions), revoking
 * refuses rather than take away access the approval never gave. A place where the recipient has
 * no direct role any more has nothing to remove, and one that was deleted (404/410, with its
 * access document gone and its folder no longer listing it) counts as already revoked. A place
 * that can't be read, or whose 404 isn't corroborated, is reported and left, while the others are
 * still removed. Then `removeGrant` takes the recipient's direct
 * role off the remaining places, and for each shared folder `removeCopiedGrants` takes off the
 * copies of that role kept in the access documents of items inside it (a WAC folder's rules are
 * copied into an item when the item is first shared on its own). Access the recipient holds
 * inside a folder in their own right is left and returned as `stillHeld`. A walk a limit stops is
 * resumed; one still going after `MAX_COPY_BATCHES` calls is reported as `unfinished` (finished
 * later by `checkRevokedFolders` or in Permissions). A copy that was found and could not be
 * removed, a part of the folder that could not be checked, and a look inside that could not
 * start at all are failures, so the approval stays active. A folder holding a place another active approval
 * gives the recipient is not looked inside (`insideOther`), and a place inside a folder another
 * approval shares is kept or ended like a place that approval names. Only once every place
 * succeeded are the grant and receipt marked. A partial failure (some place unreadable or not removable) leaves the grant active so
 * revoking can be tried again; the error names which places were removed, gone and not removed.
 */
export async function revokeHistoryGrant(
  entry: ActiveHistoryEntry,
  options: RevokeHistoryOptions,
): Promise<RevokeOutcome> {
  const { grant, recipient } = entry;
  const storage = options.storage;
  const scoped = podScoped(options.fetch, storage);
  const when = (options.now ?? (() => new Date()))();
  const fresh = await readResource(scoped, grant.url);
  const current = grantOf(fresh.dataset, grant.url);
  const named = assignees(fresh.dataset, grant.url);
  if (
    !current ||
    current.targets.join("\n") !== grant.targets.join("\n") ||
    named.length !== 1 ||
    named[0] !== recipient
  )
    throw new HistoryChangedError();
  if (recipient === options.webId || !current.targets.every((url) => revocable(url, storage)))
    throw new UnsupportedAccessError();
  const removed: string[] = [];
  const gone: string[] = [];
  const copiesRemoved: string[] = [];
  const stillHeld: string[] = [];
  const keptForOther: string[] = [];
  const endedForOther: string[] = [];
  const leftInside: string[] = [];
  const insideOther: string[] = [];
  if (current.revokedAt === undefined) {
    const records = await readRecordsDataset(options.fetch, storage);
    const unfinished = approvingGrantIds(records);
    // Another approval still active for the same recipient on the same place relies on that
    // access (sst-1ugk). Approvals only ever raise a role, so the place holds the strongest role
    // any of them gave. It is left only when another approval gives a role at least as strong as
    // this one's; when the other gives less, this approval's stronger role is removed in full
    // rather than leave more access than the remaining approvals justify.
    const otherRoles = historyFrom(records)
      .filter(isActiveGrant)
      .filter((other) => other.recipient === recipient && other.grant.url !== grant.url)
      .flatMap((other) => Object.entries(other.grant.targetRoles));
    if (
      subjectOf(fresh.dataset, grant.url)
        .texts(ACCM.grantId)
        .some((id) => unfinished.has(id))
    )
      throw new HistoryUnfinishedError();
    const failed: { url: string; error: unknown }[] = [];
    const holding: string[] = [];
    for (const url of current.targets) {
      // A folder approval also covers the items inside it (sst-ce28): on WAC, sharing an item on
      // its own copies the folder's rules into it, so removing the item's role would take the
      // folder approval's access to it as well.
      // Compared folded, as `insideOther` and checkRevokedFolders compare places.
      const others = otherRoles
        .filter(([place]) => {
          const [other, own] = [folded(place), folded(url)];
          return other === own || (other.endsWith("/") && own.startsWith(other));
        })
        .map(([, role]) => ROLE_RANK[role]);
      if (others.length) {
        if (Math.max(...others) >= ROLE_RANK[current.targetRoles[url] as "viewer" | "editor"]) {
          keptForOther.push(url);
          continue;
        }
        endedForOther.push(url);
      }
      // A place that was deleted has nothing to remove; one that can't be read stays listed as
      // not removed, and never blocks the places that can be.
      const state = await probe(scoped, storage, url);
      if (state === "gone") {
        gone.push(url);
        continue;
      }
      if (state !== "present") {
        failed.push({ url, error: state.error });
        continue;
      }
      try {
        const kind = url.endsWith("/") ? "folder" : "resource";
        const direct = (await grantsWithRoles(url, { fetch: scoped, root: storage, kind })).filter(
          ({ agent, inherited }) => !inherited && agent.type === "webid" && agent.id === recipient,
        );
        // The role projection hides access that fits no role (Read and Append, say), so the raw
        // policy decides whether anything of theirs is left on the place.
        const held = await holdsDirectAccess(scoped, storage, options.webId, url, recipient);
        if (
          direct.some(({ role }) => role !== current.targetRoles[url]) ||
          (held && !direct.length)
        )
          throw new HistoryChangedError(
            "Their access was changed after this approval; change it in Permissions instead",
          );
        if (held || direct.length) holding.push(url);
      } catch (error) {
        if (error instanceof HistoryChangedError) throw error;
        failed.push({ url, error });
      }
    }
    for (const kind of ["folder", "resource"] as const) {
      const urls = holding.filter((url) => url.endsWith("/") === (kind === "folder"));
      if (!urls.length) continue;
      const result = await removeGrant(
        urls,
        { type: "webid", id: recipient },
        { fetch: scoped, webId: options.webId, root: storage, kind },
      );
      removed.push(...result.applied);
      failed.push(...result.failed);
    }
    // On WAC, sharing an item inside a shared folder copies the folder's rules into the item's
    // own access document, recipient included. Removing the folder's rule leaves those copies, so
    // take them off every folder whose own rule is now gone. A folder whose removal failed keeps
    // its rule, so its copies stay consistent and are left until revoking is tried again.
    const unresolved = new Set(failed.map(({ url }) => url));
    // Places other active approvals give the recipient, compared as checkRevokedFolders does.
    const otherPlaces = otherRoles.map(([place]) => folded(place));
    for (const url of current.targets) {
      if (
        !url.endsWith("/") ||
        gone.includes(url) ||
        unresolved.has(url) ||
        keptForOther.includes(url)
      )
        continue;
      if (otherPlaces.some((place) => place !== folded(url) && place.startsWith(folded(url)))) {
        insideOther.push(url);
        continue;
      }
      const before = failed.length;
      try {
        // A limit stops a walk with `more`: go on from where it stopped (sst-56ff). A copy found
        // and not removed, or a part of the folder that couldn't be checked, fails the revoke
        // (fail closed): the approval stays active, so History keeps offering to finish it.
        let cursor: RemoveCopiedGrantsCursor | undefined;
        for (let batch = 0; ; batch++) {
          const result = await removeCopiedGrants(
            url,
            { type: "webid", id: recipient },
            {
              fetch: scoped,
              webId: options.webId,
              root: storage,
              ...(options.maxResources !== undefined && { maxResources: options.maxResources }),
              ...(cursor && { resumeFrom: cursor }),
            },
          );
          copiesRemoved.push(...result.removed);
          stillHeld.push(...result.remaining);
          failed.push(
            ...result.failed.map((failure) =>
              failure.url === url
                ? { url, error: new IncompleteFolderCheckError(failure.error) }
                : failure,
            ),
            ...result.unchecked
              .filter((folder) => !result.failed.some((failure) => failure.url === folder))
              .map((folder) => ({ url: folder, error: new IncompleteFolderCheckError() })),
          );
          if (result.status !== "more" || !result.next) {
            if (result.status !== "done" && failed.length === before)
              failed.push({ url, error: new IncompleteFolderCheckError() });
            break;
          }
          // Only a walk still making progress when the batch limit stops it is left unfinished.
          if (batch + 1 >= MAX_COPY_BATCHES) {
            leftInside.push(url);
            break;
          }
          cursor = result.next;
        }
      } catch (error) {
        // The folder's own rule was handled above; what failed is the look inside it, which never
        // started, so revoking stays open to be tried again.
        failed.push({ url, error: new IncompleteFolderCheckError(error) });
      }
    }
    if (failed.length) throw new HistoryRevokeError(removed, failed, gone);
    await updateRecord(scoped, grant.url, (dataset) => {
      const node = subjectOf(dataset, grant.url);
      if (node.texts(ACCM.revokedAt).length) return false;
      RequiredAs.object(node, ACCM.revokedAt, when, LiteralFrom.dateTime);
      return true;
    });
  }
  await updateRecord(scoped, entry.receipt, (dataset) => {
    const node = subjectOf(dataset, entry.receipt);
    if (node.iris(DPV_TERMS.hasConsentStatus).includes(DPV_TERMS.ConsentWithdrawn)) return false;
    RequiredAs.object(
      node,
      DPV_TERMS.hasConsentStatus,
      DPV_TERMS.ConsentWithdrawn,
      NamedNodeFrom.string,
    );
    RequiredAs.object(node, ACCM.revokedAt, when, LiteralFrom.dateTime);
    return true;
  });
  return {
    removed,
    alreadyGone: gone,
    copiesRemoved,
    stillHeld: [...new Set(stillHeld)],
    keptForOther,
    endedForOther,
    unfinished: [...new Set(leftInside)],
    insideOther,
  };
}

export interface FolderCheck {
  partial: boolean;
  removed: string[];
  remaining: string[];
  skipped: string[];
}

export function canCheckFolders(entry: HistoryEntry): entry is HistoryEntry & {
  grant: HistoryGrant;
  recipient: string;
} {
  return (
    entry.status === "revoked" &&
    !!entry.recipient &&
    !!entry.grant?.revokedAt &&
    entry.grant.targets.some((url) => url.endsWith("/"))
  );
}

/**
 * A revoked receipt authorises no direct grant edits. Reconfirm the private records and
 * their association on every user action. Cursors live only during this check. An interrupted
 * action can safely restart from the beginning (the SDK removes only obsolete WAC copies).
 */
export async function checkRevokedFolders(
  entry: HistoryEntry,
  options: RevokeHistoryOptions & {
    ownerOnly: OwnerOnlyCheck;
    signal?: AbortSignal;
    maxResources?: number;
  },
): Promise<FolderCheck> {
  if (!canCheckFolders(entry)) throw new HistoryChangedError();
  const { storage, webId, signal } = options;
  const { grant, recipient } = entry;
  await assertTrustedRecords(entry, storage, options.ownerOnly);
  if (webId === recipient || !grant.targets.every((url) => isGrantableTarget(url, storage)))
    throw new UnsupportedAccessError();
  const scoped = podScoped(options.fetch, storage);
  const fetch: typeof globalThis.fetch = (input, init) => {
    signal?.throwIfAborted();
    return scoped(input, { ...init, cache: "no-store", ...(signal && { signal }) });
  };
  const records = await readRecordsDataset(fetch, storage);
  const entries = historyFrom(records);
  const current = entries.find((other) => other.receipt === entry.receipt);
  // Other listed resources may describe these same subjects. Only the two
  // canonical documents can authorise this action.
  const { dataset: policy } = await readResource(fetch, grant.url);
  const { dataset: proof } = await readResource(fetch, entry.receipt);
  const actual = grantOf(policy, grant.url);
  const named = assignees(policy, grant.url);
  const receipt = subjectOf(proof, entry.receipt);
  const [status] = receipt.iris(DPV_TERMS.hasConsentStatus);
  if (
    !current ||
    !canCheckFolders(current) ||
    current.recipient !== recipient ||
    current.grant.url !== grant.url ||
    current.grant.revokedAt !== grant.revokedAt ||
    current.grant.targets.join("\n") !== grant.targets.join("\n") ||
    grant.targets.some((url) => current.grant.targetRoles[url] !== grant.targetRoles[url]) ||
    named.length !== 1 ||
    named[0] !== recipient ||
    !actual ||
    actual.revokedAt !== grant.revokedAt ||
    actual.targets.join("\n") !== grant.targets.join("\n") ||
    grant.targets.some((url) => actual.targetRoles[url] !== grant.targetRoles[url]) ||
    subjectOf(policy, grant.url).iris(`${ODRL}assigner`).join("\n") !== webId ||
    !receipt.types.includes(DPV_TERMS.ConsentRecord) ||
    receipt.iris(DPV_TERMS.hasDataSubject).join("\n") !== webId ||
    receipt.iris(ACCM.grantRef).join("\n") !== grant.url ||
    receipt.iris(DPV_TERMS.hasRecipient).join("\n") !== recipient ||
    (status !== DPV_TERMS.ConsentWithdrawn && status !== DPV_TERMS.ConsentGiven) ||
    receipt.iris(DPV_TERMS.hasConsentStatus).length !== 1
  )
    throw new HistoryChangedError();
  const protectedPlaces = entries
    .filter(
      (other) =>
        other.recipient === recipient &&
        (other.status === "granted" || other.status === "approving"),
    )
    .flatMap((other) => {
      if (
        !other.grant?.targets.length ||
        !other.grant.targets.every((url) => isGrantableTarget(url, storage))
      )
        throw new HistoryChangedError();
      return other.grant.targets;
    });
  const path = folded;
  const outcome: FolderCheck = { partial: false, removed: [], remaining: [], skipped: [] };
  let checks = 0;
  for (const folder of grant.targets.filter((url) => url.endsWith("/"))) {
    // An active approval on a child might rely on a copied grant. We cannot distinguish
    // that from an obsolete copy, so leave this subtree for manual review.
    if (
      protectedPlaces.some(
        (url) =>
          path(url).startsWith(path(folder)) ||
          (url.endsWith("/") && path(folder).startsWith(path(url))),
      )
    ) {
      outcome.skipped.push(folder);
      outcome.partial = true;
      continue;
    }
    try {
      const context = { fetch, webId, root: storage, kind: "folder" as const };
      const version = async () => JSON.stringify((await readScopedGrants(folder, context)).version);
      const baseline = await version();
      const remainingStart = outcome.remaining.length;
      let restarted = false;
      let cursor: RemoveCopiedGrantsCursor | undefined;
      batches: for (let batch = 0; ; batch++) {
        if (batch >= 100 || (batch > 0 && (await version()) !== baseline)) {
          outcome.partial = true;
          break;
        }
        // Compare only what children inherit. A direct grant on the pending
        // folder itself can differ without invalidating the walk.
        if (cursor)
          for (const pending of cursor.pending) {
            if (pending.url === folder || pending.reaches === null) continue;
            if (++checks > 10000) throw new HistoryChangedError();
            const { members } = await readAccessModes(pending.url, context);
            const modes =
              members.find(({ agent }) => agent.type === "webid" && agent.id === recipient)
                ?.modes ?? [];
            if (
              modes.length !== pending.reaches.length ||
              !modes.every((mode) => pending.reaches?.includes(mode))
            ) {
              // Do not resume with stale defaults. A single fresh walk can
              // re-evaluate the folder and its copies under the same limits.
              // Keep successful removals and never drop an earlier failure.
              if (restarted || cursor.partial) throw new HistoryChangedError();
              restarted = true;
              cursor = undefined;
              outcome.remaining.length = remainingStart;
              continue batches;
            }
          }
        const page = await removeCopiedGrants(
          folder,
          { type: "webid", id: recipient },
          {
            ...context,
            maxResources: options.maxResources ?? 100,
            ...(signal && { signal }),
            ...(cursor && { resumeFrom: cursor }),
          },
        );
        outcome.removed.push(...page.removed);
        outcome.remaining.push(...page.remaining);
        if (page.status !== "more" || !page.next) {
          if (
            page.status !== "done" ||
            page.incomplete ||
            page.failed.length ||
            (await version()) !== baseline
          )
            outcome.partial = true;
          break;
        }
        cursor = page.next;
      }
    } catch {
      outcome.partial = true;
      if (signal?.aborted) break;
    }
  }
  outcome.removed = [...new Set(outcome.removed)];
  outcome.remaining = [...new Set(outcome.remaining)];
  return outcome;
}

const STATUS_TEXT: Readonly<Record<HistoryStatus, string>> = {
  granted: "Shared",
  approving: "Not finished",
  denied: "Denied",
  revoked: "Approval revoked",
  unknown: "Status unknown",
};

export function statusText(status: HistoryStatus): string {
  return STATUS_TEXT[status];
}

/**
 * What to call the recipient: the name their own profile gives (self-asserted, so the full WebID is
 * always shown beside it), else the WebID's host.
 */
export function recipientLabel(entry: Pick<HistoryEntry, "recipient">, name?: string): string {
  const named = name?.replace(/\s+/g, " ").trim().slice(0, 80);
  return named || (entry.recipient && httpUrl(entry.recipient)?.host) || "Someone";
}

/** Everything this person or app can reach, in Permissions: the closest "who can see" view. */
export function recipientHref(entry: Pick<HistoryEntry, "recipient">): string | undefined {
  try {
    return entry.recipient ? `/permissions/a/${encodeRef(entry.recipient)}` : undefined;
  } catch {
    return undefined;
  }
}

export function placesText(count: number): string {
  return count === 1 ? "1 place" : `${count} places`;
}
