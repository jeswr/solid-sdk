// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5

import {
  createNotify,
  type NotifyActivity,
  type NotifyResult,
  shareNotification,
} from "@jeswr/pod-access/notify";
import {
  type AccessModesSnapshot,
  addGrant,
  isGrantableTarget,
  isRoleError,
  isSealed,
  isSecuring,
  readAccessModes,
  readGrants,
  removeGrant,
  type SetGrantsResult,
  sealAccess,
  setGrants,
  unsealAccess,
} from "@jeswr/pod-access/roles";
import {
  buildGroup,
  ContactGroup,
  parseGroup,
  serializeGroup,
} from "@jeswr/solid-task-model/contacts";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { DataFactory } from "n3";
import { onlyLacksPublicRead, ownerOnlyModes, publicReadModes } from "./owner-access.js";
import { wacGroupIds } from "./wac.js";

export interface SharedGroup {
  id: string;
  name: string;
  members: string[];
  family: boolean;
}
/** A document in the groups folder that can't be used as a group, and why. */
export interface UnreadableGroup {
  id: string;
  /**
   * The name it gives itself, when it could be read. Its access may differ from the other groups',
   * so someone else may have written it.
   */
  name?: string;
  /** `access`: who can open or change it isn't what a group needs. `content`: it isn't readable. */
  reason: "access" | "content";
}
export interface GroupListing {
  groups: SharedGroup[];
  unreadable: UnreadableGroup[];
}
export interface GroupSession {
  storage: StorageClient;
  fetch: typeof globalThis.fetch;
  webId: string;
}
interface Settings {
  family?: string;
  notices: string[];
  spaces: Record<string, string[]>;
  /** Resources `extend` gave a group access to, by `JSON.stringify([group, collection])`. */
  extended: Record<string, string[]>;
}
/** A group's access to one resource that followed a collection. */
export interface FollowedAccess {
  group: string;
  url: string;
}
/** What `retract` did with the access that followed a collection. */
export interface Retraction {
  removed: FollowedAccess[];
  /** Still in another collection the group can open, so its access was left. */
  kept: FollowedAccess[];
  /** Could not be read or saved: access may be left. Calling `retract` again retries these. */
  failed: FollowedAccess[];
}
export interface FamilySpace {
  key: string;
  create(): Promise<string[]>;
  role: "viewer" | "editor";
}
/**
 * The space URLs stored settings would grant one group (`group`, its id) on the next
 * `setupFamily` for it. `group` is null for an entry whose key names no group, which nothing reads.
 */
export interface SettingsSpaces {
  group: string | null;
  urls: string[];
}
/** A dedicated folder of the directory: shareable groups, or the private settings. */
export type GroupFolder = "groups" | "settings";
/**
 * What an unverified document says, read for the owner to decide with and trusted for nothing
 * else: a group's name and member WebIDs, or the settings' Family group and the space URLs they
 * store, by the group each would be granted to (`SettingsSpaces`). `unreadable` when it can't be read or parsed (it can then only be removed).
 * `inherits` says whether it inherits its folder's access; one with its own access document can
 * only be removed.
 */
export type UnverifiedContent = {
  url: string;
  inherits: boolean;
  /** The version that was read for this preview; "keep" is bound to it. Null when unknown. */
  etag: string | null;
} & (
  | { kind: "group"; name: string; members: string[] }
  | { kind: "settings"; family: string | null; spaces: SettingsSpaces[] }
  | { kind: "unreadable" }
);
/**
 * A safe folder holding documents written while it was not sealed (by an earlier build, an
 * external ACL editor that dropped the seal, or a cleanup that never finished). They are never
 * trusted or deleted until the owner decides with `verifyFolder`.
 *
 * `planted` folders were being secured from access others held when that pass stopped (a failed
 * delete, a crash): their documents were added by others while it ran, so they are never kept.
 * The next provisioning pass removes these documents (other, never-read entries stay), as does
 * `verifyFolder(folder, "discard")`.
 * `keepable` is whether "keep" may be offered: the folder is not `planted`, and every document is
 * previewed in `contents` (at most `PREVIEW_LIMIT`), readable, and inherits the folder's access.
 */
export interface UnverifiedFolder {
  folder: GroupFolder;
  documents: string[];
  contents: UnverifiedContent[];
  planted: boolean;
  keepable: boolean;
}
export interface DeletionReview {
  group: string;
  resources: string[];
}
export const GROUP_PRIVACY =
  "Anyone can read the names of your groups and the account IDs of their members: servers need that to check who is in a group. Labels in Contacts stay private.";
export const GROUP_UNSUPPORTED =
  "This pod can't share with a group. You can still share with people one at a time.";
export const GROUP_TARGET =
  "Groups can't be given access to your whole pod, your settings or the groups folder. Choose a specific item.";
/** Delivery receipts kept in the private settings: the newest, oldest dropped first. */
export const NOTICE_LIMIT = 2000;
/** The private settings document is read with this byte cap (C-24); larger settings fail closed. */
export const SETTINGS_MAX_BYTES = 4 * 1024 * 1024;
/** Resources recorded as following collections; past this, `extend` gives no more access. */
export const FOLLOWED_LIMIT = 10_000;
export const FOLLOWED_FULL =
  "Too many shared items are being kept track of, so these weren't opened to the group. Stop sharing a collection you no longer need, then try again.";
/** Resources `retract` works on at once: each takes several requests in turn. */
const RETRACT_CONCURRENCY = 4;
/** Unverified documents read for the owner's preview, per folder. */
export const PREVIEW_LIMIT = 500;
export const SETTINGS_UNSAFE = "Group settings must be owner-only before they can be used";
export const SECURING_RACE =
  "Something was added while this folder was being secured. Because others could write it, it was removed or will be ignored. Reload and try again";
export const SECURING_BLOCKED =
  "Something added while this folder was being secured could not be removed, so the folder can't be trusted. Remove it, then try again";
export const GROUPS_UNVERIFIED =
  "Some group files were changed outside the suite. Keep them or remove them in Settings → Groups & family to continue";
export const SETTINGS_UNVERIFIED =
  "Group settings were changed outside the suite. Keep them or remove them in Settings → Groups & family to continue";
export const SECURING_INTERRUPTED =
  "These files were added by someone else while this folder was being secured, so they can't be kept. Remove them to continue";
export const UNVERIFIED_UNREADABLE =
  "A file in this folder can't be read, so it can't be kept. Remove it to continue";
export const UNVERIFIED_UNVERSIONED =
  "A file in this folder has no exact version from your pod, so it can't be kept. Remove it to continue";
export const UNVERIFIED_CHANGED =
  "This folder's files are not the ones you were shown, so they can't be kept. Review them again, or remove them to continue";
export const GROUP_UNSAFE =
  "Shareable groups need public Read and owner-only changes. Private contact labels won't be published. Review this groups folder's access before continuing.";

export function memberWebId(value: string): string {
  const url = new URL(value);
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    url.href !== value ||
    /[\s<>"{}|^`\\]/.test(value)
  )
    throw new TypeError("Enter a valid HTTP(S) WebID");
  return value;
}
function nameOf(value: string) {
  const name = value.trim();
  if (!name || name.length > 160) throw new TypeError("Use a group name of 1–160 characters");
  return name;
}
function missing(error: unknown) {
  return error instanceof StorageError && error.code === "not-found";
}
/**
 * Whether a failed read says something about that one document. A lost connection, a session that
 * ended or a busy server says nothing about it.
 */
function broken(error: unknown): boolean {
  if (!(error instanceof StorageError)) return false;
  return !error.retryable && error.code !== "network" && error.code !== "unauthenticated";
}
const unusable = ({ reason }: UnreadableGroup) =>
  new Error(reason === "access" ? GROUP_UNSAFE : "A shareable group is unreadable");
const auxiliary = (url: string) => /\.(acl|acr|meta)$/.test(url);
type Verdict = (snapshot: AccessModesSnapshot, webId: string) => boolean;
function check(result: SetGrantsResult) {
  if (result.failed.length) throw result.failed[0]?.error;
}
/** A receipt key `[group, member, target]`; anything else matches no group or member. */
function receipt(key: string): unknown[] {
  try {
    const value: unknown = JSON.parse(key);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}
/**
 * The private settings document's shape, checked before any use. Who wrote it is checked
 * separately (`settings`); the owner's preview of unverified settings reads it through this
 * parser and trusts it for nothing else.
 */
function parseSettings(text: string): Settings {
  const data: unknown = JSON.parse(text);
  if (
    !data ||
    typeof data !== "object" ||
    !("notices" in data) ||
    !Array.isArray(data.notices) ||
    !data.notices.every((v) => typeof v === "string") ||
    !("spaces" in data) ||
    !data.spaces ||
    typeof data.spaces !== "object" ||
    Object.values(data.spaces).some(
      (v) => !Array.isArray(v) || !v.every((u) => typeof u === "string"),
    ) ||
    ("extended" in data &&
      (!data.extended ||
        typeof data.extended !== "object" ||
        Object.values(data.extended).some(
          (v) => !Array.isArray(v) || !v.every((u) => typeof u === "string"),
        ))) ||
    ("family" in data && typeof data.family !== "string")
  )
    throw new Error("Group settings are unreadable");
  // Absent in settings written before it was recorded.
  return { extended: {}, ...data } as Settings;
}
/** Stored space URLs by the group they are for (keys are `JSON.stringify([group, space])`). */
function settingsSpaces(spaces: Settings["spaces"]): SettingsSpaces[] {
  const byGroup = new Map<string | null, Set<string>>();
  for (const [key, urls] of Object.entries(spaces)) {
    const group = spaceGroup(key);
    const set = byGroup.get(group) ?? new Set();
    for (const url of urls) set.add(url);
    byGroup.set(group, set);
  }
  return [...byGroup]
    .map(([group, urls]) => ({ group, urls: [...urls].sort() }))
    .sort(
      // Entries naming no group last.
      (a, b) =>
        Number(a.group === null) - Number(b.group === null) ||
        String(a.group).localeCompare(String(b.group)),
    );
}
function spaceGroup(key: string): string | null {
  try {
    const parsed: unknown = JSON.parse(key);
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [group, space]: unknown[] = parsed;
    return typeof group === "string" && typeof space === "string" ? group : null;
  } catch {
    return null;
  }
}
/** Drop records of access that no longer follows its collection. */
function unfollow(data: Settings, match: (key: string, url: string) => boolean) {
  for (const [key, urls] of Object.entries(data.extended)) {
    const left = urls.filter((url) => !match(key, url));
    if (left.length) data.extended[key] = left;
    else delete data.extended[key];
  }
}
function etag(value: string | null) {
  if (!value || !/^"[^"\r\n]*"$/.test(value))
    throw new Error("Reload before changing groups: a strong ETag is required");
  return value;
}

/** Domain RDF is the existing ContactGroup model; Family/receipt metadata is private JSON. */
export class GroupDirectory {
  readonly container: string;
  private readonly settingsContainer: string;
  private readonly settingsUrl: string;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly notify: (webId: string, activity: NotifyActivity) => Promise<NotifyResult>;
  constructor(
    private readonly session: GroupSession,
    notify?: (webId: string, activity: NotifyActivity) => Promise<NotifyResult>,
  ) {
    const feature = session.storage.features.accessControl;
    if (
      session.storage.protocol !== "solid" ||
      feature.state !== "available" ||
      feature.detail.model !== "wac"
    )
      throw new Error(GROUP_UNSUPPORTED);
    memberWebId(session.webId);
    this.container = new URL("groups/", session.storage.root).href;
    this.settingsContainer = new URL("settings/group-sharing/", session.storage.root).href;
    this.settingsUrl = new URL("state.json", this.settingsContainer).href;
    this.notify =
      notify ??
      createNotify({
        fetch: session.fetch,
        webId: session.webId,
        ownStorageRoots: [session.storage.root],
      });
  }
  private options(url: string, signal?: AbortSignal) {
    const fetch = this.session.fetch;
    return {
      fetch: signal
        ? (((input, init) => {
            signal.throwIfAborted();
            // Keep a request's own signal too (pod-access sends none today).
            return fetch(input, {
              ...init,
              signal: AbortSignal.any([signal, init?.signal ?? signal]),
            });
          }) satisfies typeof globalThis.fetch)
        : fetch,
      webId: this.session.webId,
      root: this.session.storage.root,
      model: "wac" as const,
      kind: url.endsWith("/") ? ("folder" as const) : ("resource" as const),
    };
  }
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const pending = this.queue.then(action);
    this.queue = pending.catch(() => undefined);
    return pending;
  }
  private document(id: string) {
    const url = new URL(id);
    if (
      url.hash !== "#this" ||
      url.search ||
      new URL(".", url).href !== this.container ||
      !/\/[a-zA-Z0-9-]+\.ttl$/.test(url.pathname)
    )
      throw new Error("Choose a shareable group in your pod");
    url.hash = "";
    return url.href;
  }
  private async ensureContainer(url: string) {
    try {
      await this.session.storage.head(url);
    } catch (error) {
      if (!missing(error)) throw error;
      const parent = new URL("..", url).href;
      if (parent !== this.session.storage.root) await this.ensureContainer(parent);
      // Solid exact-name create is conditional. Another tab winning is safe to re-read.
      try {
        await this.session.storage.create(new URL("..", url).href, null, {
          name: url.split("/").at(-2),
          kind: "container",
        });
      } catch (cause) {
        if (!(cause instanceof StorageError && cause.code === "conflict")) throw cause;
        await this.session.storage.head(url);
      }
    }
  }
  private folder(kind: GroupFolder) {
    return kind === "groups"
      ? {
          url: this.container,
          publicRead: true,
          verdict: publicReadModes as Verdict,
          readable: (url: string) => url.endsWith(".ttl"),
          unsafe: GROUP_UNSAFE,
          unverified: GROUPS_UNVERIFIED,
        }
      : {
          url: this.settingsContainer,
          publicRead: false,
          verdict: ownerOnlyModes as Verdict,
          readable: (url: string) => url === this.settingsUrl,
          unsafe: SETTINGS_UNSAFE,
          unverified: SETTINGS_UNVERIFIED,
        };
  }
  private async exists(url: string) {
    try {
      await this.session.storage.head(url);
      return true;
    } catch (error) {
      if (missing(error)) return false;
      throw error;
    }
  }
  /**
   * Direct entries that are not access or metadata documents. Always revalidated: securing,
   * discarding and keeping decide on this listing, so it must not come from the HTTP cache.
   */
  private async entries(url: string) {
    const found: string[] = [];
    for await (const entry of this.session.storage.listAll(url, { revalidate: true }))
      if (!auxiliary(entry.url)) found.push(entry.url);
    return found;
  }
  /**
   * Owner management (plus public Read for groups) in the folder's own access document. With
   * `securing`, the same write marks the folder as being secured (pod-access `isSecuring`) until
   * it is sealed: whatever it then holds was added by others, and is never kept.
   */
  private async rewrite(
    url: string,
    publicRead: boolean,
    version: AccessModesSnapshot["version"],
    securing: boolean,
  ) {
    check(
      await setGrants(
        [url],
        [
          {
            agent: { type: "webid", id: this.session.webId },
            role: "manager",
            source: "",
            inherited: false,
          },
          ...(publicRead
            ? [
                {
                  agent: { type: "public" as const },
                  role: "viewer" as const,
                  source: "",
                  inherited: false,
                },
              ]
            : []),
        ],
        { ...this.options(url), expected: { [url]: version }, ownOnly: true, securing },
      ),
    );
  }
  /**
   * Make a dedicated folder owner-managed (and publicly readable for groups), then seal it. The
   * seal, in the folder's own access document, is what readers trust: only the holder of Control
   * can write it, and it is written last, after the folder is owner-managed and holds nothing
   * that a reader would read. So a cleanup that fails, or a tab that closes, before the seal
   * leaves the folder untrusted.
   *
   * A sealed folder that is still safe is left as it is. A sealed folder whose access widened is
   * unsealed first. A folder that is not safe must be empty, since anything in it could have been
   * written by someone else. A safe but unsealed folder holding readable documents is refused
   * (`*_UNVERIFIED`) and nothing is deleted: only the owner can decide, with `verifyFolder`. Only
   * what appears between that check and the permission rewrite (this pass's race) is deleted.
   *
   * Securing an unsafe folder marks it, in the same rewrite, until the seal: a pass that stops
   * before sealing leaves a mark saying that the folder's readable documents may have been added
   * by others, so the next pass deletes them instead of offering them to the owner to keep. Other
   * leftovers stay: the owner may have added them after the rewrite, and nothing reads them.
   */
  private async provision(kind: GroupFolder): Promise<void> {
    const { url, publicRead, verdict, readable, unsafe, unverified } = this.folder(kind);
    await this.ensureContainer(url);
    const options = this.options(url);
    let snapshot = await readAccessModes(url, options);
    const safe = verdict(snapshot, this.session.webId);
    if (await isSealed(url, options)) {
      if (safe) return;
      await unsealAccess(url, options);
      snapshot = await readAccessModes(url, options);
    }
    const before = await this.entries(url);
    if (!safe && before.length) throw new Error(unsafe);
    // An earlier pass was securing this folder from unsafe access, empty, and stopped before the
    // seal. What others added before its rewrite can't be told apart from what the owner added
    // after it, so only the readable documents (the ones that block the seal, and that nothing
    // trusts while the mark is there) are deleted; anything else stays, as on a first pass.
    const resumed = safe && (await isSecuring(url, options));
    if (!resumed && before.some(readable)) throw new Error(unverified);
    // Rewritten even when already safe, so the folder has its own document to carry the seal.
    if (!resumed) await this.rewrite(url, publicRead, snapshot.version, !safe);
    // Leftovers that were there before (never readable unless resumed, see above) are left alone.
    const planted = resumed
      ? before.filter(readable)
      : (await this.entries(url)).filter((entry) => !before.includes(entry));
    if (await this.discard(url, planted, readable)) return this.assertFolder(kind);
    await sealAccess(url, options);
    if (planted.length) throw new Error(SECURING_RACE);
  }
  /**
   * Delete `entries`, the documents a reader would read first, carrying on past failures: an
   * entry that can't be deleted (one with its own access document that shuts the owner out, say)
   * never stops the rest. Only readable documents left in the folder block the seal; any other
   * leftover is never read.
   *
   * Returns true, deleting nothing, when another pass (another tab) has sealed the folder since
   * it was rewritten. That pass verified the folder before sealing it and creates documents only
   * after its seal, while `entries` were listed before this check: deleting them now could remove
   * a group it has just created. The caller re-checks the folder instead.
   */
  private async discard(
    url: string,
    entries: string[],
    readable: (url: string) => boolean,
  ): Promise<boolean> {
    if (entries.length && (await isSealed(url, this.options(url)))) return true;
    const ordered = [...entries].sort((a, b) => Number(readable(b)) - Number(readable(a)));
    for (const entry of ordered)
      try {
        // Conditional on what is there now; an entry without a validator stays.
        const { etag } = await this.session.storage.head(entry);
        if (etag) await this.session.storage.delete(entry, { ifMatch: etag });
      } catch {
        // Checked below for readable documents; anything else that stays is never read.
      }
    if ((await this.entries(url)).some(readable)) throw new Error(SECURING_BLOCKED);
    return false;
  }
  /**
   * What an unverified document says, for the owner's decision only: read with the same parsers
   * as the readers, but nothing is trusted, granted or written because of it.
   */
  private async preview(
    kind: GroupFolder,
    url: string,
    revalidate = false,
  ): Promise<UnverifiedContent> {
    const { url: folder, verdict } = this.folder(kind);
    // A document whose access can't be read (one that shuts the owner out, say) never inherits.
    const inherits = await this.inherits(url, folder, verdict).catch(() => false);
    let etag: string | null = null;
    try {
      if (kind === "settings") {
        const read = await this.session.storage.read(url, {
          maxBytes: SETTINGS_MAX_BYTES,
          revalidate,
        });
        etag = read.etag;
        const data = parseSettings(await read.text());
        return {
          url,
          inherits,
          etag,
          kind,
          family: data.family ?? null,
          spaces: settingsSpaces(data.spaces),
        };
      }
      const read = await this.session.storage.readRdf(url, { revalidate });
      etag = read.etag;
      const data = parseGroup(url, read.dataset);
      if (data)
        return {
          url,
          inherits,
          etag,
          kind: "group",
          name: data.name,
          members: (data.members ?? []).map(memberWebId),
        };
    } catch {
      // Shown as unreadable, which can only be removed.
    }
    return { url, inherits, etag, kind: "unreadable" };
  }
  /**
   * Safe folders holding documents written while they were unsealed, for the owner to keep or
   * remove with `verifyFolder`, with a preview of each document (see `UnverifiedFolder`). A
   * missing, sealed or unsafe folder is not listed. Reading has no side effects.
   */
  async unverified(): Promise<UnverifiedFolder[]> {
    const found: UnverifiedFolder[] = [];
    for (const kind of ["groups", "settings"] as const) {
      const { url, verdict, readable } = this.folder(kind);
      if (!(await this.exists(url))) continue;
      const options = this.options(url);
      if (
        !verdict(await readAccessModes(url, options), this.session.webId) ||
        (await isSealed(url, options))
      )
        continue;
      const documents = (await this.entries(url)).filter(readable).sort();
      if (!documents.length) continue;
      const planted = await isSecuring(url, options);
      const contents: UnverifiedContent[] = [];
      for (const document of documents.slice(0, PREVIEW_LIMIT))
        contents.push(await this.preview(kind, document));
      found.push({
        folder: kind,
        documents,
        contents,
        planted,
        keepable:
          !planted &&
          contents.length === documents.length &&
          contents.every((content) => content.inherits && content.kind !== "unreadable"),
      });
    }
    return found;
  }
  /**
   * The owner's decision on an unverified folder. "keep" trusts its documents as they are: the
   * folder must be safe, not `planted` (`SECURING_INTERRUPTED`), and every document must inherit
   * its access (a document with its own access document is refused, never kept) and be readable
   * (`UNVERIFIED_UNREADABLE`). "keep" is bound to what the owner was shown: `documents` must be
   * the folder's `UnverifiedFolder.documents` as previewed (at most `PREVIEW_LIMIT`), and the
   * folder's documents must still be exactly that list, or nothing is kept (`UNVERIFIED_CHANGED`).
   * `versions` binds "keep" to the documents' content too: for every document, the `etag` of its
   * previewed `UnverifiedContent`; a document replaced under the same name since the preview, or
   * one whose version is unknown, is not kept (`UNVERIFIED_CHANGED`).
   * "discard" deletes what the folder holds and ignores `documents`. Either way the folder is
   * then made owner-managed and sealed. A sealed, safe folder is left as it is.
   */
  verifyFolder(
    kind: GroupFolder,
    decision: "keep" | "discard",
    documents?: readonly string[],
    versions?: Readonly<Record<string, string | null>>,
  ) {
    const { url, publicRead, verdict, readable, unsafe } = this.folder(kind);
    const listed: readonly unknown[] = Array.isArray(documents) ? documents : [];
    const shown = [...new Set(listed)].sort();
    return this.serial(async () => {
      if (decision !== "keep" && decision !== "discard") throw new Error("Choose keep or discard");
      // What the owner was shown: a previewed list (no more than PREVIEW_LIMIT, no repeats).
      if (
        decision === "keep" &&
        (!Array.isArray(documents) ||
          shown.length !== documents.length ||
          shown.length > PREVIEW_LIMIT ||
          shown.some((document) => typeof document !== "string"))
      )
        throw new Error(UNVERIFIED_CHANGED);
      if (!(await this.exists(url))) return;
      const options = this.options(url);
      const snapshot = await readAccessModes(url, options);
      if (!verdict(snapshot, this.session.webId)) throw new Error(unsafe);
      if (await isSealed(url, options)) return;
      // Added by others while a pass was securing the folder: never trusted, whatever it says.
      if (decision === "keep" && (await isSecuring(url, options)))
        throw new Error(SECURING_INTERRUPTED);
      await this.rewrite(url, publicRead, snapshot.version, false);
      const entries = await this.entries(url);
      if (decision === "discard") {
        if (await this.discard(url, entries, readable)) return this.assertFolder(kind);
      } else {
        // Compared after the rewrite: from then on only the owner can add to the folder.
        const current = entries.filter(readable).sort();
        if (current.length !== shown.length || current.some((entry, i) => entry !== shown[i]))
          throw new Error(UNVERIFIED_CHANGED);
        for (const entry of current) {
          // Revalidated: a cached copy would repeat the shown ETag after a replacement.
          const content = await this.preview(kind, entry, true);
          if (!content.inherits) throw new Error(unsafe);
          if (content.kind === "unreadable") throw new Error(UNVERIFIED_UNREADABLE);
          // A weak ETag does not identify exact bytes, so it cannot bind what the owner saw.
          if (content.etag?.startsWith("W/")) throw new Error(UNVERIFIED_UNVERSIONED);
          const shownVersion = versions && Object.hasOwn(versions, entry) ? versions[entry] : null;
          if (!content.etag || content.etag !== shownVersion) throw new Error(UNVERIFIED_CHANGED);
        }
      }
      await sealAccess(url, options);
    });
  }
  /**
   * The groups folder's access when all it lacks is public Read: it is still sealed, the owner
   * manages it and nobody else can change it. Undefined for any other folder, which the owner
   * must review: adding public Read to it could publish, or trust, what others or another app
   * put there.
   */
  private async lacksPublicRead(): Promise<AccessModesSnapshot | undefined> {
    if (!(await this.exists(this.container))) return undefined;
    const options = this.options(this.container);
    // Read before the seal: a rewrite bound to this version fails if either changed since.
    const snapshot = await readAccessModes(this.container, options);
    return onlyLacksPublicRead(snapshot, this.session.webId) &&
      (await isSealed(this.container, options))
      ? snapshot
      : undefined;
  }
  /** Whether `repairAccess` can make group sharing work again. Reading has no side effects. */
  async repairable(): Promise<boolean> {
    return (await this.lacksPublicRead()) !== undefined;
  }
  /**
   * Give the groups folder back the public Read that was removed from it, so servers can check
   * membership again. Only on the owner's word: the names and members of every group become
   * publicly readable. A folder that is already public is left as it is, and one that lacks
   * anything else (its seal, the owner's control) or that others can change is refused.
   */
  repairAccess(): Promise<void> {
    return this.serial(async () => {
      const snapshot = await this.lacksPublicRead();
      if (snapshot) await this.rewrite(this.container, true, snapshot.version, false);
      await this.assertFolder("groups");
    });
  }
  /** A dedicated folder is trusted only while it is sealed and its access is still safe. */
  private async assertFolder(kind: GroupFolder) {
    const { url, verdict, unsafe, unverified } = this.folder(kind);
    const options = this.options(url);
    if (!verdict(await readAccessModes(url, options), this.session.webId)) throw new Error(unsafe);
    if (!(await isSealed(url, options))) throw new Error(unverified);
  }
  /**
   * A document in a sealed folder is trusted only while it inherits the folder's access: its own
   * access document could have been planted (and sealed by its writer) before the folder was
   * secured. Raw modes, so principals that map to no role (e.g. Append only) are never hidden.
   */
  private async inherits(document: string, folder: string, verdict: Verdict) {
    const snapshot = await readAccessModes(document, this.options(document));
    return snapshot.governedBy === folder && verdict(snapshot, this.session.webId);
  }
  /** The groups folder (who may add documents, and what they inherit) and the document itself. */
  private async assertShareable(id: string) {
    const url = this.document(id);
    await this.assertFolder("groups");
    if (!(await this.inherits(url, this.container, publicReadModes))) throw new Error(GROUP_UNSAFE);
  }
  /** Storage root, settings and the groups folder are never group targets. */
  private target(url: string) {
    if (!isGrantableTarget(url, this.session.storage.root, ["groups"]))
      throw new Error(GROUP_TARGET);
    return url;
  }
  private async settings(): Promise<{ data: Settings; etag: string | null }> {
    try {
      const read = await this.session.storage.read(this.settingsUrl, {
        maxBytes: SETTINGS_MAX_BYTES,
      });
      const data = parseSettings(await read.text());
      // Trust needs the folder sealed (verified empty when it was secured) and owner-only, and
      // the document inheriting it: who could create, replace or delete it, and who wrote it.
      await this.assertFolder("settings");
      if (!(await this.inherits(this.settingsUrl, this.settingsContainer, ownerOnlyModes)))
        throw new Error(SETTINGS_UNSAFE);
      return { data, etag: etag(read.etag) };
    } catch (error) {
      if (!missing(error)) throw error;
      return { data: { notices: [], spaces: {}, extended: {} }, etag: null };
    }
  }
  private async updateSettings(change: (settings: Settings) => void) {
    // Provisioning never trusts what an unsealed folder holds: it refuses one that isn't empty,
    // and deletes only what appears while it secures an empty one, before sealing it.
    await this.provision("settings");
    const current = await this.settings();
    change(current.data);
    const body = JSON.stringify(current.data);
    if (current.etag)
      await this.session.storage.write(this.settingsUrl, body, {
        contentType: "application/json",
        ifMatch: current.etag,
      });
    else
      await this.session.storage.create(this.settingsContainer, body, {
        name: "state.json",
        contentType: "application/json",
      });
    return current.data;
  }
  /**
   * Every group that can be used, and those that can't be: one odd document never hides the rest.
   * What is wrong with the folder or the settings as a whole, a lost connection and a refused
   * request still fail the listing.
   */
  async listing(): Promise<GroupListing> {
    const settings = await this.settings();
    const groups: SharedGroup[] = [];
    const unreadable: UnreadableGroup[] = [];
    if (!(await this.exists(this.container))) return { groups, unreadable };
    for await (const entry of this.session.storage.listAll(this.container)) {
      if (entry.kind !== "resource" || !entry.url.endsWith(".ttl")) continue;
      const found = groups.length + unreadable.length;
      if (found >= 500) throw new Error("Too many groups to list safely");
      const id = `${entry.url}#this`;
      // An empty, not yet provisioned folder lists nothing; any group needs a sealed, safe folder.
      if (!found) await this.assertFolder("groups");
      let document: string;
      try {
        document = this.document(id);
      } catch {
        // No group has such an address, so what is there is neither read nor trusted.
        unreadable.push({ id, reason: "content" });
        continue;
      }
      const safe = await this.inherits(document, this.container, publicReadModes).catch((error) => {
        // Rules of its own that can't be understood are not the folder's.
        if (isRoleError(error)) return false;
        throw error;
      });
      const group = await this.readGroup(document);
      if (safe && group?.members)
        groups.push({
          id,
          name: group.name,
          members: group.members,
          family: settings.data.family === id,
        });
      // Named, but never listed as a group: nothing may be shared with it.
      else
        unreadable.push({
          id,
          reason: safe ? "content" : "access",
          ...(group ? { name: group.name } : {}),
        });
    }
    return { groups: groups.sort((a, b) => a.name.localeCompare(b.name)), unreadable };
  }
  /** A listed document's group: null when it holds none, no `members` when one isn't a person. */
  private async readGroup(url: string): Promise<{ name: string; members?: string[] } | null> {
    let read: Awaited<ReturnType<StorageClient["readRdf"]>>;
    try {
      read = await this.session.storage.readRdf(url);
    } catch (error) {
      if (broken(error)) return null;
      throw error;
    }
    let name: string | undefined;
    try {
      const data = parseGroup(url, read.dataset);
      if (!data) return null;
      name = data.name;
      return { name, members: (data.members ?? []).map(memberWebId) };
    } catch {
      return name === undefined ? null : { name };
    }
  }
  /** Every group, or an error when any of them can't be used. */
  async list(): Promise<SharedGroup[]> {
    const { groups, unreadable } = await this.listing();
    const [first] = unreadable;
    if (first) throw unusable(first);
    return groups;
  }
  /** One group to act on, whatever is wrong with the others. */
  private async usable(id: string): Promise<SharedGroup> {
    const { groups, unreadable } = await this.listing();
    const odd = unreadable.find((group) => group.id === id);
    if (odd) throw unusable(odd);
    const group = groups.find((group) => group.id === id);
    if (!group) throw new Error("Group not found");
    return group;
  }
  create(name: string, members: readonly string[] = []) {
    const label = nameOf(name);
    const ids = [...new Set(members.map(memberWebId))];
    return this.serial(async () => {
      await this.provision("groups");
      const filename = `${crypto.randomUUID()}.ttl`;
      const doc = new URL(filename, this.container).href;
      const created = await this.session.storage.create(
        this.container,
        await serializeGroup(doc, { name: label, members: ids }),
        { name: filename, contentType: "text/turtle" },
      );
      // `document` refuses anything but a plain direct child of the groups folder.
      const url = this.document(`${created.url}#this`);
      if (url !== doc) {
        // The server chose another name: the group's subject must name where it lives, or
        // it could never be read back (C-18).
        let version: string | null = null;
        try {
          version = created.etag ?? (await this.session.storage.head(url)).etag;
          await this.session.storage.write(
            url,
            await serializeGroup(url, { name: label, members: ids }),
            { contentType: "text/turtle", ifMatch: etag(version) },
          );
        } catch (error) {
          // A document in the groups folder whose subject names another URL makes `list()`
          // fail on every call: remove it as a best effort, conditionally (storage requires a
          // validator for deletes), so no newer write is lost. As in solid-places, a server
          // that offered no validator at all leaves nothing to delete against.
          if (version)
            await this.session.storage.delete(url, { ifMatch: version }).catch(() => {
              /* Best effort; the original failure is reported. */
            });
          throw error;
        }
      }
      await this.assertShareable(`${url}#this`);
      return { id: `${url}#this`, name: label, members: ids, family: false };
    });
  }
  private edit(id: string, change: (group: ContactGroup) => void, after?: () => Promise<void>) {
    const url = this.document(id);
    return this.serial(async () => {
      await this.assertShareable(id);
      const current = await this.session.storage.readRdf(url);
      if (!parseGroup(url, current.dataset)) throw new Error("Group is unreadable");
      // ContactGroup keeps unrelated RDF and all edits use the document's observed validator.
      const group = new ContactGroup(id, current.dataset, DataFactory);
      change(group);
      await this.session.storage.writeRdf(url, current.dataset, { ifMatch: etag(current.etag) });
      await after?.();
    });
  }
  /** Drop matching receipts; settings that do not exist yet are not created for this. */
  private async prune(match: (key: unknown[]) => boolean) {
    const current = await this.settings();
    if (!current.etag || !current.data.notices.some((key) => match(receipt(key)))) return;
    await this.updateSettings((data) => {
      data.notices = data.notices.filter((key) => !match(receipt(key)));
    });
  }
  rename(id: string, name: string) {
    const label = nameOf(name);
    return this.edit(id, (group) => {
      group.name = label;
    });
  }
  addMember(id: string, webId: string) {
    const member = memberWebId(webId);
    return this.edit(id, (group) => {
      group.members.add(member);
    });
  }
  removeMember(id: string, webId: string) {
    const member = memberWebId(webId);
    // A removed member's receipts go too: re-adding them later invites them again.
    return this.edit(
      id,
      (group) => {
        group.members.delete(member);
      },
      () => this.prune(([group, person]) => group === id && person === member),
    );
  }
  setFamily(id: string) {
    this.document(id);
    return this.serial(async () => {
      await this.assertShareable(id);
      const current = await this.session.storage.readRdf(this.document(id));
      if (!parseGroup(this.document(id), current.dataset)) throw new Error("Group is unreadable");
      await this.updateSettings((data) => {
        data.family = id;
      });
    });
  }
  async grants(id: string): Promise<DeletionReview> {
    this.document(id);
    const pending = [this.session.storage.root];
    const visited = new Set<string>();
    const resources: string[] = [];
    while (pending.length) {
      const url = pending.shift() as string;
      if (visited.has(url)) continue;
      if (!this.session.storage.isWithinStorage(url) || visited.size >= 2000)
        throw new Error("The grants scan is incomplete; group deletion is blocked");
      visited.add(url);
      const head = await this.session.storage.head(url);
      const links = head.links.get("acl") ?? [];
      const source = links[0]?.target;
      if (links.length !== 1 || !source || !this.session.storage.isWithinStorage(source))
        throw new Error("The grants scan is incomplete: no readable WAC document");
      try {
        const document = await this.session.storage.readRdf(source);
        if (
          [...document.dataset].some(
            (quad) =>
              quad.graph.termType !== "DefaultGraph" ||
              quad.predicate.value.startsWith("http://www.w3.org/ns/solid/acp#"),
          )
        )
          throw new Error("Unsupported access document in grants scan");
        if (wacGroupIds(document.dataset, url, source).includes(id)) resources.push(url);
      } catch (error) {
        // Missing own ACLs inherit from an ancestor, which the complete walk checks separately.
        if (!missing(error)) throw error;
      }
      if (url.endsWith("/"))
        for await (const entry of this.session.storage.listAll(url)) {
          if (!/\.(acl|acr|meta)$/.test(entry.url)) pending.push(entry.url);
        }
    }
    return { group: id, resources: resources.sort() };
  }
  delete(review: DeletionReview) {
    const id = review.group;
    const url = this.document(id);
    const approved = [...review.resources].sort();
    return this.serial(async () => {
      const current = await this.grants(id);
      if (JSON.stringify(current.resources) !== JSON.stringify(approved))
        throw new Error("Group grants changed. Review them again before deleting");
      const group = await this.session.storage.readRdf(url);
      const validator = etag(group.etag);
      for (const resource of current.resources)
        check(await removeGrant([resource], { type: "group", id }, this.options(resource)));
      await this.session.storage.delete(url, { ifMatch: validator });
      await this.updateSettings((data) => {
        if (data.family === id) delete data.family;
        data.notices = data.notices.filter((key) => receipt(key)[0] !== id);
        for (const key of Object.keys(data.extended))
          if (receipt(key)[0] === id) delete data.extended[key];
      });
    });
  }
  /** One delivery attempt per member/target, claimed durably before posting. Never re-send on a retry. */
  notifyOnce(id: string, target: string, summary: string) {
    this.document(id);
    return this.serial(async () => {
      const group = await this.usable(id);
      const results: NotifyResult[] = [];
      for (const member of group.members.filter((member) => member !== this.session.webId)) {
        const key = JSON.stringify([id, member, target]);
        let send = false;
        await this.updateSettings((data) => {
          if (!data.notices.includes(key)) {
            data.notices.push(key);
            data.notices.splice(0, Math.max(0, data.notices.length - NOTICE_LIMIT));
            send = true;
          }
        });
        if (send)
          results.push(
            await this.notify(member, {
              type: "Announce",
              actor: this.session.webId,
              object: target,
              summary,
            }),
          );
      }
      return results;
    });
  }
  /**
   * Grant the group `role` on each resource, then notify its members once. AUTHORED-BY Claude
   * Opus 5.5: `signal` stops the grant writes (each request is aborted) and the notifications
   * that would follow; grants already written stay, so callers reload after an abort.
   */
  async share(
    id: string,
    resource: string | readonly string[],
    role: "viewer" | "editor",
    { signal, notify = true }: { signal?: AbortSignal; notify?: boolean } = {},
  ) {
    this.document(id);
    if (role !== "viewer" && role !== "editor")
      throw new Error("Groups can be given Viewer or Editor access only");
    const resources = typeof resource === "string" ? [resource] : [...new Set(resource)];
    const target = resources[0];
    if (!target) throw new Error("Choose a resource to share");
    for (const url of resources) this.target(url);
    await this.usable(id);
    // Access given here is the owner's own choice: it no longer follows a collection.
    await this.serial(async () => {
      const { extended } = (await this.settings()).data;
      const follows = (key: string, url: string) =>
        receipt(key)[0] === id && resources.includes(url);
      if (Object.entries(extended).some(([key, urls]) => urls.some((url) => follows(key, url))))
        await this.updateSettings((data) => unfollow(data, follows));
    });
    for (const url of resources) {
      signal?.throwIfAborted();
      check(
        await addGrant(
          [url],
          { agent: { type: "group", id }, role, inherited: false, source: "" },
          { ...this.options(url, signal), ownRule: true },
        ),
      );
    }
    signal?.throwIfAborted();
    if (!notify) return [];
    return this.notifyOnce(id, target, shareNotification(target, role).summary as string);
  }
  /**
   * Contents follow their collection: every shareable group with access to `source` (a shared
   * album, say) gets Viewer access to `resources` (an added photo's document and binaries).
   * Returns the groups granted. It sends no notification; sharing the collection already did.
   * `within` is the application space (e.g. the Photos library) that must contain the source
   * and every resource, so a collection never extends access outside its own space. The access
   * given is recorded for `retract`; access a group already had is the owner's and is not.
   * `onlyGroups` limits grants to groups approved at the time of the addition. Groups that have
   * since lost access to the collection are always excluded.
   * At `FOLLOWED_LIMIT` the records of deleted groups and collections are dropped first. If that
   * is not enough nothing is given (`FOLLOWED_FULL`): access never goes without its record.
   */
  async extend(
    source: string,
    resources: readonly string[],
    options: { within: string; onlyGroups?: readonly string[] },
  ): Promise<string[]> {
    const space = this.target(options.within);
    if (!space.endsWith("/") || new URL(space).href !== space)
      throw new Error("Choose the application folder the collection belongs to");
    const inside = (url: string) => {
      if (new URL(url).href !== url || !url.startsWith(space) || url === space)
        throw new Error(GROUP_TARGET);
      return this.target(url);
    };
    inside(source);
    const targets = [...new Set(resources)].map(inside);
    // Take a copy before the first await. An explicitly empty selection grants nothing.
    const approved = options.onlyGroups && new Set(options.onlyGroups);
    const held = new Set(
      (await this.holders(source)).filter((id) => !approved || approved.has(id)),
    );
    if (!held.size || !targets.length) return [];
    const granted = (await this.listing()).groups
      .map((group) => group.id)
      .filter((group) => held.has(group));
    const already = new Map<string, string[]>();
    for (const url of targets) already.set(url, await this.holders(url));
    await this.serial(async () => {
      let recorded = Object.entries((await this.settings()).data.extended);
      const follows = (id: string, url: string) =>
        recorded.some(([key, urls]) => receipt(key)[0] === id && urls.includes(url));
      const added = granted.flatMap((id) => {
        const key = JSON.stringify([id, source]);
        const before = recorded.find(([other]) => other === key)?.[1] ?? [];
        return targets
          .filter(
            (url) => !before.includes(url) && (!already.get(url)?.includes(id) || follows(id, url)),
          )
          .map((url) => ({ key, url }));
      });
      const full = () =>
        recorded.reduce((sum, [, urls]) => sum + urls.length, added.length) > FOLLOWED_LIMIT;
      const gone = added.length && full() ? await this.goneKeys(recorded) : new Set<string>();
      recorded = recorded.filter(([key]) => !gone.has(key));
      if (added.length && full()) throw new Error(FOLLOWED_FULL);
      // Recorded before it is given, so a grant is never left without its record.
      if (added.length)
        await this.updateSettings((data) => {
          unfollow(data, (key) => gone.has(key));
          for (const { key, url } of added)
            data.extended[key] = [...(data.extended[key] ?? []), url];
        });
    });
    for (const id of granted)
      for (const url of targets)
        check(
          await addGrant(
            [url],
            { agent: { type: "group", id }, role: "viewer", inherited: false, source: "" },
            this.options(url),
          ),
        );
    return granted;
  }
  /** The records whose group or collection no longer exists. Unreadable is not gone. */
  private async goneKeys(recorded: readonly [string, string[]][]): Promise<Set<string>> {
    const groups = new Set((await this.list()).map((group) => group.id));
    const there = new Map<string, Promise<boolean>>();
    const gone = new Set<string>();
    for (const [key] of recorded) {
      const [group, collection] = receipt(key);
      if (typeof group !== "string" || typeof collection !== "string" || !groups.has(group)) {
        gone.add(key);
        continue;
      }
      const exists = there.get(collection) ?? this.exists(collection).catch(() => true);
      there.set(collection, exists);
      if (!(await exists)) gone.add(key);
    }
    return gone;
  }
  /**
   * Drop the records of access that an application has itself confirmed to be gone. It changes no
   * access; `retract` is for access that is still there.
   */
  forget(match: (group: string, url: string) => boolean): Promise<void> {
    return this.serial(async () => {
      const matches = (key: string, url: string) => {
        const group = receipt(key)[0];
        return typeof group === "string" && match(group, url);
      };
      const { extended } = (await this.settings()).data;
      if (Object.entries(extended).some(([key, urls]) => urls.some((url) => matches(key, url))))
        await this.updateSettings((data) => unfollow(data, matches));
    });
  }
  /** The groups with access to `url`, inherited access included. */
  async holders(url: string): Promise<string[]> {
    return (await readGrants(url, this.options(url))).grants.flatMap((grant) =>
      grant.agent.type === "group" ? [grant.agent.id] : [],
    );
  }
  /**
   * Take back access `extend` gave because of `source`: for resources that left the collection
   * (`resource` picks them; all by default), a deleted collection, or a `group` that no longer has
   * access to it. A resource in another collection the group can open keeps its access; `holds`
   * says whether that collection still contains it. Access the owner gave or changed is left.
   */
  retract(
    source: string,
    {
      group,
      resource = () => true,
      holds = () => true,
    }: {
      group?: string;
      resource?: (url: string) => boolean;
      holds?: (collection: string, url: string) => boolean;
    } = {},
  ): Promise<Retraction> {
    return this.serial(async () => {
      const result: Retraction = { removed: [], kept: [], failed: [] };
      const recorded = Object.entries((await this.settings()).data.extended).map(([key, urls]) => ({
        key,
        group: receipt(key)[0],
        collection: receipt(key)[1],
        urls,
      }));
      const readers = new Map<string, Promise<string[]>>();
      const settled = new Set<string>();
      const due = recorded.flatMap(({ key, group: id, collection, urls }) =>
        typeof id === "string" && collection === source && (group === undefined || id === group)
          ? urls.filter(resource).map((url) => ({ key, id, url }))
          : [],
      );
      // Two groups on one resource share an access document, so a resource is one job.
      const byUrl = new Map<string, typeof due>();
      for (const entry of due) byUrl.set(entry.url, [...(byUrl.get(entry.url) ?? []), entry]);
      const jobs = [...byUrl.values()];
      const work = async () => {
        for (let job = jobs.shift(); job; job = jobs.shift())
          for (const { key, id, url } of job) await settle(key, id, url);
      };
      const settle = async (key: string, id: string, url: string) => {
        try {
          let elsewhere = false;
          for (const other of recorded) {
            const { collection } = other;
            if (typeof collection !== "string" || collection === source || other.group !== id)
              continue;
            if (!other.urls.includes(url) || !holds(collection, url)) continue;
            const read =
              readers.get(collection) ??
              this.exists(collection).then((there) => (there ? this.holders(collection) : []));
            readers.set(collection, read);
            elsewhere ||= (await read).includes(id);
          }
          if (elsewhere) result.kept.push({ group: id, url });
          else if (await this.takeBack(id, url)) result.removed.push({ group: id, url });
          settled.add(JSON.stringify([key, url]));
        } catch {
          result.failed.push({ group: id, url });
        }
      };
      await Promise.all(Array.from({ length: RETRACT_CONCURRENCY }, work));
      if (settled.size)
        await this.updateSettings((data) =>
          unfollow(data, (key, url) => settled.has(JSON.stringify([key, url]))),
        );
      return result;
    });
  }
  /** Remove the Viewer access `extend` gave; false when it is gone or the owner changed it. */
  private async takeBack(id: string, url: string): Promise<boolean> {
    this.target(url);
    if (!(await this.exists(url))) return false;
    const own = (await readGrants(url, this.options(url))).grants.find(
      (grant) => grant.agent.type === "group" && grant.agent.id === id && !grant.inherited,
    );
    if (own?.role !== "viewer") return false;
    check(await removeGrant([url], { type: "group", id }, this.options(url)));
    return true;
  }
  async setupFamily(id: string, spaces: readonly FamilySpace[]) {
    if (spaces.some((space) => space.role !== "viewer" && space.role !== "editor"))
      throw new Error("Groups can be given Viewer or Editor access only");
    await this.setFamily(id);
    for (const space of spaces) {
      const key = JSON.stringify([id, space.key]);
      let urls = (await this.settings()).data.spaces[key];
      if (!urls) {
        urls = await space.create();
        // Defence in depth: a factory never hands the group the pod, settings or groups.
        const created = urls.map((url) => this.target(url));
        await this.serial(() =>
          this.updateSettings((data) => {
            data.spaces[key] = created;
          }),
        );
      }
      // Stored URLs are re-checked: settings are owner-only, but never the only safeguard.
      for (const url of urls) this.target(url);
      for (const url of urls)
        check(
          await addGrant(
            [url],
            { agent: { type: "group", id }, role: space.role, inherited: false, source: "" },
            this.options(url),
          ),
        );
    }
    return this.notifyOnce(id, id, "Invitation to your Family group");
  }
}

export { ownerOnlyAccess } from "./owner-access.js";
export { peopleWac, preserveGroupWac, wacGroupIds } from "./wac.js";
export { buildGroup, serializeGroup };
