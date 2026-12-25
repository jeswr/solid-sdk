// AUTHORED-BY Claude Opus 5.5
// Detection for sst-2b0c. Before sst-03f1, a request that declared classes (accm:dataClass) spread
// every rule on any other target (an explicit resource, or an undeclared class) across each
// declared class, so an approval could pin and grant wider roles on the classes' registered
// instances than their own rules asked for. This read-only audit finds the owner's decision records
// pinned under that rule and says, per target, which role the class's own rules allow.

import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import { ACL as ACL_NS, RDF as RDF_NS, RdfNode } from "../rdf.js";
import { readAccessModes } from "../roles/client.js";
import { readAccessDocuments } from "../roles/http.js";
import type { Mode } from "../types.js";
import { ROLE_MODES, recordsKey } from "./acl.js";
import {
  type DecideOptions,
  isRevoked,
  MAX_SLOTS,
  PROJECTION_VERSION,
  type RequestEntry,
  readRecord,
  recordsFolder,
  type Snapshot,
  slotUrl,
  urls,
  validateSnapshot,
} from "./approval.js";
import { read, scoped, transport } from "./http.js";
import { project, type RequestMode } from "./inbox.js";
import { values } from "./rdf.js";
import { ACCM, LDP } from "./vocab.js";

/** At most this many decision records are audited per call; more sets `truncated`. */
export const MAX_AUDIT_RECORDS = 300;

type ApprovalRole = "viewer" | "editor";

/** One target of an audited approval. */
export interface ApprovalAuditTarget {
  url: string;
  /** The role the approval pinned and applied. */
  grantedRole: ApprovalRole;
  /**
   * The role the approved classes' own rules allow on this target under the current rule; null
   * when they allow none. Unverifiable approvals report null: nothing proves any access was asked.
   */
  allowedRole: ApprovalRole | null;
  /**
   * The narrowest direct role that keeps every other verified, unrevoked, completed (`approved`)
   * approval for the same requester on this URL; null means none needs a direct role here. Access
   * the owner removed outside History still counts. A proposal only:
   * other shares of the same URL are not considered and nothing is written.
   */
  narrowTo: ApprovalRole | null;
  /** The approved classes this target was resolved from (empty when unknown). */
  dataTypes: string[];
  /** Modes the grant gave beyond `allowedRole`. */
  excessModes: RequestMode[];
  /**
   * The requester's current own modes on the target, as the roles layer reads them; null when
   * they could not be read (then the target counts as still widened). Not read without excess.
   */
  currentModes: Mode[] | null;
  /**
   * `unaffected`: no excess. `widened`: excess that is still in effect, or that could not be
   * checked. `narrowed`: excess was granted but the requester no longer holds any of it.
   */
  status: "unaffected" | "widened" | "narrowed";
}

/**
 * Why an approval could not be checked against the current rule. `request-changed`: the request
 * no longer matches the record, or the server does not show it is no newer than the record (its
 * `Last-Modified` is later than the record's, or either is missing or unparsable), so it may have
 * been rewritten, or deleted and re-created at its old URL, after the decision. `request-writable`:
 * someone other than the owner may change the request (or its container), or its access can't
 * be read. `grant-unreadable`: the grant or receipt record that would mark it revoked can't be
 * read.
 */
export type ApprovalAuditReason =
  | "invalid-record"
  | "request-missing"
  | "request-unreadable"
  | "request-changed"
  | "request-writable"
  | "grant-unreadable"
  | "no-provenance";

export interface ApprovalAuditFinding {
  /** The owner's decision record. */
  record: string;
  requestId?: string;
  requester?: string;
  outcome?: "approving" | "approved";
  /**
   * `widened`, `narrowed` or `unaffected` from the targets; `unverifiable` (with `reason`) when the
   * record or its request cannot be checked: treat it as possibly widened and show it to the owner.
   */
  status: "unaffected" | "widened" | "narrowed" | "unverifiable";
  reason?: ApprovalAuditReason;
  /** True when the record was pinned under the old class-widening rule. */
  legacy: boolean;
  grantUrl?: string;
  /** The owner's grant or receipt record marks this approval revoked (History). */
  revoked?: boolean;
  targets: ApprovalAuditTarget[];
}

export interface ApprovalAudit {
  /** One finding per approving or approved decision record, sorted by record URL. */
  findings: ApprovalAuditFinding[];
  /** More than MAX_AUDIT_RECORDS decision records: the audit is incomplete. */
  truncated: boolean;
}

const DECISION = /^decision-[0-9a-f]{64}\.ttl$/;
const RANK = { viewer: 1, editor: 2 } as const;
const ROLES = [null, "viewer", "editor"] as const;

function roleOf(modes: Iterable<RequestMode>): ApprovalRole | null {
  const set = new Set(modes);
  return set.has("write") ? "editor" : set.has("read") ? "viewer" : null;
}

interface Checked {
  finding: ApprovalAuditFinding;
  /** Verified, unrevoked, completed approvals: the role their own rules allow per target URL. */
  allowed?: Map<string, ApprovalRole | null>;
}

/**
 * Audit the owner's decision records for approvals pinned under the class-widening rule removed by
 * sst-03f1. Read-only: it never seals the records folder, writes or notifies. The records folder
 * must be owner-only exactly as `decide()` requires (otherwise this rejects); a records folder that
 * is not sealed holds no decision record and yields no findings. Each record is matched to its
 * request by recomputing the record's address under the old and the current projection; records
 * that match neither, whose request is gone or unreadable, whose request (or its container) anyone
 * but the owner can change or whose access cannot be read, whose request the server does not show
 * as no newer than the record (`Last-Modified`), or that lack per-target class provenance are
 * reported `unverifiable`, never as safe. Server timestamps are assumed honest. Cancellation
 * propagates.
 */
export async function auditClassApprovals(
  options: Pick<DecideOptions, "fetch" | "webId" | "storage" | "signal">,
): Promise<ApprovalAudit> {
  const storage = scoped(
    options.storage,
    options.storage.endsWith("/") ? options.storage : `${options.storage}/`,
  );
  const owner = options.webId;
  const fetchFn = transport(options.fetch, options.signal);
  const folder = recordsFolder(storage);
  const key = await recordsKey(folder, storage, owner, fetchFn, undefined, true);
  if (key === undefined) return { findings: [], truncated: false };
  const listing = await read(folder, fetchFn);
  if (!listing) return { findings: [], truncated: false };
  const records = [
    ...new Set(
      values(listing.dataset, folder, LDP.contains).filter(
        (member) => member.startsWith(folder) && DECISION.test(member.slice(folder.length)),
      ),
    ),
  ].sort();
  const checked: Checked[] = [];
  for (const record of records.slice(0, MAX_AUDIT_RECORDS)) {
    options.signal?.throwIfAborted();
    const result = await checkRecord(record, key, storage, owner, fetchFn, options.signal);
    if (result) checked.push(result);
  }
  // Group the roles every verified, unrevoked approval allows per requester and URL.
  const keep = new Map<string, number>();
  for (const { finding, allowed } of checked) {
    for (const [url, role] of allowed ?? []) {
      const id = `${finding.requester} ${url}`;
      keep.set(id, Math.max(keep.get(id) ?? 0, role === null ? 0 : RANK[role]));
    }
  }
  for (const { finding } of checked)
    for (const target of finding.targets)
      target.narrowTo = ROLES[
        keep.get(`${finding.requester} ${target.url}`) ?? 0
      ] as ApprovalRole | null;
  return {
    findings: checked.map(({ finding }) => finding),
    truncated: records.length > MAX_AUDIT_RECORDS,
  };
}

async function checkRecord(
  record: string,
  key: string,
  storage: string,
  owner: string,
  fetchFn: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<Checked | undefined> {
  const unverifiable = (
    reason: ApprovalAuditReason,
    extra: Partial<ApprovalAuditFinding> = {},
  ): Checked => ({
    finding: { record, status: "unverifiable", reason, legacy: false, targets: [], ...extra },
  });
  let requestId: string;
  let outcome: "approving" | "approved";
  // Validated before use; until then only what a fail-closed report can list is read from it.
  let snapshot: Snapshot;
  // The server's time of the record's last write: for an `approved` record that is after the
  // request's last write by decide() (the Approved status), which settles the record last.
  let decided: number;
  try {
    const doc = await read(record, fetchFn);
    if (!doc) return undefined;
    decided = httpTime(doc.headers);
    requestId = scoped(storage, values(doc.dataset, record, ACCM.requestRef)[0] ?? "");
    const stored = await readRecord(record, requestId, fetchFn);
    if (!stored || stored.outcome === "denied") return undefined;
    outcome = stored.outcome;
    snapshot = stored.snapshot as Snapshot;
  } catch {
    signal?.throwIfAborted();
    return unverifiable("invalid-record");
  }
  const base = { requestId, outcome };
  // Without a usable snapshot nothing about the grant is known. Fail closed: list what it says.
  const claimed = (): ApprovalAuditTarget[] => {
    try {
      return snapshot.targets.flatMap((url) => {
        const role = roleOf(snapshot.targetModes[url] as RequestMode[]);
        return role ? [target(url, role, null, [], [...ROLE_MODES[role]])] : [];
      });
    } catch {
      return [];
    }
  };
  // The record is the owner's own, so its pinned requester is used when the request can't be.
  const pinned = typeof snapshot?.agent === "string" ? { requester: snapshot.agent } : {};
  const unchecked = async (reason: ApprovalAuditReason, legacy = false): Promise<Checked> => {
    const checked = unverifiable(reason, { ...base, ...pinned, legacy, targets: claimed() });
    await liveCheck(checked.finding, storage, fetchFn, snapshot?.model ?? "wac", signal);
    return checked;
  };
  /** What a record that was matched to what it was asked grants, and whether that is still so. */
  const report = async (entry: RequestEntry, legacy: boolean): Promise<Checked> => {
    const { grantUrl, receiptUrl } = urls(storage, snapshot.grantId);
    let revoked: boolean;
    try {
      revoked = await isRevoked({ grantUrl, receiptUrl }, fetchFn, true);
    } catch {
      // One unreadable grant or receipt record must not hide every other finding (dec16 L1).
      signal?.throwIfAborted();
      const checked = await unchecked("grant-unreadable", legacy);
      checked.finding.grantUrl = grantUrl;
      return checked;
    }
    const finding: ApprovalAuditFinding = {
      record,
      ...base,
      requester: entry.requester,
      status: "unaffected",
      legacy,
      grantUrl,
      revoked,
      targets: [],
    };
    if (legacy && snapshot.targetDataTypes === undefined) {
      const checked = await unchecked("no-provenance", true);
      Object.assign(checked.finding, { grantUrl, revoked });
      return checked;
    }
    const allowed = new Map<string, ApprovalRole | null>();
    for (const url of snapshot.targets) {
      const granted = roleOf(snapshot.targetModes[url] as RequestMode[]) as ApprovalRole;
      const types = snapshot.targetDataTypes?.[url] ?? [];
      // Decided under the current rule: the pinned role is exactly what its classes allow.
      const role = legacy
        ? roleOf(
            types.flatMap((type) =>
              (entry.modesByType[type] ?? []).filter(
                (mode) => !snapshot.chosen.viewer || mode === "read",
              ),
            ),
          )
        : granted;
      allowed.set(url, role);
      const kept = role === null ? [] : ROLE_MODES[role];
      const excess = ROLE_MODES[granted].filter((mode) => !kept.includes(mode));
      finding.targets.push(target(url, granted, role, [...types], excess));
    }
    await liveCheck(finding, storage, fetchFn, snapshot.model ?? "wac", signal);
    // Only a completed approval keeps roles in narrowTo: an `approving` one may never finish.
    return { finding, ...(!revoked && outcome === "approved" && { allowed }) };
  };
  // A stamped record (sst-50a2) says itself what was asked and by which rule it was read, and only
  // the owner can write it: it is checked against its own address, whatever became of the request.
  if (snapshot?.projection === PROJECTION_VERSION) {
    const asked = snapshot.asked;
    const entry = {
      id: requestId,
      status: outcome,
      requester: snapshot.agent,
      dataTypes: snapshot.chosen?.dataTypes ?? [],
      modes: [],
      modesByType: asked ?? {},
    } as RequestEntry;
    try {
      await validateSnapshot(snapshot, entry, record, { webId: owner, storage });
      let own = false;
      for (let n = 0; n < MAX_SLOTS && !own; n++)
        own = (await slotUrl(storage, key, entry, entry.modesByType, owner, n)) === record;
      if (!own) return unchecked("invalid-record");
    } catch {
      signal?.throwIfAborted();
      return unchecked("invalid-record");
    }
    return report(entry, false);
  }
  const resource = await read(requestId, fetchFn).catch(() => {
    signal?.throwIfAborted();
    return undefined;
  });
  if (resource === null) return unchecked("request-missing");
  const parsed = resource && project(requestId, resource.dataset, resource.etag);
  if (!parsed || parsed.entry.status === "unreadable") return unchecked("request-unreadable");
  // Records keep the granted modes but not what each class asked, so both the legacy match and
  // the allowed roles rest on the request as it reads now: trust it only while no one but the
  // owner can change it (dec16 review M1).
  if (!(await ownerWritesOnly(requestId, owner, storage, fetchFn, signal)))
    return unchecked("request-writable");
  // Who can write it now says nothing about the past: a request deleted (by the owner) and then
  // re-created at its old URL by an agent with Append on the inbox, or written while someone else
  // briefly could, would read as owner-only. Trust only a request the server shows is no newer
  // than the decision record (dec16 delta review N1); a later, missing or unparsable time fails
  // closed.
  const changed = httpTime((resource as NonNullable<typeof resource>).headers);
  if (!(changed <= decided)) return unchecked("request-changed");
  const entry = parsed.entry as RequestEntry;
  const current = JSON.stringify(entry.modesByType);
  const legacyAsked = parsed.legacyModesByType;
  const differs = JSON.stringify(legacyAsked) !== current;
  let legacy: boolean | undefined;
  for (let n = 0; n < MAX_SLOTS && legacy === undefined; n++) {
    if ((await slotUrl(storage, key, entry, entry.modesByType, owner, n)) === record)
      legacy = false;
    else if (differs && (await slotUrl(storage, key, entry, legacyAsked, owner, n)) === record)
      legacy = true;
  }
  if (legacy === undefined) return unchecked("request-changed");
  try {
    await validateSnapshot(
      snapshot,
      legacy ? { ...entry, modesByType: legacyAsked } : entry,
      record,
      { webId: owner, storage },
    );
  } catch {
    signal?.throwIfAborted();
    return unchecked("invalid-record", legacy);
  }
  return report(entry, legacy);
}

/** A response's `Last-Modified` in milliseconds; NaN when missing or unparsable. */
function httpTime(headers: Headers): number {
  const value = headers.get("last-modified");
  return value === null ? Number.NaN : Date.parse(value);
}

/**
 * Whether only the owner can change the request: no one else holds Write, Append or Control on
 * it, nor Write or Control on its container (which could delete and recreate it), nor Control at
 * any scope in a WAC document either walk reads (which could grant them the rest). False when
 * any of these cannot be read, when a WAC rule-shaped node lacks `rdf:type acl:Authorization`
 * (a server that honours untyped rules would apply it unseen), or when no model is detected.
 */
async function ownerWritesOnly(
  url: string,
  owner: string,
  storage: string,
  fetchFn: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  const others = async (resource: string, modes: readonly Mode[]) =>
    (await readAccessModes(resource, { fetch: fetchFn, root: storage })).resource.some(
      (row) =>
        !(row.agent.type === "webid" && row.agent.id === owner) &&
        row.modes.some((mode) => modes.includes(mode)),
    );
  const controlled = async (resource: string) => {
    const { model, documents } = await readAccessDocuments(resource, {
      fetch: fetchFn,
      root: storage,
    });
    if (model === "unknown") return true;
    // ACP documents hold no `acl:` predicates; their effective rules are checked above.
    return documents.some((document) => !ownerControlsOnly(document.dataset, owner));
  };
  const container = new URL(".", url).href;
  try {
    return (
      !(await others(url, ["write", "append", "control"])) &&
      !(await others(container, ["write", "control"])) &&
      !(await controlled(url)) &&
      !(await controlled(container))
    );
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

/**
 * Whether a WAC document gives Control, at any scope, to no one but the owner (by WebID), and
 * holds no rule-shaped node (any subject of an `acl:` predicate) without `rdf:type
 * acl:Authorization`. A non-IRI agent value throws, which the caller reads as not owner-only.
 */
function ownerControlsOnly(dataset: DatasetCore, owner: string): boolean {
  for (const quad of dataset) {
    if (!quad.predicate.value.startsWith(ACL_NS)) continue;
    const rule = new RdfNode(quad.subject, dataset, DataFactory);
    if (!rule.iris(`${RDF_NS}type`).includes(`${ACL_NS}Authorization`)) return false;
    if (!rule.iris(`${ACL_NS}mode`).includes(`${ACL_NS}Control`)) continue;
    if (
      rule.iris(`${ACL_NS}agentClass`).length > 0 ||
      rule.iris(`${ACL_NS}agentGroup`).length > 0 ||
      rule.iris(`${ACL_NS}agent`).some((agent) => agent !== owner)
    )
      return false;
  }
  return true;
}

function target(
  url: string,
  grantedRole: ApprovalRole,
  allowedRole: ApprovalRole | null,
  dataTypes: string[],
  excessModes: RequestMode[],
): ApprovalAuditTarget {
  return {
    url,
    grantedRole,
    allowedRole,
    narrowTo: null,
    dataTypes,
    excessModes,
    currentModes: null,
    status: excessModes.length ? "widened" : "unaffected",
  };
}

/**
 * Read the requester's current own modes on each target with excess; unreadable stays widened,
 * and so does every target of a record that names no requester (dec16 L2).
 */
async function liveCheck(
  finding: ApprovalAuditFinding,
  storage: string,
  fetchFn: typeof fetch,
  model: "wac" | "acp",
  signal: AbortSignal | undefined,
): Promise<void> {
  for (const entry of finding.targets) {
    if (entry.excessModes.length === 0 || finding.requester === undefined) continue;
    try {
      const snapshot = await readAccessModes(entry.url, { fetch: fetchFn, root: storage, model });
      const modes = new Set<Mode>();
      for (const row of snapshot.resource)
        if (row.agent.type === "webid" && row.agent.id === finding.requester)
          for (const mode of row.modes) modes.add(mode);
      entry.currentModes = [...modes].sort();
      entry.status = entry.excessModes.some((mode) => modes.has(mode)) ? "widened" : "narrowed";
    } catch {
      signal?.throwIfAborted();
      entry.currentModes = null;
      entry.status = "widened";
    }
  }
  const statuses = finding.targets.map((entry) => entry.status);
  if (finding.status !== "unverifiable")
    finding.status = statuses.includes("widened")
      ? "widened"
      : statuses.includes("narrowed")
        ? "narrowed"
        : "unaffected";
}
