// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare module specifiers
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * The credential helper's private store: ONE dedicated, operator-chosen directory.
 *
 *   <dir>/                 0700, owned by the current user (refused otherwise; never widened)
 *     clients/<provider>.json   OAuth client registration (Google: id + installed-app secret)
 *     clients/pod.json          the owner's Solid server client credentials (token id + secret)
 *     profiles/<name>.json      which account a profile is for (no secrets)
 *     grants/<name>.json        the account grant: refresh token, cached access token
 *     locks/<name>.lock         per-profile refresh/login lock (O_EXCL)
 *     locks/<name>.lock.guard   serializes lock acquisition, recovery and release (O_EXCL)
 *
 * Every file is 0600. Reads refuse symlinks (O_NOFOLLOW), other owners and group/world access;
 * writes go to a fresh O_EXCL temporary file, are fsynced and renamed over the target, so a crash
 * leaves the old or the new file, never a partial one. Nothing here searches for credentials
 * elsewhere (no keychains, browser profiles or password managers).
 */
import { createHash, randomBytes } from "crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "fs";
import { homedir, hostname } from "os";
import { isAbsolute, join } from "path";
import { setTimeout as sleep } from "timers/promises";
import { z } from "zod";
import { type MatrixDevice, matrixDeviceSchema } from "./matrix-record.js";
import { parseRfc3339 } from "./providers/common.js";

export class HelperError extends Error {
  constructor(
    /**
     * setup: something must be configured first; revoked: consent is missing/withdrawn (re-login);
     * account: the wrong account consented; scope: required scopes were not granted;
     * unavailable: the provider or the store could not be used now; invalid: bad input/answer;
     * refused: the request is not allowed.
     */
    readonly code:
      | "setup"
      | "revoked"
      | "account"
      | "scope"
      | "unavailable"
      | "invalid"
      | "refused",
    message: string,
  ) {
    super(message);
    this.name = "HelperError";
  }
}

/** The largest record in bytes, as it is written. */
export const MAX_PRIVATE_RECORD = 64 * 1024;
export const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const uid = () => {
  if (typeof process.getuid !== "function")
    throw new HelperError("refused", "file ownership cannot be verified on this platform");
  return process.getuid();
};

// ------------------------------------------------------------------ record schemas

/** A strict RFC 3339 instant (finite, real calendar values) — never NaN downstream. */
const iso = z
  .string()
  .max(40)
  .refine((v) => parseRfc3339(v) !== undefined, "not a valid RFC 3339 time");
const secret = z.string().regex(/^[\x21-\x7e]{8,8192}$/);

export const googleClientSchema = z.strictObject({
  version: z.literal(1),
  provider: z.literal("google"),
  clientId: z
    .string()
    .max(200)
    .regex(/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/),
  /** Google "Desktop app" clients carry a secret that is NOT confidential (RFC 8252 §8.5). */
  clientSecret: z
    .string()
    .regex(/^[\x21-\x7e]{1,200}$/)
    .optional(),
  importedFrom: z.string().max(200),
  importedAt: iso,
});
export const microsoftClientSchema = z.strictObject({
  version: z.literal(1),
  provider: z.literal("microsoft"),
  clientId: z.uuid(),
  addedAt: iso,
});
const podUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search;
  }, "not a web address");
/** Solid client credentials for one WebID, as a Solid server's account page issues them. */
export const podClientSchema = z.strictObject({
  version: z.literal(1),
  provider: z.literal("solid"),
  webId: podUrl,
  issuer: podUrl,
  clientId: z.string().regex(/^[\x21-\x7e]{1,2048}$/),
  clientSecret: z.string().regex(/^[\x21-\x7e]{8,8192}$/),
  /** `awp setup` made this token itself, so it may delete it again. Otherwise the owner did. */
  madeBy: z.literal("setup").optional(),
  addedAt: iso,
});
export type PodClient = z.infer<typeof podClientSchema>;
export type GoogleClient = z.infer<typeof googleClientSchema>;
export type MicrosoftClient = z.infer<typeof microsoftClientSchema>;

export const profileSchema = z.strictObject({
  version: z.literal(1),
  name: z.string().regex(NAME),
  provider: z.enum(["google", "microsoft"]),
  purpose: z.enum(["read", "send"]),
  resource: z.enum(["mail", "calendar", "teams"]),
  /** The dashboard account record (connection id) this profile supplies tokens for. */
  connectionId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  /** The exact account the operator chose (address / UPN, lower case). */
  account: z.string().min(3).max(254),
  /** Google: also request calendar.calendarlist.readonly for the explicit inventory command. */
  inventory: z.boolean(),
  /** Microsoft: personal (consumers tenant) or work/school (organizations or one tenant id). */
  microsoft: z
    .strictObject({
      accountType: z.enum(["personal", "work-or-school"]),
      tenant: z.union([z.literal("consumers"), z.literal("organizations"), z.uuid()]),
      /** Trusted operator input, verified outside the OAuth response; never infer from a UPN. */
      expectedIdentity: z.strictObject({ tenantId: z.uuid(), objectId: z.uuid() }).optional(),
    })
    .optional(),
  createdAt: iso,
});
export type Profile = z.infer<typeof profileSchema>;

export const grantSchema = z.strictObject({
  version: z.literal(1),
  profile: z.string().regex(NAME),
  provider: z.enum(["google", "microsoft"]),
  purpose: z.enum(["read", "send"]),
  resource: z.enum(["mail", "calendar", "teams"]),
  /** The OAuth client the grant was issued to; a grant never migrates to another client. */
  clientId: z.string().min(1).max(200),
  /** The VERIFIED account (from the signed ID token), pinned at first consent. */
  account: z.strictObject({
    subject: z.string().min(1).max(200),
    tenant: z.string().max(100).optional(),
    username: z.string().max(254),
  }),
  grantedScopes: z.array(z.string().max(300)).max(50),
  state: z.enum(["active", "needs-reconsent"]),
  problem: z.string().max(300).optional(),
  refreshToken: secret.optional(),
  access: z.strictObject({ token: secret, expiresAt: iso }).optional(),
  obtainedAt: iso,
  updatedAt: iso,
});
export type Grant = z.infer<typeof grantSchema>;

const lockOwnerSchema = z.strictObject({
  token: z.string().regex(/^[0-9a-f]{64}$/),
  pid: z.number().int().positive(),
  hostname: z.string().min(1),
});

// ------------------------------------------------------------------ directory and files

/**
 * Write ALL of `data` to `fd`: writeSync may write fewer bytes than asked (a short write), so
 * loop until done; a call that makes no progress is an error. (`write` is injectable for tests.)
 */
export function writeFully(
  fd: number,
  data: string | Uint8Array,
  write: (fd: number, b: Uint8Array, off: number, len: number) => number = (f, b, o, l) =>
    writeSync(f, b, o, l),
): void {
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  let off = 0;
  while (off < buf.byteLength) {
    const n = write(fd, buf, off, buf.byteLength - off);
    if (!Number.isInteger(n) || n <= 0)
      throw new HelperError("unavailable", "a write made no progress");
    off += n;
  }
}

function checkOwnerOnly(path: string, kind: "directory" | "file"): void {
  const st = lstatSync(path);
  if (st.isSymbolicLink()) throw new HelperError("refused", `${path} is a symbolic link (refused)`);
  if (kind === "directory" ? !st.isDirectory() : !st.isFile())
    throw new HelperError("refused", `${path} is not a ${kind}`);
  if (st.uid !== uid())
    throw new HelperError("refused", `${path} is owned by another user (refused)`);
  if (st.mode & 0o077)
    throw new HelperError(
      "refused",
      `${path} is accessible to other users; restrict it (chmod ${kind === "directory" ? "700" : "600"}) — the helper never widens or silently changes permissions`,
    );
}

/** Records are validated before they are written: an invalid record never replaces a valid one. */
function validFor(schema: z.ZodType, value: unknown): void {
  if (!schema.safeParse(value).success)
    throw new HelperError("invalid", "refused to store an invalid record");
}

function ensureDir(path: string): void {
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT")
      throw new HelperError("setup", `the parent directory of ${path} does not exist`);
    if (code !== "EEXIST") throw error;
  }
  checkOwnerOnly(path, "directory");
}

async function waitForLock(deadline: number): Promise<void> {
  if (Date.now() > deadline)
    throw new HelperError("unavailable", "another helper process holds this profile's lock");
  await sleep(20 + Math.floor(Math.random() * 30));
}

/** Construct the platform default without opening or creating any directory. */
export function defaultStoreDir(
  options: { platform?: string; home?: string; xdgDataHome?: string } = {},
): string {
  const home = options.home ?? homedir();
  if ((options.platform ?? process.platform) === "darwin")
    return join(home, "Library", "Application Support", "jeswr-agent");
  const xdg = options.xdgDataHome ?? process.env.XDG_DATA_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, ".local", "share"), "jeswr-agent");
}

export const tokenFileProviders = [
  "anthropic",
  "openai",
  "slack",
  "matrix",
  "discord",
  "telegram",
  "bluesky",
  "mastodon",
] as const;
export type TokenFileProvider = (typeof tokenFileProviders)[number];
export const tokenFileSchema = z.strictObject({
  version: z.literal(1),
  name: z.string().regex(NAME),
  provider: z.enum(tokenFileProviders),
  account: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  purpose: z.enum(["read", "send"]),
  token: secret,
  expiresAt: iso.optional(),
  /** Where the token came from: a password-manager reference, or typed at a private prompt. */
  credentialRef: z.union([
    z
      .string()
      .max(1000)
      .regex(/^op:\/\/[^\s/]+\/[^\s/]+\/[^\s]+$/),
    z.literal("prompt"),
  ]),
});
export type TokenFile = z.infer<typeof tokenFileSchema>;

export class CredentialStore {
  readonly dir: string;

  /** Opens (creating it 0700 if absent; its parent must exist) the dedicated store directory. */
  constructor(options: string | { dir?: string } = {}) {
    const dir = typeof options === "string" ? options : (options.dir ?? defaultStoreDir());
    if (!isAbsolute(dir)) throw new HelperError("invalid", "--dir must be an absolute path");
    this.dir = dir;
    ensureDir(dir);
    for (const sub of ["clients", "profiles", "grants", "providers", "locks", "ledger", "matrix"])
      ensureDir(join(dir, sub));
  }

  private path(
    sub: "clients" | "profiles" | "grants" | "providers" | "matrix" | "vault",
    name: string,
  ): string {
    if (!NAME.test(name)) throw new HelperError("invalid", `invalid name “${name}”`);
    return join(this.dir, sub, `${name}.json`);
  }

  private guard(path: string): void {
    checkOwnerOnly(this.dir, "directory");
    checkOwnerOnly(join(path, ".."), "directory");
  }

  private read<T>(path: string, schema: z.ZodType<T>): T | undefined {
    this.guard(path);
    let fd: number;
    try {
      fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return undefined;
      if (code === "ELOOP" || code === "EMLINK")
        throw new HelperError("refused", `${path} is a symbolic link (refused)`);
      throw new HelperError("unavailable", `${path} cannot be read`);
    }
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) throw new HelperError("refused", `${path} is not a file`);
      if (st.uid !== uid())
        throw new HelperError("refused", `${path} is owned by another user (refused)`);
      if (st.mode & 0o077)
        throw new HelperError(
          "refused",
          `${path} is accessible to other users; restrict it (chmod 600)`,
        );
      if (st.size > MAX_PRIVATE_RECORD) throw new HelperError("invalid", `${path} is too large`);
      const text = readFileSync(fd, "utf8");
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new HelperError("invalid", `${path} is corrupt (not JSON)`);
      }
      const parsed = schema.safeParse(raw);
      if (!parsed.success)
        throw new HelperError("invalid", `${path} is corrupt (unexpected shape)`);
      return parsed.data;
    } finally {
      closeSync(fd);
    }
  }

  /** Atomic, private replacement of one record. */
  private write(path: string, value: unknown): void {
    this.guard(path);
    try {
      checkOwnerOnly(path, "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    const fd = openSync(
      tmp,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      // Every byte is written and synced BEFORE the rename: a failure leaves the old record.
      writeFully(fd, `${JSON.stringify(value, null, 2)}\n`);
      fsyncSync(fd);
      closeSync(fd);
      renameSync(tmp, path);
    } catch (error) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
      try {
        unlinkSync(tmp);
      } catch {
        // nothing to clean up
      }
      throw error;
    }
    try {
      const d = openSync(join(path, ".."), constants.O_RDONLY);
      try {
        fsyncSync(d);
      } finally {
        closeSync(d);
      }
    } catch {
      // directory fsync is best effort (not supported everywhere)
    }
  }

  /** Generic host-private records, reusing the same validated atomic store discipline. */
  privateRecord<T>(name: string, schema: z.ZodType<T>): T | undefined {
    return this.read(this.vaultPath(name), schema);
  }
  putPrivateRecord<T>(name: string, schema: z.ZodType<T>, value: T): void {
    validFor(schema, value);
    if (Buffer.byteLength(`${JSON.stringify(value, null, 2)}\n`) > MAX_PRIVATE_RECORD)
      throw new HelperError("invalid", "private record is too large");
    this.write(this.vaultPath(name), value);
  }
  /** `vault/` is made and checked at its first use, so it can't stop the store's other records. */
  private vaultPath(name: string): string {
    const path = this.path("vault", name);
    checkOwnerOnly(this.dir, "directory");
    ensureDir(join(this.dir, "vault"));
    return path;
  }

  googleClient(): GoogleClient | undefined {
    return this.read(join(this.dir, "clients", "google.json"), googleClientSchema);
  }
  microsoftClient(): MicrosoftClient | undefined {
    return this.read(join(this.dir, "clients", "microsoft.json"), microsoftClientSchema);
  }
  podClient(): PodClient | undefined {
    return this.read(join(this.dir, "clients", "pod.json"), podClientSchema);
  }
  putPodClient(client: PodClient): void {
    validFor(podClientSchema, client);
    this.write(join(this.dir, "clients", "pod.json"), client);
  }
  putClient(client: GoogleClient | MicrosoftClient): void {
    validFor(client.provider === "google" ? googleClientSchema : microsoftClientSchema, client);
    this.write(join(this.dir, "clients", `${client.provider}.json`), client);
  }

  profile(name: string): Profile | undefined {
    const profile = this.read(this.path("profiles", name), profileSchema);
    if (profile && profile.name !== name)
      throw new HelperError("invalid", "the profile record belongs to another name");
    return profile;
  }
  profiles(): string[] {
    this.guard(join(this.dir, "profiles", "probe"));
    return readdirSync(join(this.dir, "profiles"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5))
      .filter((n) => NAME.test(n))
      .sort();
  }
  putProfile(p: Profile): void {
    validFor(profileSchema, p);
    this.write(this.path("profiles", p.name), p);
  }

  grant(name: string): Grant | undefined {
    return this.read(this.path("grants", name), grantSchema);
  }
  putGrant(g: Grant): void {
    validFor(grantSchema, g);
    this.write(this.path("grants", g.profile), g);
  }
  /** A privately provisioned token, with a purpose independent of its scopes. */
  matrixDevice(account: string, purpose: "read" | "send"): MatrixDevice | undefined {
    const name = createHash("sha256")
      .update(JSON.stringify([account, purpose]))
      .digest("hex")
      .slice(0, 32);
    const record = this.read(this.path("matrix", name), matrixDeviceSchema);
    if (record && (record.account !== account || record.purpose !== purpose))
      throw new HelperError("account", "Matrix device belongs to another account or purpose");
    return record;
  }
  putMatrixDevice(record: MatrixDevice): void {
    validFor(matrixDeviceSchema, record);
    const name = createHash("sha256")
      .update(JSON.stringify([record.account, record.purpose]))
      .digest("hex")
      .slice(0, 32);
    this.write(this.path("matrix", name), record);
  }

  /** A privately provisioned token, with a purpose independent of its scopes. */
  tokenFile(name: string): TokenFile | undefined {
    return this.read(this.path("providers", name), tokenFileSchema);
  }
  putTokenFile(record: TokenFile): void {
    validFor(tokenFileSchema, record);
    this.write(this.path("providers", record.name), record);
  }
  /** Replace a tuple, migrating older keys only after the new record is safely written. */
  replaceTokenFile(record: TokenFile): void {
    validFor(tokenFileSchema, record);
    const previous = this.tokenFiles().filter((name) => {
      if (name === record.name) return false;
      const existing = this.tokenFile(name);
      return (
        existing?.provider === record.provider &&
        existing.account === record.account &&
        existing.purpose === record.purpose
      );
    });
    this.write(this.path("providers", record.name), record);
    for (const name of previous) {
      const path = this.path("providers", name);
      this.guard(path);
      checkOwnerOnly(path, "file");
      unlinkSync(path);
    }
  }
  tokenFiles(): string[] {
    this.guard(join(this.dir, "providers", "probe"));
    return readdirSync(join(this.dir, "providers"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5))
      .filter((n) => NAME.test(n))
      .sort();
  }

  removeGrant(name: string): boolean {
    const p = this.path("grants", name);
    this.guard(p);
    try {
      checkOwnerOnly(p, "file");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
    unlinkSync(p);
    return true;
  }

  private lockOwner(path: string): z.infer<typeof lockOwnerSchema> | undefined {
    try {
      return this.read(path, lockOwnerSchema);
    } catch (error) {
      // An incomplete/legacy record cannot prove a dead owner. Wait rather than steal it.
      if (error instanceof HelperError && error.code === "invalid") return undefined;
      throw error;
    }
  }

  private releaseLock(path: string, token: string): void {
    if (this.lockOwner(path)?.token === token) unlinkSync(path);
  }

  /**
   * All changes to a profile lock use this guard, including dead-owner recovery. Never
   * recover the guard itself: a crash here must fail closed, not reintroduce a check/unlink race.
   * The guarded callback is synchronous and never includes provider calls or token refresh.
   */
  private async withLockGuard<T>(path: string, deadline: number, fn: () => T): Promise<T> {
    const guard = `${path}.guard`;
    for (;;) {
      let fd: number;
      try {
        fd = openSync(
          guard,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
          0o600,
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        try {
          checkOwnerOnly(guard, "file");
        } catch (guardError) {
          if ((guardError as NodeJS.ErrnoException).code !== "ENOENT") throw guardError;
        }
        await waitForLock(deadline);
        continue;
      }
      try {
        return fn();
      } finally {
        closeSync(fd);
        unlinkSync(guard);
      }
    }
  }

  /**
   * Run `fn` holding the profile's exclusive lock (across processes). Recover only a
   * confirmed dead owner on this host; age never revokes ownership. Waiting is bounded.
   */
  async withLock<T>(
    name: string,
    fn: () => Promise<T>,
    opts: {
      waitMs?: number;
      /** @deprecated Age no longer revokes locks. */
      staleMs?: number;
    } = {},
  ): Promise<T> {
    if (!NAME.test(name)) throw new HelperError("invalid", `invalid name “${name}”`);
    const path = join(this.dir, "locks", `${name}.lock`);
    this.guard(path);
    const waitMs = opts.waitMs ?? 20_000;
    const deadline = Date.now() + waitMs;
    const owner = {
      token: randomBytes(32).toString("hex"),
      pid: process.pid,
      hostname: hostname(),
    };
    for (;;) {
      const acquired = await this.withLockGuard(path, deadline, () => {
        try {
          const fd = openSync(
            path,
            constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
            0o600,
          );
          try {
            writeFully(fd, `${JSON.stringify(owner)}\n`);
          } catch (error) {
            closeSync(fd);
            unlinkSync(path); // never leave a lock we do not hold
            throw error;
          }
          closeSync(fd);
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
          try {
            const held = this.lockOwner(path);
            if (held && held.hostname === owner.hostname) {
              try {
                process.kill(held.pid, 0);
              } catch (probeError) {
                if ((probeError as NodeJS.ErrnoException).code === "ESRCH")
                  this.releaseLock(path, held.token);
              }
            }
          } catch (lockError) {
            if ((lockError as NodeJS.ErrnoException).code !== "ENOENT") throw lockError;
          }
          return false;
        }
      });
      if (acquired) break;
      await waitForLock(deadline);
    }
    try {
      return await fn();
    } finally {
      try {
        await this.withLockGuard(path, Date.now() + waitMs, () =>
          this.releaseLock(path, owner.token),
        );
      } catch {
        // Already gone, replaced or unreadable: never remove another owner's lock.
      }
    }
  }
}
