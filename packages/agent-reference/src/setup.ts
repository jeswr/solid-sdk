// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6
/**
 * Local provisioning: keys, owner-signed mandate and representation statement, public
 * introduction cards, and the reviewed step that pins a peer's card.
 *
 * Private keys are generated at runtime into directories the caller chooses (the CLI
 * default `.awp-runtime/` is git-ignored) with mode 0600. They are synthetic test keys
 * with no production claim.
 *
 * Owner custody. The SERVICE directory (`<root>/<name>/`) holds what the running agent needs:
 * the actor key, identity, owner-signed mandate/representation, trust and card. Opening an
 * agent (`readAgent`) never reads owner private material. The OWNER key signs mandates and
 * approvals and is read only by explicit owner-signing commands (`readOwnerKey`):
 *  - separate custody (`saveAgent(..., { ownerDir })`, CLI `init --owner-dir DIR`): the owner
 *    key is written to `DIR/<name>/owner.private.jwk.json` and never into the service dir;
 *  - colocated (compatibility for directories created before phase 7, or `init` without
 *    `--owner-dir`): the owner key sits at `keys/owner.private.jwk.json` in the service dir.
 * Separate directories for the same OS user are a filesystem boundary only — not hardware
 * custody or OS-level isolation. No location is discovered: the operator names it each time.
 */
import { serialize } from "@jeswr/rdf-serialize";
import type { JWK } from "jose";
import { canonicalJson, scopedUrn } from "./core/canonical.js";
import { instantBefore, isIsoInstant } from "./core/schema.js";
import type { Iri } from "./core/types.js";
import {
  generateSigningKey,
  type KeyAlg,
  loadSigningKey,
  type SigningKey,
} from "./mechanisms/jws.js";
import { type OwnerMandate, signMandate } from "./mechanisms/mandate.js";
import { type RepresentationStatement, signStatement, TYP } from "./mechanisms/statements.js";
import {
  type PinnedKey,
  type SourceAuthorityRule,
  type TrustStoreData,
  timestampRecordKeyDelegations,
} from "./mechanisms/trust.js";
import { rootsFromRdf, rootsGraph } from "./model/store/roots.js";
import { trustFromRdf, trustTurtleGraph } from "./model/store/trust.js";
import {
  Buffer,
  basename,
  chmodSync,
  dirname,
  existsSync,
  join,
  lstatSync,
  mkdirSync,
  open,
  randomUUID,
  readFileSync,
  renameSync,
  resolve,
  rmSync,
  sep,
  writeFileSync,
} from "./platform/index.js";
import { AWP, PROV, SCHEMA } from "./profile/vocabulary.js";
import { fsyncDir } from "./store/state.js";
import { loadRoots, type RootStoreData } from "./trust/roots/entry.js";
import {
  decodeLocalStoreUtf8,
  LOCAL_TURTLE_QUADS,
  readLocalStoreFile,
  readLocalStoreRdf,
} from "./wire/store-quads.js";

type IntroductionKey = Pick<PinnedKey, "kid" | "alg" | "publicJwk" | "validUntil">;

export interface PinOptions {
  readonly defaultLifetimeDays?: number;
  readonly now?: () => Date;
}

export class PinLifetimeError extends Error {}

/** Parse the operator's lifetime using the same spelling at each command line. */
export function cliPinOptions(days: string | undefined, now?: () => Date): PinOptions {
  if (days !== undefined && !/^[1-9]\d*$/.test(days))
    throw new Error("--default-lifetime-days must be a positive whole number.");
  return { now, ...(days !== undefined && { defaultLifetimeDays: Number(days) }) };
}

export function pinCliError(error: unknown): never {
  if (error instanceof PinLifetimeError)
    throw new Error(error.message.replace("defaultLifetimeDays", "--default-lifetime-days"));
  throw error;
}

function pinExpiry(key: { readonly validUntil?: string }, options: PinOptions, now: Date): string {
  const days = options.defaultLifetimeDays;
  const stated = key.validUntil;
  if (stated !== undefined && !isIsoInstant(stated))
    throw new PinLifetimeError("Invalid key expiry");
  if (days === undefined && stated) return stated;
  const end = new Date(now.getTime() + (days ?? 0) * 86_400_000);
  if (
    !Number.isSafeInteger(days) ||
    !days ||
    days < 1 ||
    !Number.isFinite(end.getTime()) ||
    end.getUTCFullYear() > 9999
  )
    throw new PinLifetimeError(
      "Set defaultLifetimeDays to a positive whole number of days for a key without an expiry.",
    );
  const limit = end.toISOString();
  return stated && instantBefore(stated, limit) ? stated : limit;
}

export interface IntroductionCard {
  readonly type: "AwpIntroductionCard";
  readonly party: Iri;
  readonly actor: Iri;
  readonly operator?: Iri;
  readonly partyKey: IntroductionKey;
  readonly actorKey: IntroductionKey;
  readonly endpoints: readonly string[];
  readonly notice: string;
}

export interface Identity {
  readonly name: string;
  readonly party: Iri;
  readonly actor: Iri;
  readonly operator?: Iri;
  readonly email?: string;
  readonly descriptionUrl?: string;
}

export interface ProvisionedAgent {
  readonly identity: Identity;
  readonly ownerKey: SigningKey;
  readonly actorKey: SigningKey;
  readonly mandateJws: string;
  readonly representationJws: string;
  readonly trust: TrustStoreData;
  readonly card: IntroductionCard;
  readonly privateJwks?: { readonly owner: JWK; readonly actor: JWK };
}

export const CARD_NOTICE =
  "Public verification material only. Compare both thumbprints with the owner out of band " +
  "before pinning. Pinning a card establishes key attribution, not authority.";

export async function provisionAgent(input: {
  identity: Identity;
  alg?: KeyAlg;
  now: Date;
  mandate: (ids: { owner: Iri; actor: Iri; validFrom: string; validUntil: string }) => OwnerMandate;
  representationOperations: readonly Iri[];
  validityDays?: number;
  /**
   * An EXISTING owner (organisation) key to sign this agent's mandate and representation —
   * several actors of one organisation, each with its own actor key and mandate. Its private
   * part is not returned (it already lives in the owner directory).
   */
  existingOwnerKey?: SigningKey;
  /**
   * Fixed keys for reproducible synthetic runs (reference traces). Their private JWKs are
   * not returned. Absent: fresh keys are generated, as before.
   */
  fixedKeys?: { readonly owner: SigningKey; readonly actor: SigningKey };
}): Promise<ProvisionedAgent> {
  const alg = input.alg ?? "EdDSA";
  const owner = input.fixedKeys
    ? { key: input.fixedKeys.owner, privateJwk: undefined }
    : input.existingOwnerKey
      ? { key: input.existingOwnerKey, privateJwk: undefined }
      : await generateSigningKey(alg);
  const actor = input.fixedKeys
    ? { key: input.fixedKeys.actor, privateJwk: undefined }
    : await generateSigningKey(alg);
  return assemble({
    ...input,
    alg,
    ownerKey: owner.key,
    actorKey: actor.key,
    ...(input.fixedKeys
      ? {}
      : { privateJwks: { owner: owner.privateJwk as JWK, actor: actor.privateJwk as JWK } }),
  });
}

async function assemble(input: {
  identity: Identity;
  alg: KeyAlg;
  now: Date;
  mandate: (ids: { owner: Iri; actor: Iri; validFrom: string; validUntil: string }) => OwnerMandate;
  representationOperations: readonly Iri[];
  validityDays?: number;
  ownerKey: SigningKey;
  actorKey: SigningKey;
  privateJwks?: { owner: JWK; actor: JWK };
}): Promise<ProvisionedAgent> {
  const { identity } = input;
  const validFrom = new Date(input.now.getTime() - 60_000).toISOString();
  const validUntil = new Date(
    input.now.getTime() + (input.validityDays ?? 30) * 86_400_000,
  ).toISOString();
  const mandate = input.mandate({
    owner: identity.party,
    actor: identity.actor,
    validFrom,
    validUntil,
  });
  const mandateJws = await signMandate(input.ownerKey, mandate);
  const rep: RepresentationStatement = {
    type: "RepresentationStatement",
    id: scopedUrn("representation", identity.actor, String(input.now.getTime())),
    party: identity.party,
    actor: identity.actor,
    actorKid: input.actorKey.kid,
    ...(identity.operator ? { operator: identity.operator } : {}),
    operations: [...input.representationOperations],
    validFrom,
    validUntil,
    issuedAt: input.now.toISOString(),
  };
  const representationJws = await signStatement(input.ownerKey, TYP.representation, rep);
  const ownerPin: PinnedKey = {
    role: "party",
    subject: identity.party,
    kid: input.ownerKey.kid,
    alg: input.ownerKey.alg,
    publicJwk: input.ownerKey.publicJwk,
    note: "local owner (pinned at provisioning)",
  };
  const card: IntroductionCard = {
    type: "AwpIntroductionCard",
    party: identity.party,
    actor: identity.actor,
    ...(identity.operator ? { operator: identity.operator } : {}),
    partyKey: {
      kid: input.ownerKey.kid,
      alg: input.ownerKey.alg,
      publicJwk: input.ownerKey.publicJwk,
    },
    actorKey: {
      kid: input.actorKey.kid,
      alg: input.actorKey.alg,
      publicJwk: input.actorKey.publicJwk,
    },
    endpoints: identity.email ? [`mailto:${identity.email}`] : [],
    notice: CARD_NOTICE,
  };
  return {
    identity,
    ownerKey: input.ownerKey,
    actorKey: input.actorKey,
    mandateJws,
    representationJws,
    trust: { version: 1, owner: identity.party, keys: [ownerPin], sourceAuthority: [] },
    card,
    ...(input.privateJwks ? { privateJwks: input.privateJwks } : {}),
  };
}

/** Re-sign a new mandate/representation for an existing identity (e.g. to test expiry). */
export async function reissue(
  agent: ProvisionedAgent,
  input: {
    now: Date;
    mandate: (ids: {
      owner: Iri;
      actor: Iri;
      validFrom: string;
      validUntil: string;
    }) => OwnerMandate;
    representationOperations: readonly Iri[];
    validityDays?: number;
  },
): Promise<ProvisionedAgent> {
  const next = await assemble({
    ...input,
    identity: agent.identity,
    alg: agent.actorKey.alg,
    ownerKey: agent.ownerKey,
    actorKey: agent.actorKey,
  });
  return { ...next, trust: agent.trust };
}

/**
 * Pin a peer's introduction card. This is the reviewed, local step that makes a peer's
 * keys verifiable; `expectedThumbprints` (when given) must match what the owner compared.
 */
export function introduce(
  trust: TrustStoreData,
  card: IntroductionCard,
  expectedThumbprints?: { party: string; actor: string },
  options: PinOptions = {},
): TrustStoreData {
  if (card.type !== "AwpIntroductionCard") throw new Error("not an introduction card");
  if (
    expectedThumbprints &&
    (expectedThumbprints.party !== card.partyKey.kid ||
      expectedThumbprints.actor !== card.actorKey.kid)
  ) {
    throw new Error("thumbprints do not match the out-of-band comparison");
  }
  const now = options.now?.() ?? new Date();
  const partyUntil = pinExpiry(card.partyKey, options, now);
  const actorUntil = pinExpiry(card.actorKey, options, now);
  const keys = trust.keys.filter((k) => k.kid !== card.partyKey.kid && k.kid !== card.actorKey.kid);
  const partyPinned = keys.some((k) => k.role === "party" && k.subject === card.party);
  return {
    ...trust,
    keys: [
      ...keys,
      ...(partyPinned
        ? []
        : [
            {
              role: "party" as const,
              subject: card.party,
              kid: card.partyKey.kid,
              alg: card.partyKey.alg,
              publicJwk: card.partyKey.publicJwk,
              validUntil: partyUntil,
              note: "pinned by introduction",
            },
          ]),
      {
        role: "actor" as const,
        subject: card.actor,
        party: card.party,
        kid: card.actorKey.kid,
        alg: card.actorKey.alg,
        publicJwk: card.actorKey.publicJwk,
        endpoints: [...card.endpoints],
        validUntil: actorUntil,
        note: "pinned by introduction",
      },
    ],
  };
}

/** Pin an evidence issuer (payroll company, programme authority, ...). */
export function pinIssuer(
  trust: TrustStoreData,
  issuer: Iri,
  key: IntroductionKey,
  note?: string,
  options: PinOptions = {},
): TrustStoreData {
  return {
    ...trust,
    keys: [
      ...trust.keys.filter((k) => k.kid !== key.kid),
      {
        role: "issuer",
        subject: issuer,
        kid: key.kid,
        alg: key.alg,
        publicJwk: key.publicJwk,
        validUntil: pinExpiry(key, options, options.now?.() ?? new Date()),
        ...(note ? { note } : {}),
      },
    ],
  };
}

export function addSourceRule(trust: TrustStoreData, rule: SourceAuthorityRule): TrustStoreData {
  return {
    ...trust,
    sourceAuthority: [...trust.sourceAuthority.filter((r) => r.id !== rule.id), rule],
  };
}

// ------------------------------------------------------------------ on-disk layout

function writePrivate(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value, null, 2), { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function agentDir(root: string, name: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name))
    throw new Error("agent name must be [a-z0-9-], max 41 chars");
  return join(root, name);
}

export const COLOCATED_OWNER_KEY = "keys/owner.private.jwk.json";
export const OWNER_KEY_FILE = "owner.private.jwk.json";

/** Where an owner directory keeps one agent's owner key. */
export function ownerKeyPath(ownerDir: string, name: string): string {
  return join(ownerDir, basename(agentDir("", name)), OWNER_KEY_FILE);
}

/**
 * Write a provisioned agent to `<root>/<name>/` (private keys 0600). With `ownerDir` the owner
 * key goes to `ownerDir/<name>/` only (separate custody); without it, it is colocated in the
 * service directory (compatibility).
 */
export async function saveAgent(
  root: string,
  agent: ProvisionedAgent,
  accepted: readonly string[],
  options: {
    ownerDir?: string;
    /** Owner-key name in the owner directory (default: the agent name; an org may share one). */
    ownerName?: string;
    /** The owner key already exists there (shared organisation key): do not write it. */
    reuseOwnerKey?: boolean;
  } = {},
): Promise<string> {
  const dir = agentDir(root, agent.identity.name);
  if (!agent.privateJwks) throw new Error("private key material unavailable to save");
  const ownerRecord = { alg: agent.ownerKey.alg, jwk: agent.privateJwks.owner };
  if (options.ownerDir) {
    const path = ownerKeyPath(resolve(options.ownerDir), options.ownerName ?? agent.identity.name);
    const keyDir = dirname(path);
    const service = resolve(dir);
    const within = (a: string, b: string) => a === b || a.startsWith(`${b}${sep}`);
    if (within(keyDir, service) || within(service, keyDir))
      throw new Error("the owner directory must be outside the agent's service directory");
    mkdirSync(join(dir, "keys"), { recursive: true, mode: 0o700 });
    if (!options.reuseOwnerKey) {
      if (existsSync(path))
        throw new Error(`an owner key already exists at ${path}; not overwritten`);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writePrivate(path, ownerRecord);
    }
  } else if (options.reuseOwnerKey) {
    throw new Error("a shared owner key needs separate custody (--owner-dir)");
  } else {
    mkdirSync(join(dir, "keys"), { recursive: true, mode: 0o700 });
    writePrivate(join(dir, COLOCATED_OWNER_KEY), ownerRecord);
  }
  writePrivate(join(dir, "keys", "actor.private.jwk.json"), {
    alg: agent.actorKey.alg,
    jwk: agent.privateJwks.actor,
  });
  writeFileSync(
    join(dir, "identity.json"),
    JSON.stringify(
      {
        ...agent.identity,
        accepted,
        ...(options.ownerName && options.ownerName !== agent.identity.name
          ? { ownerName: options.ownerName }
          : {}),
      },
      null,
      2,
    ),
  );
  writeFileSync(join(dir, "mandate.jws"), agent.mandateJws);
  writeFileSync(join(dir, "representation.jws"), agent.representationJws);
  await writeTrustFile(dir, agent.trust, "turtle");
  writeFileSync(join(dir, "card.json"), JSON.stringify(agent.card, null, 2));
  return dir;
}

/** A service directory as the RUNTIME sees it: no owner private material. */
export interface StoredAgent {
  readonly dir: string;
  readonly identity: Identity & { accepted: string[] };
  readonly actorKey: SigningKey;
  readonly mandateJws: string;
  readonly representationJws: string;
  readonly trust: TrustStoreData;
  readonly card: IntroductionCard;
  /** Whether an owner key sits in the service directory (compatibility layout). */
  readonly ownerCustody: "separate" | "colocated";
}

/** Open a service directory. Never reads the owner's private key (see `readOwnerKey`). */
export async function readAgent(root: string, name: string): Promise<StoredAgent> {
  const dir = agentDir(root, name);
  if (!existsSync(join(dir, "identity.json"))) throw new Error(`no agent ${name} under ${root}`);
  const read = (f: string) => readFileSync(join(dir, f), "utf8");
  const actor = JSON.parse(read("keys/actor.private.jwk.json")) as { alg: KeyAlg; jwk: JWK };
  return {
    dir,
    identity: JSON.parse(read("identity.json")),
    ownerCustody: existsSync(join(dir, COLOCATED_OWNER_KEY)) ? "colocated" : "separate",
    actorKey: await loadSigningKey(actor.jwk, actor.alg),
    mandateJws: read("mandate.jws").trim(),
    representationJws: read("representation.jws").trim(),
    trust: await readTrustFile(dir),
    card: JSON.parse(read("card.json")),
  };
}

/**
 * The owner's signing key, for an explicit owner-signing command only. With `ownerDir` it is
 * read from `ownerDir/<name>/`; without it, only a COLOCATED key (compatibility layout) is used.
 * The key must be the agent's published party key (card), so a wrong directory cannot sign.
 */
export async function readOwnerKey(
  root: string,
  name: string,
  ownerDir?: string,
): Promise<{ key: SigningKey; custody: "separate" | "colocated" }> {
  const dir = agentDir(root, name);
  // An agent of a multi-actor organisation names its (shared) owner key in identity.json.
  const ownerName =
    (JSON.parse(readFileSync(join(dir, "identity.json"), "utf8")) as { ownerName?: string })
      .ownerName ?? name;
  const path = ownerDir
    ? ownerKeyPath(resolve(ownerDir), ownerName)
    : join(dir, COLOCATED_OWNER_KEY);
  if (!existsSync(path))
    throw new Error(
      ownerDir
        ? `no owner key for ${name} in the given owner directory`
        : `the owner key of ${name} is not in its service directory (separate custody): pass --owner-dir DIR`,
    );
  const owner = JSON.parse(readFileSync(path, "utf8")) as { alg: KeyAlg; jwk: JWK };
  const key = await loadSigningKey(owner.jwk, owner.alg);
  const card = JSON.parse(readFileSync(join(dir, "card.json"), "utf8")) as IntroductionCard;
  if (key.kid !== card.partyKey.kid)
    throw new Error(`that owner key is not ${name}'s published party key; nothing signed`);
  return { key, custody: ownerDir ? "separate" : "colocated" };
}

/**
 * An existing owner key by NAME from an owner directory (for provisioning a further actor of
 * the same organisation), or undefined if none exists yet.
 */
export async function existingOwnerKey(
  ownerDir: string,
  ownerName: string,
): Promise<SigningKey | undefined> {
  const path = ownerKeyPath(resolve(ownerDir), ownerName);
  if (!existsSync(path)) return undefined;
  const owner = JSON.parse(readFileSync(path, "utf8")) as { alg: KeyAlg; jwk: JWK };
  return loadSigningKey(owner.jwk, owner.alg);
}

function hasTrustFile(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return false;
  }
}

/** Read the authoritative trust file. A present Turtle file always wins, including on error. */
export async function readTrustFile(dir: string): Promise<TrustStoreData> {
  const turtle = join(dir, "trust.ttl");
  let data: TrustStoreData;
  if (hasTrustFile(turtle)) {
    try {
      data = trustFromRdf(
        readLocalStoreRdf(readLocalStoreFile(turtle, "text/turtle"), "text/turtle"),
      );
    } catch (cause) {
      throw new Error("trust store Turtle is malformed", { cause });
    }
  } else {
    data = JSON.parse(readLocalStoreFile(join(dir, "trust.json"), "text/turtle"));
  }
  if (
    Array.isArray(data?.recordKeys) &&
    data.recordKeys.some((record) => record?.provisionedAt === undefined)
  )
    console.warn(
      "Trust store contains undated record-key delegations. Their signers are checked at load time.",
    );
  return data;
}

/** Atomically replace the selected trust file. New stores use Turtle. */
export async function writeTrustFile(
  dir: string,
  data: TrustStoreData,
  format?: "turtle",
): Promise<void> {
  const turtle = join(dir, "trust.ttl");
  const json = join(dir, "trust.json");
  const legacy = format !== "turtle" && !hasTrustFile(turtle) && hasTrustFile(json);
  const destination = legacy ? json : turtle;
  const provisioned = timestampRecordKeyDelegations(data, new Date().toISOString());
  const text = legacy
    ? JSON.stringify(provisioned, null, 2)
    : await serialize([...trustTurtleGraph(provisioned)], {
        format: "text/turtle",
        prefixes: { awp: AWP, prov: PROV, schema: SCHEMA, sec: "https://w3id.org/security#" },
      });
  await replaceTrustFile(dir, destination, text);
}

/** Atomically replace one trust file: a reader sees the old text or the new, never a part. */
async function replaceTrustFile(dir: string, destination: string, text: string): Promise<void> {
  const temporary = join(dir, `trust-${randomUUID()}.tmp`);
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(text, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    renameSync(temporary, destination);
    fsyncDir(dir);
  } finally {
    rmSync(temporary, { force: true });
  }
}

const ROOTS_FILE = "trust-roots.ttl";

const parseRoots = (text: string): RootStoreData =>
  rootsFromRdf(readLocalStoreRdf(text, "text/turtle"));

/** The trust roots that `principal` accepts, or none when the agent has no such file. */
export async function readRootsFile(dir: string, principal: Iri): Promise<RootStoreData> {
  const path = join(dir, ROOTS_FILE);
  if (!hasTrustFile(path)) return { version: 1, principal, roots: [] };
  let data: RootStoreData;
  try {
    data = parseRoots(readLocalStoreFile(path, "text/turtle"));
  } catch (cause) {
    throw new Error("trust root file is malformed", { cause });
  }
  return loadRoots(data, principal);
}

/** Atomically replace the trust roots of an agent. The old trust file is not touched. */
export async function writeRootsFile(dir: string, data: RootStoreData): Promise<void> {
  const roots = loadRoots(data, data.principal);
  const quads = [...rootsGraph(roots)];
  // The reader has limits of its own. Whatever does not pass them must not replace a good file.
  if (quads.length > LOCAL_TURTLE_QUADS)
    throw new Error("these trust roots are too many to be read again, so they are not saved");
  const text = await serialize(quads, {
    format: "text/turtle",
    prefixes: { awp: AWP, schema: SCHEMA },
  });
  try {
    const saved = decodeLocalStoreUtf8(Buffer.from(text, "utf8"));
    if (canonicalJson(parseRoots(saved)) !== canonicalJson(roots))
      throw new Error("the text does not give the same roots");
  } catch (cause) {
    throw new Error("these trust roots could not be read again, so they are not saved", { cause });
  }
  await replaceTrustFile(dir, join(dir, ROOTS_FILE), text);
}

export function saveTrust(root: string, name: string, trust: TrustStoreData): Promise<void> {
  return writeTrustFile(agentDir(root, name), trust, "turtle");
}
