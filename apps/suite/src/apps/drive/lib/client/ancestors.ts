// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
import { fetchRdf, parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { serialize } from "@jeswr/rdf-serialize";
import { Store } from "n3";
import { trashEntries, trashIndexFrom } from "../operations/trash-index";
import {
  type AccessBinding,
  type AccessWriteGuard,
  type accessControl,
  accessGains,
  bindAccess,
  DriveAccessChangedError,
  DriveAccessError,
  type InstallGuard,
  type OwnAccess,
  ownAccessGuards,
  privateAcl,
  readingAhead,
  requireAccess,
  samePolicy,
  type VerifyAccess,
} from "./access";
import { discardVersion, ownsEmptyContainer } from "./cleanup";
import {
  type CommitChecks,
  type CommitEffects,
  Compensation,
  checkIdentity,
  commitIrreversible,
  type ResourceAssertion,
  settleTogether,
} from "./commit";
import { rethrowPendingDeletion } from "./deletion";
import { type ProtectionRequirement, protectionLedger } from "./protection-ledger";
import { holdsBytes } from "./read-back";
import { isCheckedTag } from "./server-gaps";

// Shared by all clients in this tab, including the fresh client used by undo.
const provisioning = new Map<string, { pending: Promise<void>; reader: symbol | undefined }>();

function singleFlight(url: string, work: () => Promise<void>, reader?: symbol): Promise<void> {
  const current = provisioning.get(url);
  // A sibling in the same client can use an identical read-only check. A
  // different account, repair, or creation plan must verify its own conditions.
  if (current)
    return reader && reader === current.reader
      ? current.pending
      : current.pending.then(() => singleFlight(url, work, reader));
  // Publish before the first request, and retain failures through empty-resource cleanup.
  const pending = Promise.resolve()
    .then(async () => {
      const locks = globalThis.navigator?.locks;
      if (locks) await locks.request(`solid-drive:ancestor:${url}`, work);
      else await work();
    })
    .finally(() => provisioning.delete(url));
  provisioning.set(url, { pending, reader });
  return pending;
}

export interface ArchivedAcl {
  resource: string;
  acl: string;
  turtle: string;
}

/** Historical grants at the start of filling one new folder. They may
 * restrict today's inheritance, never authorize it. */
export type FolderHistory = Map<string, Promise<{ dataset: Store } | undefined>>;

/** Every container creation must make an explicit access decision. */
export type ContainerPolicy =
  | { readonly kind: "inherit-verified"; readonly original?: OwnAccess }
  | { readonly kind: "archived"; readonly acl: OwnAccess; readonly from: string }
  | { readonly kind: "owner-only"; readonly webId?: string | undefined };

export function requirePolicy(
  policy: { readonly kind: string } | undefined,
  kinds: readonly string[],
): void {
  if (!policy || !kinds.includes(policy.kind))
    throw new DriveAccessError(undefined, "Explicit container policy required");
}

/** Private sibling receipt; it stays outside the resource's recovery tree. */
export function policyArchiveOf(url: string): string | undefined {
  const match = /^(.*\/\.trash\/[0-9a-f-]{36}\/)/i.exec(url);
  return match ? `${match[1]}.access.json` : undefined;
}

function parent(url: string): string {
  return new URL(url.endsWith("/") ? ".." : ".", url).href;
}

/** Guard every implicit ancestor creation, including raw uploads and reverse moves. */
export function ancestorGuard(options: {
  storageUrl: string;
  http: typeof globalThis.fetch;
  access: ReturnType<typeof accessControl>;
  readRdf: (url: string) => Promise<{ dataset: Store } | undefined>;
  putFolder: (url: string) => Promise<Response>;
  error: (status: number, url: string) => Error;
  owner: () => string | undefined;
  deleteVersion: (
    url: string,
    etag: string,
    checks: CommitChecks & { readonly verifyHeaders: NonNullable<CommitChecks["verifyHeaders"]> },
  ) => Promise<void>;
  /** Installing its access document gave this folder a new version. */
  onVersion: (url: string, from: string, etag: string) => void;
  onPrivateFolder?: (url: string) => void;
  onProtectionChange?: (url: string) => void;
}) {
  const { http, storageUrl, access } = options;
  const reader = Symbol();
  const ledger = protectionLedger(http);
  const requirementFor = async (
    policy: OwnAccess,
    from: string,
  ): Promise<ProtectionRequirement> => ({
    acl: policy.url,
    from,
    turtle: await serialize([...access.materialize(policy, from).dataset]),
  });
  const policyFor = async (required: ProtectionRequirement): Promise<OwnAccess> => ({
    url: required.acl,
    etag: "",
    dataset: await parseRdf(required.turtle, "text/turtle", { baseIRI: required.acl }),
  });
  const checkProtection = async (
    url: string,
    policy: OwnAccess,
    etag: string,
    verifyResourceHeaders: NonNullable<CommitChecks["verifyHeaders"]>,
  ) => {
    const { verifyResourceTransition: _transition, ...original } = policy;
    let checked: OwnAccess = original;
    await settleTogether(
      [
        () => access.checkOwn({ url: policy.url, policy }),
        () =>
          checkIdentity(http, url, etag, options.error, false, (headers) => {
            access.verifyEndpoint(url, headers, {
              url: policy.url,
              verifyResourceHeaders,
            });
            checked = { ...original, verifyResourceHeaders: access.captureEndpoint(url, headers) };
          }),
      ],
      (check) => check(),
    );
    return checked;
  };
  const retireProtection = async (
    url: string,
    policy: OwnAccess,
    etag: string,
    verifyResourceHeaders: NonNullable<CommitChecks["verifyHeaders"]>,
  ) => {
    // Retain the policy actually installed, including any safe intersection
    // with narrower current grants, rather than the broader requested policy.
    const required = {
      ...(await requirementFor(policy, url)),
      etag,
      ownAcl: { url: policy.url, etag: policy.etag },
    };
    await ledger.clear(url);
    try {
      return await checkProtection(url, policy, etag, verifyResourceHeaders);
    } catch (cause) {
      // A failed retirement check must still block later reads and writes.
      await ledger.set(url, required);
      throw cause;
    }
  };
  const verify = async (url: string, headers: Headers, required: ProtectionRequirement) => {
    if (required.etag && headers.get("etag") !== required.etag)
      throw new DriveAccessError("Required resource changed");
    const policy = await policyFor(required);
    const own = await access.snapshot(url, headers);
    if (
      required.ownAcl &&
      (own.own?.url !== required.ownAcl.url ||
        (own.own.policy?.etag ?? null) !== required.ownAcl.etag)
    )
      throw new DriveAccessChangedError(["The item's own ACL changed"]);
    if (own.status === "none" && !own.demo) {
      // A requirement written before a refused creation owns no representation.
      // Its later appearance must not authorize applying the intended ACL.
      if (!required.etag) throw new DriveAccessError("Protection receipt unavailable");
      if (!required.ownAcl) throw new DriveAccessError("Own ACL receipt unavailable");
      await install(url, policy, required.from, {
        identity: { url, etag: required.etag, verifyHeaders: access.captureEndpoint(url, headers) },
        restrict: true,
        knownAcl: required.ownAcl.url,
        expectedAcl: null,
      });
      return;
    }
    if (
      own.status !== "known" ||
      !samePolicy(
        access.retarget(policy, required.from, url, own.policy.url).dataset,
        own.policy.dataset,
      )
    ) {
      throw new DriveAccessError(
        own,
        `This ${url.endsWith("/") ? "folder" : "file"} still requires protection. Check that pod CORS exposes Link and ETag, then retry.`,
      );
    }
    await retireProtection(
      url,
      own.policy,
      headers.get("etag") ?? "",
      access.captureEndpoint(url, headers),
    );
  };
  const install = async (url: string, policy: OwnAccess, from: string, guard: InstallGuard) => {
    let { etag } = guard.identity;
    const saved = await access.install(policy, from, url, guard, async (written, changed) => {
      // Some servers count a folder's access document as part of the folder.
      if (changed) {
        options.onVersion(url, etag, changed);
        etag = changed;
      }
      await ledger.set(url, {
        ...(await requirementFor(written, url)),
        etag,
        ownAcl: { url: written.url, etag: written.etag },
      });
    });
    return retireProtection(url, saved, etag, saved.verifyResourceTransition);
  };
  const cleanup = async (url: string, response: Response, installed?: OwnAccess) => {
    const etag = response.headers.get("etag");
    // Unknown/foreign control documents are not ours to remove with the resource.
    if (etag && (await access.snapshot(url, response.headers)).status !== "unknown") {
      const endpoint = access.discover(url, response.headers);
      try {
        await access.checkOwn(endpoint ? { url: endpoint, policy: installed ?? null } : undefined);
      } catch {
        return;
      } // Deleting the resource would also delete another writer's ACL.
      const verifyCaptured =
        installed?.verifyResourceHeaders ?? access.captureEndpoint(url, response.headers);
      const empty = new Store();
      await discardVersion<Store | string>({
        url,
        captured: { content: url.endsWith("/") ? empty : "", etag },
        read: async () => {
          if (url.endsWith("/")) {
            const current = await fetchRdf(url, { fetch: http });
            return { content: current.dataset, etag: current.etag ?? undefined };
          }
          const current = await http(url);
          if (!current.ok) throw options.error(current.status, url);
          return { content: await current.text(), etag: current.headers.get("etag") ?? undefined };
        },
        owns: (content) =>
          typeof content === "string" ? content === "" : ownsEmptyContainer(url, empty, content),
        remove: (validator) =>
          options.deleteVersion(url, validator, {
            verifyHeaders: (headers) => {
              verifyCaptured(headers);
              return access.verifyEndpoint(url, headers, endpoint ? { url: endpoint } : undefined);
            },
            policyGuards: ownAccessGuards(
              endpoint ? { url: endpoint, policy: installed ?? null } : undefined,
            ),
          }),
      }).catch(rethrowPendingDeletion);
    }
  };
  // The sole raw creation seam, private to the provisioner. Callers hold this
  // resource's flight and must supply either verified inheritance or an ACL.
  const create = async (
    url: string,
    decision: Exclude<ContainerPolicy, { kind: "owner-only" }>,
    onCreated?: (response: Response) => void,
    put = () => options.putFolder(url),
    verifyAccess?: VerifyAccess,
    effects: CommitEffects = {},
    child?: {
      current: Response;
      bound: (binding: AccessBinding) => void;
      parents: readonly ResourceAssertion[];
    },
  ): Promise<{ response: Response; policy?: OwnAccess }> => {
    // For the *empty* placeholder we can share the checks of the newly
    // created folder since the preceding PUT. The child itself is checked
    // under its own lock. Neither this look nor the creation receipt is
    // enough to authorize putting bytes or installing an ACL.
    const initial = child && access.looks.recent();
    if (child && initial) access.observe(initial, url, child.current.headers, child.current.status);
    const binding = await bindAccess(access, url, url, true);
    access.assertContentDestination(url);
    // An orphan ACL is not inherited creation access, even when a 404 exposes
    // its Link. Never adopt it as permission to populate a newly minted item.
    if (binding.destinationOwn?.policy)
      throw new DriveAccessError(
        "Own ACL already exists",
        "An access policy already exists for this new item. Choose another name or review its sharing before retrying.",
      );
    let response: Response;
    let installed: OwnAccess | undefined;
    const compensation = new Compensation(() =>
      binding.rollback(() => cleanup(url, response, installed)),
    );
    try {
      if (decision.kind === "archived")
        await ledger.set(url, await requirementFor(decision.acl, decision.from));
      response = await commitIrreversible({
        ...effects,
        arm: [compensation, ...(effects.arm ?? [])],
        rechecks: [
          async () => {
            // The empty, unprotected placeholder has no intervening ledger
            // write. Its locked HEAD starts this check. An installation must
            // recheck after its requirement has been persisted.
            const look = decision.kind === "archived" || !initial ? access.looks.fresh() : initial;
            await readingAhead([binding], look, async () => {
              await verifyAccess?.(look);
              await binding.recheck(look);
            });
          },
        ],
        step: put,
      });
      access.recordCreation(url, response.headers);
      onCreated?.(response);
      try {
        if (decision.kind === "archived") {
          const endpoint = access.discover(url, response.headers);
          await ledger.set(url, {
            ...(await requirementFor(decision.acl, decision.from)),
            etag: response.headers.get("etag") ?? "",
            ...(endpoint ? { ownAcl: { url: endpoint, etag: null } } : {}),
          });
        }
        const look = access.looks.recent();
        // The next conditional payload PUT checks this same binding, including
        // the creation receipt, after all work on its protection has ended.
        // When installing a child's ACL, check its full inheritance at
        // commit instead. Hydrate its conditional creation receipt first.
        const guards = binding.identities;
        const placeholder = child &&
          binding.destinationOwn && {
            knownAcl: binding.destinationOwn.url,
            placeholder: {
              created: response,
              parents: child.parents,
              documents: binding.documents,
            },
          };
        if (!child || (decision.kind === "archived" && !placeholder))
          await readingAhead([binding], look, async () => {
            if (!child) await verifyAccess?.(look);
            await binding.recheck(look);
          });
        // Without the new item's version nothing says that the access goes to what was made here.
        if (decision.kind === "archived" && !response.headers.get("etag"))
          throw new DriveAccessError("Creation receipt unavailable");
        const policy =
          decision.kind === "archived"
            ? await install(url, decision.acl, decision.from, {
                identity: {
                  url,
                  etag: response.headers.get("etag") as string,
                  verifyHeaders: (headers) => {
                    binding.verifyEndpoint(url, headers);
                    return undefined;
                  },
                },
                expectedAcl: null,
                policyGuards: guards,
                ...(placeholder ?? { knownAcl: binding.destinationOwn?.url }),
              })
            : undefined;
        if (policy) {
          installed = policy;
          binding.installed(policy);
          if (!child) await binding.recheck(access.looks.recent());
        }
        child?.bound(binding);
        compensation.disarm();
        return { response, ...(policy ? { policy } : {}) };
      } catch (error) {
        await compensation.rollback();
        throw error;
      }
    } finally {
      // Failed cleanup can leave an item even when the operation reports failure.
      options.onProtectionChange?.(url);
    }
  };
  const archived = async (url: string, history?: FolderHistory): Promise<OwnAccess | undefined> => {
    // Unreadable/malformed historical metadata is unknown access, never permission to inherit.
    try {
      const roots: string[] = [];
      for (let root = parent(url); root.startsWith(storageUrl); root = parent(root)) {
        roots.push(root);
        if (root === storageUrl) break;
      }
      const indexes = roots.map((root) => {
        const saved = history?.get(root) ?? options.readRdf(`${root}.trash/index.ttl`);
        history?.set(root, saved);
        return saved;
      });
      await Promise.allSettled(indexes);
      // The nearest folder's record counts, whichever was read first.
      for (const [at, root] of roots.entries()) {
        const saved = await indexes[at];
        if (saved) {
          const index = trashIndexFrom(saved.dataset);
          for (const entry of trashEntries(index)) {
            const archive = policyArchiveOf(entry.url);
            if (
              !entry.original.endsWith("/") ||
              !url.startsWith(entry.original) ||
              !archive?.startsWith(`${root}.trash/`)
            )
              continue;
            const own = index.record(entry.url).containerAcls;
            let policy: ArchivedAcl | undefined;
            if (own !== undefined) policy = JSON.parse(own)[url];
            else {
              // Compatibility with folders trashed before the index archived own ACLs.
              const response = await http(archive);
              if (!response.ok) return undefined;
              policy = (await response.json())[`${entry.url}${url.slice(entry.original.length)}`];
            }
            if (!policy) return undefined;
            return {
              url: policy.acl,
              etag: "",
              dataset: await parseRdf(policy.turtle, "text/turtle", { baseIRI: policy.acl }),
            };
          }
        }
      }
    } catch {
      // The owner-only fallback is also verified before any children are written.
    }
    return undefined;
  };
  const guard = async (
    destination: string,
    creating = false,
    allowAbsent = false,
    parents: readonly ResourceAssertion[] = [],
  ): Promise<boolean> => {
    assertWithinPodScope(storageUrl, destination);
    access.assertContentDestination(destination);
    let url = parent(destination);
    const missing: string[] = [];
    const containers: string[] = [];
    // Only a file in a folder made by this transfer has this receipt.
    // Its final conditional HEAD will refuse implicit parent creation.
    const pinned = parents.some((container) => container.url === url);
    // A successful real-pod look saves only the preliminary existence probe.
    // The locked checks below still run. Never infer the demo exception this way.
    let existing = pinned || (url !== storageUrl && (await access.sawFolder(url)));
    let demo = false;
    while (url.startsWith(storageUrl)) {
      // HEAD 200 may describe an empty container whose ACL is still being installed.
      // Check every ancestor, even above an existing immediate parent.
      if (existing) await provisioning.get(url)?.pending;
      else {
        const response = await http(url, { method: "HEAD" });
        await provisioning.get(url)?.pending;
        demo = response.headers.get("x-solid-demo-access-control") === "none";
        if (response.ok) existing = true;
        else {
          if (response.status !== 404 || url === storageUrl)
            throw new DriveAccessError("Ancestor could not be checked");
          if (demo) return true;
          missing.unshift(url);
        }
      }
      containers.unshift(url);
      if (url === storageUrl) break;
      url = parent(url);
    }
    // Decide ALL policies before creating even an empty ancestor.
    const plans: { url: string; policy: OwnAccess; private: boolean }[] = [];
    for (const container of missing) {
      const required = await ledger.get(container);
      const original = required ? await policyFor(required) : await archived(container);
      const owner = options.owner();
      if (!original && !owner) throw new DriveAccessError("Owner WebID unavailable");
      plans.push({
        url: container,
        policy: original ?? {
          url: `${container}.acl`,
          etag: "",
          dataset: privateAcl(container, owner as string),
        },
        private: !original,
      });
    }
    const readOnly = !plans.length && !(await settleTogether(containers, ledger.get)).some(Boolean);
    const settle = async (container: string) => {
      const plan = plans.find((candidate) => candidate.url === container);
      // Recheck existing ancestors too: a delayed HEAD can outlive failed provisioning.
      await singleFlight(
        container,
        async () => {
          const required = await ledger.get(container);
          // Another tab may have begun provisioning while this pass was waiting for the lock.
          // Repair may write, so it cannot run alongside checks of its own ancestors.
          if (readOnly && required) throw new DriveAccessError("Ancestor protection changed");
          // The demo explicitly has no inherited ACLs. Avoid serial HEAD rounds
          // for its ancestors, while still waiting on flights and verifying any
          // durable requirement left by an earlier protected operation.
          // With a pinned immediate parent there is no implicit ancestor
          // to create. Check *all* locks and protection requirements above
          // it, but leave proof of existence to that parent's final HEAD.
          if (!required && (container === storageUrl || demo || (pinned && readOnly))) return;
          // A different tab may have created (or removed) this ancestor while we waited.
          const current = await http(container, { method: "HEAD" });
          if (current.ok) {
            if (required) await verify(container, current.headers, required);
            else if (plan) {
              const own = await access.snapshot(container, current.headers);
              if (
                own.status !== "known" ||
                !samePolicy(
                  access.retarget(plan.policy, container, container, own.policy.url).dataset,
                  own.policy.dataset,
                )
              )
                throw new DriveAccessError("Concurrent ancestor policy could not be verified");
            }
            return;
          }
          if (current.status !== 404 || (!plan && !required))
            throw new DriveAccessError("Ancestor changed before provisioning");
          const policy = required
            ? await policyFor(required)
            : (plan as (typeof plans)[number]).policy;
          const from = required?.from ?? container;
          // Conditional creation refuses uncoordinated races; never replace their ACLs.
          await create(container, { kind: "archived", acl: policy, from });
          if (plan?.private && !container.includes("/.trash/"))
            options.onPrivateFolder?.(container);
        },
        readOnly && !demo ? reader : undefined,
      );
    };
    // Folders are made, and their protection repaired, from the top down. When all of them are
    // there and none has anything to repair, they are only read, which can be done together.
    if (readOnly) await settleTogether(containers, settle);
    else for (const container of containers) await settle(container);
    // Only the provisioner holding this resource's flight may skip its own requirement.
    if (!creating) await check(destination, allowAbsent);
    return demo;
  };
  const check = async (url: string, allowAbsent = false, repair = true): Promise<void> => {
    try {
      await provisioning.get(url)?.pending;
      await singleFlight(url, async () => {
        const required = await ledger.get(url);
        if (required) {
          if (!repair)
            throw new DriveAccessError(
              "Protection repair pending",
              "This folder needs a protection repair. Open it in Drive to retry.",
            );
          const response = await http(url, { method: "HEAD" });
          // Only a conditional create may start a fresh flight at a vacant URL.
          // Reads and replacements must still refuse unavailable protection.
          if (response.status === 404 && allowAbsent) {
            await ledger.clear(url);
            return;
          }
          if (!response.ok) throw new DriveAccessError("Required resource is unavailable");
          await verify(url, response.headers, required);
        }
      });
    } catch (cause) {
      if (url.endsWith("/")) throw cause;
      throw new DriveAccessError(
        cause,
        "This file's sharing could not be secured — Retry / Delete",
      );
    }
  };
  const resource = async (
    url: string,
    decision: ContainerPolicy,
    onCreated?: (response: Response) => void,
    put?: () => Promise<Response>,
    verifyAccess?: VerifyAccess,
    effects?: CommitEffects,
    bound?: (binding: AccessBinding) => void,
    parents?: readonly ResourceAssertion[],
    history?: FolderHistory,
  ): Promise<{ response: Response; policy?: OwnAccess }> => {
    requirePolicy(decision, ["inherit-verified", "archived", "owner-only"]);
    const from = decision.kind === "archived" ? decision.from : url;
    const demo = await guard(url, true, false, parents);
    // Historical reads also check protection and acquire flights. Resolve them
    // before holding this resource's lock; work inside a flight must never
    // call back into provisioning, even through a metadata read or PUT seam.
    let original: OwnAccess | undefined;
    if (decision.kind === "inherit-verified" && !demo)
      original = decision.original ?? (await archived(url, history));
    else if (decision.kind === "archived" && url.endsWith("/")) original = await archived(url);
    let result: { response: Response; policy?: OwnAccess } | undefined;
    await singleFlight(url, async () => {
      const current = await http(url, { method: "HEAD" });
      const required = await ledger.get(url);
      if (required && current.ok) await verify(url, current.headers, required);
      // A conflict on an already-existing resource is not a failed provisioning
      // flight: concurrent writers may still use its verified protection.
      if (current.ok) return;
      if (current.status !== 404) throw options.error(current.status, url);
      // The old requirement belongs to a removed resource. This flight will
      // commit its own policy before its conditional placeholder PUT.
      if (required) await ledger.clear(url);
      let policy: OwnAccess | undefined;
      if (decision.kind === "archived") policy = decision.acl;
      else if (decision.kind === "owner-only") {
        const webId = decision.webId ?? options.owner();
        if (!webId) throw new DriveAccessError("Owner WebID unavailable");
        policy = { url: `${url}.acl`, etag: "", dataset: privateAcl(url, webId) };
      } else if (current.headers.get("x-solid-demo-access-control") !== "none") {
        // A reappearing historical folder has an original audience. Only omit
        // its ledger when current inheritance is verified to be no wider.
        const inherited = requireAccess(
          await access.effective(url, true, false, access.looks.recent()),
          url,
        );
        if (original) {
          const historical = access.forResource(original, url);
          if (accessGains(historical, inherited).length) {
            // A previous folder at this path may have been shared with
            // entirely different people. History can narrow the approved
            // folder's audience, never add a reader of this new file.
            if (bound && accessGains(inherited, historical).length)
              throw new DriveAccessError(
                undefined,
                "The earlier sharing rules here would give someone else access. Choose a different folder name.",
              );
            policy = original;
          }
        }
      }
      if (decision.kind === "archived" && url.endsWith("/")) {
        // Clearing a completed flight does not discard the historical folder
        // audience recorded in Trash. A different copy may not widen it.
        if (
          original &&
          accessGains(access.forResource(original, url), access.forResource(decision.acl, from))
            .length
        )
          throw new DriveAccessError("Historical folder grants narrower access");
      }
      // Do not record a new policy for a pre-existing resource: the conditional PUT
      // must conflict without changing the protection requirement of another writer.
      result = await create(
        url,
        policy ? { kind: "archived", acl: policy, from } : { kind: "inherit-verified" },
        onCreated,
        put,
        verifyAccess,
        effects,
        bound && { current, bound, parents: parents ?? [] },
      );
    });
    if (!result) throw options.error(412, url);
    return result;
  };
  return {
    guard,
    check,
    /** Take away an empty item made here that was never filled, while it is still just that. */
    discard: async (url: string, made: { response: Response; policy?: OwnAccess }) => {
      if (await holdsBytes(http, url, new Blob([]))) await cleanup(url, made.response, made.policy);
    },
    folder: resource,
    file: (
      url: string,
      policy: OwnAccess | undefined,
      from: string,
      put: () => Promise<Response>,
      onCreated: (response: Response) => void,
      verifyAccess?: VerifyAccess,
      effects?: CommitEffects,
      bound?: (binding: AccessBinding) => void,
      parents?: readonly ResourceAssertion[],
      history?: FolderHistory,
    ) =>
      resource(
        url,
        policy ? { kind: "archived", acl: policy, from } : { kind: "inherit-verified" },
        onCreated,
        put,
        verifyAccess,
        effects,
        bound,
        parents,
        history,
      ),
    async protect(
      url: string,
      policy: OwnAccess,
      from: string,
      protectionGuard: AccessWriteGuard & {
        readonly expectedAcl: OwnAccess | null;
        /** Only for the owner-only Trash folder and its index, never for rollback or repair. */
        readonly keepPrivate?: boolean;
      },
    ): Promise<OwnAccess> {
      // Callers hydrate the complete receipt before entering this flight. A
      // missing receipt cannot authorize discovering a new compensation target.
      const endpoint = protectionGuard.knownAcl;
      if (!endpoint) throw new DriveAccessError("ACL endpoint unavailable");
      if (protectionGuard.expectedAcl === undefined)
        throw new DriveAccessError("Own ACL receipt unavailable");
      await guard(url, true);
      let saved = policy;
      await singleFlight(url, async () => {
        const { expectedAcl, identity } = protectionGuard;
        if (protectionGuard.keepPrivate) {
          // A previous failed installation owns this location. Never replace its receipt
          // or clear it because a later operation happens to want the same permissions.
          if (await ledger.get(url)) throw new DriveAccessError("Protection repair pending");
          if (
            expectedAcl?.url === endpoint &&
            identity.verifyHeaders &&
            !isCheckedTag(identity.etag) &&
            !isCheckedTag(expectedAcl.etag) &&
            samePolicy(policy.dataset, expectedAcl.dataset)
          ) {
            // Both captures are checked again under the lock. No mutation, so there is
            // no new requirement to persist, retire or reconstruct on failure.
            saved = await checkProtection(url, expectedAcl, identity.etag, identity.verifyHeaders);
            return;
          }
        }
        await ledger.set(url, {
          ...(await requirementFor(policy, from)),
          etag: protectionGuard.identity.etag,
          ownAcl: { url: endpoint, etag: protectionGuard.expectedAcl?.etag ?? null },
        });
        saved = await install(url, policy, from, {
          ...protectionGuard,
          knownAcl: endpoint,
          expectedAcl: protectionGuard.expectedAcl,
        });
      });
      return saved;
    },
  };
}
