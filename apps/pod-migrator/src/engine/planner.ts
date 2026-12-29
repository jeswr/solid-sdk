// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { extractMediaType, SUPPORTED_RDF_MEDIA_TYPES } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, isWithinPodScope, normalizePodBase } from "@jeswr/guarded-fetch";
import { ExportLimitError, inventoryPod } from "@jeswr/pod-export";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { groupBy } from "../group-by.js";
import { detectAccessSystem, isOwnerLock, readAccess, readPublicGroups } from "./access.js";
import { PlanBlock } from "./blocked.js";
import {
  finalFileType,
  hasMarker,
  type MovedContent,
  modified,
  movedContent,
  type SourceInput,
  strongTag,
  versionOf,
} from "./content.js";
import { checkCapacity, InventoryLimitError, MAX_ITEMS } from "./inventory-limit.js";
import {
  isLeftOut,
  isUnder,
  nameBefore,
  nameBeside,
  omissions,
  refusedFile,
  shareAgainId,
  withoutReservedEnding,
  withPlaces,
} from "./places.js";
import {
  assertNotWider,
  effectiveMembers,
  effectivePolicy,
  emptyPolicy,
  ownerPolicy,
  scopePolicy,
  unionPolicies,
} from "./policy.js";
import { aclLink, links, parent, parse, requireOk } from "./rdf.js";
import { type MoveJournal, ownership, pendingMoves } from "./record.js";
import { contentHash, ResourceReadError, readResourceBytes } from "./resource-body.js";
import { pauseFor } from "./retry.js";
import { linkedDocuments } from "./rewrite.js";
import { pageBreaks, SLICE_MS, yieldToPage } from "./slices.js";
import { type AcpDialect, isPolicyTooComplex } from "./systems/acp.js";
import { assertSpecificAccess, targetAccessLinks } from "./target-access.js";
import {
  assertDisjoint,
  checkedDestination,
  isMovableName,
  isReservedName,
  reservedNames,
  targetUrlFor,
} from "./target-url.js";
import { reportItem, type TranslationContext, translatePolicy } from "./translation.js";
import {
  type AccessDocument,
  type EffectivePolicy,
  type ExecutablePlan,
  MigrationAborted,
  type MigrationPlan,
  type OptionId,
  type PlannedResource,
  type PodSide,
  type Progress,
  type Resolutions,
} from "./types.js";
export interface ResourceState {
  resource: PlannedResource;
  sourceEffective: EffectivePolicy;
  sourceMembers: EffectivePolicy;
  sourceDocument?: AccessDocument;
  sourceVersion?: string;
  reviewed?: SourceInput;
  match?: { hash: string; contentType: string };
  unreadable: boolean;
  exists: boolean;
  /** The existing folder lets in someone the source folder does not. */
  widerFolder: boolean;
  /** Only the new owner can open what is there now. */
  targetPrivate: boolean;
  targetDocument?: AccessDocument;
  targetEffective: EffectivePolicy;
  targetEtag?: string;
  targetUnreadable: boolean;
  /** Its copy is private: whether to share it again is settled by this app's record, or asked. */
  sharing?: "again" | "ask";
  /** An interrupted run left it empty, with this app's own rules, so it gets its sharing too. */
  leftover: boolean;
  /** A create may have succeeded before an owner lock could be written. */
  needsLock?: boolean;
  /** Additive defaults must not reach a descendant that may need a private copy. */
  explicitChildren?: boolean;
}
export interface PlanState {
  journal?: MoveJournal;
  sourceSystem: MigrationPlan["sourceSystem"];
  targetSystem: MigrationPlan["targetSystem"];
  source: PodSide;
  target: PodSide;
  resources: ResourceState[];
  groups: Map<string, string[]>;
  dialect: AcpDialect;
  rewriteIris: boolean;
  rewriteWebId: boolean;
  dropSourceOwner: boolean;
  snapshot: string;
  targetDocuments: Map<string, AccessDocument | undefined>;
  checked: ReadonlySet<string>;
  materializeMembers: boolean;
  /** Source items whose names cannot be asked for, or cannot exist in the target. */
  unmovable: string[];
  unavailable: Map<string, string>;
}
export interface ExecutionState {
  state: PlanState;
  resources: {
    state: ResourceState;
    policy: EffectivePolicy;
    decision?: OptionId;
    skipped: boolean;
    leftOut: boolean;
    /** The person left a Finish question open for another review. */
    deferred?: boolean;
    /** Original item the person left out or chose to keep beside the copy. */
    keptTarget?: string | undefined;
    /** A folder that is there already: it stays as it is, and its contents go into it. */
    kept: boolean;
    /** The new pod has this very file, still private, so only its old sharing is missing. */
    shareOnly: boolean;
    /** An empty file that an interrupted run left, which is filled and then shared. */
    finishes: boolean;
    /** Somebody besides the new owner may open the copy. */
    opens: boolean;
    /** Somebody besides the owner, with either account, could open it in the old pod, and may in the new one. */
    shared: boolean;
    /** What is there stays private to the new owner, although the old one was shared. */
    staysPrivate: boolean;
    /** No partial set of grants may survive an inexact translation. */
    privateOnly?: boolean;
  }[];
}
/** Whether this run sets the sharing of what it copies. Otherwise its rules stay as they are. */
export const getsSharing = (entry: ExecutionState["resources"][number]): boolean =>
  entry.decision !== "overwrite" || entry.finishes;
const plans = new WeakMap<MigrationPlan, PlanState>();
export const executions = new WeakMap<ExecutablePlan, ExecutionState>();
function bound(side: PodSide): PodSide {
  const root = normalizePodBase(side.root);
  if (side.http.root !== root) throw new TypeError("Pod side and transport roots differ");
  if (side.publicHttp && side.publicHttp.root !== root)
    throw new TypeError("Pod side and public transport roots differ");
  return { ...side, root };
}
function isProfileDocument(webId: string, resource: string): boolean {
  const profile = new URL(webId);
  const target = new URL(resource);
  return (
    profile.origin === target.origin &&
    decodeURIComponent(profile.pathname) === decodeURIComponent(target.pathname)
  );
}
/** Whether everything the target policy allows is already allowed at the source. */
function admits(...args: Parameters<typeof assertNotWider>): boolean {
  try {
    assertNotWider(...args);
    return true;
  } catch {
    return false;
  }
}
/** What a policy lets people do beyond looking. */
function changesOnly(policy: EffectivePolicy): EffectivePolicy {
  const grants = policy.grants.map((rule) => ({
    ...rule,
    modes: new Set([...rule.modes].filter((mode) => mode !== "read")),
  }));
  return { ...policy, grants };
}
interface WorkOptions {
  signal?: AbortSignal;
  onProgress?: (progress: Progress) => void;
}

export async function runInSlices<T>(
  steps: Generator<Progress, T>,
  options: WorkOptions,
): Promise<T> {
  let deadline = performance.now() + SLICE_MS;
  let count = 0;
  let progress: Progress | undefined;
  for (;;) {
    options.signal?.throwIfAborted();
    const step = steps.next();
    if (step.done) {
      if (progress) options.onProgress?.(progress);
      return step.value;
    }
    progress = step.value;
    if (++count % 128 === 0 || performance.now() >= deadline) {
      options.onProgress?.(progress);
      await yieldToPage();
      deadline = performance.now() + SLICE_MS;
    }
  }
}

async function buildPlan(opts: {
  source: PodSide;
  target: PodSide;
  targetContainer?: string;
  rewriteIris?: boolean;
  /** Replace the source owner's WebID with the target owner's inside linked data. */
  rewriteWebId?: boolean;
  /** The source owner stops using that WebID, so it gets no access to the copies. */
  leaving?: boolean;
  /** Copies in the new pod that a run recorded in this browser made, and did not get to share. */
  unshared?: readonly string[];
  journal?: MoveJournal;
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
}): Promise<MigrationPlan> {
  const source = bound(opts.source);
  const target = bound(opts.target);
  const destination = checkedDestination(target.root, opts.targetContainer ?? target.root);
  assertDisjoint(source.root, target.root);
  const pauseIfDue = pageBreaks(opts.signal);
  const report: MigrationPlan["report"] = [];
  const aclUrls = new Map<string, string | undefined>();
  const unmovable: string[] = [];
  const unavailable = new Map<string, string>();
  const versions = new Map<string, string>();
  const dates = new Map<string, string>();
  const dollar = target.implementation !== "ess";
  /** Inrupt keeps rules at `?ext=acr`, so there every listed name is the person's own. */
  const ownNames = source.implementation === "ess";
  const names = ownNames
    ? reservedNames()
    : { shown: (url: string) => url, real: (url: string) => url };
  const auxiliary = new Set<string>();
  const skippedAuxiliary = (url: string, advertised: boolean) =>
    report.push(
      reportItem(
        "metadata-skipped",
        url,
        advertised
          ? "Advertised auxiliary metadata is translated separately and never copied as content."
          : "Auxiliary access or description metadata is translated separately and never copied as content.",
        ["acknowledge"],
      ),
    );
  const inventory = await inventoryPod({
    root: source.root,
    fetch: async (input, init) => {
      await pauseIfDue();
      // The shared inventory transport passes only checked primitive URL strings.
      const url = names.real(input as string);
      const head = await source.http.head(url, { signal: init?.signal ?? undefined });
      const refused = refusedFile(head.status);
      if (refused && !url.endsWith("/")) {
        // Keep the listing and any auxiliary advertisements. Never plan content or
        // infer a policy from an inaccessible file. Folders must remain fail-fast.
        unavailable.set(url, refused);
        report.push(reportItem("resource-unreadable", url, refused, ["acknowledge"]));
        return new Response(null, { status: 204, headers: head.headers });
      }
      requireOk(head, url);
      const version = versionOf(head);
      if (version) versions.set(url, version);
      const date = modified(head);
      if (date) dates.set(url, date);
      // The transport has checked that the answer is from `url`, which the inventory doesn't know.
      return url === input ? head : new Response(null, { headers: head.headers });
    },
    signal: opts.signal,
    maxDepth: Number.MAX_SAFE_INTEGER,
    maxEntries: MAX_ITEMS,
    directChildren: true,
    skipAuxiliaries: true,
    failFast: true,
    numericContentLength: true,
    onHead: (head, shown) => {
      const url = names.real(shown);
      aclUrls.set(url, aclLink(head, url, source.root));
      if (ownNames)
        for (const rel of ["acl", "describedby"])
          for (const link of links(head, url, rel)) auxiliary.add(link);
    },
    readMembers: async (shown) => {
      const url = names.real(shown);
      const response = requireOk(
        await source.http.get(url, { accept: "text/turtle", signal: opts.signal }),
        url,
      );
      if (links(response, url, "next").length)
        throw new ResourceReadError(url, "This folder lists its contents in several pages.");
      const dataset = await parse(response, url, source.http, opts.signal);
      return [...new Container(url, dataset, DataFactory).contains]
        .map((member) => member.id)
        .filter((member) => {
          // Anything listed from outside this folder is left for the inventory to refuse.
          if (!member.startsWith(url) || isMovableName(source.root, member, dollar)) return true;
          unmovable.push(member);
          report.push(
            reportItem("name-conflict", member, "The new pod can't hold an item with this name.", [
              "skip",
              "abort",
            ]),
          );
          return false;
        })
        .map((member) =>
          member.startsWith(url) ? shown + names.shown(member).slice(url.length) : member,
        );
    },
    onSkipAuxiliary: skippedAuxiliary,
    onProgress: ({ current, ...progress }) => {
      if (progress.total > MAX_ITEMS) throw new InventoryLimitError("old");
      opts.onProgress?.({ phase: "crawl", ...progress, current: current && names.real(current) });
    },
  });
  const listed = inventory.resources
    .map((item) => ({ ...item, url: names.real(item.url) }))
    .filter(({ url }) => {
      if (unavailable.has(url)) return false;
      if (!auxiliary.has(url)) return true;
      skippedAuxiliary(url, true);
      return false;
    });
  const resources: { resource: PlannedResource; acl: string | undefined }[] = [];
  for (const item of listed) {
    await pauseIfDue();
    const resource: PlannedResource = {
      sourceUrl: item.url,
      targetUrl: assertWithinPodScope(
        target.root,
        targetUrlFor(item.url, source.root, destination),
      ),
      kind: item.kind === "container" ? "container" : "resource",
    };
    if (item.contentType) resource.contentType = item.contentType;
    if (item.size !== undefined) resource.size = item.size;
    resources.push({ resource, acl: aclUrls.get(item.url) });
  }
  const sourceSystem = await detectAccessSystem(source, opts.signal);
  const detectedTargetSystem = await detectAccessSystem(target, opts.signal);
  // ACP dialect changes Control enforcement; RDF vocabulary cannot identify the server.
  const targetSystem =
    detectedTargetSystem === "acp" &&
    target.implementation !== "css" &&
    target.implementation !== "ess"
      ? "unknown"
      : detectedTargetSystem;
  if (sourceSystem === "unknown" || targetSystem === "unknown")
    report.push(
      reportItem(
        "acl-system-unknown",
        source.root,
        targetSystem === "unknown"
          ? "The target access system or ACP implementation cannot be established independently of access RDF; execution must stop until it is identifiable."
          : "The source access system is unknown. All copied resources will remain owner-only.",
        targetSystem === "unknown" ? ["abort"] : ["owner-only", "abort"],
      ),
    );
  const sourceDocs = new Map<string, AccessDocument | undefined>();
  const materializeMembers =
    targetSystem === "acp" && (sourceSystem === "wac" || source.implementation === "ess");
  const sourceErrors = new Set<string>();
  const sourceIntegrityErrors = new Set<string>();
  /** What only an access grant could open, and what sharing from above may have reached. */
  const accessGrants: string[] = [];
  const inherited: string[] = [];
  for (const [index, item] of resources.entries()) {
    await pauseIfDue();
    if (sourceSystem !== "unknown")
      try {
        const doc = await readAccess(
          source,
          item.resource.sourceUrl,
          sourceSystem,
          opts.signal,
          item.acl,
        );
        sourceDocs.set(item.resource.sourceUrl, doc);
        const inactiveGrants = doc?.inactiveGrants ?? [];
        if (inactiveGrants.some((inactive) => inactive.accessGrant))
          accessGrants.push(item.resource.sourceUrl);
        for (const inactive of inactiveGrants.filter((inactive) => !inactive.accessGrant))
          report.push(
            reportItem(
              "condition-unsupported",
              item.resource.sourceUrl,
              inactive.reason,
              ["skip", "abort"],
              `inactive:${inactive.node}`,
              doc?.turtle,
            ),
          );
      } catch (error) {
        opts.signal?.throwIfAborted();
        const pause = pauseFor(error);
        // A refusal for a single ACR is common on PodSpaces. Check the
        // account against the pod root before treating it as a sign-out.
        if (
          pause &&
          (pause.reason !== "signin" ||
            !(await source.http.head(source.root, { signal: opts.signal })).ok)
        )
          throw pause;
        sourceErrors.add(item.resource.sourceUrl);
        if (error instanceof ResourceReadError) sourceIntegrityErrors.add(item.resource.sourceUrl);
        report.push(
          reportItem(
            isPolicyTooComplex(error) ? "too-complex" : "acl-unreadable",
            item.resource.sourceUrl,
            // readAccess normalizes non-Error transport rejections at its boundary.
            (error as Error).message,
            error instanceof ResourceReadError
              ? ["skip", "abort"]
              : ["owner-only", "skip", "abort"],
          ),
        );
      }
    opts.onProgress?.({
      phase: "read-access",
      done: index + 1,
      total: resources.length,
      current: item.resource.sourceUrl,
    });
  }
  const targetHeads = new Map<string, Response>();
  const targetDocs = new Map<string, AccessDocument | undefined>();
  const targetErrors = new Set<string>();
  const groups = new Map<string, string[]>();
  const requested = new Set<string>();
  for (const doc of sourceDocs.values())
    for (const subject of doc?.policy.grants.flatMap((rule) => rule.who.flat()) ?? [])
      if (subject.kind === "group") requested.add(subject.group);
  for (const [url, subjects] of groupBy([...requested], (iri) => iri.split("#")[0] as string)) {
    if (!isWithinPodScope(source.root, url) || !source.publicHttp) continue;
    const snapshot = await readPublicGroups(source.publicHttp, url, subjects, opts.signal);
    for (const [group, members] of snapshot.members) groups.set(group, members);
  }
  const targetInventory = await targetAccessLinks(target, opts.signal, MAX_ITEMS, opts.onProgress);
  const present = new Set(targetInventory.resources);
  const hasError = (url: string, root: string, errors: Set<string>) => {
    let current: string | undefined = url;
    while (current !== undefined) {
      if (errors.has(current)) return true;
      current = parent(current, root);
    }
    return false;
  };
  /** Reads an address in the new pod, and every folder above it, once. */
  const visit = async (address: string): Promise<Response> => {
    let url: string | undefined = address;
    while (url !== undefined) {
      if (!targetHeads.has(url)) {
        const head = await target.http.head(url, { signal: opts.signal });
        if (head.status !== 404) requireOk(head, url);
        targetHeads.set(url, head);
        if (targetSystem !== "unknown")
          try {
            const acl = aclLink(head, url, target.root);
            targetDocs.set(
              url,
              acl ? await readAccess(target, url, targetSystem, opts.signal, acl, true) : undefined,
            );
          } catch (error) {
            opts.signal?.throwIfAborted();
            if (pauseFor(error)) throw error;
            targetErrors.add(url);
          }
      }
      url = parent(url, target.root);
    }
    return targetHeads.get(address) as Response;
  };
  const dropSourceOwner = opts.leaving === true && source.ownerWebId !== target.ownerWebId;
  const proof = { sourceOwner: source.ownerWebId, targetOwner: target.ownerWebId, groups };
  // This inventory is immutable for this plan. Execution always builds a fresh one.
  const policies = new Map<string, EffectivePolicy>();
  const sourceAccess = (url: string): EffectivePolicy => {
    const cached = policies.get(url);
    if (cached) return cached;
    const policy = hasError(url, source.root, sourceErrors)
      ? emptyPolicy()
      : effectivePolicy(sourceSystem, url, source.root, sourceDocs, source.implementation);
    policies.set(url, policy);
    return policy;
  };
  const planned = resources.map((item) => item.resource);
  const held = groupBy(planned, (resource) => parent(resource.sourceUrl, source.root));
  const placeOf = new Map<string, PlannedResource>();
  const bare = (url: string) => (url.endsWith("/") ? url.slice(0, -1) : url);
  const otherForm = (url: string) => (url.endsWith("/") ? bare(url) : `${url}/`);
  const originalNames = new Map<string, Set<string>>();
  const reserved = new Map<string, Set<string>>();
  /** Where an item goes in its folder. No server but Inrupt's can hold a name with such an ending. */
  const placeIn = (url: string, holder: string, place: string): string => {
    const wanted = targetUrlFor(url, holder, place);
    if (target.implementation === "ess" || !isReservedName(wanted)) return wanted;
    let taken = originalNames.get(holder);
    if (!taken) {
      taken = new Set(
        (held.get(holder) as PlannedResource[]).map((sibling) =>
          bare(targetUrlFor(sibling.sourceUrl, holder, place)),
        ),
      );
      originalNames.set(holder, taken);
    }
    let free = withoutReservedEnding(wanted);
    for (let attempt = 1; taken.has(bare(free)); attempt++)
      free = nameBeside(withoutReservedEnding(wanted), attempt);
    return free;
  };
  /** Names next to an item's place that nothing else in this plan wants, in order. */
  function* namesBeside(
    resource: PlannedResource,
    wanted = resource.targetUrl,
  ): Generator<string, never> {
    const holder = parent(resource.sourceUrl, source.root) as string;
    const place = placeOf.get(holder)?.targetUrl as string;
    let used = reserved.get(holder);
    if (!used) {
      used = new Set(
        (held.get(holder) as PlannedResource[]).map((sibling) =>
          bare(placeIn(sibling.sourceUrl, holder, place)),
        ),
      );
      reserved.set(holder, used);
    }
    for (let attempt = 1; ; attempt++) {
      const url = nameBeside(wanted, attempt);
      if (url !== resource.targetUrl && !used.has(bare(url)) && !present.has(otherForm(url))) {
        used.add(bare(url));
        yield url;
      }
    }
  }
  /**
   * Whether the old folder's contents can go into a folder that is there: nobody may be able to
   * change more in it than before, and each item must be able to have its own rules. That others
   * can see the names in it is for the person to accept.
   */
  const canHold = async (folder: string, url: string): Promise<boolean> => {
    // Rules that can't be read are a question of their own.
    if (hasError(url, target.root, targetErrors)) return true;
    // In WAC an item's own rules replace the folder's, which count only while the item is new and
    // empty. In ACP the folder's rules for its members are always added.
    const replaced = targetSystem === "wac";
    const members = effectiveMembers(targetSystem, url, target.root, targetDocs);
    const passedOn = replaced ? changesOnly(members) : members;
    const own = effectivePolicy(targetSystem, url, target.root, targetDocs);
    if (!admits(sourceAccess(folder), changesOnly(own), proof)) return false;
    const folders = [folder];
    for (const current of folders) {
      for (const item of held.get(current) ?? []) {
        await pauseIfDue();
        if (!admits(sourceAccess(item.sourceUrl), passedOn, proof)) return false;
        if (!replaced && item.kind === "container") folders.push(item.sourceUrl);
      }
    }
    return true;
  };
  // Folders first: what is in them follows.
  for (const [index, resource] of planned.entries()) {
    await pauseIfDue();
    const holder = parent(resource.sourceUrl, source.root);
    if (holder !== undefined) {
      const place = (placeOf.get(holder) as PlannedResource).targetUrl;
      resource.targetUrl = placeIn(resource.sourceUrl, holder, place);
      if (resource.targetUrl !== targetUrlFor(resource.sourceUrl, holder, place))
        report.push(
          reportItem(
            "name-conflict",
            resource.sourceUrl,
            `Many servers keep this ending for themselves, so it goes to ${resource.targetUrl}.`,
            ["acknowledge"],
            "renamed",
          ),
        );
    }
    await visit(resource.targetUrl);
    opts.onProgress?.({
      phase: "check-target",
      done: index + 1,
      total: planned.length,
      current: resource.targetUrl,
    });
    if (resource.kind !== "container") continue;
    placeOf.set(resource.sourceUrl, resource);
    if (resource.targetUrl === target.root) continue;
    const wanted = resource.targetUrl;
    const beside = namesBeside(resource);
    while (
      (await visit(resource.targetUrl)).ok &&
      !(await canHold(resource.sourceUrl, resource.targetUrl))
    )
      resource.targetUrl = beside.next().value;
    if (resource.targetUrl !== wanted)
      report.push(
        reportItem(
          "target-exists",
          resource.sourceUrl,
          `${wanted} would let other people do more with this folder than before, so it goes to ${resource.targetUrl} instead.`,
          ["acknowledge"],
          "moved",
        ),
      );
  }
  if (
    destination !== target.root &&
    !(targetHeads.get(parent(destination, target.root) as string) as Response).ok
  )
    throw new PlanBlock(
      "parent",
      parent(destination, target.root) as string,
      "Target container parent must already exist",
    );
  // A receipt can identify a copy beside a clash. It cannot send requests to
  // an arbitrary saved URL, or take a sibling's new place in this plan.
  const besideCopies = new Map<string, string>();
  const wantedNames = new Set(planned.map((r) => bare(r.targetUrl)));
  for (const resource of planned) {
    const row = opts.journal?.previous.get(resource.sourceUrl);
    if (
      resource.kind === "resource" &&
      row &&
      row.sourceUrl === resource.sourceUrl &&
      nameBefore(row.targetUrl) === resource.targetUrl &&
      present.has(row.targetUrl) &&
      !wantedNames.has(bare(row.targetUrl))
    ) {
      besideCopies.set(resource.sourceUrl, resource.targetUrl);
      resource.targetUrl = row.targetUrl;
      wantedNames.add(bare(row.targetUrl));
      await visit(row.targetUrl);
    }
  }
  const content: MovedContent & { places: Map<string, string> } = {
    source,
    target,
    rewriteIris: opts.rewriteIris ?? false,
    rewriteWebId: opts.rewriteWebId ?? false,
    places: new Map(planned.map((resource) => [resource.sourceUrl, resource.targetUrl])),
    signal: opts.signal,
    onGraphProofOnly: () => {}, // Only compared here. The copy reads it again, and says so.
  };
  const planAt = new Map([...content.places].map(([from, to]) => [to, from]));
  const matches = new Map<string, { hash: string; contentType: string }>();
  const linked = new Map<string, Map<string, string>>();
  const reviewed = new Map<string, SourceInput>();
  const unchangedCopies = new Set<string>();
  /** Whether the new pod's file is this very file, or an empty one an interrupted run left. */
  const compare = async (from: string, to: string): Promise<"same" | "empty" | "different"> => {
    const holds = async (there: Response, expected: Uint8Array, contentType: string) => {
      requireOk(there);
      if (!finalFileType(there.headers.get("content-type"), contentType)) return false;
      try {
        await readResourceBytes(there, to, { expected });
        matches.set(from, { hash: await contentHash(expected), contentType });
        return true;
      } catch (error) {
        if (pauseFor(error)) throw error;
        return false;
      }
    };
    try {
      const head = targetHeads.get(to) as Response;
      const temporary = hasMarker(head.headers.get("content-type"));
      const previous = opts.journal?.previous.get(from);
      const verified =
        !temporary &&
        previous?.sourceUrl === from &&
        previous.targetUrl === to &&
        previous.stage === "verified" &&
        strongTag(previous.etag) &&
        head.headers.get("etag") === previous.etag &&
        previous.hash &&
        previous.contentType
          ? { hash: previous.hash, contentType: previous.contentType }
          : undefined;
      if (
        verified &&
        strongTag(previous?.sourceVersion) &&
        previous.sourceVersion === versions.get(from) &&
        !SUPPORTED_RDF_MEDIA_TYPES.some((t) => t === extractMediaType(verified.contentType))
      ) {
        // The two strong validators bind the last verified digest to both
        // representations only if no rewrite can apply. Even turning link
        // or WebID updates off changes the expected output of an RDF file.
        matches.set(from, verified);
        return "same";
      }
      // What a file says about itself is about the place it is in.
      const changes = new Map([[from, to]]);
      // Track just the address lookups used by the rewrite. A later choice
      // for a linked file can invalidate an otherwise exact byte match.
      const used = new Map<string, string>();
      linked.set(from, used);
      const places = {
        get(url: string) {
          const address = changes.get(url) ?? content.places.get(url);
          if (address && url !== from && url !== source.root) used.set(url, address);
          return address;
        },
      };
      const optsForFile = { ...content, places, version: versions.get(from) };
      const read = () => movedContent(from, to, { ...optsForFile, reviewed: reviewed.get(from) });
      const { bytes, contentType, input } = await read();
      reviewed.set(from, input);
      if (verified) {
        if (
          extractMediaType(verified.contentType) === extractMediaType(contentType) &&
          (await contentHash(bytes)) === verified.hash
        ) {
          matches.set(from, verified);
          return "same";
        }
        unchangedCopies.add(from);
        if (
          !content.rewriteIris ||
          !SUPPORTED_RDF_MEDIA_TYPES.some((t) => t === extractMediaType(contentType))
        )
          return "different";
      }
      const length = head.headers.get("content-length");
      if (
        length === "0" &&
        (temporary ||
          bytes.length ||
          (previous?.targetUrl === to &&
            previous.pending &&
            (["creating", "locking", "locked"].includes(previous.stage) ||
              (previous.stage === "copying" && head.headers.get("content-type") !== contentType))))
      )
        return "empty"; // Even a zero-byte file still needs its original media type.
      const there = await target.http.get(to, { accept: contentType, signal: opts.signal });
      if (await holds(content.rewriteIris ? there.clone() : there, bytes, contentType))
        return "same";
      if (!content.rewriteIris) return "different";
      // An earlier run may have put what it links to under a name beside another file.
      for (const address of await linkedDocuments(there, to)) {
        const item = planAt.get(nameBefore(address) ?? "");
        if (item !== undefined && item !== from && !planAt.has(address)) changes.set(item, address);
      }
      used.clear();
      const again = await read();
      const response = await target.http.get(to, { accept: contentType, signal: opts.signal });
      return (await holds(response, again.bytes, again.contentType)) ? "same" : "different";
    } catch (error) {
      opts.signal?.throwIfAborted();
      if (pauseFor(error)) throw error;
      return "different"; // Nothing is lost by keeping both.
    }
  };
  const empty = new Set<string>();
  const comparisons = planned.filter(
    (resource) =>
      resource.kind === "resource" &&
      targetHeads.get(resource.targetUrl)?.ok &&
      !hasError(resource.targetUrl, target.root, targetErrors),
  );
  for (const [index, resource] of comparisons.entries()) {
    await pauseIfDue();
    opts.onProgress?.({
      phase: "compare",
      done: index,
      total: comparisons.length,
      current: resource.sourceUrl,
    });
    const found = await compare(resource.sourceUrl, resource.targetUrl);
    if (found === "empty") empty.add(resource.sourceUrl);
    if (found === "same") resource.already = true;
    const beside = namesBeside(resource, besideCopies.get(resource.sourceUrl));
    while (!resource.already && !resource.besideUrl) {
      await pauseIfDue();
      const url = beside.next().value;
      if (!(await visit(url)).ok) resource.besideUrl = url;
      else if ((await compare(resource.sourceUrl, url)) === "same") {
        // An earlier run kept both.
        resource.targetUrl = url;
        resource.already = true;
      }
    }
  }
  if (comparisons.length)
    opts.onProgress?.({ phase: "compare", done: comparisons.length, total: comparisons.length });
  const protectedAuxiliaries = new Set(targetInventory.values());
  for (const [url, head] of targetHeads) {
    await pauseIfDue();
    const acl = aclLink(head, url, target.root);
    if (acl) {
      targetInventory.set(url, acl);
      protectedAuxiliaries.add(acl);
    }
    for (const extra of links(head, url, "describedby")) protectedAuxiliaries.add(extra);
  }
  const folders = new Set(resources.map((item) => item.resource.targetUrl));
  const taken = new Set<string>();
  const conflicted = new Set<string>();
  for (const { resource } of resources) {
    await pauseIfDue();
    const { sourceUrl, targetUrl, kind } = resource;
    // Everything inside a folder that can't be copied goes with it, without another question.
    if (isUnder(sourceUrl, conflicted)) continue;
    if (
      targetUrl !== target.root &&
      (taken.has(targetUrl) ||
        present.has(otherForm(targetUrl)) ||
        (kind === "resource" && folders.has(otherForm(targetUrl))))
    ) {
      if (kind === "container") conflicted.add(sourceUrl);
      report.push(
        reportItem(
          "name-conflict",
          sourceUrl,
          "In the new pod another item has this name. A file and a folder can't share one there.",
          ["skip", "abort"],
        ),
      );
    }
    taken.add(targetUrl);
  }
  const states: ResourceState[] = [];
  const destinations = new Map(planned.map((r) => [r.sourceUrl, r]));
  const dialect = target.implementation === "ess" ? "ess" : "css";
  // When durable receipts are available, an older tab's list of names can
  // never authorize sharing, even for the same account pair.
  const recorded = new Set(opts.unshared);
  const recent = pendingMoves.get(target.http);
  // Sharing a folder also shares its listing. An extra child at the destination
  // is not covered by this plan's proof, even if its name looks familiar.
  const otherChildren = new Set<string>();
  const parents = new Set([...present].map((url) => parent(url, target.root)));
  for (const url of present) {
    await pauseIfDue();
    if (folders.has(url)) continue;
    let ancestor = parent(url, target.root);
    while (ancestor !== undefined && !otherChildren.has(ancestor)) {
      otherChildren.add(ancestor);
      ancestor = parent(ancestor, target.root);
    }
  }
  const unshared: string[] = [];
  const separateChildren = new Set<string>();
  const ownedPolicy = ownerPolicy(target.ownerWebId);
  const sourceRules = new Map<string, string>();
  for (const doc of sourceDocs.values()) if (doc) sourceRules.set(doc.url, doc.turtle);
  for (const [index, { resource }] of resources.entries()) {
    await pauseIfDue();
    if (index % 128 === 127) {
      opts.onProgress?.({
        phase: "plan",
        done: index,
        total: resources.length,
        current: resource.sourceUrl,
      });
      opts.signal?.throwIfAborted();
    }
    const unreadable = hasError(resource.sourceUrl, source.root, sourceErrors);
    if (unreadable && !sourceErrors.has(resource.sourceUrl))
      report.push(
        reportItem(
          "acl-unreadable",
          resource.sourceUrl,
          "An ancestor's access controls could not be read; inheritance cannot be proven safe.",
          hasError(resource.sourceUrl, source.root, sourceIntegrityErrors)
            ? ["skip", "abort"]
            : ["owner-only", "skip", "abort"],
        ),
      );
    const sourceEffective = sourceAccess(resource.sourceUrl);
    const sourceMembers =
      unreadable || resource.kind === "resource"
        ? emptyPolicy()
        : effectiveMembers(sourceSystem, resource.sourceUrl, source.root, sourceDocs);
    // ESS may also apply the member rules of the folders above. See effectivePolicy.
    if (
      !unreadable &&
      source.implementation === "ess" &&
      sourceSystem === "acp" &&
      !admits(
        unionPolicies(sourceEffective, ownerPolicy(source.ownerWebId)),
        effectivePolicy(sourceSystem, resource.sourceUrl, source.root, sourceDocs),
        { groups },
      )
    )
      inherited.push(resource.sourceUrl);
    const targetEffective = effectivePolicy(
      targetSystem,
      resource.targetUrl,
      target.root,
      targetDocs,
    );
    const targetHead = targetHeads.get(resource.targetUrl) as Response;
    const exists = targetHead.ok;
    // Contents are proven one by one, but a kept folder's own rules also show their names.
    const noWider = exists && admits(sourceEffective, targetEffective, proof);
    const wider = exists && resource.kind === "container" && !noWider;
    const widerFolder = wider ? { widerFolder: true as const } : {};
    let targetUnreadable = hasError(resource.targetUrl, target.root, targetErrors);
    const targetAcl = targetInventory.get(resource.targetUrl);
    if (targetAcl) {
      try {
        await assertSpecificAccess(
          resource.targetUrl,
          targetAcl,
          targetInventory,
          targetDocs.get(resource.targetUrl),
        );
      } catch {
        targetUnreadable = true;
      }
    }
    const guarded =
      resource.targetUrl === target.root ||
      protectedAuxiliaries.has(resource.targetUrl) ||
      isProfileDocument(target.ownerWebId, resource.targetUrl);
    const keepBoth = resource.besideUrl !== undefined && !targetUnreadable;
    const targetPrivate =
      exists && !guarded && !targetUnreadable && admits(ownedPolicy, targetEffective, proof);
    const targetDocument = targetDocs.get(resource.targetUrl);
    const local = recent?.source === source.http ? recent.rows.get(resource.sourceUrl) : undefined;
    const previous = opts.journal
      ? opts.journal.previous.get(resource.sourceUrl)
      : recorded.has(resource.targetUrl) || local?.stage === "locked"
        ? local
        : undefined;
    const receipt =
      previous?.targetUrl === resource.targetUrl && previous.sourceUrl === resource.sourceUrl
        ? previous
        : undefined;
    const { marked, owned, lock } = ownership(receipt, targetHead, targetAcl, targetDocument);
    const folder = resource.kind === "container";
    const privateLock =
      targetPrivate &&
      strongTag(targetDocument?.etag) &&
      (folder || strongTag(targetHead.headers.get("etag"))) &&
      (await isOwnerLock(target, resource.targetUrl, targetDocument, targetSystem, dialect));
    // An intent does not identify a resource. An empty name with no rule
    // still requires the person's approval and a fresh emptiness check.
    const pending = receipt?.pending === true;
    const needsLock =
      exists &&
      !guarded &&
      !targetUnreadable &&
      !targetDocument &&
      pending &&
      (receipt.stage === "creating" || receipt.stage === "locking") &&
      (!receipt.etag || receipt.etag === targetHead.headers.get("etag")) &&
      (targetPrivate ||
        (targetSystem === "wac" && admits(ownedPolicy, changesOnly(targetEffective), proof))) &&
      (folder
        ? !parents.has(resource.targetUrl)
        : strongTag(targetHead.headers.get("etag")) &&
          targetHead.headers.get("content-length") === "0" &&
          empty.has(resource.sourceUrl));
    // Losing the lock response loses its validator. Even our own marker
    // could have been saved again by the owner. Leave it alone by default.
    const askFinish =
      pending &&
      privateLock &&
      receipt.stage === "locking" &&
      !receipt.aclEtag &&
      !!receipt.marker &&
      (folder ? !parents.has(resource.targetUrl) : marked) &&
      (await isOwnerLock(
        target,
        resource.targetUrl,
        targetDocument,
        targetSystem,
        dialect,
        receipt.marker,
      ));
    const resumeFolder =
      folder &&
      pending &&
      ((privateLock && owned) || needsLock || askFinish) &&
      !otherChildren.has(resource.targetUrl);
    const kept =
      exists &&
      resource.kind === "container" &&
      resource.targetUrl !== target.root &&
      !resumeFolder;
    const canReplace =
      (noWider || needsLock) && strongTag(targetHead.headers.get("etag")) && !targetUnreadable;
    const unchangedCopy = canReplace && owned && unchangedCopies.has(resource.sourceUrl);
    const fillEmpty =
      canReplace &&
      pending &&
      empty.has(resource.sourceUrl) &&
      ((privateLock && owned) || (needsLock && marked));
    if (resource.already) {
      const links = [...(linked.get(resource.sourceUrl) ?? [])].filter(([url, address]) => {
        const destination = destinations.get(url) as PlannedResource;
        return destination.targetUrl !== address || destination.besideUrl;
      });
      if (links.length) resource.links = links;
    }
    if ((needsLock && (resumeFolder || !marked)) || askFinish)
      report.push({
        ...reportItem(
          "target-exists",
          resource.sourceUrl,
          "The earlier move stopped at an empty item. Check that this one belongs to that move before finishing here.",
          askFinish || !marked
            ? ["skip", "per-resource", "abort"]
            : ["per-resource", "skip", "abort"],
          "finish",
        ),
        kind: "finish",
      });
    else if (resumeFolder)
      report.push(
        reportItem(
          "target-exists",
          resource.sourceUrl,
          "This folder is waiting for its sharing from an earlier move.",
          ["acknowledge"],
          "resume",
        ),
      );
    else if (resource.links)
      report.push({
        ...reportItem(
          "target-exists",
          resource.sourceUrl,
          "A link in this file may need to change if another file moves to a different address.",
          canReplace && !guarded ? ["skip", "overwrite", "abort"] : ["skip", "abort"],
          "links",
        ),
        kind: "update-links",
      });
    else if (resource.already)
      report.push(
        reportItem(
          "target-exists",
          resource.sourceUrl,
          `The same file is already at ${resource.targetUrl}, so it is not copied again.`,
          ["acknowledge"],
          "already",
        ),
      );
    else if (guarded)
      report.push({
        ...reportItem(
          "protected-target",
          resource.sourceUrl,
          "The target root and target WebID document are protected. Root merging preserves existing member controls and requires a safety proof.",
          resource.targetUrl === target.root && !targetUnreadable
            ? ["skip", "merge", "abort"]
            : keepBoth
              ? ["per-resource", "skip", "abort"]
              : ["skip", "abort"],
        ),
        ...widerFolder,
      });
    else if (exists)
      report.push({
        ...reportItem(
          "target-exists",
          resource.sourceUrl,
          resource.kind === "container"
            ? "This target container already exists. It and its permissions stay as they are; its contents can be copied into it with their own explicit controls, subject to the safety proof."
            : `A different file is at this path in the target. The source file can be copied to ${resource.besideUrl} with its own controls. Overwrite retains the current permissions and requires a safety proof and ETag.`,
          targetUnreadable
            ? ["skip", "abort"]
            : resource.kind === "container"
              ? ["per-resource", "skip", "abort"]
              : // An empty file where the source has content is what an interrupted copy leaves.
                // Suggest finishing it only where its permissions and ETag allow that.
                unchangedCopy || fillEmpty
                ? ["overwrite", "per-resource", "skip", "abort"]
                : ["per-resource", "skip", "overwrite", "abort"],
        ),
        ...(unchangedCopy ? { unchangedCopy: true as const } : {}),
        ...(resource.kind === "resource"
          ? { dates: { source: dates.get(resource.sourceUrl), target: modified(targetHead) } }
          : {}),
        ...widerFolder,
      });
    if (targetUnreadable)
      report.push(
        reportItem(
          "acl-unreadable",
          resource.sourceUrl,
          "Target access controls are unreadable or shared with another resource. This path cannot be written safely.",
          ["skip", "abort"],
          "target",
        ),
      );
    const sourceDocument = sourceDocs.get(resource.sourceUrl);
    const context: TranslationContext = {
      resourceUrl: resource.sourceUrl,
      sourceOwner: source.ownerWebId,
      targetOwner: target.ownerWebId,
      dropSourceOwner,
      groups,
      targetImplementation: target.implementation,
      sourceRuleTurtle: sourceDocument?.turtle,
      sourceRules,
    };
    const beforeTranslation = report.length;
    if (!kept && !unreadable && sourceSystem !== "unknown" && targetSystem !== "unknown") {
      report.push(...translatePolicy(sourceEffective, targetSystem, context).report);
      if (resource.kind === "container" && !materializeMembers)
        report.push(
          ...translatePolicy(sourceMembers, targetSystem, { ...context, scopeId: "members:" })
            .report,
        );
    }
    if (
      targetSystem === "acp" &&
      !materializeMembers &&
      (unreadable ||
        report.slice(beforeTranslation).some((item) => item.severity === "needs-decision"))
    ) {
      let folder = parent(resource.sourceUrl, source.root);
      while (folder !== undefined && !separateChildren.has(folder)) {
        separateChildren.add(folder);
        folder = parent(folder, source.root);
      }
    }
    if (!kept && materializeMembers && resource.kind === "container") {
      const memberPolicy = sourceDocument && scopePolicy(sourceDocument.policy, "members");
      if (memberPolicy?.grants.length)
        report.push(
          reportItem(
            "inheritance-narrowed",
            resource.sourceUrl,
            "Target ACP inheritance is additive. Use explicit per-resource controls for all existing descendants to preserve WAC replacement or the strictest ESS default-only grant reading; new descendants receive owner access only.",
            ["per-resource", "abort"],
            "",
            sourceDocument?.turtle,
          ),
        );
    }
    let sharing: ResourceState["sharing"] = resumeFolder ? "again" : undefined;
    // Rules somebody else wrote are never replaced. A file without its own can be given some.
    if (
      resource.already &&
      (!receipt?.aclEtag || lock || !targetDocument) &&
      targetPrivate &&
      strongTag(targetHead.headers.get("etag")) &&
      (privateLock || !targetDocument)
    ) {
      const first = translatePolicy(sourceEffective, targetSystem, context).report;
      const widest = Object.fromEntries(
        first
          .filter((item) => item.options.some((option) => option.id === "expand"))
          .map((item) => [item.id, "expand" as const]),
      );
      const { policy } = translatePolicy(sourceEffective, targetSystem, context, widest);
      if (!admits(ownedPolicy, policy, context)) {
        sharing =
          privateLock && owned && pending && receipt.hash === matches.get(resource.sourceUrl)?.hash
            ? "again"
            : "ask";
        if (sharing === "ask") unshared.push(resource.sourceUrl);
      }
    }
    states.push({
      resource: { ...resource },
      sourceEffective,
      sourceMembers,
      sourceDocument,
      sourceVersion: versions.get(resource.sourceUrl),
      reviewed: reviewed.get(resource.sourceUrl),
      match: matches.get(resource.sourceUrl),
      unreadable,
      exists,
      targetDocument,
      targetEffective,
      widerFolder: wider,
      targetPrivate,
      ...(sharing ? { sharing } : {}),
      needsLock,
      leftover: fillEmpty || askFinish || (needsLock && !folder),
      targetEtag: targetHead.headers.get("etag") ?? undefined,
      targetUnreadable,
    });
  }
  for (const state of states) {
    if (
      !separateChildren.has(state.resource.sourceUrl) ||
      (state.exists && state.sharing !== "again")
    )
      continue;
    // ACP membership is additive even for children with their own rules. All
    // existing descendants already receive their full effective policy. Keep
    // future defaults owner-only on these branches, including nested folders.
    state.explicitChildren = true;
    report.push(
      reportItem(
        "inheritance-narrowed",
        state.resource.sourceUrl,
        "A child may have to stay private. Give each item its own permissions so this folder cannot open that child to others.",
        ["per-resource", "abort"],
        "",
        state.sourceDocument?.turtle,
      ),
    );
  }
  for (const [kind, affected, explanation] of [
    [
      "access-grants-dropped",
      accessGrants,
      "Access grants are checked by the old pod's own service, so they cannot be moved.",
    ],
    [
      "inherited-access-dropped",
      inherited,
      "These items have rules of their own. Whether the member rules of the folders above also applied is not established, so only their own rules are carried over.",
    ],
  ] as const)
    if (affected.length)
      report.push({ ...reportItem(kind, source.root, explanation, ["acknowledge"]), affected });
  if (unshared.length)
    report.push({
      ...reportItem(
        "target-exists",
        source.root,
        "The source shared these files, and the target copies are owner-only. No record in this browser shows that an earlier run ended before it shared them.",
        ["owner-only", "per-resource"],
      ),
      id: shareAgainId(source.root),
      kind: "not-shared",
      affected: unshared,
    });
  const agents = [
    ...new Set(
      [...sourceDocs.values()].flatMap((doc) =>
        (doc?.policy.grants ?? [])
          .flatMap((rule) => rule.who.flat())
          .flatMap((subject) => (subject.kind === "agent" ? [subject.webId] : [])),
      ),
    ),
  ];
  if (dropSourceOwner && agents.includes(source.ownerWebId))
    report.push(
      reportItem(
        "source-owner-dropped",
        source.root,
        `${source.ownerWebId} gets no access of its own. ${target.ownerWebId} has full access.`,
        ["acknowledge"],
      ),
    );
  const plan: MigrationPlan = {
    sourceSystem,
    targetSystem,
    resources: planned,
    report: [...new Map(report.map((item) => [item.id, item])).values()],
    agents,
    stats: {
      containers: resources.filter((item) => item.resource.kind === "container").length,
      resources: resources.filter((item) => item.resource.kind === "resource").length,
      bytes: resources
        .filter((item) => item.resource.kind === "resource")
        .reduce((sum, item) => sum + (item.resource.size ?? 0), 0),
      aclDocuments: [...sourceDocs.values()].filter(Boolean).length,
    },
  };
  plans.set(plan, {
    journal: opts.journal,
    sourceSystem,
    targetSystem,
    source,
    target,
    resources: states,
    groups,
    dialect,
    rewriteIris: opts.rewriteIris ?? false,
    rewriteWebId: opts.rewriteWebId ?? false,
    dropSourceOwner,
    snapshot: JSON.stringify(plan),
    targetDocuments: targetDocs,
    checked: targetInventory.checked,
    materializeMembers,
    unmovable,
    unavailable,
  });
  opts.onProgress?.({ phase: "plan", done: resources.length, total: resources.length });
  return plan;
}
export async function planMigration(opts: Parameters<typeof buildPlan>[0]): Promise<MigrationPlan> {
  try {
    return await buildPlan(opts);
  } catch (error) {
    opts.signal?.throwIfAborted();
    if (error instanceof ExportLimitError) throw new InventoryLimitError("old");
    const pause = pauseFor(error);
    if (pause) throw pause;
    if (!(error instanceof ResourceReadError)) throw error;
    return {
      sourceSystem: "unknown",
      targetSystem: "unknown",
      resources: [],
      report: [reportItem("resource-unreadable", error.resourceUrl, error.message, ["abort"])],
      agents: [],
      stats: { containers: 0, resources: 0, bytes: 0, aclDocuments: 0 },
    };
  }
}
/** A file that is copied next to the one that is there: nothing is at its address yet. */
function atNewAddress(state: PlanState, url: string): Partial<ResourceState> {
  return {
    exists: false,
    needsLock: false,
    leftover: false,
    targetPrivate: false,
    targetDocument: state.targetDocuments.get(url),
    targetEffective: effectivePolicy(
      state.targetSystem,
      url,
      state.target.root,
      state.targetDocuments,
    ),
    targetEtag: undefined,
  };
}
/** `leaveOut` names source files, or folders with all they hold; their questions need no answer. */
function* review(
  plan: MigrationPlan,
  answers: Resolutions,
  leaveOut: readonly string[] = [],
): Generator<Progress, ExecutablePlan> {
  const exclusions = new Set(leaveOut);
  const report = plan.report.filter((item) => !isLeftOut(item, exclusions));
  const unasked = new Set(
    plan.report.filter((item) => isLeftOut(item, exclusions)).map((item) => item.id),
  );
  const resolutions = Object.fromEntries(
    Object.entries(answers).filter(([id]) => !unasked.has(id)),
  ) as Resolutions;
  if (Object.values(resolutions).includes("abort"))
    throw new MigrationAborted("Migration aborted during review");
  const state = plans.get(plan);
  if (!state || JSON.stringify(plan) !== state.snapshot)
    throw new PlanBlock("stale", "", "Plan is not an unmodified engine plan");
  const decisions = new Map<string, OptionId>();
  for (const item of report) {
    const resolution = resolutions[item.id];
    if (
      (item.severity === "needs-decision" && !resolution) ||
      (resolution && !item.options.some((option) => option.id === resolution))
    )
      throw new PlanBlock("choice", item.resourceUrl, `Resolve report item: ${item.id}`);
    if (item.severity === "needs-decision")
      decisions.set(`${item.kind}:${item.resourceUrl}`, resolution as OptionId);
  }
  const unknown = plan.sourceSystem === "unknown";
  const { now, deferred } = omissions(plan, resolutions, leaveOut, state.target.root);
  // The caller may change the report or answers at any yield. From this
  // point on, use only the private snapshot and the copied decisions.
  yield { phase: "review", done: 0, total: state.resources.length };
  const placed = withPlaces(JSON.parse(state.snapshot), resolutions);
  const selected: ExecutionState["resources"] = [];
  for (const [index, planned] of state.resources.entries()) {
    const resource = placed.resources[index] as PlannedResource;
    const resourceState: ResourceState = {
      ...planned,
      resource: { ...resource },
      ...(resource.targetUrl === planned.resource.targetUrl
        ? {}
        : atNewAddress(state, resource.targetUrl)),
    };
    const updateLinks = resource.links && !resource.already;
    if (updateLinks) {
      resourceState.match = undefined;
      resourceState.sharing = undefined;
    }
    const protectedDecision = decisions.get(`protected-target:${resource.sourceUrl}`);
    const existingDecision = updateLinks
      ? decisions.get(`update-links:${resource.sourceUrl}`)
      : resource.kind === "resource" &&
          decisions.get(`finish:${resource.sourceUrl}`) === "per-resource"
        ? "overwrite"
        : decisions.get(`target-exists:${resource.sourceUrl}`);
    // An existing container is never written, like the skipped root: only its contents are active.
    // Unlike "skip" this does not cascade; every descendant is still proven against its policies.
    const leftOut = isUnder(resource.sourceUrl, exclusions);
    const translationContext: TranslationContext = {
      resourceUrl: resource.sourceUrl,
      sourceOwner: state.source.ownerWebId,
      targetOwner: state.target.ownerWebId,
      dropSourceOwner: state.dropSourceOwner,
      groups: state.groups,
      targetImplementation: state.target.implementation,
    };
    const translated = translatePolicy(
      resourceState.sourceEffective,
      state.targetSystem,
      translationContext,
      resolutions,
    );
    const descendants =
      resource.kind === "container" && !state.materializeMembers && !resourceState.explicitChildren
        ? translatePolicy(
            resourceState.sourceMembers,
            state.targetSystem,
            { ...translationContext, scopeId: "members:" },
            resolutions,
          )
        : { policy: emptyPolicy(), report: [] };
    const members = descendants.policy;
    // The safety proof bounds access from above. For a reported loss, also
    // check the other direction. A grant covered by another grant loses no
    // access. A genuine gap means that this copy must remain owner-only.
    const inexact = (original: EffectivePolicy, translation: typeof translated) =>
      translation.report.some((item) => item.severity === "needs-decision") &&
      !admits(translation.policy, original, {
        sourceOwner: state.target.ownerWebId,
        targetOwner: state.source.ownerWebId,
        groups: state.groups,
      });
    const privateOnly =
      unknown ||
      resourceState.unreadable ||
      inexact(resourceState.sourceEffective, translated) ||
      inexact(resourceState.sourceMembers, descendants);
    const asMembers: EffectivePolicy = {
      grants: members.grants.map((rule) => ({ ...rule, appliesTo: "members" })),
      denials: members.denials.map((rule) => ({ ...rule, appliesTo: "members" })),
    };
    const policy = privateOnly
      ? ownerPolicy(state.target.ownerWebId, resource.kind === "container")
      : unionPolicies(
          translated.policy,
          asMembers,
          ownerPolicy(state.target.ownerWebId, resource.kind === "container"),
        );
    const isOut = now.has(resource.sourceUrl);
    // An omitted item cannot count as a checked child, even if it
    // matched during planning or still has the previous move's lock.
    if (isOut) resourceState.match = undefined;
    /** Whether anybody besides the new owner, and people in `apart`, may open the copy. */
    const opens = (apart: string[] = []) =>
      (["resource", "members"] as const).some((scope) => {
        const scoped = scopePolicy(policy, scope);
        const grants = scoped.grants.map((rule) => ({
          ...rule,
          who: rule.who.filter(
            (clause) => !clause.some((who) => who.kind === "agent" && apart.includes(who.webId)),
          ),
        }));
        return !admits(
          ownerPolicy(state.target.ownerWebId),
          { ...scoped, grants: grants.filter((rule) => rule.who.length) },
          translationContext,
        );
      });
    // Whoever moves knows their own old account: for them that is not sharing.
    const shared = opens([state.source.ownerWebId]);
    const open = shared || opens();
    const lacksSharing =
      !isOut && (resourceState.targetPrivate || resourceState.needsLock === true);
    // An earlier run may have ended between copying a file and sharing it. Only this app's record
    // of that run tells it from a file that the person made private later.
    const shareOnly =
      lacksSharing &&
      open &&
      (resourceState.sharing === "again" ||
        (resourceState.sharing === "ask" &&
          resolutions[shareAgainId(state.source.root)] === "per-resource"));
    const replaces = existingDecision === "overwrite";
    const kept =
      !isOut &&
      (existingDecision === "per-resource" || resourceState.sharing === "again") &&
      resource.kind === "container" &&
      !resourceState.needsLock &&
      !shareOnly;
    const finishes = replaces && lacksSharing && resourceState.leftover;
    const skip = kept || isOut || (resource.already === true && !shareOnly);
    if (!skip) {
      if (protectedDecision === "merge" && !strongTag(resourceState.targetDocument?.etag))
        throw new PlanBlock(
          "access-version",
          resource.targetUrl,
          "Root merge requires an access-document ETag",
        );
      if (existingDecision === "overwrite" && !strongTag(resourceState.targetEtag))
        throw new PlanBlock(
          "content-version",
          resource.targetUrl,
          "Overwrite requires a content ETag",
        );
    }
    selected.push({
      state: resourceState,
      policy,
      skipped: skip,
      leftOut,
      deferred: deferred.has(resource.sourceUrl),
      keptTarget:
        planned.exists && (isOut || resource.targetUrl !== planned.resource.targetUrl)
          ? planned.resource.targetUrl
          : undefined,
      kept,
      shareOnly,
      finishes,
      opens: open,
      shared,
      privateOnly,
      staysPrivate:
        (privateOnly && !isOut && (!resourceState.exists || resourceState.targetPrivate)) ||
        (lacksSharing &&
          shared &&
          !shareOnly &&
          !finishes &&
          (kept || replaces || resource.already === true)),
      decision: protectedDecision ?? existingDecision,
    });
    yield {
      phase: "review",
      done: index + 1,
      total: state.resources.length,
      current: resource.sourceUrl,
    };
  }
  checkRoomAfterMove(state.checked, selected);
  yield* proveExecutionPhases(state, selected, state.targetDocuments);
  const executable: ExecutablePlan = Object.freeze({
    plan: placed,
    resolutions: Object.freeze({ ...resolutions }),
  });
  executions.set(executable, { state, resources: selected });
  return executable;
}

/** Synchronous entry point for non-interactive callers. The app uses the same review in slices. */
export function finalizePlan(...args: Parameters<typeof review>): ExecutablePlan {
  const work = review(...args);
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}
export function finalizePlanInSteps(
  plan: MigrationPlan,
  answers: Resolutions,
  leaveOut: readonly string[],
  options: WorkOptions,
): Promise<ExecutablePlan> {
  return runInSlices(review(plan, answers, [...leaveOut]), options);
}

type Entry = ExecutionState["resources"][number];

/** Account for missing profile probes and listed names exactly once, even on a resume. */
export function checkRoomAfterMove(checked: ReadonlySet<string>, entries: Entry[]) {
  let count = checked.size;
  for (const entry of entries)
    if (!entry.skipped && !checked.has(entry.state.resource.targetUrl)) count++;
  checkCapacity(count);
}

/**
 * Replay in executor order. Only the resource and its descendants consult a changed
 * document. Keep all present descendants, including those with their own policies:
 * an ACP member rule still reaches them and replacing an ACR can remove a denial.
 */
export function* proveExecutionPhases(
  state: PlanState,
  selected: ExecutionState["resources"],
  targetDocuments: ReadonlyMap<string, AccessDocument | undefined>,
): Generator<Progress, void> {
  const active = selected.filter((entry) => !entry.skipped);
  const documents = new Map<string, Pick<AccessDocument, "policy"> | undefined>(targetDocuments);
  const context = {
    sourceOwner: state.source.ownerWebId,
    targetOwner: state.target.ownerWebId,
    groups: state.groups,
  };
  const owner = ownerPolicy(state.target.ownerWebId);
  const folderLock = ownerPolicy(state.target.ownerWebId, true);
  const affected = new Map<string, Entry[]>();
  function add(entry: Entry) {
    let url: string | undefined = entry.state.resource.targetUrl;
    while (url !== undefined) {
      const entries = affected.get(url);
      if (entries) entries.push(entry);
      else affected.set(url, [entry]);
      url = parent(url, state.target.root);
    }
  }
  const prove = (entry: Entry, created = false) => {
    const url = entry.state.resource.targetUrl;
    const actual = effectivePolicy(state.targetSystem, url, state.target.root, documents);
    // WAC inherited Read on a new, still empty item gives away only its name.
    const shown = state.targetSystem === "wac" && created && !documents.get(url);
    let reason: "permissions" | "control" = "permissions";
    try {
      assertNotWider(
        entry.privateOnly ? owner : entry.state.sourceEffective,
        shown ? changesOnly(actual) : actual,
        context,
      );
      reason = "control";
      assertNotWider(actual, owner);
    } catch (error) {
      const message = (error as TypeError).message;
      throw new PlanBlock(
        message === "Access proof is too complex" ? "complex" : reason,
        url,
        message,
      );
    }
  };
  const containers = active
    .filter((entry) => entry.state.resource.kind === "container")
    .sort((a, b) => a.state.resource.targetUrl.length - b.state.resource.targetUrl.length);
  const files = active.filter((entry) => entry.state.resource.kind === "resource");
  const grants = active
    .filter(getsSharing)
    .sort((a, b) => b.state.resource.targetUrl.length - a.state.resource.targetUrl.length);
  const needsLock = (e: Entry) => !e.state.exists || e.state.needsLock;
  const total = active.length + grants.length + active.filter(needsLock).length;
  let done = 0;
  const progress = (entry: Entry): Progress => ({
    phase: "prove",
    done,
    total,
    current: entry.state.resource.targetUrl,
  });
  function* replace(entry: Entry, policy: EffectivePolicy) {
    const url = entry.state.resource.targetUrl;
    documents.set(url, { policy });
    for (const other of affected.get(url) as Entry[]) {
      prove(other);
      yield progress(other);
    }
    done++;
    yield progress(entry);
  }
  for (const entry of active) {
    if (needsLock(entry)) continue;
    add(entry);
    prove(entry);
    done++;
    yield progress(entry);
  }
  for (const entry of [...containers, ...files]) {
    if (!needsLock(entry)) continue;
    add(entry);
    prove(entry, true);
    done++;
    yield progress(entry);
    yield* replace(entry, entry.state.resource.kind === "container" ? folderLock : owner);
  }
  for (const entry of grants) {
    yield* replace(
      entry,
      entry.decision === "merge"
        ? unionPolicies(
            (entry.state.targetDocument as AccessDocument).policy,
            scopePolicy(entry.policy, "resource"),
          )
        : entry.policy,
    );
  }
}
