// AUTHORED-BY Claude Opus 5.6
/** The demo agent's activity log: numbered, chained entries, written as the real agent does. */
import {
  type AuditHead,
  type AuditRecord,
  auditHeadToTurtle,
  auditToTurtle,
  GENESIS,
  readAudit,
  readAuditHead,
  sealAudit,
} from "./audit";
import { type AgentClient, ConflictError } from "./client";
import { loadedRecords } from "./readers";

const ATTEMPTS = 5;
async function newest(client: AgentClient): Promise<AuditHead | undefined> {
  const [row] = await readAudit(client, { limit: 1 });
  if (row && !("record" in row)) throw new Error("The activity log can't be read");
  return row?.record;
}
/** Point the log's head at its newest entry, if a closed tab left it behind. */
export async function syncLedgerHead(client: AgentClient): Promise<void> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const last = await newest(client);
    const head = await readAuditHead(client);
    if (!last || (head && head.seq >= last.seq)) return;
    const body = await auditHeadToTurtle(client.paths.auditChain, last);
    try {
      if (!head) await client.create(client.paths.auditChain, body);
      else
        await client.replace(
          client.paths.auditChain,
          body,
          (await client.graph(client.paths.auditChain)).etag as string,
        );
      return;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
}
/** Append one entry. Another writer that takes the number first is simply followed. */
export async function appendLedger(
  client: AgentClient,
  record: AuditRecord,
  now: () => Date,
): Promise<void> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const last = await newest(client);
    const seq = (last?.seq ?? 0) + 1;
    const entry = sealAudit(seq, now().toISOString(), last?.hash ?? GENESIS, record);
    const url = `${client.paths.audit}${seq}.ttl`;
    try {
      await client.create(url, await auditToTurtle(url, entry));
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      continue;
    }
    return syncLedgerHead(client);
  }
  throw new Error("The activity log is busy");
}
/** Every record in the log that is about one request, newest first. */
export async function ledgerFor(client: AgentClient, proposal: string): Promise<AuditRecord[]> {
  return loadedRecords(await readAudit(client))
    .map((entry) => entry.record)
    .filter(
      (record): record is AuditRecord =>
        record.type !== "ledger-checkpoint" && record.proposal === proposal,
    );
}
