// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Bounded BFS ported from apps/access-manager/src/lib/storage-walk.ts; ACL resolution
// ported from apps/access-manager/src/lib/acl.ts (readEffectiveAcl).
import { RdfFetchError, SUPPORTED_RDF_MEDIA_TYPES } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { containedResources } from "@jeswr/ldp-container";
import { type EffectivePolicy, type PodImplementation, readWac } from "@jeswr/pod-access";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import type { DatasetCore, Term } from "@rdfjs/types";
import { AclResource } from "@solid/object";
import { DataFactory } from "n3";
import { refusalOf, wacView } from "@/lib/wac-view";
import { classificationForType, classifySubject } from "../model/classify";
import { type Classification, classificationForClass } from "../model/domains";
import { primarySubject, readResource, subjectOf } from "../model/rdf";
import type { RegisteredLocation } from "../model/type-index";
import { addsUp, readAcpPolicy } from "./acp-rules";
import { aggregateHoldings, classifyAgent } from "./aggregate";
import { classifyDriveEntry, namedBy } from "./kept-items";
import { profileOf } from "./profile-place";
import { readGrantRecords, recordsFrom } from "./records";
import type { GrantRecordIndex, PermissionsSnapshot, WalkedAccess } from "./types";
import { ACL, ACP, AccessNode, isExposureCondition, UnsupportedAccessError } from "./vocab";

/** Only this resource's access link counts. A partial or ambiguous answer cannot direct a write. */
export function aclLink(headers: Headers, resource: string): string | undefined {
  const header = headers.get("link");
  if (!header || !/;\s*rel\s*=/i.test(header)) return undefined;
  const targets = new Set<string>();
  try {
    for (const link of parseLinkHeaders(header, resource, {
      onOverflow: "throw",
      onMalformed: "throw",
    })) {
      if (
        link.context !== resource ||
        !link.rel.some((rel) => rel === "acl" || rel === `${ACP}accesscontrol`)
      )
        continue;
      if (link.target.includes("#") || link.target === resource) throw new UnsupportedAccessError();
      targets.add(link.target);
    }
  } catch {
    throw new UnsupportedAccessError();
  }
  if (targets.size > 1) throw new UnsupportedAccessError();
  return [...targets][0];
}
export function acpHeaders(headers: Headers): boolean {
  return [...headers].some(([name, value]) => /^(acp|acr)(-|$)/i.test(name) || value.includes(ACP));
}
export function accessSystem(dataset: DatasetCore, url: string, headers: Headers): "wac" | "acp" {
  const knownWac = new Set(
    [
      "accessTo",
      "default",
      "defaultForNew",
      "mode",
      "agent",
      "agentClass",
      "agentGroup",
      "origin",
    ].map((name) => ACL + name),
  );
  if (
    [...dataset].some((q) => q.predicate.value.startsWith(ACL) && !knownWac.has(q.predicate.value))
  )
    throw new UnsupportedAccessError();
  const wac = [...new AclResource(dataset, DataFactory).authorizations].length > 0;
  const acp = [...dataset].some(
    (q) =>
      q.predicate.value.startsWith(ACP) ||
      (q.object.termType === "NamedNode" && q.object.value === `${ACP}AccessControlResource`),
  );
  if (wac && (acp || acpHeaders(headers) || new URL(url).pathname.endsWith(".acr")))
    throw new UnsupportedAccessError();
  if (acp) return "acp";
  if (wac && !acpHeaders(headers)) return "wac";
  throw new UnsupportedAccessError();
}
function parent(url: string, storage: string): string | undefined {
  return url === storage ? undefined : new URL(url.endsWith("/") ? ".." : ".", url).href;
}
/** Retain origin-only app holdings alongside the neutral reader's principal clauses. */
export function readWacPolicy(
  dataset: DatasetCore,
  resource: string,
  endpoint: string,
  implementation?: PodImplementation,
): EffectivePolicy {
  // Keep the original conjunction for display and surgical revocation. Exposure
  // aggregation takes its widest reading instead of the migrator's source reading.
  const policy = readWac(dataset, resource, endpoint, implementation);
  for (const grant of policy.grants)
    if (!grant.who.length) {
      const authorization = [...new AclResource(dataset, DataFactory).authorizations].find(
        (auth) => auth.value === grant.source.node,
      );
      const auth = new AccessNode(authorization as Term, dataset, DataFactory);
      grant.who = auth.iris(`${ACL}origin`).map((origin) => [{ kind: "origin", origin }]);
    }
  return policy;
}
class BudgetError extends Error {}
/** Visits whose requests travel together, and the most requests one visit can send early. */
const WARM_VISITS = 24;
const WARM_REQUESTS = 3;
export interface LoadPermissionsOptions {
  fetch: typeof globalThis.fetch;
  storage: string;
  webId: string;
  /** Independently established server implementation; editable RDF is not evidence. */
  implementation?: PodImplementation;
  typeIndex?: readonly RegisteredLocation[];
  signal?: AbortSignal;
  /** Folder levels to open. */
  maxDepth?: number;
  /** Requests to send at most; what is left is listed in `unchecked`. */
  maxRequests?: number;
  /** Resolve only this resource's governing policy, without a storage-wide walk. */
  resource?: string;
  /**
   * `skip`: do not read the owner's `settings/access-records/` folder, for callers that need only
   * who has access and not the recorded purpose, dates or expiry.
   */
  records?: "skip";
  /**
   * Whether the records folder is readable and writable by the owner alone (fails closed). When
   * given, records found there are used only if the folder passes, as History requires; otherwise
   * they are dropped and the snapshot says `recordsUntrusted`.
   */
  recordsOwnerOnly?: (folder: string) => Promise<boolean>;
}
function failureReason(error: unknown): PermissionsSnapshot["failures"][number]["reason"] {
  if (error instanceof UnsupportedAccessError) return "unsupported";
  if (error instanceof RdfFetchError) {
    if (error.status === 401 || error.status === 403) return "forbidden";
    if (error.status === 404) return "not-found";
  }
  return "unreadable";
}
export async function loadPermissions(
  options: LoadPermissionsOptions,
): Promise<PermissionsSnapshot> {
  const { storage, signal } = options;
  assertWithinPodScope(storage, storage);
  if (!storage.endsWith("/")) throw new TypeError("Storage must end with /");
  const maxDepth = options.maxDepth ?? 4;
  const maxRequests = options.maxRequests ?? 1024;
  if (
    !Number.isSafeInteger(maxDepth) ||
    maxDepth < 0 ||
    !Number.isSafeInteger(maxRequests) ||
    maxRequests < 0
  )
    throw new TypeError("Expected non-negative integer walk limits");
  let requests = 0;
  const unchecked: string[] = [];
  let truncated = false;
  let exhausted = false;
  const failures: PermissionsSnapshot["failures"] = [];
  /** The places those failures left in doubt: a failure can name a place's rules instead. */
  const unread = new Set<string>();
  const warnings: NonNullable<PermissionsSnapshot["warnings"]> = [];
  const memo = new Map<string, Promise<Response>>();
  const scoped: typeof globalThis.fetch = async (input, init) => {
    signal?.throwIfAborted();
    const url = assertWithinPodScope(storage, String(input));
    const key = `${init?.method ?? "GET"} ${url}`;
    let pending = memo.get(key);
    if (!pending) {
      if (requests >= maxRequests) {
        truncated = true;
        exhausted = true;
        throw new BudgetError();
      }
      requests++;
      pending = options.fetch(url, { ...init, redirect: "error", ...(signal ? { signal } : {}) });
      memo.set(key, pending);
    }
    return (await pending).clone();
  };
  const fail = (url: string, error: unknown) => {
    signal?.throwIfAborted();
    // fetch-rdf preserves the request error as its cause.
    if (
      error instanceof BudgetError ||
      (error instanceof RdfFetchError && error.cause instanceof BudgetError)
    )
      return;
    failures.push({ url, reason: failureReason(error) });
  };
  const inspect = async (url: string) => {
    let headers = new Headers();
    let readable = false;
    try {
      const head = await scoped(url, { method: "HEAD" });
      headers = head.headers;
      if (!head.ok)
        throw new RdfFetchError("Resource could not be read", { url, status: head.status });
      readable = true;
    } catch (error) {
      fail(url, error);
    }
    return { headers, readable };
  };
  const classes = new Map<string, Classification>();
  for (const location of options.typeIndex ?? []) {
    const url = location.container ?? location.instance;
    if (url) classes.set(url, classificationForClass(location.forClass));
  }
  // The profile document may say more about itself than about the account.
  // Its access applies to the signed-in person's identity either way.
  classes.set(profileOf(options.webId), classificationForType("identity"));
  const names = new Map<string, string>();
  const albums = new Map<string, string[]>();
  const nodes: WalkedAccess[] = [];
  const aclDatasets = new Map<WalkedAccess, DatasetCore>();
  // Reuse parsed documents as well as responses: reparsing changes blank-node
  // identifiers and makes one inherited authorization look like separate rules.
  const aclDocuments = new Map<string, ReturnType<typeof readResource>>();
  const seen = new Set<string>();
  const start = options.resource ? assertWithinPodScope(storage, options.resource) : storage;
  const queue = [{ url: start, depth: 0, isContainer: start.endsWith("/") }];
  const contents = new Map<string, ReturnType<typeof readResource>>();
  const readable = (visit: (typeof queue)[number], headers: Headers) =>
    visit.isContainer ||
    // Wallet credentials may use remote contexts. To check who can read one,
    // inspect the file's headers and its rules without opening the credential.
    (!(visit.url.startsWith(`${storage}wallet/credentials/`) && visit.url.endsWith(".json")) &&
      SUPPORTED_RDF_MEDIA_TYPES.some(
        (type) => type === headers.get("content-type")?.split(";")[0],
      ));
  const once = (known: typeof contents, url: string) => {
    let pending = known.get(url);
    if (!pending) {
      pending = readResource(scoped, url, signal);
      pending.catch(() => {});
      known.set(url, pending);
    }
    return pending;
  };
  /**
   * Send the requests of one coming visit early: the resource's headers, then its content and
   * its own policy. The loop takes the same answers in its own order, so findings, failures and
   * their order stay those of one visit at a time.
   */
  const warm = async (visit: (typeof queue)[number]) => {
    try {
      const { ok, headers } = await scoped(visit.url, { method: "HEAD" });
      if (ok && readable(visit, headers)) once(contents, visit.url);
      once(aclDocuments, aclLink(headers, visit.url) ?? `${visit.url}.acl`);
    } catch {
      // The loop meets the same failure and reports it.
    }
  };
  let warmed = 0;
  /** A pod whose folders add to what is inside them: Community Solid Server with ACP. */
  let additive = false;
  for (const [position, visit] of queue.entries()) {
    if (exhausted) break;
    // Close to the request limit, go one by one: what is left goes to the visits in order.
    if (position >= warmed && maxRequests - requests >= WARM_VISITS * WARM_REQUESTS) {
      const coming = queue.slice(position, position + WARM_VISITS);
      warmed = position + coming.length;
      for (const next of coming) if (!seen.has(next.url)) void warm(next);
    }
    if (seen.has(visit.url)) continue;
    seen.add(visit.url);
    const failed = failures.length;
    const inspection = await inspect(visit.url);
    let headers = inspection.headers;
    // Content is only needed for classification and discovering children. Its
    // failure must not hide an independently readable access-control document.
    try {
      if (inspection.readable && readable(visit, headers)) {
        const resource = await once(contents, visit.url);
        contents.delete(visit.url);
        const primary = primarySubject(resource.dataset, visit.url);
        if (primary?.name && !visit.isContainer) names.set(visit.url, primary.name);
        if (visit.url.startsWith(`${storage}photos/albums/`))
          albums.set(visit.url, [
            ...new Set(
              [...resource.dataset].flatMap(({ object }) =>
                object.termType === "NamedNode" ? [object.value.split("#")[0] as string] : [],
              ),
            ),
          ]);
        if (!classes.get(visit.url)?.dataType && primary)
          classes.set(visit.url, classifySubject(primary, options.webId));
        if (visit.isContainer && !options.resource) {
          for (const member of containedResources(resource.dataset, visit.url)) {
            try {
              if (member.termType !== "NamedNode") throw new TypeError("Expected a member IRI");
              const url = assertWithinPodScope(storage, new URL(member.id, visit.url).href);
              if (/\.(?:acl|acr)\/?$/i.test(new URL(url).pathname)) continue;
              const isContainer = new URL(url).pathname.endsWith("/") || member.isContainer;
              const primary = subjectOf(resource.dataset, url);
              if (!classes.has(url) && primary.types.length)
                classes.set(url, classifySubject(primary, options.webId));
              if (visit.depth >= maxDepth) {
                truncated = true;
                unchecked.push(url);
              } else queue.push({ url, depth: visit.depth + 1, isContainer });
            } catch (error) {
              fail(member.value, error);
            }
          }
        }
      }
    } catch (error) {
      fail(visit.url, error);
    }
    let current: string | undefined = visit.url;
    let endpoint = visit.url;
    let own: string | undefined;
    try {
      let found = false;
      const walkedAt = nodes.length;
      while (current) {
        if (current !== visit.url) headers = (await inspect(current)).headers;
        const advertised = aclLink(headers, current);
        endpoint = advertised ?? `${current}.acl`;
        own ??= endpoint;
        if (acpHeaders(headers) && !advertised) throw new UnsupportedAccessError();
        let document: Awaited<ReturnType<typeof readResource>>;
        try {
          document = await once(aclDocuments, endpoint);
        } catch (error) {
          if (error instanceof RdfFetchError && error.status === 404) {
            current = parent(current, storage);
            continue;
          }
          throw error;
        }
        const system = accessSystem(document.dataset, endpoint, headers);
        const inherited = current !== visit.url;
        // Here folders add to what is inside them, whatever rules that has of its own.
        const adds = system === "acp" && addsUp(endpoint, options.implementation);
        if (inherited && system === "acp" && !adds) throw new UnsupportedAccessError();
        additive ||= adds;
        let policy: EffectivePolicy;
        let inactive = false;
        try {
          policy =
            system === "acp"
              ? readAcpPolicy(document.dataset, current, endpoint, options.implementation, () => {
                  inactive = true;
                })
              : readWacPolicy(document.dataset, current, endpoint, options.implementation);
        } catch {
          throw new UnsupportedAccessError();
        }
        if (inherited)
          policy = {
            ...policy,
            grants: policy.grants
              .filter((g) => g.appliesTo !== "resource")
              .map((g) => ({ ...g, appliesTo: "members" })),
          };
        const uncertain = policy.grants
          .flatMap((grant) => grant.who.flat())
          .filter(
            (atom) =>
              isExposureCondition(atom) &&
              !(system === "wac" && options.implementation === "css" && atom.kind === "origin"),
          );
        if (uncertain.length)
          warnings.push({
            url: visit.url,
            reason: "condition-enforcement-unknown",
            conditions: [
              ...new Map(uncertain.map((atom) => [JSON.stringify(atom), atom])).values(),
            ],
          });
        if (
          inactive ||
          policy.denials.length ||
          policy.grants.some(
            (g) =>
              g.except.length ||
              g.who.some((clause) =>
                clause.some((s) => !classifyAgent(s) && !isExposureCondition(s)),
              ),
          )
        )
          failures.push({ url: visit.url, reason: "unsupported" });
        const walked: WalkedAccess = {
          url: visit.url,
          isContainer: visit.isContainer,
          policy,
          system,
          ...(adds
            ? { implementation: "css" as const }
            : options.implementation
              ? { implementation: options.implementation }
              : {}),
          document: own as string,
          inherited,
          ...(inherited ? { inheritedFrom: current } : {}),
          records: recordsFrom(document.dataset),
          dataset: document.dataset,
        };
        found = true;
        const above = adds ? parent(current, storage) : undefined;
        // A folder that passes nothing on says something only when nothing else does.
        if (!adds || !inherited || policy.grants.length || (!above && nodes.length === walkedAt)) {
          nodes.push(walked);
          aclDatasets.set(walked, document.dataset);
        }
        if (!above) break;
        current = above;
      }
      if (!found) failures.push({ url: endpoint, reason: "not-found" });
    } catch (error) {
      fail(endpoint, error);
    }
    if (failures.length > failed) unread.add(visit.url);
  }
  if (exhausted) {
    const reached = new Set(nodes.map((node) => node.url));
    for (const { url } of queue) if (!reached.has(url)) unchecked.push(url);
  }
  // First already-known child class supplies an otherwise unclassified folder's data type.
  for (const node of [...nodes].reverse()) {
    classifyDriveEntry(node, storage, classes);
    if (node.isContainer && !classes.get(node.url)?.dataType) {
      const child = [...classes].find(
        ([url, cls]) => url !== node.url && parent(url, storage) === node.url && cls.dataType,
      );
      if (child) classes.set(node.url, child[1]);
    }
  }
  // Rules of folders above the pod reach into it there too, and can't be read from here.
  let openToAll = false;
  if (additive && !options.resource)
    try {
      await wacView(options.fetch, storage)(`${storage}.acl`, {
        method: "HEAD",
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      openToAll = refusalOf(error) === "open";
      if (refusalOf(error) === "unavailable") fail(storage, error);
    }
  let records: GrantRecordIndex | undefined;
  let recordsUntrusted = false;
  const recordsFolder = new URL("settings/access-records/", storage).href;
  if (options.records !== "skip")
    try {
      records = await readGrantRecords(scoped, storage);
    } catch (error) {
      fail(recordsFolder, error);
    }
  if (records?.size && options.recordsOwnerOnly) {
    let confirmed = false;
    try {
      confirmed = await options.recordsOwnerOnly(recordsFolder);
    } catch {
      // A check that couldn't run proves nothing.
    }
    if (!confirmed) {
      // Anyone who can write there could relabel a share's purpose or expiry.
      records = undefined;
      recordsUntrusted = true;
    }
  }
  if (records)
    for (const [node, dataset] of aclDatasets) node.records = recordsFrom(dataset, records);
  return {
    ...aggregateHoldings(nodes, {
      webId: options.webId,
      storage,
      truncated,
      unread,
      classify: (url) => classes.get(url),
      // A document's parts are kept beside it, and a workbook is the folder around its index.
      nameOf: (url) =>
        names.get(url) ??
        names.get(namedBy(url, storage) ?? "") ??
        (url.endsWith("/")
          ? (names.get(`${url}index.ttl`) ?? names.get(`${url.slice(0, -1)}.ttl`))
          : undefined),
      photosOf: (album) => albums.get(album),
      ...(records ? { records } : {}),
    }),
    // One entry per item: several children can reach the same failing document.
    failures: failures.filter(
      (failure, index) => failures.findIndex((other) => other.url === failure.url) === index,
    ),
    warnings,
    truncated,
    ...(unchecked.length ? { unchecked: [...new Set(unchecked)] } : {}),
    ...(recordsUntrusted ? { recordsUntrusted } : {}),
    ...(openToAll ? { openToAll } : {}),
  };
}
