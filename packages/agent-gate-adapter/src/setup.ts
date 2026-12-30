// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { scopedUrn } from "@jeswr/agent-reference/core/canonical";
import { DEFAULT_LIMITS } from "@jeswr/agent-reference/core/limits";
import { PREQUAL_OP } from "@jeswr/agent-reference/domains/mortgage";
import { loadMandate, type OwnerMandate } from "@jeswr/agent-reference/mechanisms/mandate";
import { TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import { CONFIG_ED25519 } from "@jeswr/agent-reference/profile/configurations";
import {
  agentDir,
  type IntroductionCard,
  introduce,
  ownerKeyPath,
  type PinOptions,
  provisionAgent,
  readAgent,
  saveAgent,
  writeTrustFile,
} from "@jeswr/agent-reference/setup";
import {
  FileLedger,
  LEDGER_GENESIS,
  type LedgerEntry,
  type LedgerHead,
  verifyLedgerAtHead,
} from "@jeswr/agent-reference/store/ledger";
import { FileStateStore, readRuntimeStateFile } from "@jeswr/agent-reference/store/state";
import { lstatSync, mkdirSync, realpathSync } from "fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "path";
import { endpointOf } from "./carriage.js";
import { missing, readLocal, writeLocal } from "./files.js";

export const stateFile = (directory: string) => join(directory, "state.nq");
export const ledgerFile = (directory: string) => join(directory, "record.nq");

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    if (!missing(error)) throw error;
    try {
      lstatSync(path);
      throw new Error("Dangling custody path");
    } catch (error) {
      if (!missing(error)) throw error;
    }
    return join(canonical(dirname(path)), basename(path));
  }
}

function within(path: string, root: string) {
  const child = relative(root, path);
  return !isAbsolute(child) && child !== ".." && !child.startsWith(`..${sep}`);
}

function webIdentity(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Expected an HTTPS identity");
  return url.href;
}

export function denyAll({
  owner,
  actor,
  validFrom,
  validUntil,
}: {
  owner: string;
  actor: string;
  validFrom: string;
  validUntil: string;
}): OwnerMandate {
  const policy = (name: string) => ({
    id: scopedUrn("policy", actor, name),
    type: "Set" as const,
    conflict: "prohibit" as const,
    assigner: owner,
    assignee: actor,
    permissions: [],
    prohibitions: [],
  });
  return {
    type: "OwnerMandate",
    id: scopedUrn("mandate", actor, "adapter"),
    version: 1,
    issuer: owner,
    subject: actor,
    validFrom,
    validUntil,
    autonomous: policy("autonomous"),
    withApproval: policy("with-approval"),
  };
}

const custodyFile = (directory: string) => join(directory, "custody.json");
/** Where `init` puts the principal's pinned copy of the gate's public request-signing key. */
export const gateKeyPath = (ownerDir: string, name: string) =>
  join(dirname(ownerKeyPath(ownerDir, name)), "gate.public.json");

export function requireSeparatePrincipal(directory: string) {
  const uid = process.getuid?.();
  const { principalUid } = JSON.parse(readLocal(custodyFile(directory), 1024));
  if (uid === undefined || uid === 0 || !Number.isSafeInteger(principalUid) || uid === principalUid)
    throw new Error("Serve under an unprivileged account separate from the provisioning principal");
}

export async function init(directory: string, ownerDir: string, actor: string, owner: string) {
  const dir = canonical(resolve(directory));
  const custody = canonical(resolve(ownerDir));
  const keyDir = canonical(join(custody, basename(dir)));
  if (within(keyDir, dir) || within(dir, keyDir) || within(dir, custody) || within(custody, dir))
    throw new Error("Principal custody must be outside the gate directory");
  const principalUid = process.getuid?.();
  if (principalUid === undefined) throw new Error("Provisioning requires POSIX account custody");
  const name = basename(dir);
  agentDir(dirname(dir), name);
  try {
    lstatSync(ownerKeyPath(custody, name));
    throw new Error("A principal key already exists for this gate name");
  } catch (error) {
    if (!missing(error)) throw error;
  }
  const identity = { name, actor: webIdentity(actor), party: webIdentity(owner) };
  if (identity.actor === identity.party)
    throw new Error("Use separate actor and principal identities");
  const gate = await provisionAgent({
    identity,
    now: new Date(),
    mandate: denyAll,
    representationOperations: [PREQUAL_OP.id],
  });
  mkdirSync(dir, { mode: 0o700 });
  await saveAgent(dirname(dir), gate, [CONFIG_ED25519], { ownerDir: custody });
  writeLocal(custodyFile(dir), JSON.stringify({ principalUid }));
  // The principal's pinned copy of the gate key, which verifies the gate's approval requests.
  const { kid, alg, publicJwk } = gate.actorKey;
  writeLocal(gateKeyPath(custody, name), JSON.stringify({ kid, alg, publicJwk }), 0o644);
}

export function gateDirectory(directory: string) {
  const dir = resolve(directory);
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || (stat.mode & 0o777) !== 0o700 || stat.uid !== process.getuid?.())
    throw new Error("Gate directory must be owned by the gate user with mode 0700");
  return dir;
}

export async function storedGate(directory: string) {
  const dir = gateDirectory(directory);
  const stored = await readAgent(dirname(dir), basename(dir));
  if (stored.ownerCustody !== "separate") throw new Error("Principal custody must be separate");
  return stored;
}

export async function pin(
  directory: string,
  path: string,
  partyKid: string,
  actorKid: string,
  options: PinOptions = {},
) {
  gateDirectory(directory);
  const lock = new FileStateStore(stateFile(directory));
  try {
    const stored = await storedGate(directory);
    const { trust } = stored;
    const card: IntroductionCard = JSON.parse(readLocal(path));
    webIdentity(card.actor);
    webIdentity(card.party);
    if (
      card.actor === stored.identity.actor ||
      card.party === stored.identity.party ||
      card.actorKey.kid === card.partyKey.kid
    )
      throw new Error("Introduction conflicts with reserved identities");
    for (const endpoint of card.endpoints) endpointOf(endpoint);
    for (const key of trust.keys) {
      if (
        (key.kid === actorKid &&
          (key.role !== "actor" || key.subject !== card.actor || key.party !== card.party)) ||
        (key.kid === partyKid && (key.role !== "party" || key.subject !== card.party)) ||
        (key.role === "actor" && key.subject === card.actor && key.kid !== actorKid) ||
        (key.role === "party" && key.subject === card.party && key.kid !== partyKid)
      )
        throw new Error("Introduction conflicts with an existing pin");
    }
    const thumbprints = { party: partyKid, actor: actorKid };
    const at = options.now?.() ?? new Date();
    const review = { ...options, now: () => at };
    await TrustStore.load(introduce({ ...trust, keys: [] }, card, thumbprints, review));
    const next = introduce(trust, card, thumbprints, review);
    await TrustStore.load(next);
    await writeTrustFile(stored.dir, next);
  } finally {
    lock.close();
  }
}

export async function installMandate(directory: string, path: string) {
  gateDirectory(directory);
  const lock = new FileStateStore(stateFile(directory));
  try {
    const stored = await storedGate(directory);
    const jws = readLocal(path).trim();
    const verified = await loadMandate(jws, {
      trust: await TrustStore.load(stored.trust),
      actor: stored.identity.actor,
      limits: DEFAULT_LIMITS,
      at: new Date().toISOString(),
    });
    if (!verified.ok) throw new Error("Mandate failed engine verification");
    writeLocal(join(stored.dir, "mandate.jws"), jws);
  } finally {
    lock.close();
  }
}

/**
 * Assess retained rows (oldest first, as stored) against the checkpoint saved with the runtime
 * state, the way the engine does. The recorded prefix is the physical prefix through the saved
 * checkpoint row, verified to end at that head; rows after it are an uncommitted tail, never
 * counted as recorded. `recoverable` holds only when the engine would drop that tail and resume:
 * a saved checkpoint exists, the prefix verifies, and every tail row is past the checkpoint
 * (otherwise `FileLedger.recoverUncommittedSuffix` refuses the interleaved rows).
 */
export function assessLedger(rows: readonly LedgerEntry[], saved: LedgerHead | undefined) {
  const head = saved ?? LEDGER_GENESIS;
  const at = head.seq === 0 ? -1 : rows.findIndex(({ seq }) => seq === head.seq);
  const prefix = head.seq === 0 ? [] : at < 0 ? rows : rows.slice(0, at + 1);
  const committed = verifyLedgerAtHead(prefix, head);
  const tail = head.seq === 0 ? rows : at < 0 ? [] : rows.slice(at + 1);
  const first = tail[0];
  const last = tail.at(-1);
  const uncommitted =
    first && last
      ? {
          rows: tail.length,
          fromSeq: first.seq,
          toSeq: last.seq,
          recoverable:
            saved !== undefined && committed.ok && tail.every(({ seq }) => seq > head.seq),
        }
      : undefined;
  return { ok: committed.ok && !uncommitted, head, ledger: committed, uncommitted };
}

/** Verify the gate's record as the engine trusts it. See `assessLedger`. */
export function ledgerStatus(directory: string) {
  const saved = readRuntimeStateFile(stateFile(directory)).ledgerAuditHead;
  const ledger = new FileLedger(ledgerFile(directory));
  const rows = ledger.entries({ allowIncompleteTail: false });
  const { ok, head, ledger: check, uncommitted } = assessLedger(rows, saved);
  const ledgerHead = ledger.head();
  return {
    ok,
    head,
    ledgerHead,
    ledger: check,
    ...(uncommitted ? { uncommitted, observedLedger: verifyLedgerAtHead(rows, ledgerHead) } : {}),
  };
}
