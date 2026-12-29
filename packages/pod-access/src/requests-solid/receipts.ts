// AUTHORED-BY Claude Opus 5.5
// SDK-APP-06: show the purpose and recorded end date of an approved request beside the role it
// granted. Display only: the receipt never changes access, the grant version, or what is granted.
import { policyFromRdf } from "@jeswr/solid-odrl";
import { DataFactory } from "n3";
import { readGrants } from "../roles/client.js";
import type { GrantSnapshot, RoleGrant, RolesOptions } from "../roles/types.js";
import { roleFor } from "./acl.js";
import { httpUrl, read, scoped, transport } from "./http.js";
import type { RequestMode } from "./inbox.js";
import { values } from "./rdf.js";
import { ACCM, DCT, DPV, LDP } from "./vocab.js";

/** Most grant records read for one call (revoked and unrelated records included). */
export const MAX_RECORD_READS = 1000;
/** Most live grant records for the resource whose receipts are read for one call. */
export const MAX_RECEIPT_RECORDS = 200;
const CONCURRENCY = 6;
const NAME = /^grant-([0-9a-f]{64})\.ttl$/;
const ACTIONS: Readonly<Record<string, RequestMode>> = Object.freeze({
  read: "read",
  write: "write",
  modify: "write",
  append: "append",
});

export interface ReceiptOptions extends RolesOptions {
  /** The owner's storage root; records live in `<storage>settings/access-records/`. */
  storage: string;
  signal?: AbortSignal;
  /** Lower the read caps (never above MAX_RECORD_READS / MAX_RECEIPT_RECORDS). */
  maxRecordReads?: number;
  maxReceiptRecords?: number;
}
/** `readGrants` rows, with purpose and expiry from consent receipts where they still apply. */
export interface ReceiptGrantSnapshot extends GrantSnapshot {
  /** Not every record was considered (a read cap was hit or the records folder was unreadable). */
  truncated: boolean;
}

interface Found {
  agent: string;
  role: "viewer" | "editor";
  purpose?: string;
  expiresAt?: Date;
  created: string;
  receipt: string;
}

async function inspect(
  grantUrl: string,
  url: string,
  agents: ReadonlySet<string>,
  fetchFn: typeof fetch,
): Promise<Found[] | "revoked" | "unrelated"> {
  const grant = await read(grantUrl, fetchFn);
  if (!grant) return "unrelated";
  if (values(grant.dataset, grantUrl, ACCM.revokedAt).length) return "revoked";
  const policy = policyFromRdf(grant.dataset);
  const modes = new Map<string, Set<RequestMode>>();
  for (const rule of policy?.permissions ?? []) {
    const agent = rule.assignee;
    const mode = ACTIONS[rule.action];
    if (rule.target !== url || agent === undefined || !agents.has(agent) || mode === undefined)
      continue;
    const set = modes.get(agent) ?? new Set<RequestMode>();
    set.add(mode);
    modes.set(agent, set);
  }
  if (modes.size === 0) return "unrelated";
  const receiptUrl = grantUrl.replace(/\/grant-([0-9a-f]{64})\.ttl$/, "/receipt-$1.ttl");
  const receipt = await read(receiptUrl, fetchFn);
  if (!receipt) return [];
  const r = (predicate: string) => values(receipt.dataset, receiptUrl, predicate);
  if (
    r(ACCM.grantRef).length !== 1 ||
    r(ACCM.grantRef)[0] !== grantUrl ||
    r(ACCM.revokedAt).length ||
    r(DPV.hasConsentStatus).length !== 1 ||
    r(DPV.hasConsentStatus)[0] !== DPV.ConsentGiven ||
    r(DPV.hasRecipient).length !== 1
  )
    return [];
  const recipient = r(DPV.hasRecipient)[0] as string;
  const granted = modes.get(recipient);
  if (granted === undefined) return [];
  const purpose = r(DPV.hasPurpose)[0];
  const expiresAt = new Date(r(DPV.hasExpiryTime)[0] ?? Number.NaN);
  return [
    {
      agent: recipient,
      role: roleFor([...granted]),
      ...(purpose !== undefined && { purpose }),
      ...(Number.isFinite(expiresAt.getTime()) && { expiresAt }),
      created: r(DCT.created)[0] ?? "",
      receipt: receiptUrl,
    },
  ];
}

/**
 * `readGrants(url)` plus purpose and recorded expiry from the owner's consent receipts. A direct
 * WebID row is annotated only when a live (unrevoked, consent-given) receipt points back at a
 * grant record for this resource and recipient whose modes map to the row's current role; a role
 * changed since is left unannotated. The ACL does not name the grant record behind an entry, so a
 * hand revoke in the ACL followed by a hand re-share of the same role still matches (display only).
 * The newest receipt wins. Reads stay in
 * `<storage>settings/access-records/` (direct `grant-<64 hex>.ttl` children, bounded bytes, no
 * redirects); failures leave rows unannotated and never change `version`. Annotated rows carry
 * purpose/expiry, which WAC/ACP `setGrants` refuses: pass the plain `readGrants` rows back.
 */
export async function readGrantsWithReceipts(
  url: string,
  options: ReceiptOptions,
): Promise<ReceiptGrantSnapshot> {
  const snapshot = await readGrants(url, options);
  const rows = snapshot.grants.filter((g) => !g.inherited && g.agent.type === "webid");
  if (rows.length === 0) return { ...snapshot, truncated: false };
  const agents = new Set(rows.map((g) => (g.agent as { id: string }).id));
  const fetchFn = transport(options.fetch, options.signal);
  const folder = scoped(options.storage, new URL("settings/access-records/", options.storage).href);
  let names: string[];
  try {
    const listing = await read(folder, fetchFn);
    names = [];
    for (const q of listing?.dataset.match(
      DataFactory.namedNode(folder),
      DataFactory.namedNode(LDP.contains),
    ) ?? []) {
      if (q.object.termType !== "NamedNode") continue;
      const member = q.object.value;
      if (!member.startsWith(folder) || !NAME.test(member.slice(folder.length))) continue;
      names.push(httpUrl(member));
    }
  } catch {
    options.signal?.throwIfAborted();
    return { ...snapshot, truncated: true };
  }
  names = [...new Set(names)].sort();
  const maxReads = Math.min(options.maxRecordReads ?? MAX_RECORD_READS, MAX_RECORD_READS);
  const maxLive = Math.min(options.maxReceiptRecords ?? MAX_RECEIPT_RECORDS, MAX_RECEIPT_RECORDS);
  let truncated = names.length > maxReads;
  const found: Found[] = [];
  let live = 0;
  let next = 0;
  const queue = names.slice(0, maxReads);
  const worker = async () => {
    while (next < queue.length) {
      if (live >= maxLive) {
        truncated = true;
        return;
      }
      const grantUrl = queue[next++] as string;
      let result: Awaited<ReturnType<typeof inspect>>;
      try {
        result = await inspect(grantUrl, url, agents, fetchFn);
      } catch {
        options.signal?.throwIfAborted();
        continue;
      }
      if (result === "revoked" || result === "unrelated") continue;
      live++;
      found.push(...result);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  options.signal?.throwIfAborted();
  // The newest receipt wins (by creation time, then URL): later entries overwrite earlier ones.
  const newest = new Map<string, Found>();
  found.sort((a, b) =>
    a.created === b.created
      ? a.receipt.localeCompare(b.receipt)
      : a.created.localeCompare(b.created),
  );
  for (const f of found) newest.set(JSON.stringify([f.agent, f.role]), f);
  const grants: RoleGrant[] = snapshot.grants.map((row) => {
    if (row.inherited || row.agent.type !== "webid") return row;
    const f = newest.get(JSON.stringify([row.agent.id, row.role]));
    if (f === undefined) return row;
    return {
      ...row,
      ...(f.purpose !== undefined && { purpose: f.purpose }),
      ...(f.expiresAt !== undefined && { expiresAt: f.expiresAt }),
    };
  });
  return { ...snapshot, grants, truncated };
}
