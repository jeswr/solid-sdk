// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { extractMediaType } from "@jeswr/fetch-rdf";
import { isOwnerLock, readAccess, readPublicGroups, writeAccess } from "./access.js";
import { finalFileType, movedContent, SourceChanged, strongTag, versionOf } from "./content.js";
import { RUN_RECORD, reasons, refusedFile } from "./places.js";
import {
  checkRoomAfterMove,
  executions,
  getsSharing,
  proveExecutionPhases,
  runInSlices,
} from "./planner.js";
import {
  assertNotWider,
  effectiveMembers,
  effectivePolicy,
  ownerPolicy,
  policiesEqual,
  scopePolicy,
  unionPolicies,
} from "./policy.js";
import {
  aclLink,
  PodFullError,
  PodResponseError,
  parent,
  requireOk,
  requireRepresentation,
  requireStored,
} from "./rdf.js";
import {
  couldBeUnmarkedPlaceholder,
  hasRuleMarker,
  type MoveRow,
  ownership,
  pendingMoves,
  placeholderType,
  UnconfirmedCreation,
} from "./record.js";
import { contentHash, download, ResourceReadError, readResourceBytes } from "./resource-body.js";
import { pauseFor } from "./retry.js";
import {
  AccessInventory,
  assertSpecificAccess,
  targetAccessLinks,
  targetMembers,
} from "./target-access.js";
import type {
  AccessDocument,
  EffectivePolicy,
  ExecutablePlan,
  MigrationResult,
  PodSide,
  Progress,
} from "./types.js";

/**
 * Services such as Cloudflare, in front of a pod server, refuse a larger request themselves. A page
 * can't read that answer, so it looks like a lost connection.
 */
const LARGEST_REQUEST = 100_000_000;

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** A missing or unreadable copy cannot be opened or counted. A folder
 * failure can affect the whole branch and must stop the permission proof. */
function checkTargetHead(head: Response, url: string) {
  if (!url.endsWith("/") && refusedFile(head.status))
    throw new SourceChanged(reasons.unchecked, new PodResponseError(head.status).message);
  return requireOk(head, url);
}

// Only for metadata. Settle every in-flight read before propagating a failure,
// then consume successes in plan order. No file contents or writes enter this queue.
async function* readMetadata<T, V>(items: T[], read: (item: T) => Promise<V>) {
  const limit = 4;
  for (let start = 0; start < items.length; start += limit) {
    const batch = items.slice(start, start + limit);
    const results = await Promise.allSettled(batch.map(read));
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") throw result.reason;
      yield [start + index, batch[index] as T, result.value] as const;
    }
  }
}

export async function executeMigration(
  executable: ExecutablePlan,
  opts: {
    source: PodSide;
    target: PodSide;
    signal?: AbortSignal;
    onProgress?: (p: Progress) => void;
  },
): Promise<MigrationResult> {
  const execution = executions.get(executable);
  if (!execution) throw new TypeError("Execute requires a finalized engine plan");
  const { state, resources } = execution;
  for (const name of ["source", "target"] as const)
    if (
      opts[name].http !== state[name].http ||
      opts[name].publicHttp !== state[name].publicHttp ||
      opts[name].root !== state[name].root ||
      opts[name].ownerWebId !== state[name].ownerWebId ||
      opts[name].implementation !== state[name].implementation
    )
      throw new TypeError("Execution sessions differ from planning sessions");
  executions.delete(executable); // A plan is single-use, including cancelled/failed attempts.
  const folders: string[] = [];
  const result: MigrationResult = {
    copied: [],
    folders,
    skipped: [],
    failed: [],
    aclWritten: [],
    verified: false,
    cancelled: false,
    log: [],
  };
  let current = state.target.root;
  let active = resources.filter((entry) => !entry.skipped);
  const bySource = new Map(active.map((entry) => [entry.state.resource.sourceUrl, entry]));
  /** Items that need another review or still wait for sharing. */
  const waiting = new Set(
    resources
      .filter((entry) => entry.shareOnly || entry.deferred)
      .map((entry) => entry.state.resource.targetUrl),
  );
  function log(level: "info" | "warn" | "error", message: string): void {
    result.log.push({ at: new Date().toISOString(), level, message });
  }
  function progress(phase: Progress["phase"], done: number, total: number, url: string): void {
    opts.onProgress?.({ phase, done, total, current: url });
  }
  const stillPrivate = new Set(
    resources.filter((entry) => entry.staysPrivate).map((entry) => entry.state.resource.targetUrl),
  );
  for (const entry of resources.filter((entry) => entry.skipped)) {
    if (entry.state.match && !entry.leftOut) continue;
    result.skipped.push({
      url: entry.state.resource.sourceUrl,
      reason: entry.leftOut
        ? reasons.leftOut
        : entry.deferred
          ? reasons.finish
          : entry.kept
            ? reasons.already
            : entry.state.resource.links
              ? reasons.links
              : reasons.notChosen,
    });
  }
  for (const url of state.unmovable) result.skipped.push({ url, reason: reasons.name });
  for (const [url, reason] of state.unavailable) result.skipped.push({ url, reason });
  const context = {
    sourceOwner: state.source.ownerWebId,
    targetOwner: state.target.ownerWebId,
    groups: state.groups,
  };
  const aclUrls = new Map<string, string>();
  let targetInventory = new AccessInventory();
  const discovered = new Map<string, string>();
  const aclEtags = new Map<string, string>();
  const copies = new Map<string, { hash: string; contentType: string }>();
  const places = new Map(
    resources.map(({ state: { resource } }) => [resource.sourceUrl, resource.targetUrl]),
  );
  const readCopy = (entry: (typeof active)[number]) => {
    const { sourceUrl, targetUrl } = entry.state.resource;
    return movedContent(sourceUrl, targetUrl, {
      version: entry.state.sourceVersion,
      reviewed: entry.state.reviewed,
      source: state.source,
      target: state.target,
      rewriteIris: state.rewriteIris,
      rewriteWebId: state.rewriteWebId,
      places,
      signal: opts.signal,
      onGraphProofOnly: (reason) =>
        log(
          "warn",
          `${reason}. Copied the received bytes; their RDF graph matches the complete source graph, but duplicate triples, comments or formatting may differ.`,
        ),
    });
  };
  function readProblem(error: unknown) {
    opts.signal?.throwIfAborted();
    if (pauseFor(error)) throw error;
    if (error instanceof SourceChanged) return error.reason;
    return (error instanceof PodResponseError && refusedFile(error.status)) || reasons.invalid;
  }
  // Only a strong validator is evidence of byte equality. With weaker evidence
  // read this one file again, applying the same chosen link changes.
  async function checkSource(
    entry: (typeof active)[number],
    expected: { hash: string; contentType: string },
  ) {
    try {
      const { sourceVersion, resource } = entry.state;
      const head = requireOk(
        await state.source.http.head(resource.sourceUrl, { signal: opts.signal }),
      );
      if (sourceVersion && versionOf(head) !== sourceVersion) throw new SourceChanged();
      // A tag can identify the same bytes after a metadata-only edit.
      // Some servers omit the type on HEAD or return a different type.
      // In either case check the representation that supplies the file.
      const type = head.headers.get("content-type");
      if (
        strongTag(sourceVersion) &&
        type &&
        extractMediaType(type) === extractMediaType(expected.contentType)
      )
        return head;
      const copy = await readCopy(entry);
      if (
        extractMediaType(copy.contentType) !== extractMediaType(expected.contentType) ||
        (await contentHash(copy.bytes)) !== expected.hash
      )
        throw new SourceChanged();
      return head;
    } catch (error) {
      throw new SourceChanged(readProblem(error));
    }
  }
  const receipts = new Map<string, MoveRow>();
  async function record(
    entry: (typeof active)[number],
    stage: MoveRow["stage"],
    extra?: Partial<MoveRow>,
  ) {
    const { sourceUrl, targetUrl } = entry.state.resource;
    const previous = receipts.get(sourceUrl) ?? state.journal?.previous.get(sourceUrl);
    const row: MoveRow =
      stage === "removed"
        ? { sourceUrl, targetUrl, stage, pending: false }
        : {
            ...(stage !== "creating" && previous?.targetUrl === targetUrl ? previous : {}),
            // Sharing-only runs may have just compared two newer versions. Keep
            // their digest, type and validators together even in the intent row.
            ...(entry.state.match ? { ...entry.state.match, etag: entry.state.targetEtag } : {}),
            sourceUrl,
            targetUrl,
            stage,
            pending: getsSharing(entry) && stage !== "shared" && stage !== "verified",
            sourceVersion: entry.state.sourceVersion,
            acl: aclUrls.get(targetUrl),
            aclEtag: aclEtags.get(targetUrl),
            ...extra,
          };
    await state.journal?.put(row);
    receipts.set(sourceUrl, row);
  }
  async function verifyContent(entry: (typeof active)[number], opening = false) {
    const { sourceUrl, targetUrl: url, kind } = entry.state.resource;
    if (kind === "container") return;
    const copy = copies.get(url) as { hash: string; contentType: string };
    try {
      const tag = await download(async () => {
        const response = requireRepresentation(
          await state.target.http.get(url, { accept: copy.contentType, signal: opts.signal }),
        );
        if (!finalFileType(response.headers.get("content-type"), copy.contentType))
          throw new TypeError("Content type verification failed");
        await readResourceBytes(response, url, { expectedHash: copy.hash });
        // Some servers expose the version only on HEAD.
        return (
          response.headers.get("etag") ??
          requireOk(await state.target.http.head(url, { signal: opts.signal })).headers.get("etag")
        );
      }, opts.signal);
      // A matching hash cannot establish ownership of a later version.
      const expected = entry.state.match ? entry.state.targetEtag : receipts.get(sourceUrl)?.etag;
      if ((opening && !strongTag(expected)) || (expected && tag !== expected))
        throw new SourceChanged(reasons.targetChanged, "Target changed after write");
      return { ...copy, tag };
    } catch (error) {
      opts.signal?.throwIfAborted();
      if (pauseFor(error) || error instanceof SourceChanged) throw error;
      throw new SourceChanged(reasons.unchecked, messageOf(error));
    }
  }
  const written = new Map<string, EffectivePolicy>();
  const oldLinks: string[] = [];
  const omitted = new Set<string>();
  const outdated = new Set<string>();
  const problems: MigrationResult["failed"] = [];
  function omit(entry: (typeof active)[number], reason: string, error: unknown) {
    const { sourceUrl, targetUrl } = entry.state.resource;
    const message = messageOf(error);
    entry.skipped = true;
    waiting.delete(targetUrl);
    if (copies.delete(targetUrl)) {
      outdated.add(targetUrl);
      if (reason === reasons.targetChanged || reason === reasons.unchecked)
        stillPrivate.delete(targetUrl);
      else stillPrivate.add(targetUrl);
    }
    omitted.add(sourceUrl);
    problems.push({ url: targetUrl, error: message });
    result.skipped.push({ url: sourceUrl, reason });
    log("warn", `${sourceUrl} — ${message}`);
  }
  const checkCancel = () => opts.signal?.throwIfAborted();
  function checkRules(
    entry: (typeof active)[number],
    source: EffectivePolicy,
    planned: EffectivePolicy,
  ) {
    try {
      assertNotWider(source, planned, context);
    } catch (error) {
      if (entry.state.resource.kind === "container") throw error;
      // Isolate a file only if leaving the existing rules in place is safe.
      // A folder may already pass on wider grants to every descendant.
      assertNotWider(source, entry.state.targetEffective, context);
      throw new SourceChanged(reasons.ruleChanged, (error as Error).message);
    }
  }
  /** Created in the step that is running, so still empty. */
  let created: { entry: (typeof active)[number]; etag: string | undefined } | undefined;
  /** Whether the bytes of a file are on their way, and not the small things around it. */
  let filling = false;
  function reportEmpty(item: string, refused = false) {
    result.cleanup ??= [];
    result.cleanup.push(item);
    log("warn", refused ? `An empty item stays at ${item}` : `Check for an empty item at ${item}`);
  }
  /** Takes back the empty item that was being filled. */
  async function takeBack(): Promise<void> {
    const saved = created;
    created = undefined;
    if (!saved) return;
    const { sourceUrl, targetUrl: item } = saved.entry.state.resource;
    if (!strongTag(saved.etag)) return reportEmpty(item);
    const createdTag = saved.etag;
    const receipt = receipts.get(sourceUrl);
    const ownedAndEmpty = async (head: Response) => {
      if (
        head.headers.get("etag") !== createdTag ||
        aclLink(head, item, state.target.root) !== aclUrls.get(item)
      )
        return false;
      const document = await readAccess(
        state.target,
        item,
        state.targetSystem,
        undefined,
        aclUrls.get(item),
        true,
      );
      const proof = ownership(receipt, head, aclUrls.get(item), document);
      if (!proof.owned && !(proof.marked && !document && !receipt?.aclEtag)) return false;
      return item.endsWith("/")
        ? (await targetMembers(state.target, item)).length === 0
        : head.headers.get("content-length") === "0";
    };
    try {
      const head = await state.target.http.head(item);
      if (head.status !== 404) {
        if (!(await ownedAndEmpty(requireOk(head)))) return reportEmpty(item);
        const response = await state.target.http.delete(item, {
          ifMatch: createdTag,
          recheck: ownedAndEmpty,
        });
        if (response.status !== 404) requireOk(response);
      }
    } catch (error) {
      reportEmpty(item, error instanceof PodResponseError && error.status === 403);
      if (pauseFor(error)) throw error;
      return;
    }
    await record(saved.entry, "removed");
  }
  /** Nothing more fits: say so once. */
  async function podFull(error: unknown, sharing = false): Promise<void> {
    if (!(error instanceof PodFullError)) throw error;
    if (!result.stopped)
      result.failed.push({
        url: current,
        error: error.message,
        ...(sharing ? { sharing: true as const } : {}),
      });
    result.stopped = "quota";
    result.paused = "quota";
    log("warn", `${error.message}; stopped at ${current}`);
    await takeBack();
  }
  async function currentDocuments(
    side: PodSide,
    urls: string[],
    system: typeof state.sourceSystem,
    phase?: "preflight" | "check-target",
    checkFile?: () => Promise<Response>,
  ): Promise<Map<string, AccessDocument | undefined>> {
    const docs = new Map<string, AccessDocument | undefined>();
    if (system === "unknown") return docs;
    const forPath = async (resource: string) => {
      // Claim the whole path before awaiting. Read from the root down so
      // the item's own rule is the last one checked before a grant.
      const path: string[] = [];
      let next: string | undefined = resource;
      while (next !== undefined && !docs.has(next)) {
        docs.set(next, undefined);
        path.push(next);
        next = parent(next, side.root);
      }
      for (const url of path.reverse()) {
        // When opening a file, use the same fresh HEAD for its version
        // and rule address. A weak version may need a full read before
        // we check the rule itself.
        const advertised =
          checkFile && url === resource ? aclLink(await checkFile(), url, side.root) : undefined;
        docs.set(
          url,
          await readAccess(
            side,
            url,
            system,
            opts.signal,
            advertised,
            side === state.target,
            phase === "check-target" ? discovered : undefined,
          ).catch((error: Error) => {
            if (side === state.source && error.cause instanceof PodResponseError) {
              const reason = refusedFile(error.cause.status);
              const entry = bySource.get(url);
              if (reason && entry?.state.resource.kind === "resource") {
                if (phase !== "preflight") throw new SourceChanged(reason);
                omit(entry, reason, error);
                return undefined;
              }
            }
            // Access transports and body reads now always normalize failures
            // to Error objects, including non-Error transport rejections.
            throw new ResourceReadError(url, error.message, error);
          }),
        );
      }
    };
    for await (const [index, resource] of readMetadata(urls, forPath))
      if (phase) progress(phase, index + 1, urls.length, resource);
    return docs;
  }
  function accessAt(url: string) {
    const acl = aclUrls.get(url);
    if (!acl) throw new TypeError("Target has no discoverable ACL link");
    return acl;
  }
  // Once the address is pinned, either check failing invalidates both results.
  // Only reads run together. Each write still waits for the complete evidence.
  async function readWrittenAccess(url: string, signal?: AbortSignal) {
    const acl = accessAt(url);
    const [head, document] = await Promise.all([
      state.target.http.head(url, { signal }),
      readAccess(state.target, url, state.targetSystem, signal, acl, true),
    ]);
    if (aclLink(checkTargetHead(head, url), url, state.target.root) !== acl)
      throw new TypeError("Target access document changed after write");
    return document;
  }
  // Rediscover after creation and before changing access. A server
  // may change its advertisement once the new resource exists.
  async function rediscover(url: string, locking?: { etag?: string }) {
    const acl = accessAt(url);
    await assertSpecificAccess(url, acl, targetInventory);
    const head = await state.target.http.head(url);
    const advertised = aclLink(head, url, state.target.root);
    // Even a refusal can reveal a shared rules document. Resolve that
    // risk before treating a refusal as specific to this one file.
    if (advertised) await assertSpecificAccess(url, advertised, targetInventory);
    checkTargetHead(head, url);
    if (advertised !== acl) throw new TypeError("Target access document changed before write");
    // A lock also changes access. A competing creation must keep its rules
    // even if the later conditional content upload would have failed.
    const version = head.headers.get("etag");
    if (locking?.etag && version !== locking.etag) {
      if (created?.entry.state.resource.targetUrl === url) {
        // Two different strong versions identify a replacement. Without
        // a version to compare, a missing mark is still ambiguous.
        if (strongTag(version)) created = undefined;
        else if (couldBeUnmarkedPlaceholder(head)) throw new UnconfirmedCreation();
      }
      throw new SourceChanged(reasons.targetChanged);
    }
    if (
      locking &&
      url.endsWith("/") &&
      (await targetMembers(state.target, url, opts.signal)).length
    )
      throw new TypeError("The folder is no longer empty. Make a new plan.");
    return head;
  }
  async function writeAcl(
    url: string,
    policy: EffectivePolicy,
    mergeDocument?: AccessDocument,
    locking?: { etag?: string; marker: string },
    recheck?: () => Promise<boolean>,
  ): Promise<boolean> {
    const acl = accessAt(url);
    const [, document] = await Promise.all([
      rediscover(url, locking),
      readAccess(state.target, url, state.targetSystem, undefined, acl, true),
    ]);
    await assertSpecificAccess(url, acl, targetInventory, document);
    const etag = aclEtags.get(url);
    if (written.has(url) && !document)
      throw new TypeError("Target access document disappeared after write");
    if (etag && document?.etag !== etag)
      throw new TypeError("Target access document changed after write");
    // An owner-only rule that appeared after review may be a new decision.
    if (document && !strongTag(document.etag))
      throw new TypeError("Safe access writes require an ETag");
    if (!etag && document) throw new TypeError("Target access document changed after write");
    const marker = locking?.marker ?? crypto.randomUUID();
    const response = await writeAccess(
      state.target,
      url,
      acl,
      policy,
      state.targetSystem,
      state.dialect,
      {
        ...(etag ? { ifMatch: etag } : { ifNoneMatch: "*" }),
        beforeWrite: recheck,
        beforeRetry: async () => {
          checkCancel();
          await rediscover(url, locking);
          if (recheck && !(await recheck())) throw new TypeError("Folder changed before sharing");
          checkCancel();
        },
      },
      mergeDocument,
      marker,
    );
    if (!response) return false;
    let nextEtag = response.headers.get("etag");
    if (!locking && !nextEtag) {
      // On CSS pin the version of this specific grant now. A later read
      // during verification might already be the owner's next save.
      const granted = await readAccess(
        state.target,
        url,
        state.targetSystem,
        opts.signal,
        acl,
        true,
      );
      if (!granted || !hasRuleMarker(granted, marker))
        throw new TypeError("Target access document changed after write");
      nextEtag = granted.etag;
    }
    if (nextEtag) aclEtags.set(url, nextEtag);
    else aclEtags.delete(url);
    result.aclWritten.push(acl);
    written.set(url, policy);
    log("info", `Wrote access controls for ${url}`);
    return true;
  }
  async function lock(entry: (typeof active)[number], etag?: string) {
    const url = entry.state.resource.targetUrl;
    const from = entry.state.resource.sourceUrl;
    const marker = receipts.get(from)?.marker ?? crypto.randomUUID();
    await record(entry, "locking", { etag, marker });
    await writeAcl(url, ownerPolicy(state.target.ownerWebId, url.endsWith("/")), undefined, {
      etag,
      marker,
    });
    // CSS does not return an ETag on PUT. Pin the version of the exact owner
    // lock before sending any bytes or creating a child in this folder.
    const actual = await readWrittenAccess(url);
    if (!actual) throw new TypeError("Target access document disappeared after write");
    if (
      actual.url !== aclUrls.get(url) ||
      (aclEtags.has(url) && actual.etag !== aclEtags.get(url)) ||
      !(await isOwnerLock(state.target, url, actual, state.targetSystem, state.dialect, marker))
    )
      throw new TypeError("Target access document changed after write");
    if (!strongTag(actual.etag)) throw new TypeError("Safe access writes require an ETag");
    aclEtags.set(url, actual.etag);
    if (entry.opens && url.endsWith("/")) waiting.add(url);
    await record(entry, "locked");
  }
  async function checkGroup(group: string, expected: string[]) {
    const url = group.split("#")[0] as string;
    const http = state.source.publicHttp as NonNullable<PodSide["publicHttp"]>;
    const snapshot = await readPublicGroups(http, url, [group], opts.signal);
    const actual = snapshot.members.get(group);
    if (!actual)
      throw new Error(
        `The group list could not be read publicly. Make a new plan. ${snapshot.problem}`,
      );
    if (JSON.stringify(actual.sort()) !== JSON.stringify([...expected].sort()))
      throw new TypeError("Group membership changed; create a new plan");
  }

  // An expansion uses a snapshot of membership. After a long copy the list
  // may have changed even though the source ACL is exactly the same.
  async function checkGroups(...policies: EffectivePolicy[]) {
    const checked = new Set<string>();
    for (const policy of policies)
      for (const grant of policy.grants)
        for (const subject of grant.who.flat()) {
          if (subject.kind !== "group" || checked.has(subject.group)) continue;
          const expected = state.groups.get(subject.group);
          if (expected) await checkGroup(subject.group, expected);
          checked.add(subject.group);
        }
  }
  try {
    checkCancel();
    // Comparison belongs to planning. Check its evidence again after the
    // person has reviewed the plan, including on a sharing-only resumption.
    const matches = resources.filter((entry) => entry.state.match && !entry.leftOut);
    for (const [index, entry] of matches.entries()) {
      const { sourceUrl, targetUrl } = entry.state.resource;
      const match = entry.state.match as NonNullable<typeof entry.state.match>;
      current = targetUrl;
      try {
        await checkSource(entry, match);
        const head = await state.target.http.head(targetUrl, { signal: opts.signal });
        if (!refusedFile(head.status)) requireOk(head);
        if (!head.ok || (head.headers.get("etag") ?? undefined) !== entry.state.targetEtag)
          throw new SourceChanged(reasons.targetChanged);
        copies.set(targetUrl, match);
        result.skipped.push({ url: sourceUrl, reason: reasons.already });
      } catch (error) {
        if (!(error instanceof SourceChanged)) throw error;
        stillPrivate.delete(targetUrl);
        omit(entry, error.reason, error);
      }
      progress("compare", index + 1, matches.length, sourceUrl);
    }
    active = active.filter((entry) => !entry.skipped);
    // Folders that stay as they are show the names of what is copied into them.
    const usedFolders = new Set<string>();
    for (const entry of active) {
      let folder = parent(entry.state.resource.targetUrl, state.target.root);
      while (folder !== undefined && !usedFolders.has(folder)) {
        usedFolders.add(folder);
        folder = parent(folder, state.target.root);
      }
    }
    const keptFolders = resources
      .filter(
        ({ skipped, state: { resource, exists } }) =>
          skipped && exists && usedFolders.has(resource.targetUrl),
      )
      .map((entry) => entry.state);
    // Re-read all relevant access documents before the first write; stale reviews fail closed.
    const sourceDocs = await currentDocuments(
      state.source,
      [...active.map((entry) => entry.state), ...keptFolders]
        .filter((entry) => !entry.unreadable)
        .map((entry) => entry.resource.sourceUrl),
      state.sourceSystem,
      "preflight",
    );
    const targetDocs = await currentDocuments(
      state.target,
      active.map((e) => e.state.resource.targetUrl),
      state.targetSystem,
      "check-target",
    );
    targetInventory = await targetAccessLinks(
      state.target,
      opts.signal,
      undefined,
      opts.onProgress,
    );
    checkRoomAfterMove(targetInventory.checked, active);
    for (const [index, entry] of active.entries()) {
      const resource = entry.state.resource.targetUrl;
      // The preflight HEAD also covers future paths, which cannot yet appear
      // in the inventory. Retain every advertisement, including those on a 404.
      const acl = discovered.get(resource);
      if (acl) targetInventory.set(resource, acl);
      progress("check-target", index + 1, active.length * 2, resource);
    }
    for (const [group, expected] of state.groups) {
      current = group.split("#")[0] as string;
      await checkGroup(group, expected);
    }
    const toCheck = active.filter((entry) => !entry.skipped);
    for await (const [index, entry, head] of readMetadata(toCheck, (entry) =>
      state.target.http.head(entry.state.resource.targetUrl, { signal: opts.signal }),
    )) {
      progress(
        "check-target",
        active.length + index,
        active.length * 2,
        entry.state.resource.targetUrl,
      );
      current = entry.state.resource.targetUrl;
      if (
        entry.state.exists
          ? !head.ok || (head.headers.get("etag") ?? undefined) !== entry.state.targetEtag
          : head.status !== 404
      ) {
        if (head.status === 401) requireOk(head);
        const error = new TypeError("Target changed after review");
        if (entry.state.resource.kind === "container") throw error;
        omit(entry, reasons.targetChanged, error);
        continue;
      }
      const targetEffective = effectivePolicy(
        state.targetSystem,
        current,
        state.target.root,
        targetDocs,
      );
      if (!policiesEqual(entry.state.targetEffective, targetEffective))
        throw new TypeError("Target permissions changed after review");
      const sourceEffective = effectivePolicy(
        state.sourceSystem,
        entry.state.resource.sourceUrl,
        state.source.root,
        sourceDocs,
        state.source.implementation,
      );
      // The proof below must hold against today's source, not the one that was reviewed.
      if (!entry.state.unreadable) entry.state.sourceEffective = sourceEffective;
      const actualPolicy = !getsSharing(entry)
        ? targetEffective
        : entry.decision === "merge"
          ? unionPolicies(targetEffective, scopePolicy(entry.policy, "resource"))
          : entry.policy;
      try {
        checkRules(entry, sourceEffective, scopePolicy(actualPolicy, "resource"));
      } catch (error) {
        if (!(error instanceof SourceChanged)) throw error;
        omit(entry, error.reason, error);
        continue;
      }
      const acl = aclLink(head, current, state.target.root);
      if (acl) {
        targetInventory.set(current, acl);
        await assertSpecificAccess(current, acl, targetInventory, targetDocs.get(current));
        aclUrls.set(current, acl);
      }
      const doc = targetDocs.get(current);
      if (entry.decision === "merge" && doc?.etag !== entry.state.targetDocument?.etag)
        throw new TypeError("Root access document changed after review");
      if (
        doc?.etag !== entry.state.targetDocument?.etag ||
        doc?.url !== entry.state.targetDocument?.url
      )
        throw new TypeError("Target access document changed after review");
      if (doc?.etag) aclEtags.set(current, doc.etag);
    }
    progress("check-target", active.length * 2, active.length * 2, current);
    for (const folder of keptFolders) {
      const { sourceUrl, targetUrl } = folder.resource;
      current = targetUrl;
      requireOk(await state.target.http.head(current, { signal: opts.signal }));
      const targetEffective = effectivePolicy(
        state.targetSystem,
        targetUrl,
        state.target.root,
        targetDocs,
      );
      if (!policiesEqual(folder.targetEffective, targetEffective))
        throw new TypeError("Target permissions changed after review");
      if (!folder.widerFolder)
        assertNotWider(
          effectivePolicy(
            state.sourceSystem,
            sourceUrl,
            state.source.root,
            sourceDocs,
            state.source.implementation,
          ),
          targetEffective,
          context,
        );
    }
    // Omitted files cannot participate in grants or justify opening a parent.
    // Prove the remaining transitions against the new snapshot before writing.
    active = active.filter((entry) => !entry.skipped);
    await runInSlices(proveExecutionPhases(state, resources, targetDocs), opts);
    const files = active.filter(
      (e) =>
        e.state.resource.kind === "resource" &&
        !e.shareOnly &&
        !omitted.has(e.state.resource.sourceUrl),
    );
    const readFile = async (index: number, entry: (typeof active)[number]) => {
      checkCancel();
      current = entry.state.resource.targetUrl;
      const { sourceUrl, targetUrl } = entry.state.resource;
      progress("read", index, files.length, sourceUrl);
      checkCancel();
      try {
        if (entry.decision === "overwrite" && !entry.state.reviewed)
          throw new SourceChanged(reasons.unreviewed);
        const moved = await readCopy(entry);
        entry.state.reviewed = moved.input;
        if (moved.oldLinks) oldLinks.push(targetUrl);
        return moved;
      } catch (error) {
        omit(entry, readProblem(error), error);
      }
    };
    // A folder containing only unreadable files must not leave a trail of empty
    // containers behind. Truly empty source folders still move.
    const hasChildren = new Set(
      [...bySource.values()].map((e) => parent(e.state.resource.targetUrl, state.target.root)),
    );
    const containers = active.filter((e) => e.state.resource.kind === "container");
    const pending = new Map(containers.map((e) => [e.state.resource.targetUrl, e]));
    const lockFolder = async (index: number, entry: (typeof active)[number]) => {
      checkCancel();
      current = entry.state.resource.targetUrl;
      if (!entry.state.exists) {
        const marker = crypto.randomUUID();
        await record(entry, "creating", { marker, contentType: "text/turtle" });
        const response = requireStored(
          await state.target.http.put(current, "", {
            contentType: placeholderType(current, marker),
            ifNoneMatch: "*",
          }),
        );
        const head = requireOk(await state.target.http.head(current));
        const issued = response.headers.get("etag");
        // CSS generates a container's listing and drops media parameters.
        // A live conditional 201 naming this folder lets us try to create
        // its first marked lock after checking emptiness. It never authorizes
        // deletion or a later grant, and cannot be inferred after a stop.
        if (
          !strongTag(issued) &&
          !ownership(receipts.get(entry.state.resource.sourceUrl), head, undefined, undefined)
            .marked &&
          !(response.status === 201 && response.headers.get("location") === current)
        )
          throw new UnconfirmedCreation();
        const tag = issued ?? head.headers.get("etag") ?? undefined;
        created = { entry, etag: tag };
        const acl =
          aclLink(response, current, state.target.root) ??
          aclLink(head, current, state.target.root);
        if (acl) {
          targetInventory.set(current, acl);
          aclUrls.set(current, acl);
        }
      }
      if (!entry.state.exists || entry.state.needsLock)
        await lock(entry, created?.etag ?? entry.state.targetEtag);
      created = undefined;
      progress("lock", index + 1, containers.length, current);
    };
    // Lock each branch top down, immediately before its first validated child.
    const ensureFolders = async (path: string) => {
      const branch = [];
      let folder: string | undefined = path;
      while (folder !== undefined) {
        const entry = pending.get(folder);
        if (entry) branch.push(entry);
        folder = parent(folder, state.target.root);
      }
      for (const entry of branch.reverse()) {
        await lockFolder(containers.length - pending.size, entry);
        pending.delete(entry.state.resource.targetUrl);
      }
    };
    const copyFile = async (
      index: number,
      entry: (typeof active)[number],
      { bytes, contentType }: Awaited<ReturnType<typeof movedContent>>,
    ) => {
      checkCancel();
      current = entry.state.resource.targetUrl;
      const hash = await contentHash(bytes);
      checkCancel();
      let etag = entry.state.targetEtag;
      if (!entry.state.exists) {
        const marker = crypto.randomUUID();
        await record(entry, "creating", { hash, contentType, marker });
        // Empty bytes alone cannot distinguish our interrupted create from
        // someone else's new file. Use a fresh, non-secret media parameter
        // only for the empty request. The actual upload uses the original type.
        const placeholder = requireStored(
          await state.target.http.put(current, new Uint8Array(), {
            contentType: placeholderType(current, marker),
            ifNoneMatch: "*",
          }),
        );
        etag = placeholder.headers.get("etag") ?? undefined;
        // CSS answers with 201 and no ETag. Zero bytes alone could already
        // belong to another writer. Recover a tag only from our unique marker.
        let acl = aclLink(placeholder, current, state.target.root);
        let marked = false;
        if (!strongTag(etag) || !acl) {
          const head = await state.target.http.head(current);
          marked =
            head.ok &&
            ownership(receipts.get(entry.state.resource.sourceUrl), head, undefined, undefined)
              .marked;
          if (!strongTag(etag) && head.ok && couldBeUnmarkedPlaceholder(head))
            throw new UnconfirmedCreation();
          if (!strongTag(etag) && marked) etag = head.headers.get("etag") ?? undefined;
          acl ??= aclLink(head, current, state.target.root);
        }
        if (acl) {
          targetInventory.set(current, acl);
          aclUrls.set(current, acl);
        }
        if (etag || marked) created = { entry, etag };
      }
      if (!strongTag(etag)) {
        await takeBack();
        omit(entry, reasons.targetChanged, new TypeError("Safe content writes require an ETag"));
        return;
      }
      if (!entry.state.exists || entry.state.needsLock) await lock(entry, etag);
      checkCancel();
      await record(entry, "copying", { hash, contentType, etag });
      const checkFill = async () => {
        const from = entry.state.resource.sourceUrl;
        await checkSource(entry, { hash, contentType });
        // Receipt writes and rate limits can separate the lock from the content PUT.
        // A WAC lock replaces inheritance. ACP still requires every ancestor.
        const locked = !entry.state.exists || entry.state.needsLock;
        const own = ownerPolicy(state.target.ownerWebId);
        const docs =
          locked && state.targetSystem === "wac"
            ? new Map([[current, await readWrittenAccess(current, opts.signal)]])
            : await currentDocuments(state.target, [current], state.targetSystem);
        const now = effectivePolicy(state.targetSystem, current, state.target.root, docs);
        if (
          (!locked && !policiesEqual(entry.state.targetEffective, now)) ||
          docs.get(current)?.etag !== aclEtags.get(current) ||
          (docs.get(current) && docs.get(current)?.url !== aclUrls.get(current))
        )
          throw new TypeError("Target permissions changed after review");
        if (entry.privateOnly || (locked && state.targetSystem === "wac")) {
          assertNotWider(own, now);
        } else if (!locked || !policiesEqual(own, now)) {
          const source = await currentDocuments(state.source, [from], state.sourceSystem);
          const allowed = effectivePolicy(
            state.sourceSystem,
            from,
            state.source.root,
            source,
            state.source.implementation,
          );
          await checkGroups(allowed);
          assertNotWider(allowed, now, context);
        }
        checkCancel();
      };
      await checkFill();
      filling = true;
      const filled = requireStored(
        await state.target.http.put(current, bytes, {
          contentType,
          ifMatch: etag,
          signal: opts.signal,
          beforeRetry: checkFill,
        }),
      );
      filling = false;
      created = undefined;
      copies.set(current, { hash, contentType });
      result.copied.push(current);
      if (entry.opens && getsSharing(entry)) waiting.add(current);
      // CSS omits PUT validators. Capture the new content version before
      // treating a stopped upload as a candidate for automatic sharing.
      const version =
        filled.headers.get("etag") ??
        (await state.target.http.head(current, { signal: opts.signal })).headers.get("etag");
      await record(entry, "copied", { etag: version ?? undefined });
      log("info", `Copied ${current}`);
      progress("copy", index + 1, files.length, current);
    };
    /**
     * The size of the first file that was refused. One that is no smaller can't fit either, and one
     * over the largest request says nothing about the room that is left.
     */
    let refused = Number.POSITIVE_INFINITY;
    try {
      for (const entry of containers)
        if (!hasChildren.has(entry.state.resource.targetUrl))
          await ensureFolders(entry.state.resource.targetUrl);
      for (const [index, entry] of files.entries()) {
        const { sourceUrl, targetUrl } = entry.state.resource;
        const file = await readFile(index, entry);
        if (!file) continue;
        const size = file.bytes.length;
        if (size < refused) await ensureFolders(targetUrl);
        if (size < refused)
          try {
            await copyFile(index, entry, file);
            continue;
          } catch (error) {
            if (error instanceof SourceChanged) {
              filling = false;
              await takeBack();
              omit(entry, error.reason, error);
              continue;
            }
            if (
              error instanceof PodResponseError &&
              [400, 403, 404, 409, 410, 412, 415, 422, 500].includes(error.status)
            ) {
              // The server can also reject the lock, before any fill.
              await takeBack();
              filling = false;
              omit(entry, error.status === 412 ? reasons.targetChanged : reasons.rejected, error);
              continue;
            }
            // Others may still fit, unless a smaller one was refused as well.
            const first = refused === Number.POSITIVE_INFINITY;
            if (!(error instanceof PodFullError && error.status === 413 && filling && first))
              throw error;
            filling = false;
            refused = Math.min(size, LARGEST_REQUEST + 1);
            await takeBack();
          }
        log("warn", `${targetUrl} is too big for the new pod`);
        omitted.add(sourceUrl);
        result.skipped.push({ url: sourceUrl, reason: reasons.tooBig });
      }
    } catch (error) {
      await podFull(error);
    }
    // Only what arrived gets its sharing and is checked.
    const arrived = active.filter(({ shareOnly, state: { resource, exists } }) =>
      resource.kind === "container"
        ? exists || written.has(resource.targetUrl)
        : shareOnly || copies.has(resource.targetUrl),
    );
    const finalPolicy = (entry: (typeof active)[number]) =>
      entry.decision === "merge"
        ? unionPolicies(
            (entry.state.targetDocument as AccessDocument).policy,
            scopePolicy(entry.policy, "resource"),
          )
        : entry.policy;
    const finalDocs = new Map<string, Pick<AccessDocument, "policy"> | undefined>(targetDocs);
    const grants = arrived
      .filter(getsSharing)
      .filter((entry) => {
        const url = entry.state.resource.targetUrl;
        const policy = finalPolicy(entry);
        finalDocs.set(url, { policy });
        // A newly written WAC lock can already be the complete final ACL. Leave
        // it in place, including its version, and verify it again with the file.
        const lock = written.get(url);
        return state.targetSystem !== "wac" || !lock || !samePermissions(policy, lock);
      })
      .sort((a, b) => b.state.resource.targetUrl.length - a.state.resource.targetUrl.length);
    const accounted = new Map(
      resources
        .filter(
          (e) =>
            !e.leftOut &&
            !omitted.has(e.state.resource.sourceUrl) &&
            (written.has(e.state.resource.targetUrl) ||
              copies.has(e.state.resource.targetUrl) ||
              e.kept),
        )
        .map((e) => [e.state.resource.targetUrl, e]),
    );
    const keptItems = new Set(
      resources.flatMap((entry) => (entry.keptTarget ? [entry.keptTarget] : [])),
    );
    const foldersWithKeptItems = new Set<string>();
    // A new child (including one added during a pause) has never been proved.
    // WAC stops at the child's own ACL. ACP adds member controls even across
    // explicit rules, so prove the actual subtree again against the new default.
    const canShareFolder = async (folder: string, policy: EffectivePolicy) => {
      const pending = [folder];
      for (const parentUrl of pending) {
        for (const child of await targetMembers(state.target, parentUrl, opts.signal)) {
          const entry = accounted.get(child);
          if (!entry) {
            // A deliberate omission in this listing holds back the folder
            // for this plan. Carry it up through nested folders. An
            // unexpected child or a transient failure can still be retried.
            if (keptItems.has(child) || foldersWithKeptItems.has(child))
              foldersWithKeptItems.add(folder);
            return false;
          }
          if (state.targetSystem === "wac") {
            if (
              !(await readAccess(
                state.target,
                child,
                state.targetSystem,
                opts.signal,
                undefined,
                true,
              ))
            )
              return false;
            continue;
          }
          const target = await currentDocuments(state.target, [child], state.targetSystem);
          const from = entry.state.resource.sourceUrl;
          const after = new Map<string, Pick<AccessDocument, "policy"> | undefined>(target);
          after.set(folder, { policy });
          const actual = effectivePolicy(state.targetSystem, child, state.target.root, after);
          // Every selected child gets its own effective sharing first. A
          // parent default must not undo a later edit, even when the old pod
          // would allow that access. ACP adds defaults across explicit locks.
          const before = effectivePolicy(state.targetSystem, child, state.target.root, target);
          if (!policiesEqual(before, actual)) return false;
          assertNotWider(
            entry.privateOnly
              ? ownerPolicy(state.target.ownerWebId)
              : effectivePolicy(
                  state.sourceSystem,
                  from,
                  state.source.root,
                  await currentDocuments(state.source, [from], state.sourceSystem),
                  state.source.implementation,
                ),
            actual,
            context,
          );
          assertNotWider(actual, ownerPolicy(state.target.ownerWebId));
          if (child.endsWith("/")) pending.push(child);
        }
      }
      return true;
    };
    const share = async (index: number, entry: (typeof active)[number]) => {
      checkCancel();
      current = entry.state.resource.targetUrl;
      const policy = finalPolicy(entry);
      const sharesMembers = entry.opens && current.endsWith("/") && entry.decision !== "merge";
      const stillSafe = async () => {
        if (sharesMembers && !(await canShareFolder(current, policy))) {
          finalDocs.set(current, { policy: ownerPolicy(state.target.ownerWebId, true) });
          stillPrivate.add(current);
          log(
            "warn",
            foldersWithKeptItems.has(current)
              ? `Sharing this folder could reveal items you left out or kept: ${current}`
              : `Sharing left unchanged because this folder's contents changed: ${current}`,
          );
          return false;
        }
        const file = entry.opens ? await verifyContent(entry, true) : undefined;
        if (entry.opens) await checkGroups(entry.state.sourceEffective, entry.state.sourceMembers);
        // The folder listing and children can take hundreds of requests.
        // Read the current rules only after those checks, also on a retry.
        if (!entry.state.unreadable) {
          const documents = await currentDocuments(
            state.source,
            [entry.state.resource.sourceUrl],
            state.sourceSystem,
            undefined,
            file && (() => checkSource(entry, file)),
          );
          const currentSource = effectivePolicy(
            state.sourceSystem,
            entry.state.resource.sourceUrl,
            state.source.root,
            documents,
            state.source.implementation,
          );
          // Includes what the folders above pass on, not only what this document says.
          checkRules(
            entry,
            currentSource,
            effectivePolicy(state.targetSystem, current, state.target.root, finalDocs),
          );
          if (sharesMembers) {
            assertNotWider(
              effectiveMembers(
                state.sourceSystem,
                entry.state.resource.sourceUrl,
                state.source.root,
                documents,
              ),
              scopePolicy(policy, "members"),
              context,
            );
          }
        }
        // The conditional grant pins the lock, not the file. After the
        // source checks, pin the version we just downloaded one last time.
        if (file) {
          const head = await rediscover(current);
          const type = head.headers.get("content-type");
          if (
            head.headers.get("etag") !== file.tag ||
            (type && !finalFileType(type, file.contentType))
          )
            throw new SourceChanged(reasons.targetChanged, "Target changed before sharing");
        }
        checkCancel();
        return true;
      };
      await record(entry, "sharing");
      const shared = await writeAcl(
        current,
        policy,
        entry.decision === "merge" ? entry.state.targetDocument : undefined,
        undefined,
        stillSafe,
      );
      if (!shared) {
        accounted.delete(current);
        return;
      }
      waiting.delete(current);
      await record(entry, "shared");
      // Grants run inside out. A resumed folder can now be checked as
      // a known child when we inspect the listing of its parent.
      accounted.set(current, entry);
      progress("grant", index + 1, grants.length, current);
    };
    let waitingForRoom: string[] = [];
    for (const [index, entry] of grants.entries())
      try {
        await share(index, entry);
      } catch (error) {
        if (error instanceof SourceChanged && entry.state.resource.kind === "resource") {
          accounted.delete(current);
          omit(entry, error.reason, error);
          continue;
        }
        await podFull(error, true);
        waitingForRoom = grants
          .slice(index)
          .filter((entry) => entry.shared)
          .map(({ state: { resource } }) => resource.targetUrl);
        break;
      }
    const checked = [
      ...arrived,
      ...matches.filter((entry) => entry.skipped && copies.has(entry.state.resource.targetUrl)),
    ];
    for (const [index, entry] of checked.entries()) {
      checkCancel();
      current = entry.state.resource.targetUrl;
      if (outdated.has(current)) continue;
      try {
        const expected = written.get(current);
        if (expected) {
          const actual = await readWrittenAccess(current, opts.signal);
          if (!actual || !samePermissions(expected, actual.policy))
            throw new TypeError("Access verification failed");
          if (actual.etag && actual.etag !== aclEtags.get(current))
            throw new TypeError("Target access document changed after write");
        }
        const copy = await verifyContent(entry);
        if (copy) await checkSource(entry, copy);
      } catch (error) {
        if (!(error instanceof SourceChanged)) throw error;
        omit(entry, error.reason, error);
        continue;
      }
      if (entry.state.resource.kind === "container" && current !== state.target.root)
        folders.push(current);
      if (!entry.skipped && !waiting.has(current)) await record(entry, "verified");
      progress("verify", index + 1, checked.length, current);
    }
    // Keep the pending sharing receipt and its lock version for a later
    // plan. Continue cannot make progress with the same exclusions.
    for (const folder of foldersWithKeptItems) waiting.delete(folder);
    if (stillPrivate.size || waitingForRoom.length) {
      for (const entry of resources) {
        const { targetUrl, kind } = entry.state.resource;
        if (
          kind === "resource"
            ? !copies.has(targetUrl) && !outdated.has(targetUrl)
            : !entry.state.exists && !written.has(targetUrl)
        )
          stillPrivate.delete(targetUrl);
      }
      const candidates = new Set([...stillPrivate, ...waitingForRoom]);
      const docs = await currentDocuments(state.target, [...candidates], state.targetSystem);
      const owner = ownerPolicy(state.target.ownerWebId);
      const confirmed = new Set<string>();
      for (const url of candidates) {
        requireOk(await state.target.http.head(url, { signal: opts.signal }), url);
        const actual = effectivePolicy(state.targetSystem, url, state.target.root, docs);
        if (policiesEqual(owner, actual)) {
          confirmed.add(url);
          log("warn", `Still private in the new pod: ${url}`);
        }
      }
      const privateCopies = [...stillPrivate].filter((url) => confirmed.has(url));
      if (privateCopies.length) result.stillPrivate = privateCopies;
      const held = privateCopies.filter((url) => foldersWithKeptItems.has(url));
      if (held.length) result.foldersWithKeptItems = held;
      const waiting = waitingForRoom.filter((url) => confirmed.has(url));
      if (waiting.length) result.sharingLeft = waiting;
    }
    current = state.target.root;
    // A read/parse refusal is not evidence that the owner lost Control. Preserve
    // its cause, and reserve the lock-out diagnostic for a readable policy.
    const rootDocuments = await currentDocuments(state.target, [current], state.targetSystem);
    const rootPolicy = effectivePolicy(state.targetSystem, current, current, rootDocuments);
    try {
      assertNotWider(rootPolicy, ownerPolicy(state.target.ownerWebId));
    } catch {
      throw new TypeError("Target owner no longer controls the root");
    }
    // A resume can verify and finish sharing many earlier copies without
    // uploading a single new file. A damaged sibling is still just an omission.
    if (problems.length && !copies.size && !result.stopped) {
      result.failed.push(...problems);
    } else {
      const wrongLinks = result.skipped.some(({ reason }) => reason === reasons.links);
      result.verified = !result.stopped && !wrongLinks && !outdated.size && !result.cleanup;
      log(
        "info",
        result.cleanup
          ? "Check the empty items left in the new pod"
          : outdated.size
            ? "Some copies could no longer be checked against the old files"
            : wrongLinks
              ? reasons.links
              : !checked.length
                ? "No copies to check"
                : "What arrived is verified",
      );
    }
  } catch (error) {
    // There is no safe lock, fill or removal. Trying each remaining name
    // could leave one more unidentifiable item for every file in the plan.
    if (error instanceof UnconfirmedCreation) {
      reportEmpty(current);
      result.stopped = "unconfirmed";
    }
    if (opts.signal?.aborted) {
      result.cancelled = true;
      log("warn", "Migration cancelled; completed writes retain their safe permissions");
    } else {
      const pause = pauseFor(error);
      if (pause) result.paused = pause.reason;
      const message = messageOf(error);
      const affected = error instanceof ResourceReadError ? error.resourceUrl : current;
      const url =
        resources.find((entry) => entry.state.resource.sourceUrl === affected)?.state.resource
          .targetUrl ?? affected;
      result.failed.push({ url, error: message });
      log("error", message);
    }
  }
  if (outdated.size) {
    result.copied = result.copied.filter((url) => !outdated.has(url));
    result.skipped = result.skipped.filter(
      ({ url, reason }) => reason !== reasons.already || !omitted.has(url),
    );
  }
  if (!result.paused || result.stopped)
    for (const entry of active)
      if (
        entry.state.resource.kind === "resource" &&
        !entry.shareOnly &&
        !omitted.has(entry.state.resource.sourceUrl) &&
        !copies.has(entry.state.resource.targetUrl) &&
        !(result.stopped && result.failed[0]?.url === entry.state.resource.targetUrl)
      )
        result.skipped.push({
          url: entry.state.resource.sourceUrl,
          reason:
            result.stopped === "quota"
              ? reasons.full
              : result.cancelled
                ? reasons.cancelled
                : reasons.unfinished,
        });
  const mentions = oldLinks.filter((url) => copies.has(url));
  if (mentions.length) result.oldLinks = mentions;
  result.unshared = waiting.size ? [...waiting] : undefined;
  if (receipts.size)
    pendingMoves.set(state.target.http, { source: state.source.http, rows: receipts });
  // The app awaits durable, per-item writes. Keep one final compatibility
  // record for small direct callers that still use leftUnshared().
  if (!state.journal)
    try {
      globalThis.sessionStorage?.setItem(
        RUN_RECORD,
        JSON.stringify(resources.length <= 100 ? result : {}),
      );
    } catch {
      // Tab storage is optional for direct callers.
    }
  return result;
}

function samePermissions(expected: EffectivePolicy, actual: EffectivePolicy) {
  return (
    policiesEqual(scopePolicy(expected, "resource"), scopePolicy(actual, "resource")) &&
    policiesEqual(scopePolicy(expected, "members"), scopePolicy(actual, "members"))
  );
}
