// AUTHORED-BY Codex GPT-6
import { extractMediaType } from "@jeswr/fetch-rdf";
import { Group } from "@solid/object";
import { DataFactory } from "n3";
import { readAccess, writeAccess } from "./access.js";
import { executions, proveExecutionPhases } from "./planner.js";
import {
  assertNotWider,
  effectivePolicy,
  ownerPolicy,
  policiesEqual,
  scopePolicy,
  unionPolicies,
} from "./policy.js";
import {
  aclLink,
  PodFullError,
  parent,
  parse,
  requireOk,
  requireRepresentation,
  requireStored,
} from "./rdf.js";
import { ResourceReadError, readResourceBytes } from "./resource-body.js";
import { rewriteLinks } from "./rewrite.js";
import { assertSpecificAccess, targetAccessLinks } from "./target-access.js";
import type {
  AccessDocument,
  EffectivePolicy,
  ExecutablePlan,
  MigrationResult,
  PodSide,
  Progress,
} from "./types.js";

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
  const result: MigrationResult = {
    copied: [],
    skipped: [],
    failed: [],
    aclWritten: [],
    verified: false,
    cancelled: false,
    log: [],
  };
  let current = state.target.root;
  function persist(): void {
    try {
      globalThis.sessionStorage?.setItem("pod-migrator:last-run", JSON.stringify(result));
    } catch {
      /* Storage quota/privacy settings must not interrupt safe locking. */
    }
  }
  function log(level: "info" | "warn" | "error", message: string): void {
    result.log.push({ at: new Date().toISOString(), level, message });
    persist();
  }
  function progress(phase: Progress["phase"], done: number, total: number, url: string): void {
    opts.onProgress?.({ phase, done, total, current: url });
  }
  const active = resources.filter((entry) => !entry.skipped);
  for (const entry of resources.filter((entry) => entry.skipped))
    result.skipped.push({
      url: entry.state.resource.sourceUrl,
      reason:
        entry.decision === "per-resource"
          ? "Already at the destination; kept as it is"
          : entry.leftOut
            ? "You left it out"
            : "Skipped by review decision",
    });
  for (const url of state.unmovable)
    result.skipped.push({ url, reason: "The new pod can't hold this name" });
  const context = {
    sourceOwner: state.source.ownerWebId,
    targetOwner: state.target.ownerWebId,
    groups: state.groups,
  };
  const aclUrls = new Map<string, string>();
  let targetInventory = new Map<string, string>();
  const aclEtags = new Map<string, string>();
  const bytesCopied = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const written = new Map<string, EffectivePolicy>();
  const oldLinks: string[] = [];
  const checkCancel = () => opts.signal?.throwIfAborted();
  /** Created in the step that is running, so still empty. */
  let created: string | undefined;
  /** Nothing more fits: say so once, and take back the empty item that was being filled. */
  async function podFull(error: unknown): Promise<void> {
    if (!(error instanceof PodFullError)) throw error;
    if (!result.stopped) result.failed.push({ url: current, error: error.message });
    result.stopped = "quota";
    log("warn", `${error.message}; stopped at ${current}`);
    const item = created;
    created = undefined;
    if (item === undefined) return;
    try {
      // A server refuses to delete a folder with something in it.
      const empty =
        item.endsWith("/") ||
        (await state.target.http.head(item)).headers.get("content-length") === "0";
      if (empty) requireOk(await state.target.http.delete(item));
    } catch {
      log("warn", `An empty item stays at ${item}`);
    }
  }
  async function currentDocuments(
    side: PodSide,
    urls: string[],
    system: typeof state.sourceSystem,
  ): Promise<Map<string, AccessDocument | undefined>> {
    const docs = new Map<string, AccessDocument | undefined>();
    if (system === "unknown") return docs;
    for (const resource of urls) {
      let url: string | undefined = resource;
      while (url !== undefined) {
        if (!docs.has(url)) {
          docs.set(
            url,
            await readAccess(
              side,
              url,
              system,
              opts.signal,
              undefined,
              side === state.target,
            ).catch((error: Error) => {
              // Access transports and body reads now always normalize failures
              // to Error objects, including non-Error transport rejections.
              throw new ResourceReadError(url as string, error.message, error);
            }),
          );
        }
        url = parent(url, side.root);
      }
    }
    return docs;
  }
  async function writeAcl(
    url: string,
    policy: EffectivePolicy,
    mergeDocument?: AccessDocument,
  ): Promise<void> {
    const acl = aclUrls.get(url);
    if (!acl) throw new TypeError("Target has no discoverable ACL link");
    // Rediscover after every creation and immediately before each ACL PUT.
    // A server may change its advertisement once the new resource exists.
    await assertSpecificAccess(url, acl, targetInventory);
    const head = await state.target.http.head(url);
    const advertised = aclLink(head, url, state.target.root);
    if (advertised) await assertSpecificAccess(url, advertised, targetInventory);
    if (advertised !== acl) throw new TypeError("Target access document changed before write");
    requireOk(head);
    const document = await readAccess(state.target, url, state.targetSystem, undefined, acl, true);
    await assertSpecificAccess(url, acl, targetInventory, document);
    let etag = aclEtags.get(url);
    if (!etag && document) {
      // CSS PUT replies (201 and 205) have no ETag. Recover it from the
      // negotiated ACL read, after checking our previous write still holds.
      const previous = written.get(url);
      if (
        previous &&
        (["resource", "members"] as const).some(
          (scope) =>
            !policiesEqual(scopePolicy(previous, scope), scopePolicy(document.policy, scope)),
        )
      )
        throw new TypeError("Target access document changed after write");
      etag = document.etag ?? undefined;
      if (!etag) throw new TypeError("Safe access writes require an ETag");
    }
    if (written.has(url) && !document)
      throw new TypeError("Target access document disappeared after write");
    const response = await writeAccess(
      state.target,
      url,
      acl,
      policy,
      state.targetSystem,
      state.dialect,
      etag ? { ifMatch: etag } : { ifNoneMatch: "*" },
      mergeDocument,
    );
    const nextEtag = response.headers.get("etag");
    if (nextEtag) aclEtags.set(url, nextEtag);
    else aclEtags.delete(url);
    result.aclWritten.push(acl);
    written.set(url, policy);
    log("info", `Wrote access controls for ${url}`);
  }
  try {
    checkCancel();
    // Folders that stay as they are show the names of what is copied into them.
    const keptFolders = resources
      .filter(({ skipped, state: { resource, exists } }) => {
        const holds = (entry: (typeof active)[number]) =>
          entry.state.resource.targetUrl.startsWith(resource.targetUrl);
        return skipped && exists && resource.kind === "container" && active.some(holds);
      })
      .map((entry) => entry.state);
    // Re-read all relevant access documents before the first write; stale reviews fail closed.
    const sourceDocs = await currentDocuments(
      state.source,
      [...active.map((entry) => entry.state), ...keptFolders]
        .filter((entry) => !entry.unreadable)
        .map((entry) => entry.resource.sourceUrl),
      state.sourceSystem,
    );
    const targetDocs = await currentDocuments(
      state.target,
      active.map((e) => e.state.resource.targetUrl),
      state.targetSystem,
    );
    targetInventory = await targetAccessLinks(state.target, opts.signal);
    for (const entry of active) {
      const resource = entry.state.resource.targetUrl;
      const acl = aclLink(
        await state.target.http.head(resource, { signal: opts.signal }),
        resource,
        state.target.root,
      );
      if (acl) targetInventory.set(resource, acl);
    }
    for (const [group, expected] of state.groups) {
      const url = group.split("#")[0] as string;
      current = url;
      const dataset = await parse(
        requireOk(
          await (state.source.publicHttp as NonNullable<PodSide["publicHttp"]>).get(url, {
            accept: "text/turtle",
            signal: opts.signal,
          }),
        ),
        url,
        state.source.publicHttp,
        opts.signal,
        true,
      );
      const actual = [...new Group(group, dataset, DataFactory).hasMember];
      if (JSON.stringify(actual.sort()) !== JSON.stringify([...expected].sort()))
        throw new TypeError("Group membership changed; create a new plan");
    }
    for (const entry of active) {
      current = entry.state.resource.targetUrl;
      const head = await state.target.http.head(current, { signal: opts.signal });
      if (
        entry.state.exists
          ? !head.ok || head.headers.get("etag") !== entry.state.targetEtag
          : head.status !== 404
      )
        throw new TypeError("Target changed after review");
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
      const actualPolicy =
        entry.decision === "overwrite"
          ? targetEffective
          : entry.decision === "merge"
            ? unionPolicies(targetEffective, scopePolicy(entry.policy, "resource"))
            : entry.policy;
      assertNotWider(sourceEffective, scopePolicy(actualPolicy, "resource"), context);
      const acl = aclLink(head, current, state.target.root);
      if (acl) {
        await assertSpecificAccess(current, acl, targetInventory, targetDocs.get(current));
        aclUrls.set(current, acl);
      }
      const doc = targetDocs.get(current);
      if (entry.decision === "merge" && doc?.etag !== entry.state.targetDocument?.etag)
        throw new TypeError("Root access document changed after review");
      if (doc?.etag) aclEtags.set(current, doc.etag);
    }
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
    proveExecutionPhases(state, resources, targetDocs);
    const files = active.filter((e) => e.state.resource.kind === "resource");
    const { rewriteIris, rewriteWebId } = state;
    const rewrites = rewriteIris || rewriteWebId;
    const places = new Map(
      resources.map(({ state: { resource } }) => [resource.sourceUrl, resource.targetUrl]),
    );
    const validated = new Map<string, { bytes: Uint8Array; contentType: string }>();
    // Validate and retain every body before the attempt creates any destination state.
    for (const entry of files) {
      checkCancel();
      current = entry.state.resource.targetUrl;
      const source = requireRepresentation(
        await state.source.http.get(entry.state.resource.sourceUrl, { signal: opts.signal }),
      );
      let bytes = await readResourceBytes(source, entry.state.resource.sourceUrl, {
        http: state.source.http,
        signal: opts.signal,
        verbatim: !rewrites,
        onGraphProofOnly: (reason) =>
          log(
            "warn",
            `${reason}. Copied the received bytes; their RDF graph matches the complete source graph, but duplicate triples, comments or formatting may differ.`,
          ),
      });
      const contentType = source.headers.get("content-type") ?? "application/octet-stream";
      if (rewrites) {
        const { sourceUrl, targetUrl } = entry.state.resource;
        const rewritten = await rewriteLinks(bytes, contentType, sourceUrl, targetUrl, {
          sourceRoot: state.source.root,
          targetRoot: places.get(state.source.root) as string,
          links: rewriteIris,
          places,
          ...(rewriteWebId
            ? { webId: { from: state.source.ownerWebId, to: state.target.ownerWebId } }
            : {}),
        });
        bytes = rewritten.bytes;
        if (rewritten.oldLinks) oldLinks.push(targetUrl);
      }
      validated.set(current, { bytes, contentType });
    }
    const containers = active
      .filter((e) => e.state.resource.kind === "container")
      .sort((a, b) => a.state.resource.targetUrl.length - b.state.resource.targetUrl.length);
    const lockFolder = async (index: number, entry: (typeof active)[number]) => {
      checkCancel();
      current = entry.state.resource.targetUrl;
      if (!entry.state.exists) {
        const response = requireStored(
          await state.target.http.put(current, "", {
            contentType: "text/turtle",
            ifNoneMatch: "*",
          }),
        );
        created = current;
        const acl =
          aclLink(response, current, state.target.root) ??
          aclLink(await state.target.http.head(current), current, state.target.root);
        if (acl) {
          targetInventory.set(current, acl);
          aclUrls.set(current, acl);
        }
        await writeAcl(current, ownerPolicy(state.target.ownerWebId, true));
      }
      created = undefined;
      progress("lock", index + 1, containers.length, current);
    };
    const copyFile = async (index: number, entry: (typeof active)[number]) => {
      checkCancel();
      current = entry.state.resource.targetUrl;
      const { bytes, contentType } = validated.get(current) as {
        bytes: Uint8Array;
        contentType: string;
      };
      checkCancel();
      let etag = entry.state.targetEtag;
      if (!entry.state.exists) {
        const placeholder = requireStored(
          await state.target.http.put(current, new Uint8Array(), { contentType, ifNoneMatch: "*" }),
        );
        created = current;
        etag = placeholder.headers.get("etag") ?? undefined;
        // CSS answers a create with 201 and no ETag: read it from the empty placeholder.
        let acl = aclLink(placeholder, current, state.target.root);
        if (!etag || !acl) {
          const head = await state.target.http.head(current);
          if (!etag && head.ok && head.headers.get("content-length") === "0")
            etag = head.headers.get("etag") ?? undefined;
          acl ??= aclLink(head, current, state.target.root);
        }
        if (acl) {
          targetInventory.set(current, acl);
          aclUrls.set(current, acl);
        }
        await writeAcl(current, ownerPolicy(state.target.ownerWebId));
      }
      if (!etag) throw new TypeError("Safe content writes require an ETag");
      checkCancel();
      requireStored(await state.target.http.put(current, bytes, { contentType, ifMatch: etag }));
      created = undefined;
      bytesCopied.set(current, { bytes, contentType });
      result.copied.push(current);
      log("info", `Copied ${current}`);
      progress("copy", index + 1, files.length, current);
    };
    try {
      for (const [index, entry] of containers.entries()) await lockFolder(index, entry);
      for (const [index, entry] of files.entries()) await copyFile(index, entry);
    } catch (error) {
      await podFull(error);
    }
    // After a full pod, only what arrived gets its sharing and is checked.
    const arrived = result.stopped
      ? active.filter(({ state: { resource, exists } }) =>
          resource.kind === "container"
            ? exists || written.has(resource.targetUrl)
            : bytesCopied.has(resource.targetUrl),
        )
      : active;
    const grants = arrived
      .filter((e) => e.decision !== "overwrite")
      .sort((a, b) => b.state.resource.targetUrl.length - a.state.resource.targetUrl.length);
    const finalPolicy = (entry: (typeof active)[number]) =>
      entry.decision === "merge"
        ? unionPolicies(
            (entry.state.targetDocument as AccessDocument).policy,
            scopePolicy(entry.policy, "resource"),
          )
        : entry.policy;
    const finalDocs = new Map<string, Pick<AccessDocument, "policy"> | undefined>(targetDocs);
    for (const entry of grants)
      finalDocs.set(entry.state.resource.targetUrl, { policy: finalPolicy(entry) });
    const share = async (index: number, entry: (typeof active)[number]) => {
      checkCancel();
      current = entry.state.resource.targetUrl;
      const policy = finalPolicy(entry);
      if (!entry.state.unreadable) {
        const documents = await currentDocuments(
          state.source,
          [entry.state.resource.sourceUrl],
          state.sourceSystem,
        );
        const currentSource = effectivePolicy(
          state.sourceSystem,
          entry.state.resource.sourceUrl,
          state.source.root,
          documents,
          state.source.implementation,
        );
        // Includes what the folders above pass on, not only what this document says.
        assertNotWider(
          currentSource,
          effectivePolicy(state.targetSystem, current, state.target.root, finalDocs),
          context,
        );
      }
      await writeAcl(
        current,
        policy,
        entry.decision === "merge" ? entry.state.targetDocument : undefined,
      );
      progress("grant", index + 1, grants.length, current);
    };
    for (const [index, entry] of grants.entries())
      try {
        await share(index, entry);
      } catch (error) {
        await podFull(error);
        result.sharingLeft = grants
          .slice(index)
          .map(({ state: { resource } }) => resource.targetUrl);
        break;
      }
    for (const [index, entry] of arrived.entries()) {
      checkCancel();
      current = entry.state.resource.targetUrl;
      const expected = written.get(current);
      if (expected) {
        const actual = await readAccess(
          state.target,
          current,
          state.targetSystem,
          opts.signal,
          undefined,
          true,
        );
        if (
          !actual ||
          !policiesEqual(
            scopePolicy(expected, "resource"),
            scopePolicy(actual.policy, "resource"),
          ) ||
          !policiesEqual(scopePolicy(expected, "members"), scopePolicy(actual.policy, "members"))
        )
          throw new TypeError("Access verification failed");
      }
      const copied = bytesCopied.get(current);
      if (copied) {
        const response = requireRepresentation(
          await state.target.http.get(current, {
            accept: copied.contentType,
            signal: opts.signal,
          }),
        );
        if (
          extractMediaType(response.headers.get("content-type")) !==
          extractMediaType(copied.contentType)
        )
          throw new TypeError("Content type verification failed");
        await readResourceBytes(response, current, {
          expected: copied.bytes,
        });
      }
      progress("verify", index + 1, arrived.length, current);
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
    result.verified = !result.stopped;
    log("info", result.stopped ? "What arrived is verified" : "Migration verified");
  } catch (error) {
    if (opts.signal?.aborted) {
      result.cancelled = true;
      log("warn", "Migration cancelled; completed writes retain their safe permissions");
    } else {
      const message = error instanceof Error ? error.message : String(error);
      const affected = error instanceof ResourceReadError ? error.resourceUrl : current;
      const url =
        resources.find((entry) => entry.state.resource.sourceUrl === affected)?.state.resource
          .targetUrl ?? affected;
      result.failed.push({ url, error: message });
      log("error", message);
    }
  }
  for (const entry of active)
    if (
      entry.state.resource.kind === "resource" &&
      !result.copied.includes(entry.state.resource.targetUrl) &&
      !(result.stopped && result.failed[0]?.url === entry.state.resource.targetUrl)
    )
      result.skipped.push({
        url: entry.state.resource.sourceUrl,
        reason: result.stopped
          ? "The new pod is full"
          : result.cancelled
            ? "Cancelled before copy completed"
            : "Copy did not complete",
      });
  const mentions = oldLinks.filter((url) => result.copied.includes(url));
  if (mentions.length) result.oldLinks = mentions;
  persist();
  return result;
}
