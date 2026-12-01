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

/** The most grant records read for one annotation; later records are not consulted. */
export const MAX_RECEIPT_RECORDS = 200;
const GRANT_NAME = /^grant-([0-9a-f]{64})\.ttl$/;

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
  return [...ids].sort().slice(0, MAX_RECEIPT_RECORDS);
}

/** The newest live receipt per recipient for grants on exactly `url`. */
async function receipts(
  url: string,
  agents: ReadonlySet<string>,
  storageRoot: string,
  fetchFn: typeof fetch,
): Promise<Map<string, Receipt>> {
  const storage = scoped(storageRoot, storageRoot.endsWith("/") ? storageRoot : `${storageRoot}/`);
  scoped(storage, url);
  const folder = new URL("settings/access-records/", storage).href;
  const found = new Map<string, Receipt>();
  const listing = await read(folder, fetchFn);
  if (!listing) return found;
  for (const id of grantIds(listing.dataset, folder)) {
    try {
      const grantUrl = `${folder}grant-${id}.ttl`;
      const grant = await read(grantUrl, fetchFn);
      if (!grant || values(grant.dataset, grantUrl, ACCM.revokedAt).length > 0) continue;
      const policy = policyFromRdf(grant.dataset);
      if (policy === undefined || policy.id !== grantUrl) continue;
      const recipients = new Set(
        (policy.permissions ?? [])
          .filter((rule) => rule.target === url)
          .map((rule) => rule.assignee ?? policy.assignee),
      );
      const agent = [...recipients][0];
      // One grant record names one recipient; anything else is not a record decide() wrote.
      if (recipients.size !== 1 || agent === undefined || !agents.has(agent)) continue;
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
      const previous = found.get(agent);
      if (previous !== undefined && previous.created >= created) continue;
      const purpose = one(DPV.hasPurpose)[0];
      const expires = new Date(one(DPV.hasExpiryTime)[0] ?? "");
      found.set(agent, {
        created,
        ...(purpose !== undefined && { purpose }),
        ...(Number.isFinite(expires.getTime()) && { expiresAt: expires }),
      });
    } catch {
      // An unreadable or malformed record annotates nothing; other records still apply.
    }
  }
  return found;
}

/**
 * Add `purpose` and `expiresAt` from the owner's consent receipts to direct WebID rows. A
 * receipt applies when its `accm:grantRef` grant record targets exactly `url` for that agent and
 * neither record is revoked; the newest one wins. This is display metadata only: it never proves
 * or changes access, WAC and ACP do not enforce the expiry, and any unreadable folder or record
 * (for example for a manager who is not the owner) simply leaves rows unannotated.
 */
export async function annotateReceipts(
  url: string,
  grants: RoleGrant[],
  storage: string,
  fetchFn: typeof fetch,
): Promise<RoleGrant[]> {
  const direct = (grant: RoleGrant) =>
    !grant.inherited && grant.agent.type === "webid" ? grant.agent.id : undefined;
  const agents = new Set(grants.flatMap((grant) => direct(grant) ?? []));
  if (agents.size === 0) return grants;
  let found: Map<string, Receipt>;
  try {
    found = await receipts(url, agents, storage, transport(fetchFn));
  } catch {
    return grants;
  }
  return grants.map((grant) => {
    const receipt = found.get(direct(grant) ?? "");
    if (receipt === undefined) return grant;
    return {
      ...grant,
      ...(receipt.purpose !== undefined && { purpose: receipt.purpose }),
      ...(receipt.expiresAt !== undefined && { expiresAt: receipt.expiresAt }),
    };
  });
}
