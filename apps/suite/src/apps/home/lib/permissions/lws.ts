// AUTHORED-BY Claude Opus 5.5
/**
 * Permissions on an LWS storage (sst-65b3). LWS keeps every grant as an ODRL record in the
 * storage's access grants service, each naming exact resources: nothing is inherited and there
 * are no access-control documents to walk. Reading lists the storage's resources and asks
 * pod-access for each one's grants; the expiry and purpose a grant carries are enforced by the
 * storage, so they label the line directly.
 *
 * Changing how long a grant lasts goes through the same public API as sharing: the grant is
 * re-read, a new record with the same agent, modes and purpose and the new expiry is created,
 * and only then is the old record removed, so the recipient never loses access in between. If the
 * old record can't be removed, the new one is removed again and the change fails.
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
import type { GrantRecord, PermissionLine, PermissionsSnapshot, WalkedAccess } from "./types";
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
 * Give every grant on the line a new expiry (`undefined`: until removed). Each grant is re-read
 * and must still exist; its replacement is created before the old record is removed.
 */
export async function changeLwsExpiry(
  line: PermissionLine,
  expiresAt: string | undefined,
  options: Pick<LwsPermissionsOptions, "storage" | "storageId">,
): Promise<void> {
  const expires = expiresAt === undefined ? undefined : new Date(expiresAt);
  if (expires && !Number.isFinite(expires.getTime())) throw new RangeError("Invalid expiry date");
  if (!line.resources.length || line.resources.some((resource) => resource.system !== "lws"))
    throw new UnsupportedAccessError();
  const access = client(options);
  for (const resource of line.resources) {
    const current = (await access.grants(resource.url)).find((grant) => grant.id === resource.node);
    if (!current) throw new LwsGrantChangedError();
    const { id, expires: _old, ...kept } = current;
    const replacement = await access.share(
      resource.url,
      { ...kept, ...(expires ? { expires } : {}) },
      {},
    );
    try {
      await access.revoke(resource.url, id as string);
    } catch (error) {
      // Leave the access exactly as it was: the new record goes, the old one stays.
      await access.revoke(resource.url, replacement.id as string).catch(() => undefined);
      throw error;
    }
  }
}
