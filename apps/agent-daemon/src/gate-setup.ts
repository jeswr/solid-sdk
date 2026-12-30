// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80c)
import {
  CONFIG_ED25519,
  type IntroductionCard,
  introduce,
  type OwnerMandate,
  type PinOptions,
  provisionAgent,
  saveAgent,
  scopedUrn,
  TrustStore,
  type TrustStoreData,
  writeTrustFile,
} from "@jeswr/agent-reference";
import { lstat, mkdir, realpath } from "fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "path";
import { readGate } from "./gate.js";
import { acquireLocalLease, writePrivate } from "./local.js";
import {
  answerLimit,
  hopLimit,
  iri,
  readTrustRegisters,
  TRUST_REGISTERS_FILE,
  type TrustRegister,
  type TrustRegisters,
  trustRegisterSchema,
  trustRootSchema,
  validateTrustRegisters,
} from "./trust-registers.js";

type Confirm = (prompt: string) => Promise<boolean>;

export function denyAllMandate({
  owner,
  actor,
  validFrom,
  validUntil,
}: Pick<OwnerMandate, "validFrom" | "validUntil"> & {
  owner: string;
  actor: string;
}): OwnerMandate {
  const policy = (name: string) => ({
    id: scopedUrn("policy", actor, name),
    type: "Set" as const,
    assigner: owner,
    assignee: actor,
    conflict: "prohibit" as const,
    permissions: [],
    prohibitions: [],
  });
  return {
    type: "OwnerMandate",
    id: scopedUrn("mandate", actor, "deny-all"),
    version: 1,
    issuer: owner,
    subject: actor,
    validFrom,
    validUntil,
    autonomous: policy("autonomous"),
    withApproval: policy("with-approval"),
  };
}

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";

/** Resolve symlink aliases in the existing prefix of a path which may not yet exist. */
async function canonical(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (!missing(error)) throw error;
    const parent = dirname(path);
    if (parent === path) throw error;
    // A dangling symlink is an existing unsafe path, not a missing container.
    try {
      if ((await lstat(path)).isSymbolicLink()) throw new Error("Unsafe gate custody path");
    } catch (statError) {
      if (!missing(statError)) throw statError;
    }
    return join(await canonical(parent), basename(path));
  }
}

function inside(path: string, parent: string): boolean {
  const rel = relative(parent, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`);
}

export async function initGate(o: {
  directory: string;
  ownerDir: string;
  agentWebId: string;
  ownerWebId: string;
  now?: () => Date;
  confirm: Confirm;
}): Promise<boolean> {
  async function paths() {
    const directory = await canonical(resolve(o.directory));
    const ownerDir = await canonical(resolve(o.ownerDir));
    const ownerKeyDirectory = await canonical(join(ownerDir, basename(directory)));
    if (
      inside(ownerDir, directory) ||
      inside(directory, ownerDir) ||
      inside(ownerKeyDirectory, directory) ||
      inside(directory, ownerKeyDirectory)
    )
      throw new Error("Owner custody must be outside the gate directory");
    try {
      await lstat(o.directory);
      throw new Error("Gate directory already exists");
    } catch (error) {
      if (!missing(error)) throw error;
    }
    return { directory, ownerDir };
  }
  await paths();
  for (const value of [o.agentWebId, o.ownerWebId]) {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password)
      throw new Error("Invalid gate WebID");
  }
  if (!(await o.confirm("Create the inbound gate and its separately held owner key?")))
    return false;
  const { directory, ownerDir } = await paths();
  const name = basename(directory);
  const agent = await provisionAgent({
    identity: { name, actor: o.agentWebId, party: o.ownerWebId },
    now: o.now?.() ?? new Date(),
    mandate: denyAllMandate,
    representationOperations: [],
  });
  await mkdir(directory, { mode: 0o700 });
  await saveAgent(dirname(directory), agent, [CONFIG_ED25519], { ownerDir });
  return true;
}

async function addPin(data: TrustStoreData, card: IntroductionCard, options: PinOptions) {
  const prior = await TrustStore.load(data);
  if (
    prior.data.keys.some(
      (key) =>
        ((key.kid === card.partyKey.kid || key.kid === card.actorKey.kid) &&
          !(key.role === "party" && key.subject === card.party && key.kid === card.partyKey.kid) &&
          !(key.role === "actor" && key.subject === card.actor && key.kid === card.actorKey.kid)) ||
        (key.role === "party" && key.subject === card.party && key.kid !== card.partyKey.kid),
    )
  )
    throw new Error("Introduction conflicts with an existing key");
  const trust = introduce(prior.data, card, undefined, options);
  await TrustStore.load(trust);
  return trust;
}

export async function pinPeer(
  o: PinOptions & {
    directory: string;
    card: IntroductionCard;
    confirm: Confirm;
    print?: (line: string) => void;
  },
): Promise<boolean> {
  const current = await readGate(o.directory);
  const card = structuredClone(o.card);
  if (
    typeof card.notice !== "string" ||
    card.notice.length > 1024 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(card.notice)
  )
    throw new Error("Invalid introduction notice");
  if (card.actor === current.identity.actor || card.party === current.identity.party)
    throw new Error("An introduction cannot replace the gate identity");
  for (const [subject, key] of [
    [card.actor, card.actorKey],
    [card.party, card.partyKey],
  ] as const) {
    if ("subject" in key && key.subject !== subject)
      throw new Error("Introduction key subject does not match its identity");
  }
  // Validate both keys, including a party key which introduce() might already know.
  const at = o.now?.() ?? new Date();
  const options = { defaultLifetimeDays: o.defaultLifetimeDays, now: () => at };
  const pins = introduce({ ...current.trust, keys: [] }, card, undefined, options);
  await TrustStore.load(pins);
  await addPin(current.trust, card, options);
  const review = [
    `Party thumbprint: ${card.partyKey.kid} (expires ${pins.keys[0]?.validUntil})`,
    `Actor thumbprint: ${card.actorKey.kid} (expires ${pins.keys[1]?.validUntil})`,
    card.notice,
  ].join("\n");
  o.print?.(review);
  const prompt = "Confirm both thumbprints with the peer out of band before pinning.";
  if (!(await o.confirm(o.print ? prompt : `${review}\n${prompt}`))) return false;
  const release = await acquireLocalLease(current.dir, "pin.lock", 100);
  try {
    const latest = await readGate(current.dir);
    if (
      latest.identity.actor !== current.identity.actor ||
      latest.identity.party !== current.identity.party ||
      latest.actorKey.kid !== current.actorKey.kid
    )
      throw new Error("Gate identity changed during confirmation");
    const trust = await addPin(latest.trust, card, options);
    await writeTrustFile(current.dir, trust);
  } finally {
    await release();
  }
  return true;
}

/**
 * Change the operator's register configuration. The change is validated and shown, then
 * confirmed out of band without holding the lock. Under the lock it is applied again to the
 * latest file, and it is written only if the review it produces is the one the operator
 * confirmed.
 */
async function updateTrustRegisters(o: {
  directory: string;
  prompt: string;
  confirm: Confirm;
  print?: (line: string) => void;
  change: (
    current: TrustRegisters,
    gate: Awaited<ReturnType<typeof readGate>>,
  ) => { next: TrustRegisters; review: string };
}): Promise<boolean> {
  const current = await readGate(o.directory);
  const { next, review } = o.change(await readTrustRegisters(current.dir), current);
  await validateTrustRegisters(next);
  o.print?.(review);
  if (!(await o.confirm(o.print ? o.prompt : `${review}\n${o.prompt}`))) return false;
  const release = await acquireLocalLease(current.dir, "trust.lock", 100);
  try {
    const latest = await readGate(current.dir);
    if (
      latest.identity.actor !== current.identity.actor ||
      latest.identity.party !== current.identity.party
    )
      throw new Error("Gate identity changed during confirmation");
    const applied = o.change(await readTrustRegisters(latest.dir), latest);
    if (applied.review !== review)
      throw new Error("Trust configuration changed during confirmation; run the command again");
    const validated = await validateTrustRegisters(applied.next);
    await writePrivate(latest.dir, TRUST_REGISTERS_FILE, `${JSON.stringify(validated, null, 2)}\n`);
  } finally {
    await release();
  }
  return true;
}

function ownIdentity(gate: Awaited<ReturnType<typeof readGate>>, id: string) {
  return id === gate.identity.actor || id === gate.identity.party || id === gate.trust.owner;
}

function registerReview(register: TrustRegister, position: number, current: TrustRegisters) {
  const root = current.roots.find(({ id }) => id === register.root);
  return [
    `Trust register: ${register.id}`,
    `Delegated by root: ${register.root}`,
    // The root's keys in effect now: a root re-added under the same IRI changes this review.
    ...(root?.keys.map(({ kid }) => `Root thumbprint: ${kid}`) ?? []),
    `Accepted for purpose: ${register.purpose}`,
    `Accepted for claims: ${register.claimTypes.join(", ")}`,
    `Recipients for operations: ${register.operations?.join(", ") || "none"}`,
    `Delegation hop limit: ${hopLimit(register)}`,
    `Answers reused for at most: ${answerLimit(register)} seconds`,
    `Consulted in position: ${position}`,
  ].join("\n");
}

/** Accept a trust root (TF-3). Only the operator adds one, after comparing its thumbprints. */
export async function addTrustRoot(o: {
  directory: string;
  root: unknown;
  confirm: Confirm;
  print?: (line: string) => void;
}): Promise<boolean> {
  const root = trustRootSchema.parse(structuredClone(o.root));
  return updateTrustRegisters({
    directory: o.directory,
    prompt: "Confirm the root's key thumbprints with its operator out of band before accepting it.",
    confirm: o.confirm,
    ...(o.print && { print: o.print }),
    change(current, gate) {
      if (ownIdentity(gate, root.id)) throw new Error("A trust root cannot be the gate identity");
      if (current.roots.some(({ id }) => id === root.id)) throw new Error("Trust root exists");
      return {
        next: { ...current, roots: [...current.roots, root] },
        review: [
          `Trust root: ${root.id}`,
          ...root.keys.map(({ kid }) => `Root thumbprint: ${kid}`),
        ].join("\n"),
      };
    },
  });
}

/** Accept a register under an accepted root, consulted after every earlier register (TF-4/7). */
export async function addTrustRegister(o: {
  directory: string;
  register: unknown;
  confirm: Confirm;
  print?: (line: string) => void;
}): Promise<boolean> {
  const register = trustRegisterSchema.parse(structuredClone(o.register));
  return updateTrustRegisters({
    directory: o.directory,
    prompt: "Confirm this register and its scope out of band before accepting its answers.",
    confirm: o.confirm,
    ...(o.print && { print: o.print }),
    change(current, gate) {
      if (ownIdentity(gate, register.id))
        throw new Error("A trust register cannot be the gate identity");
      if (current.registers.some(({ id }) => id === register.id))
        throw new Error("Trust register exists");
      return {
        next: { ...current, registers: [...current.registers, register] },
        review: registerReview(register, current.registers.length + 1, current),
      };
    },
  });
}

/** Block a party on the own list. A block beats a pin and every register entry (TF-2). */
export async function blockParty(o: {
  directory: string;
  party: string;
  confirm: Confirm;
  print?: (line: string) => void;
}): Promise<boolean> {
  const party = iri.parse(o.party);
  return updateTrustRegisters({
    directory: o.directory,
    prompt: "Block this party? The block overrides its pins and every register entry.",
    confirm: o.confirm,
    ...(o.print && { print: o.print }),
    change(current, gate) {
      if (ownIdentity(gate, party)) throw new Error("The gate identity cannot be blocked");
      if (current.blocked.includes(party)) throw new Error("Party is already blocked");
      return {
        next: { ...current, blocked: [...current.blocked, party] },
        review: `Block: ${party}`,
      };
    },
  });
}

/** Withdraw a trust root. A register that names it must be removed first. */
export async function removeTrustRoot(o: {
  directory: string;
  root: string;
  confirm: Confirm;
  print?: (line: string) => void;
}): Promise<boolean> {
  const id = iri.parse(o.root);
  return updateTrustRegisters({
    directory: o.directory,
    prompt: "Withdraw this root? Answers that chain to it are no longer accepted.",
    confirm: o.confirm,
    ...(o.print && { print: o.print }),
    change(current) {
      const root = current.roots.find((candidate) => candidate.id === id);
      if (!root) throw new Error("No such trust root");
      if (current.registers.some((register) => register.root === id))
        throw new Error("A register still names this root; remove the register first");
      return {
        next: { ...current, roots: current.roots.filter((candidate) => candidate !== root) },
        review: [
          `Withdraw trust root: ${root.id}`,
          ...root.keys.map(({ kid }) => `Root thumbprint: ${kid}`),
        ].join("\n"),
      };
    },
  });
}

/** Withdraw a register. Later registers move up one position. */
export async function removeTrustRegister(o: {
  directory: string;
  register: string;
  confirm: Confirm;
  print?: (line: string) => void;
}): Promise<boolean> {
  const id = iri.parse(o.register);
  return updateTrustRegisters({
    directory: o.directory,
    prompt: "Withdraw this register? Its answers are no longer accepted.",
    confirm: o.confirm,
    ...(o.print && { print: o.print }),
    change(current) {
      const index = current.registers.findIndex((register) => register.id === id);
      const register = current.registers[index];
      if (!register) throw new Error("No such trust register");
      return {
        next: { ...current, registers: current.registers.filter((_, i) => i !== index) },
        review: `Withdraw ${registerReview(register, index + 1, current)}`,
      };
    },
  });
}

/** Lift an own-list block. */
export async function unblockParty(o: {
  directory: string;
  party: string;
  confirm: Confirm;
  print?: (line: string) => void;
}): Promise<boolean> {
  const party = iri.parse(o.party);
  return updateTrustRegisters({
    directory: o.directory,
    prompt: "Lift this block? Pins and register answers for the party apply again.",
    confirm: o.confirm,
    ...(o.print && { print: o.print }),
    change(current) {
      if (!current.blocked.includes(party)) throw new Error("Party is not blocked");
      return {
        next: { ...current, blocked: current.blocked.filter((id) => id !== party) },
        review: `Unblock: ${party}`,
      };
    },
  });
}
