// AUTHORED-BY Codex GPT-6
import { assertWithinPodScope, isWithinPodScope, normalizePodBase } from "@jeswr/guarded-fetch";
import { inventoryPod } from "@jeswr/pod-export";
import { Container, Group } from "@solid/object";
import { DataFactory } from "n3";
import { detectAccessSystem, isOwnLock, readAccess } from "./access.js";
import { type MovedContent, movedContent } from "./content.js";
import {
  isLeftOut,
  isUnder,
  nameBefore,
  nameBeside,
  notCopied,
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
import { ResourceReadError, readResourceBytes } from "./resource-body.js";
import { linkedDocuments } from "./rewrite.js";
import { type AcpDialect, isPolicyTooComplex } from "./systems/acp.js";
import { assertSpecificAccess, targetAccessLinks } from "./target-access.js";
import { isMovableName, isReservedName, reservedNames, targetUrlFor } from "./target-url.js";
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
}
export interface PlanState {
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
  materializeMembers: boolean;
  /** Source items whose names cannot be asked for, or cannot exist in the target. */
  unmovable: string[];
}
export interface ExecutionState {
  state: PlanState;
  resources: {
    state: ResourceState;
    policy: EffectivePolicy;
    decision?: OptionId;
    skipped: boolean;
    leftOut: boolean;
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
function decisionFor(
  plan: MigrationPlan,
  resolutions: Resolutions,
  url: string,
  kind: string,
): OptionId | undefined {
  const item = plan.report.find(
    (item) => item.resourceUrl === url && item.kind === kind && item.severity === "needs-decision",
  );
  return item && resolutions[item.id];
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
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
}): Promise<MigrationPlan> {
  const source = bound(opts.source);
  const target = bound(opts.target);
  const destination = assertWithinPodScope(target.root, opts.targetContainer ?? target.root);
  if (!destination.endsWith("/")) throw new TypeError("Target container must end with a slash");
  if (isWithinPodScope(source.root, destination) || isWithinPodScope(target.root, source.root))
    throw new TypeError("Source and target pods must be disjoint");
  const report: MigrationPlan["report"] = [];
  const aclUrls = new Map<string, string | undefined>();
  const unmovable: string[] = [];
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
      // The shared inventory transport passes only checked primitive URL strings.
      const url = names.real(input as string);
      const head = requireOk(
        await source.http.head(url, { signal: init?.signal ?? undefined }),
        url,
      );
      // The transport has checked that the answer is from `url`, which the inventory doesn't know.
      return url === input ? head : new Response(null, { headers: head.headers });
    },
    signal: opts.signal,
    maxDepth: Number.MAX_SAFE_INTEGER,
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
    onProgress: ({ current, ...progress }) =>
      opts.onProgress?.({ phase: "crawl", ...progress, current: current && names.real(current) }),
  });
  const listed = inventory.resources
    .map((item) => ({ ...item, url: names.real(item.url) }))
    .filter(({ url }) => {
      if (!auxiliary.has(url)) return true;
      skippedAuxiliary(url, true);
      return false;
    });
  const resources = listed.map((item) => {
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
    return { resource, acl: aclUrls.get(item.url) };
  });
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
  for (const doc of sourceDocs.values())
    for (const subject of doc?.policy.grants.flatMap((rule) => rule.who.flat()) ?? [])
      if (subject.kind === "group" && !groups.has(subject.group)) {
        const documentUrl = subject.group.split("#")[0] as string;
        if (!isWithinPodScope(source.root, documentUrl) || !source.publicHttp) continue;
        try {
          const dataset = await parse(
            requireOk(
              await source.publicHttp.get(documentUrl, {
                accept: "text/turtle",
                signal: opts.signal,
              }),
            ),
            documentUrl,
            source.publicHttp,
            opts.signal,
            true,
          );
          groups.set(subject.group, [...new Group(subject.group, dataset, DataFactory).hasMember]);
        } catch {
          opts.signal?.throwIfAborted();
        }
      }
  const targetInventory = await targetAccessLinks(target, opts.signal);
  const present = new Set(targetInventory.keys());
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
            targetDocs.set(
              url,
              await readAccess(target, url, targetSystem, opts.signal, undefined, true),
            );
          } catch {
            opts.signal?.throwIfAborted();
            targetErrors.add(url);
          }
      }
      url = parent(url, target.root);
    }
    return targetHeads.get(address) as Response;
  };
  const dropSourceOwner = opts.leaving === true && source.ownerWebId !== target.ownerWebId;
  const proof = { sourceOwner: source.ownerWebId, targetOwner: target.ownerWebId, groups };
  const sourceAccess = (url: string): EffectivePolicy =>
    hasError(url, source.root, sourceErrors)
      ? emptyPolicy()
      : effectivePolicy(sourceSystem, url, source.root, sourceDocs, source.implementation);
  const planned = resources.map((item) => item.resource);
  const held = Map.groupBy(planned, (resource) => parent(resource.sourceUrl, source.root));
  const placeOf = new Map<string, PlannedResource>();
  const bare = (url: string) => (url.endsWith("/") ? url.slice(0, -1) : url);
  const otherForm = (url: string) => (url.endsWith("/") ? bare(url) : `${url}/`);
  /** Where an item goes in its folder. No server but Inrupt's can hold a name with such an ending. */
  const placeIn = (url: string, holder: string, place: string): string => {
    const wanted = targetUrlFor(url, holder, place);
    if (target.implementation === "ess" || !isReservedName(wanted)) return wanted;
    const taken = new Set(
      (held.get(holder) as PlannedResource[]).map((sibling) =>
        bare(targetUrlFor(sibling.sourceUrl, holder, place)),
      ),
    );
    let free = withoutReservedEnding(wanted);
    for (let attempt = 1; taken.has(bare(free)); attempt++)
      free = nameBeside(withoutReservedEnding(wanted), attempt);
    return free;
  };
  /** Names next to an item's place that nothing else in this plan wants, in order. */
  function* namesBeside(resource: PlannedResource): Generator<string, never> {
    const wanted = resource.targetUrl;
    const holder = parent(resource.sourceUrl, source.root) as string;
    const place = placeOf.get(holder)?.targetUrl as string;
    const used = new Set(
      (held.get(holder) as PlannedResource[])
        .filter((sibling) => sibling !== resource)
        .flatMap((sibling) => [
          placeIn(sibling.sourceUrl, holder, place),
          sibling.targetUrl,
          sibling.besideUrl ?? "",
        ])
        .map(bare),
    );
    for (let attempt = 1; ; attempt++) {
      const url = nameBeside(wanted, attempt);
      if (!used.has(bare(url)) && !present.has(otherForm(url))) yield url;
    }
  }
  /**
   * Whether the old folder's contents can go into a folder that is there: nobody may be able to
   * change more in it than before, and each item must be able to have its own rules. That others
   * can see the names in it is for the person to accept.
   */
  const canHold = (folder: string, url: string): boolean => {
    // Rules that can't be read are a question of their own.
    if (hasError(url, target.root, targetErrors)) return true;
    // In WAC an item's own rules replace the folder's, which count only while the item is new and
    // empty. In ACP the folder's rules for its members are always added.
    const replaced = targetSystem === "wac";
    const members = effectiveMembers(targetSystem, url, target.root, targetDocs);
    const passedOn = replaced ? changesOnly(members) : members;
    const contents = replaced
      ? (held.get(folder) ?? [])
      : planned.filter((item) => item.sourceUrl.startsWith(folder) && item.sourceUrl !== folder);
    const own = effectivePolicy(targetSystem, url, target.root, targetDocs);
    return (
      admits(sourceAccess(folder), changesOnly(own), proof) &&
      contents.every((item) => admits(sourceAccess(item.sourceUrl), passedOn, proof))
    );
  };
  // Folders first: what is in them follows.
  for (const resource of planned) {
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
    if (resource.kind !== "container") continue;
    placeOf.set(resource.sourceUrl, resource);
    if (resource.targetUrl === target.root) continue;
    const wanted = resource.targetUrl;
    const beside = namesBeside(resource);
    while ((await visit(resource.targetUrl)).ok && !canHold(resource.sourceUrl, resource.targetUrl))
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
    throw new TypeError("Target container parent must already exist");
  const content: MovedContent = {
    source,
    target,
    rewriteIris: opts.rewriteIris ?? false,
    rewriteWebId: opts.rewriteWebId ?? false,
    places: new Map(planned.map((resource) => [resource.sourceUrl, resource.targetUrl])),
    signal: opts.signal,
    onGraphProofOnly: () => {}, // Only compared here. The copy reads it again, and says so.
  };
  const planAt = new Map([...content.places].map(([from, to]) => [to, from]));
  /** Whether the new pod's file is this very file, or an empty one an interrupted run left. */
  const compare = async (from: string, to: string): Promise<"same" | "empty" | "different"> => {
    const holds = (there: Response, expected: Uint8Array) =>
      readResourceBytes(there, to, { expected }).then(
        () => true,
        () => false,
      );
    try {
      // What a file says about itself is about the place it is in.
      const places = new Map([...content.places, [from, to]]);
      const { bytes, contentType } = await movedContent(from, to, { ...content, places });
      const length = (targetHeads.get(to) as Response).headers.get("content-length");
      if (length === "0" && bytes.length) return "empty";
      const there = await target.http.get(to, { accept: contentType, signal: opts.signal });
      if (await holds(there.clone(), bytes)) return "same";
      if (!content.rewriteIris) return "different";
      // An earlier run may have put what it links to under a name beside another file.
      for (const address of await linkedDocuments(there, to)) {
        const item = planAt.get(nameBefore(address) ?? "");
        if (item !== undefined && item !== from && !planAt.has(address)) places.set(item, address);
      }
      const again = await movedContent(from, to, { ...content, places });
      const response = await target.http.get(to, { accept: contentType, signal: opts.signal });
      return (await holds(response, again.bytes)) ? "same" : "different";
    } catch {
      opts.signal?.throwIfAborted();
      return "different"; // Nothing is lost by keeping both.
    }
  };
  const empty = new Set<string>();
  for (const [index, resource] of planned.entries()) {
    if (
      resource.kind !== "resource" ||
      !(await visit(resource.targetUrl)).ok ||
      hasError(resource.targetUrl, target.root, targetErrors)
    )
      continue;
    opts.onProgress?.({
      phase: "plan",
      done: index,
      total: planned.length,
      current: resource.sourceUrl,
    });
    const found = await compare(resource.sourceUrl, resource.targetUrl);
    if (found === "empty") empty.add(resource.sourceUrl);
    if (found === "same") resource.already = true;
    const beside = namesBeside(resource);
    while (!resource.already && !resource.besideUrl) {
      const url = beside.next().value;
      if (!(await visit(url)).ok) resource.besideUrl = url;
      else if ((await compare(resource.sourceUrl, url)) === "same") {
        // An earlier run kept both.
        resource.targetUrl = url;
        resource.already = true;
      }
    }
  }
  for (const [url, head] of targetHeads) {
    const acl = aclLink(head, url, target.root);
    if (acl) targetInventory.set(url, acl);
  }
  const protectedAuxiliaries = new Set([
    ...targetInventory.values(),
    ...[...targetHeads].flatMap(([url, response]) => [
      ...links(response, url, "acl"),
      ...links(response, url, "describedby"),
    ]),
  ]);
  const folders = new Set(resources.map((item) => item.resource.targetUrl));
  const taken = new Set<string>();
  const conflicted: string[] = [];
  for (const { resource } of resources) {
    const { sourceUrl, targetUrl, kind } = resource;
    // Everything inside a folder that can't be copied goes with it, without another question.
    if (conflicted.some((folder) => sourceUrl.startsWith(folder))) continue;
    if (
      targetUrl !== target.root &&
      (taken.has(targetUrl) ||
        present.has(otherForm(targetUrl)) ||
        (kind === "resource" && folders.has(otherForm(targetUrl))))
    ) {
      if (kind === "container") conflicted.push(sourceUrl);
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
  const dialect = target.implementation === "ess" ? "ess" : "css";
  const recorded = new Set(opts.unshared);
  const unshared: string[] = [];
  const owned = ownerPolicy(target.ownerWebId);
  for (const { resource } of resources) {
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
    // Never written, so nothing about its own or its members' translation is left to decide.
    const kept = exists && resource.kind === "container" && resource.targetUrl !== target.root;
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
    if (resource.already)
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
                noWider && targetHead.headers.get("etag") && empty.has(resource.sourceUrl)
                ? ["overwrite", "per-resource", "skip", "abort"]
                : ["per-resource", "skip", "overwrite", "abort"],
        ),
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
      sourceRules: new Map(
        [...sourceDocs.values()]
          .filter((doc): doc is AccessDocument => !!doc)
          .map((doc) => [doc.url, doc.turtle]),
      ),
    };
    if (!kept && !unreadable && sourceSystem !== "unknown" && targetSystem !== "unknown") {
      report.push(...translatePolicy(sourceEffective, targetSystem, context).report);
      if (resource.kind === "container" && !materializeMembers)
        report.push(
          ...translatePolicy(sourceMembers, targetSystem, { ...context, scopeId: "members:" })
            .report,
        );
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
    const targetPrivate =
      exists && !guarded && !targetUnreadable && admits(owned, targetEffective, proof);
    const targetDocument = targetDocs.get(resource.targetUrl);
    const locked =
      targetPrivate &&
      targetDocument !== undefined &&
      targetDocument.etag !== null &&
      targetHead.headers.has("etag") &&
      resource.kind === "resource" &&
      (await isOwnLock(target, resource.targetUrl, targetDocument, targetSystem, dialect));
    let sharing: ResourceState["sharing"];
    // Rules somebody else wrote are never replaced. A file without its own can be given some.
    if (
      resource.already &&
      targetPrivate &&
      targetHead.headers.has("etag") &&
      (locked || !targetDocument)
    ) {
      const first = translatePolicy(sourceEffective, targetSystem, context).report;
      const widest = Object.fromEntries(
        first
          .filter((item) => item.options.some((option) => option.id === "expand"))
          .map((item) => [item.id, "expand" as const]),
      );
      const { policy } = translatePolicy(sourceEffective, targetSystem, context, widest);
      if (!admits(owned, policy, context)) {
        sharing = locked && recorded.has(resource.targetUrl) ? "again" : "ask";
        if (sharing === "ask") unshared.push(resource.sourceUrl);
      }
    }
    states.push({
      resource,
      sourceEffective,
      sourceMembers,
      sourceDocument,
      unreadable,
      exists,
      targetDocument,
      targetEffective,
      widerFolder: wider,
      targetPrivate,
      ...(sharing ? { sharing } : {}),
      leftover: locked && empty.has(resource.sourceUrl),
      targetEtag: targetHead.headers.get("etag") ?? undefined,
      targetUnreadable,
    });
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
    materializeMembers,
    unmovable,
  });
  opts.onProgress?.({ phase: "plan", done: resources.length, total: resources.length });
  return plan;
}
export async function planMigration(opts: Parameters<typeof buildPlan>[0]): Promise<MigrationPlan> {
  try {
    return await buildPlan(opts);
  } catch (error) {
    opts.signal?.throwIfAborted();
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
export function finalizePlan(
  plan: MigrationPlan,
  answers: Resolutions,
  leaveOut: readonly string[] = [],
): ExecutablePlan {
  const report = plan.report.filter((item) => !isLeftOut(item, leaveOut));
  const unasked = new Set(
    plan.report.filter((item) => isLeftOut(item, leaveOut)).map((item) => item.id),
  );
  const resolutions = Object.fromEntries(
    Object.entries(answers).filter(([id]) => !unasked.has(id)),
  ) as Resolutions;
  if (Object.values(resolutions).includes("abort"))
    throw new MigrationAborted("Migration aborted during review");
  const state = plans.get(plan);
  if (!state || JSON.stringify(plan) !== state.snapshot)
    throw new TypeError("Plan is not an unmodified engine plan");
  for (const item of report) {
    const resolution = resolutions[item.id];
    if (
      (item.severity === "needs-decision" && !resolution) ||
      (resolution && !item.options.some((option) => option.id === resolution))
    )
      throw new TypeError(`Resolve report item: ${item.id}`);
  }
  const unknown = plan.sourceSystem === "unknown";
  const placed = withPlaces(plan, resolutions);
  const out = notCopied(plan, resolutions, leaveOut, state.target.root);
  const selected = state.resources.map((planned, index): ExecutionState["resources"][number] => {
    const resource = placed.resources[index] as PlannedResource;
    const resourceState: ResourceState =
      resource.targetUrl === planned.resource.targetUrl
        ? planned
        : { ...planned, resource, ...atNewAddress(state, resource.targetUrl) };
    const protectedDecision = decisionFor(
      plan,
      resolutions,
      resource.sourceUrl,
      "protected-target",
    );
    const existingDecision = decisionFor(plan, resolutions, resource.sourceUrl, "target-exists");
    // An existing container is never written, like the skipped root: only its contents are active.
    // Unlike "skip" this does not cascade; every descendant is still proven against its policies.
    const kept = existingDecision === "per-resource" && resource.kind === "container";
    const leftOut = isUnder(resource.sourceUrl, leaveOut);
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
      plan.targetSystem,
      translationContext,
      resolutions,
    ).policy;
    const members =
      resource.kind === "container" && !state.materializeMembers
        ? translatePolicy(
            resourceState.sourceMembers,
            plan.targetSystem,
            { ...translationContext, scopeId: "members:" },
            resolutions,
          ).policy
        : emptyPolicy();
    const asMembers: EffectivePolicy = {
      grants: members.grants.map((rule) => ({ ...rule, appliesTo: "members" })),
      denials: members.denials.map((rule) => ({ ...rule, appliesTo: "members" })),
    };
    const policy =
      unknown || resourceState.unreadable
        ? ownerPolicy(state.target.ownerWebId, resource.kind === "container")
        : unionPolicies(
            translated,
            asMembers,
            ownerPolicy(state.target.ownerWebId, resource.kind === "container"),
          );
    const isOut = out.has(resource.sourceUrl);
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
    const lacksSharing = !isOut && resourceState.targetPrivate;
    // An earlier run may have ended between copying a file and sharing it. Only this app's record
    // of that run tells it from a file that the person made private later.
    const shareOnly =
      lacksSharing &&
      opens() &&
      (resourceState.sharing === "again" ||
        (resourceState.sharing === "ask" &&
          resolutions[shareAgainId(state.source.root)] === "per-resource"));
    const replaces = existingDecision === "overwrite";
    const finishes = replaces && lacksSharing && resourceState.leftover;
    const skip = kept || isOut || (resource.already === true && !shareOnly);
    if (!skip) {
      if (protectedDecision === "merge" && !resourceState.targetDocument?.etag)
        throw new TypeError("Root merge requires an access-document ETag");
      if (existingDecision === "overwrite" && !resourceState.targetEtag)
        throw new TypeError("Overwrite requires a content ETag");
    }
    return {
      state: resourceState,
      policy,
      skipped: skip,
      leftOut,
      kept,
      shareOnly,
      finishes,
      opens: opens(),
      shared,
      staysPrivate:
        lacksSharing &&
        shared &&
        !shareOnly &&
        !finishes &&
        (kept || replaces || resource.already === true),
      decision: protectedDecision ?? existingDecision,
    };
  });
  proveExecutionPhases(state, selected, state.targetDocuments);
  const executable: ExecutablePlan = Object.freeze({
    plan: structuredClone(placed),
    resolutions: Object.freeze({ ...resolutions }),
  });
  executions.set(executable, { state, resources: structuredClone(selected) });
  return executable;
}

export function proveExecutionPhases(
  state: PlanState,
  selected: ExecutionState["resources"],
  targetDocuments: ReadonlyMap<string, AccessDocument | undefined>,
): void {
  // Replay the executor's access-document mutations. Replacing a document removes
  // ALL its old grants, denials and exclusions from every descendant's proof.
  const active = selected.filter((entry) => !entry.skipped);
  const documents = new Map<string, Pick<AccessDocument, "policy"> | undefined>(targetDocuments);
  const present = new Set(active.filter((entry) => entry.state.exists));
  const context = {
    sourceOwner: state.source.ownerWebId,
    targetOwner: state.target.ownerWebId,
    groups: state.groups,
  };
  const prove = (created?: ExecutionState["resources"][number]) => {
    for (const entry of present) {
      const actual = effectivePolicy(
        state.targetSystem,
        entry.state.resource.targetUrl,
        state.target.root,
        documents,
      );
      // A new, still empty item under a folder that shows its contents gives away only its name.
      const own = documents.get(entry.state.resource.targetUrl);
      const shown = state.targetSystem === "wac" && entry === created && !own;
      assertNotWider(entry.state.sourceEffective, shown ? changesOnly(actual) : actual, context);
      assertNotWider(actual, ownerPolicy(state.target.ownerWebId));
    }
  };
  prove();
  const containers = active
    .filter((entry) => entry.state.resource.kind === "container")
    .sort((a, b) => a.state.resource.targetUrl.length - b.state.resource.targetUrl.length);
  const files = active.filter((entry) => entry.state.resource.kind === "resource");
  for (const entry of [...containers, ...files]) {
    if (entry.state.exists) continue;
    present.add(entry);
    prove(entry); // Empty creation, including any pre-existing orphan access document.
    documents.set(entry.state.resource.targetUrl, {
      policy: ownerPolicy(state.target.ownerWebId, entry.state.resource.kind === "container"),
    });
    prove(); // Lock, before any descendant creation or content copy.
  }
  for (const entry of active
    .filter(getsSharing)
    .sort((a, b) => b.state.resource.targetUrl.length - a.state.resource.targetUrl.length)) {
    documents.set(entry.state.resource.targetUrl, {
      policy:
        entry.decision === "merge"
          ? unionPolicies(
              (entry.state.targetDocument as AccessDocument).policy,
              scopePolicy(entry.policy, "resource"),
            )
          : entry.policy,
    });
    prove(); // Grant bottom up; validate all resources, not only the changed node.
  }
}
