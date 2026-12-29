// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
/**
 * Permissions on an LWS storage (sst-65b3). LWS keeps every grant as an ODRL record in the
 * storage's access grants service, each naming exact resources: nothing is inherited and there
 * are no access-control documents to walk. Reading lists the storage's resources and asks
 * pod-access for each one's grants; the expiry and purpose a grant carries are enforced by the
 * storage, so they label the line directly.
 *
 * Changing how long a grant lasts goes through the same public API as sharing: the grant is
 * re-read and checked (one policy for the line's agent and modes, a removable record), a new
 * record with the same agent, modes and purpose and the new expiry is created, and only then is
 * the old record removed, so the recipient never loses access in between. If the old record
 * can't be removed, the new one is removed again and the change fails; any other outcome is
 * reported with what actually holds.
 */

import {
  type AccessClient,
  type AccessGrant,
  type AccessMode,
  createAccessClient,
  type Grant,
  type Mode,
  type Subject,
} from "@jeswr/pod-access";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { dpvPurposeLabel } from "@/shell/lib/dpv-labels";
import { type Classification, classificationForClass } from "../model/domains";
import type { RegisteredLocation } from "../model/type-index";
import { aggregateHoldings } from "./aggregate";
import { classifyDriveEntry } from "./kept-items";
import { unionModes } from "./roles";
import type {
  GrantRecord,
  PermissionLine,
  PermissionResource,
  PermissionsSnapshot,
  WalkedAccess,
} from "./types";
import { UnsupportedAccessError } from "./vocab";

export interface LwsPermissionsOptions {
  /** The discovered LWS storage client (`createPodClient`); authentication stays inside it. */
  storage: StorageClient;
  /** The storage description's `id`, which can differ from `storage.root`. */
  storageId: string;
  webId: string;
  typeIndex?: readonly RegisteredLocation[];
  signal?: AbortSignal;
  /** Most resources listed and read for grants (default 200); the rest are reported truncated. */
  maxResources?: number;
  maxDepth?: number;
}

/** The storage answers to an LWS grants service this module can read and write. */
export function isLwsGrantStorage(storage: StorageClient | undefined): storage is StorageClient {
  const control = storage?.features.accessControl;
  return (
    storage?.protocol === "lws" &&
    control?.state === "available" &&
    control.detail.model === "odrl-grants" &&
    storage.features.accessGrants.state === "available"
  );
}

const MODES: Readonly<Record<AccessMode, Mode | undefined>> = {
  read: "read",
  append: "append",
  write: "write",
  control: "control",
  // Delete has no Solid mode; Write already shows the agent can change the resource.
  delete: undefined,
};

/** Who an LWS grant names, as the shared policy model spells it. */
export function lwsSubject(agent: AccessGrant["agent"]): Subject {
  if (typeof agent === "string") return { kind: "agent", webId: agent };
  if ("group" in agent) return { kind: "group", group: agent.group };
  return "public" in agent ? { kind: "public" } : { kind: "authenticated" };
}

function failureReason(error: unknown): PermissionsSnapshot["failures"][number]["reason"] {
  if (error instanceof StorageError) {
    if (error.code === "forbidden" || error.code === "unauthenticated") return "forbidden";
    if (error.code === "not-found") return "not-found";
    if (error.code === "unsupported") return "unsupported";
  }
  return "unreadable";
}

function client(options: Pick<LwsPermissionsOptions, "storage" | "storageId">): AccessClient {
  return createAccessClient({ storage: options.storage, storageId: options.storageId });
}

/** Service endpoints hold grants and requests themselves: never listed as shared data. */
function services(storage: StorageClient): string[] {
  const out: string[] = [];
  for (const kind of ["accessGrants", "accessRequests"] as const) {
    const feature = storage.features[kind];
    if (feature.state === "available" && feature.detail.endpoint)
      out.push(feature.detail.endpoint.replace(/\/?$/, "/"));
  }
  return out;
}

export async function loadLwsPermissions(
  options: LwsPermissionsOptions,
): Promise<PermissionsSnapshot> {
  const { storage, signal } = options;
  const maxResources = options.maxResources ?? 200;
  const maxDepth = options.maxDepth ?? 4;
  const access = client(options);
  const reserved = services(storage);
  const failures: PermissionsSnapshot["failures"] = [];
  const classes = new Map<string, Classification>();
  for (const location of options.typeIndex ?? []) {
    const url = location.container ?? location.instance;
    if (url) classes.set(url, classificationForClass(location.forClass));
  }
  const nodes: WalkedAccess[] = [];
  const records = new Map<string, GrantRecord>();
  let truncated = false;
  const queue = [{ url: storage.root, depth: 0, isContainer: true }];
  for (const visit of queue) {
    signal?.throwIfAborted();
    if (nodes.length >= maxResources) {
      truncated = true;
      break;
    }
    if (visit.isContainer)
      try {
        for await (const entry of storage.listAll(visit.url, signal ? { signal } : {})) {
          const url = entry.url;
          if (
            !storage.isWithinStorage(url) ||
            reserved.some((service) => `${url}/`.startsWith(service))
          )
            continue;
          const known = entry.types.map(classificationForClass).find((c) => c.dataType);
          if (known && !classes.get(url)?.dataType) classes.set(url, known);
          if (visit.depth >= maxDepth) truncated = true;
          else queue.push({ url, depth: visit.depth + 1, isContainer: entry.kind === "container" });
        }
      } catch (error) {
        signal?.throwIfAborted();
        failures.push({ url: visit.url, reason: failureReason(error) });
      }
    let grants: readonly AccessGrant[];
    try {
      grants = await access.grants(visit.url);
    } catch (error) {
      signal?.throwIfAborted();
      failures.push({ url: visit.url, reason: failureReason(error) });
      continue;
    }
    const policy: Grant[] = [];
    for (const grant of grants) {
      // Every listed grant carries its record's URL: the record is what changes or goes.
      const id = grant.id as string;
      const modes = new Set(grant.modes.flatMap((mode) => MODES[mode] ?? []));
      policy.push({
        modes,
        who: [[lwsSubject(grant.agent)]],
        except: [],
        appliesTo: "resource",
        source: { url: id, node: id },
      });
      const record: GrantRecord = {};
      if (grant.expires) record.expiresAt = grant.expires.toISOString();
      if (grant.purpose)
        record.purpose = {
          iri: grant.purpose,
          label: dpvPurposeLabel(grant.purpose) ?? grant.purpose,
        };
      records.set(id, record);
    }
    nodes.push({
      url: visit.url,
      isContainer: visit.isContainer,
      policy: { grants: policy, denials: [] },
      system: "lws",
      inherited: false,
      records,
    });
  }
  // First known child class supplies an otherwise unclassified folder's data type, as on Solid.
  for (const node of [...nodes].reverse()) {
    classifyDriveEntry(node, storage.root, classes);
    if (!node.isContainer || classes.get(node.url)?.dataType) continue;
    const child = [...classes].find(
      ([url, cls]) =>
        url !== node.url &&
        url.startsWith(node.url) &&
        !url.slice(node.url.length).replace(/\/$/, "").includes("/") &&
        cls.dataType,
    );
    if (child) classes.set(node.url, child[1]);
  }
  return {
    ...aggregateHoldings(nodes, {
      webId: options.webId,
      storage: storage.root,
      truncated,
      classify: (url) => classes.get(url),
    }),
    failures: failures.filter(
      (failure, index) =>
        failures.findIndex(
          (other) => other.url === failure.url && other.reason === failure.reason,
        ) === index,
    ),
    warnings: [],
    truncated,
  };
}

/** The grant changed or went since the list was read: nothing was changed. */
export class LwsGrantChangedError extends Error {
  override name = "LwsGrantChangedError";
  constructor() {
    super("This access changed since the list was loaded; refresh before trying again");
  }
}

/**
 * What holds on a resource after its expiry change failed part-way: `unchanged` (only the old
 * grant), `both` (the old grant and its replacement), `none` (neither: access was removed) or
 * `unknown` (the grants couldn't be read back).
 */
export type LwsChangeState = "unchanged" | "both" | "none" | "unknown";

/**
 * An expiry change that didn't leave every grant as it was, or that stopped after changing some
 * of a line's resources. `changed` lists the resources already given the new expiry.
 */
export class LwsExpiryChangeError extends Error {
  override name = "LwsExpiryChangeError";
  constructor(
    readonly resource: string,
    readonly state: LwsChangeState,
    readonly changed: readonly string[],
    readonly total: number,
    override readonly cause: unknown,
  ) {
    const what = {
      unchanged: `${resource} kept its old end date`,
      both: `both the old and the new grant may now exist on ${resource}: review this access`,
      none: `access to ${resource} was removed; share it again if it should continue`,
      unknown: `couldn't confirm what access is left on ${resource}: refresh and review it`,
    }[state];
    const progress = changed.length ? ` ${changed.length} of ${total} items were changed.` : "";
    super(`The change didn't finish: ${what}.${progress}`);
  }
}

function sameModes(grant: AccessGrant, resource: PermissionResource): boolean {
  // Lines carry the union form (write implies append), so compare the grant's modes the same way.
  const modes = new Set(unionModes(grant.modes.flatMap((mode) => MODES[mode] ?? [])));
  return modes.size === resource.modes.length && resource.modes.every((mode) => modes.has(mode));
}

/**
 * The one grant a line's resource stands for, refused (before any write) unless the record holds
 * exactly one policy on the resource, for the line's agent and modes, and can be removed safely.
 * A record written by another client may hold several policies under one id; replacing or
 * removing it by id would change the others too.
 */
async function exactGrant(
  access: AccessClient,
  storage: StorageClient,
  resource: PermissionResource,
): Promise<AccessGrant & { id: string }> {
  if (resource.system !== "lws" || !resource.subject) throw new UnsupportedAccessError();
  const entries = (await access.grants(resource.url)).filter((grant) => grant.id === resource.node);
  const [entry] = entries;
  if (!entry) throw new LwsGrantChangedError();
  if (
    entries.length > 1 ||
    JSON.stringify(lwsSubject(entry.agent)) !== JSON.stringify(resource.subject) ||
    !sameModes(entry, resource)
  )
    throw new UnsupportedAccessError();
  // The record is removed with If-Match: without a usable ETag it can't be, so don't start.
  const { etag } = await storage.head(resource.node);
  if (etag === null || etag.trim() === "" || etag.trim() === "*")
    throw new StorageError("precondition-required", {
      url: resource.node,
      method: "DELETE",
      status: 428,
    });
  return entry as AccessGrant & { id: string };
}

/** Every resource of a line must be an LWS grant record, each on its own resource. */
function lwsResources(line: PermissionLine): PermissionResource[] {
  const { resources } = line;
  if (
    !resources.length ||
    resources.some(
      (resource) =>
        resource.system !== "lws" ||
        resources.some((other) => other.node === resource.node && other.url !== resource.url),
    )
  )
    throw new UnsupportedAccessError();
  return resources;
}

/**
 * Give every grant on the line a new expiry (`undefined`: until removed). Every grant is re-read
 * and checked before the first write; each replacement is created before its old record is
 * removed. When a removal fails the grants are read back to learn what actually holds: if the
 * old record went anyway the change stands; otherwise the replacement is removed again. Anything
 * other than a clean "nothing changed" is reported as an `LwsExpiryChangeError`.
 */
export async function changeLwsExpiry(
  line: PermissionLine,
  expiresAt: string | undefined,
  options: Pick<LwsPermissionsOptions, "storage" | "storageId">,
): Promise<void> {
  const expires = expiresAt === undefined ? undefined : new Date(expiresAt);
  if (expires && !Number.isFinite(expires.getTime())) throw new RangeError("Invalid expiry date");
  const resources = lwsResources(line);
  const access = client(options);
  const checked: [PermissionResource, AccessGrant & { id: string }][] = [];
  for (const resource of resources)
    checked.push([resource, await exactGrant(access, options.storage, resource)]);
  const changed: string[] = [];
  const stop = (url: string, state: LwsChangeState, cause: unknown) => {
    if (state === "unchanged" && !changed.length) return cause;
    return new LwsExpiryChangeError(url, state, changed, resources.length, cause);
  };
  for (const [resource, current] of checked) {
    const { id, expires: _old, ...kept } = current;
    let replacement: AccessGrant;
    try {
      replacement = await access.share(
        resource.url,
        { ...kept, ...(expires ? { expires } : {}) },
        {},
      );
    } catch (error) {
      throw stop(resource.url, "unchanged", error);
    }
    try {
      await access.revoke(resource.url, id);
    } catch (error) {
      let ids: Set<string | undefined>;
      try {
        ids = new Set((await access.grants(resource.url)).map((grant) => grant.id));
      } catch {
        throw stop(resource.url, "unknown", error);
      }
      const added = ids.has(replacement.id);
      if (!ids.has(id)) {
        // The old record went (only its response was lost): the change stands.
        if (added) {
          changed.push(resource.url);
          continue;
        }
        throw stop(resource.url, "none", error);
      }
      if (!added) throw stop(resource.url, "unchanged", error);
      // Leave the access exactly as it was: the new record goes, the old one stays.
      try {
        await access.revoke(resource.url, replacement.id as string);
      } catch {
        throw new LwsExpiryChangeError(resource.url, "both", changed, resources.length, error);
      }
      throw stop(resource.url, "unchanged", error);
    }
    changed.push(resource.url);
  }
}
