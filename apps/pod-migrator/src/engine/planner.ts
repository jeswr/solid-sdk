// AUTHORED-BY Codex GPT-6
import { assertWithinPodScope, isWithinPodScope, normalizePodBase } from "@jeswr/guarded-fetch";
import { inventoryPod } from "@jeswr/pod-export";
import { Container, Group } from "@solid/object";
import { DataFactory } from "n3";
import { detectAccessSystem, readAccess } from "./access.js";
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
import { ResourceReadError } from "./resource-body.js";
import { type AcpDialect, isPolicyTooComplex } from "./systems/acp.js";
import { assertSpecificAccess, targetAccessLinks } from "./target-access.js";
import { isMovableName, targetUrlFor } from "./target-url.js";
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
  targetDocument?: AccessDocument;
  targetEffective: EffectivePolicy;
  targetEtag?: string;
  targetUnreadable: boolean;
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
  }[];
}
/** Kinds whose "skip" leaves out the item itself, and everything in it when it is a folder. */
const SKIPS_CONTENT = new Set<string>([
  "acl-unreadable",
  "too-complex",
  "protected-target",
  "target-exists",
  "name-conflict",
]);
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
function decisionFor(
  plan: MigrationPlan,
  resolutions: Resolutions,
  url: string,
  kind: string,
): OptionId | undefined {
  const item = plan.report.find((item) => item.resourceUrl === url && item.kind === kind);
  return item && resolutions[item.id];
}
async function buildPlan(opts: {
  source: PodSide;
  target: PodSide;
  targetContainer?: string;
  rewriteIris?: boolean;
  /** Replace the source owner's WebID with the target owner's inside linked data. */
  rewriteWebId?: boolean;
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
  const inventory = await inventoryPod({
    root: source.root,
    fetch: async (input, init) => {
      // The shared inventory transport passes only checked primitive URL strings.
      const url = input as string;
      return requireOk(await source.http.head(url, { signal: init?.signal ?? undefined }), url);
    },
    signal: opts.signal,
    maxDepth: Number.MAX_SAFE_INTEGER,
    directChildren: true,
    skipAuxiliaries: true,
    failFast: true,
    numericContentLength: true,
    onHead: (head, url) => aclUrls.set(url, aclLink(head, url, source.root)),
    readMembers: async (url) => {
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
        });
    },
    onSkipAuxiliary: (url, advertised) =>
      report.push(
        reportItem(
          "metadata-skipped",
          url,
          advertised
            ? "Advertised auxiliary metadata is translated separately and never copied as content."
            : "Auxiliary access or description metadata is translated separately and never copied as content.",
          ["acknowledge"],
        ),
      ),
    onProgress: (progress) => opts.onProgress?.({ phase: "crawl", ...progress }),
  });
  const resources = inventory.resources.map((item) => {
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
  for (const item of resources) {
    let url: string | undefined = item.resource.targetUrl;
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
  }
  if (
    destination !== target.root &&
    !(targetHeads.get(parent(destination, target.root) as string) as Response).ok
  )
    throw new TypeError("Target container parent must already exist");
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
    const otherForm = kind === "container" ? targetUrl.slice(0, -1) : `${targetUrl}/`;
    if (
      targetUrl !== target.root &&
      (taken.has(targetUrl) ||
        present.has(otherForm) ||
        (kind === "resource" && folders.has(otherForm)))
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
  const hasError = (url: string, root: string, errors: Set<string>) => {
    let current: string | undefined = url;
    while (current !== undefined) {
      if (errors.has(current)) return true;
      current = parent(current, root);
    }
    return false;
  };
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
    const sourceEffective = unreadable
      ? emptyPolicy()
      : effectivePolicy(
          sourceSystem,
          resource.sourceUrl,
          source.root,
          sourceDocs,
          source.implementation,
        );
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
    const noWider =
      exists &&
      admits(sourceEffective, targetEffective, {
        sourceOwner: source.ownerWebId,
        targetOwner: target.ownerWebId,
        groups,
      });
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
    if (
      resource.targetUrl === target.root ||
      protectedAuxiliaries.has(resource.targetUrl) ||
      isProfileDocument(target.ownerWebId, resource.targetUrl)
    )
      report.push({
        ...reportItem(
          "protected-target",
          resource.sourceUrl,
          "The target root and target WebID document are protected. Root merging preserves existing member controls and requires a safety proof.",
          resource.targetUrl === target.root && !targetUnreadable
            ? ["skip", "merge", "abort"]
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
            : "This target path already exists. Overwrite retains its current permissions and requires a safety proof and ETag.",
          targetUnreadable
            ? ["skip", "abort"]
            : resource.kind === "container"
              ? wider
                ? ["skip", "per-resource", "abort"]
                : ["per-resource", "skip", "abort"]
              : // An empty file where the source has content is what an interrupted copy leaves.
                // Suggest finishing it only where its permissions and ETag allow that.
                noWider &&
                  targetHead.headers.get("etag") &&
                  targetHead.headers.get("content-length") === "0" &&
                  resource.size
                ? ["overwrite", "skip", "abort"]
                : ["skip", "overwrite", "abort"],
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
    states.push({
      resource,
      sourceEffective,
      sourceMembers,
      sourceDocument,
      unreadable,
      exists,
      targetDocument: targetDocs.get(resource.targetUrl),
      targetEffective,
      widerFolder: wider,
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
  const dialect = target.implementation === "ess" ? "ess" : "css";
  const plan: MigrationPlan = {
    sourceSystem,
    targetSystem,
    resources: resources.map((item) => item.resource),
    report: [...new Map(report.map((item) => [item.id, item])).values()],
    agents: [
      ...new Set(
        [...sourceDocs.values()].flatMap((doc) =>
          (doc?.policy.grants ?? [])
            .flatMap((rule) => rule.who.flat())
            .flatMap((subject) => (subject.kind === "agent" ? [subject.webId] : [])),
        ),
      ),
    ],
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
/** `leaveOut` names source files, or folders with all they hold; their questions need no answer. */
export function finalizePlan(
  plan: MigrationPlan,
  answers: Resolutions,
  leaveOut: readonly string[] = [],
): ExecutablePlan {
  const left = (url: string) =>
    leaveOut.some((out) => url === out || (out.endsWith("/") && url.startsWith(out)));
  const report = plan.report.filter((item) => !left(item.resourceUrl));
  const unasked = new Set(
    plan.report.filter((item) => left(item.resourceUrl)).map((item) => item.id),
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
  const selected = state.resources.map((resourceState) => {
    const { resource } = resourceState;
    const related = plan.report.filter((item) => item.resourceUrl === resource.sourceUrl);
    const protectedDecision = decisionFor(
      plan,
      resolutions,
      resource.sourceUrl,
      "protected-target",
    );
    const existingDecision = decisionFor(plan, resolutions, resource.sourceUrl, "target-exists");
    // An existing container is never written, like the skipped root: only its contents are active.
    // Unlike "skip" this does not cascade; every descendant is still proven against its policies.
    const keptContainer = existingDecision === "per-resource";
    const leftOut = left(resource.sourceUrl);
    const skip =
      leftOut ||
      keptContainer ||
      state.resources.some(
        (ancestor) =>
          ancestor.resource.kind === "container" &&
          ancestor.resource.targetUrl !== state.target.root &&
          ancestor !== resourceState &&
          resource.sourceUrl.startsWith(ancestor.resource.sourceUrl) &&
          plan.report.some(
            (item) =>
              item.resourceUrl === ancestor.resource.sourceUrl &&
              SKIPS_CONTENT.has(item.kind) &&
              resolutions[item.id] === "skip",
          ),
      ) ||
      related.some((item) => SKIPS_CONTENT.has(item.kind) && resolutions[item.id] === "skip");
    const translationContext: TranslationContext = {
      resourceUrl: resource.sourceUrl,
      sourceOwner: state.source.ownerWebId,
      targetOwner: state.target.ownerWebId,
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
      decision: protectedDecision ?? existingDecision,
    };
  });
  proveExecutionPhases(state, selected, state.targetDocuments);
  const executable: ExecutablePlan = Object.freeze({
    plan: structuredClone(plan),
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
  const prove = () => {
    for (const entry of present) {
      const actual = effectivePolicy(
        state.targetSystem,
        entry.state.resource.targetUrl,
        state.target.root,
        documents,
      );
      assertNotWider(entry.state.sourceEffective, actual, context);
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
    prove(); // Empty creation, including any pre-existing orphan access document.
    documents.set(entry.state.resource.targetUrl, {
      policy: ownerPolicy(state.target.ownerWebId, entry.state.resource.kind === "container"),
    });
    prove(); // Lock, before any descendant creation or content copy.
  }
  for (const entry of active
    .filter((entry) => entry.decision !== "overwrite")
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
