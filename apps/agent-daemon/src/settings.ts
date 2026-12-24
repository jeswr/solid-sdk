// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import { CredentialStore, defaultStoreDir, HelperError } from "@jeswr/agent-credentials";
import { existsSync } from "fs";
import { mkdir, unlink } from "fs/promises";
import { basename, dirname, isAbsolute, join } from "path";
import { z } from "zod";
import { readPrivate, writePrivate } from "./local.js";

/**
 * A problem with a message written for the person at the terminal. Only these messages are
 * printed: any other error can hold paths, WebIDs or secrets and is reported in general terms.
 */
export class AwpError extends Error {
  override readonly name = "AwpError";
}

const webAddress = z
  .string()
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    if (url.username || url.password || url.search || url.href !== value) return false;
    return url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname));
  }, "not a safe web address");
/** HTTP is accepted only for a server on this computer. */
export function isLoopback(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname) || hostname.endsWith(".localhost");
}
const container = webAddress.refine((value) => value.endsWith("/") && !value.includes("#"));
const document = webAddress.refine((value) => !value.endsWith("/") && !value.includes("#"));
export const modelProviders = ["anthropic", "openai"] as const;
export type ModelProvider = (typeof modelProviders)[number];

/** The most the agent may use of its AI model in one day. */
const dailyLimit = z.strictObject({
  dollars: z.number().min(0.1).max(1000),
  requests: z.number().int().min(1).max(100_000),
});
export type DailyLimit = z.infer<typeof dailyLimit>;
/** Used until the owner chooses: a few dozen questions a day with Claude Opus 5.6. */
export const DAILY_LIMIT: DailyLimit = { dollars: 5, requests: 300 };

/** What `awp setup` saves. It holds no secret: those stay in the credential store. */
export const settingsSchema = z.strictObject({
  version: z.literal(1),
  ownerWebId: webAddress,
  ownerName: z.string().min(1).max(100).optional(),
  storageRoot: container,
  privateTypeIndex: document,
  agentWebId: webAddress,
  timeZone: z.string().refine(isTimeZone, "not a time zone"),
  model: z
    .strictObject({
      provider: z.enum(modelProviders),
      name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/),
    })
    .nullable(),
  dailyLimit: dailyLimit.optional(),
});
export type AgentSettings = z.infer<typeof settingsSchema>;
/** Answers kept while setup is unfinished, so a second run carries on where the first stopped. */
const draftSchema = settingsSchema.partial();
export type SettingsDraft = z.infer<typeof draftSchema>;

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The credential record names `awp setup` writes. */
export const MODEL_ACCOUNT = "model";
export const modelKeyName = (provider: ModelProvider) => `model-${provider}`;

const SETTINGS = "agent.json";
const DRAFT = "setup.json";

/** The agent's private folder on this computer: settings, credentials, state and gate. */
export class AgentHome {
  readonly directory: string;
  /** The gate's owner key is kept outside the agent's own folder. */
  readonly ownerKeyDirectory: string;
  constructor(directory = process.env.AWP_HOME || defaultStoreDir()) {
    if (!isAbsolute(directory))
      throw new AwpError("The agent's folder must be given as a full path, starting with /.");
    this.directory = directory;
    this.ownerKeyDirectory = join(dirname(directory), `${basename(directory)}-owner-key`);
  }
  path(...parts: string[]): string {
    return join(this.directory, ...parts);
  }
  exists(): boolean {
    return existsSync(this.directory);
  }
  /** Create the folder (0700) when it is missing. Its parents get ordinary permissions. */
  async create(): Promise<CredentialStore> {
    await mkdir(dirname(this.directory), { recursive: true });
    return this.credentials();
  }
  credentials(): CredentialStore {
    try {
      return new CredentialStore({ dir: this.directory });
    } catch (error) {
      if (error instanceof HelperError)
        throw new AwpError(`Your agent's private folder can't be used: ${error.message}.`);
      throw error;
    }
  }
  private async read<T>(name: string, schema: z.ZodType<T>): Promise<T | undefined> {
    let text: string | undefined;
    try {
      text = await readPrivate(this.path(name));
    } catch {
      throw new AwpError(
        `The file ${this.path(name)} can't be read safely. It must belong to you and be readable only by you (chmod 600).`,
      );
    }
    if (text === undefined) return undefined;
    try {
      return schema.parse(JSON.parse(text));
    } catch {
      throw new AwpError(
        `The file ${this.path(name)} is damaged. Delete it, then run awp setup again.`,
      );
    }
  }
  settings(): Promise<AgentSettings | undefined> {
    return this.read(SETTINGS, settingsSchema);
  }
  /** Settings a running command needs, or a message that says how to create them. */
  async requireSettings(): Promise<AgentSettings> {
    const settings = this.exists() ? await this.settings() : undefined;
    if (!settings)
      throw new AwpError("Your agent isn't set up on this computer yet. Run awp setup first.");
    return settings;
  }
  async draft(): Promise<SettingsDraft> {
    return (await this.read(DRAFT, draftSchema)) ?? {};
  }
  async saveDraft(draft: SettingsDraft): Promise<void> {
    await writePrivate(this.directory, DRAFT, JSON.stringify(draftSchema.parse(draft), null, 2));
  }
  async save(settings: AgentSettings): Promise<void> {
    await writePrivate(
      this.directory,
      SETTINGS,
      JSON.stringify(settingsSchema.parse(settings), null, 2),
    );
    await unlink(this.path(DRAFT)).catch(() => {});
  }
}
