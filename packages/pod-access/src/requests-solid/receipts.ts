// AUTHORED-BY Claude Fable 5.2
// Purpose and expiry of an approved Solid access request live only in the owner's DPV consent
// receipt (SDK-APP-06): WAC and ACP cannot express either. This reads them back for display.
import { policyFromRdf } from "@jeswr/solid-odrl";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import type { RoleGrant } from "../roles/types.js";
import { read, scoped, transport } from "./http.js";
import { values } from "./rdf.js";
import { ACCM, DCT, DPV, LDP, RDF } from "./vocab.js";

/** The most live (not revoked) grant records consulted for one annotation. */
export const MAX_RECEIPT_RECORDS = 200;
/** The most listed grant records examined at all, revoked ones included. */
export const MAX_RECEIPT_SCANNED = 1000;
const GRANT_NAME = /^grant-([0-9a-f]{64})\.ttl$/;

type ReceiptRole = "viewer" | "editor";
interface Receipt {
  purpose?: string;
  expiresAt?: Date;
  created: number;
}

/** Grant record ids listed directly in the records folder, in a stable order. */
function grantIds(listing: DatasetCore, folder: string): string[] {
  const ids = new Set<string>();
  for (const quad of listing.match(
    DataFactory.namedNode(folder),
    DataFactory.namedNode(LDP.contains),
  )) {
    if (quad.object.termType !== "NamedNode" || !quad.object.value.startsWith(folder)) continue;
    const id = GRANT_NAME.exec(quad.object.value.slice(folder.length))?.[1];
    if (id !== undefined) ids.add(id);
  }
  return [...ids].sort();
}
const receiptKey = (agent: string, role: string) => JSON.stringify([agent, role]);

/**
 * The newest live receipt per recipient and consented role for grants on exactly `url`.
 * Revoked grant records do not use up the record budget; `truncated` says records were left
 * unread, so a row may be missing its annotation.
 */
async function receipts(
  url: string,
  agents: ReadonlySet<string>,
  storageRoot: string,
  fetchFn: typeof fetch,
): Promise<{ found: Map<string, Receipt>; truncated: boolean }> {
  const storage = scoped(storageRoot, storageRoot.endsWith("/") ? storageRoot : `${storageRoot}/`);
  scoped(storage, url);
  const folder = new URL("settings/access-records/", storage).href;
  const found = new Map<string, Receipt>();
  const listing = await read(folder, fetchFn);
  if (!listing) return { found, truncated: false };
  const listed = grantIds(listing.dataset, folder);
  const ids = listed.slice(0, MAX_RECEIPT_SCANNED);
  let truncated = listed.length > ids.length;
  let live = 0;
  for (const id of ids) {
    if (live === MAX_RECEIPT_RECORDS) {
      truncated = true;
      break;
    }
    let revoked = false;
    try {
      const grantUrl = `${folder}grant-${id}.ttl`;
      const grant = await read(grantUrl, fetchFn);
      if (!grant) continue;
      revoked = values(grant.dataset, grantUrl, ACCM.revokedAt).length > 0;
      if (revoked) continue;
      const policy = policyFromRdf(grant.dataset);
      if (policy === undefined || policy.id !== grantUrl) continue;
      const rules = (policy.permissions ?? []).filter((rule) => rule.target === url);
      const recipients = new Set(rules.map((rule) => rule.assignee ?? policy.assignee));
      const agent = [...recipients][0];
      // One grant record names one recipient; anything else is not a record decide() wrote.
      if (recipients.size !== 1 || agent === undefined || !agents.has(agent)) continue;
      // The role this consent covered on this resource, as decide() maps the recorded actions.
      const actions = new Set<string>(rules.map((rule) => rule.action));
      const role: ReceiptRole | undefined = actions.has("write")
        ? "editor"
        : actions.has("read")
          ? "viewer"
          : undefined;
      if (role === undefined) continue;
      const receiptUrl = `${folder}receipt-${id}.ttl`;
      const receipt = await read(receiptUrl, fetchFn);
      if (!receipt) continue;
      const one = (predicate: string) => values(receipt.dataset, receiptUrl, predicate);
      const status = one(DPV.hasConsentStatus);
      // The receipt must point back at this grant, name this recipient and still be given.
      if (
        !one(RDF.type).includes(DPV.ConsentRecord) ||
        !one(ACCM.grantRef).includes(grantUrl) ||
        one(DPV.hasRecipient).join("\n") !== agent ||
        status.join("\n") !== DPV.ConsentGiven ||
        one(ACCM.revokedAt).length > 0
      )
        continue;
      const created = Date.parse(one(DCT.created)[0] ?? "") || 0;
      const key = receiptKey(agent, role);
      const previous = found.get(key);
      if (previous !== undefined && previous.created >= created) continue;
      const purpose = one(DPV.hasPurpose)[0];
      const expires = new Date(one(DPV.hasExpiryTime)[0] ?? "");
      found.set(key, {
        created,
        ...(purpose !== undefined && { purpose }),
        ...(Number.isFinite(expires.getTime()) && { expiresAt: expires }),
      });
    } catch {
      // An unreadable or malformed record annotates nothing; other records still apply.
    } finally {
      if (!revoked) live += 1;
    }
  }
  return { found, truncated };
}

/**
 * Add `purpose` and `expiresAt` from the owner's consent receipts to direct WebID rows. A
 * receipt applies when its `accm:grantRef` grant record targets exactly `url` for that agent,
 * the actions it records map to the row's current role, and neither record is revoked; the
 * newest one wins. A row whose role was changed after the consent is therefore not annotated.
 * This is display metadata only: it never proves or changes access, WAC and ACP do not enforce
 * the expiry, and any unreadable folder or record (for example for a manager who is not the
 * owner) simply leaves rows unannotated. `truncated` reports that grant records were left unread.
 */
export async function annotateReceipts(
  url: string,
  grants: RoleGrant[],
  storage: string,
  fetchFn: typeof fetch,
): Promise<{ grants: RoleGrant[]; truncated: boolean }> {
  const direct = (grant: RoleGrant) =>
    !grant.inherited && grant.agent.type === "webid" ? grant.agent.id : undefined;
  const agents = new Set(grants.flatMap((grant) => direct(grant) ?? []));
  if (agents.size === 0) return { grants, truncated: false };
  let result: Awaited<ReturnType<typeof receipts>>;
  try {
    result = await receipts(url, agents, storage, transport(fetchFn));
  } catch {
    return { grants, truncated: false };
  }
  const annotated = grants.map((grant) => {
    const receipt = result.found.get(receiptKey(direct(grant) ?? "", grant.role));
    if (receipt === undefined) return grant;
    return {
      ...grant,
      ...(receipt.purpose !== undefined && { purpose: receipt.purpose }),
      ...(receipt.expiresAt !== undefined && { expiresAt: receipt.expiresAt }),
    };
  });
  return { grants: annotated, truncated: result.truncated };
}
