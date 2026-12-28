// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { containerExists } from "./existing-container";
import { readAudience, sealCreated } from "./folder-access";
import type { ContainerOwner } from "./private-container";

/**
 * An app's settings, kept in the person's pod so that they follow the account to another device.
 *
 * One flat JSON object per app, `settings/suite/<app>.json`, beside the suite's own settings.
 * Each device works from its own copy, which paints first and holds changes made offline. A sync
 * compares that copy with what the device and the pod last agreed on (`base`): only the settings
 * changed here are written, into a fresh reading of the document, so a device never puts back a
 * setting that another device changed. A choice that several people could make at once, such as
 * which calendars are hidden, is one entry per item rather than one list.
 *
 * Settings say what somebody has and does. They are written only where nobody else is shown to be
 * able to read; anywhere else, or when that can't be told, they stay on the device.
 */
export type AppSettings = Readonly<Record<string, unknown>>;

/** The device's copy of the settings that this version of the app knows. */
export interface DeviceSettings {
  /** What was chosen here; a setting left at its default has no entry. */
  read(): AppSettings;
  /** Take over these settings; one without an entry goes back to its default. */
  write(settings: AppSettings): void;
}
type SettingsStore = Pick<Storage, "getItem" | "setItem">;

/** Thrown when the pod does not show that only the owner can read the settings. */
export class SettingsPrivacyError extends Error {
  constructor() {
    super("Your pod could not confirm that these settings would stay private.");
    this.name = "SettingsPrivacyError";
  }
}

const MAX_BYTES = 64 * 1024;
const MAX_ENTRIES = 1_000;
const ATTEMPTS = 4;

export const settingsFolder = (storageUrl: string) => new URL("settings/suite/", storageUrl).href;
export const settingsDocument = (storageUrl: string, app: string) =>
  new URL(`${app}.json`, settingsFolder(storageUrl)).href;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const keysOf = (...settings: AppSettings[]) => new Set(settings.flatMap((s) => Object.keys(s)));
export const sameSettings = (a: AppSettings, b: AppSettings) =>
  [...keysOf(a, b)].every((key) => same(a[key], b[key]));

function settingsIn(text: string): AppSettings | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    return Object.fromEntries(Object.entries(value).slice(0, MAX_ENTRIES));
  } catch {
    return undefined;
  }
}
/** A plain object of settings; anything else holds none. */
export const parseSettings = (text: string | null): AppSettings =>
  (text ? settingsIn(text) : undefined) ?? {};

/**
 * `theirs` with the changes made between `base` and `mine`. Without a base the two have never met:
 * what the account already says wins, and this device fills in the rest.
 */
export function mergeSettings(
  base: AppSettings | undefined,
  mine: AppSettings,
  theirs: AppSettings,
): AppSettings {
  const merged = new Map(Object.entries(theirs));
  for (const key of keysOf(base ?? {}, mine)) {
    if (base ? same(base[key], mine[key]) : merged.has(key)) continue;
    if (mine[key] === undefined) merged.delete(key);
    else merged.set(key, mine[key]);
  }
  return Object.fromEntries(merged);
}

async function readDocument(send: typeof globalThis.fetch, url: string) {
  const response = await send(url, {
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  if (response.status === 404 || response.status === 410) return undefined;
  if (!response.ok) throw new Error(`Settings could not be read (${response.status})`);
  const text = await response.text();
  if (text.length > MAX_BYTES) throw new Error("The settings document is too large");
  const settings = text.trim() ? settingsIn(text) : undefined;
  // Not taken for "nothing is set", which would clear every device, nor written over: it may be
  // from a newer version of the app, or an answer that didn't come from the pod at all.
  if (!settings && text.trim()) throw new Error("The settings document could not be understood");
  return { settings, etag: response.headers.get("etag") };
}

/** Proves that only the owner can read `url`, making the folder first when there is none. */
async function requirePrivate(owner: ContainerOwner, send: typeof globalThis.fetch, url: string) {
  if (owner.mode === "demo") {
    if (await verifyPrivateDemoAccess({ ...owner, mode: "demo" }, url, owner.webId)) return;
    throw new SettingsPrivacyError();
  }
  if (url.endsWith("/")) {
    const head = await send(url, { method: "HEAD" });
    if (head.status === 404 || head.status === 410) {
      const made = await send(url, {
        method: "PUT",
        headers: {
          "if-none-match": "*",
          "content-type": "text/turtle",
          link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
        },
        body: "",
      });
      if (made.ok) {
        if ((await sealCreated(owner, url)).state === "private") return;
        throw new SettingsPrivacyError();
      }
      if (!containerExists(made)) throw new Error(`The settings folder: ${made.status}`);
    }
  }
  if ((await readAudience(owner, url)).state !== "private") throw new SettingsPrivacyError();
}

/** Writes over exactly the version that was read. False when somebody else wrote meanwhile. */
async function writeDocument(
  send: typeof globalThis.fetch,
  url: string,
  settings: AppSettings,
  read: { etag: string | null } | undefined,
): Promise<boolean> {
  const condition: Record<string, string> = !read
    ? { "if-none-match": "*" }
    : // A weak version can't be a condition, and some servers name none.
      read.etag && !read.etag.startsWith("W/")
      ? { "if-match": read.etag }
      : {};
  const response = await send(url, {
    method: "PUT",
    headers: { "content-type": "application/json", ...condition },
    body: JSON.stringify(settings),
  });
  if (response.status === 412 || response.status === 409) return false;
  if (!response.ok) throw new Error(`Settings could not be saved (${response.status})`);
  return true;
}

/** Whether something was chosen on this device that the pod has not been given yet. */
export function hasUnsavedSettings(
  device: DeviceSettings,
  store: Pick<Storage, "getItem">,
  key: string,
): boolean {
  const base = store.getItem(key);
  return base === null || !sameSettings(parseSettings(base), device.read());
}

/**
 * Brings the device's copy and the pod's together. `key` names, in `store`, what the two last
 * agreed on. Rejects, changing nothing on the device, when the pod can't be reached or when
 * something would have to be written where others could read it.
 */
export async function syncAppSettings(
  owner: ContainerOwner,
  app: string,
  device: DeviceSettings,
  store: SettingsStore,
  key: string,
): Promise<void> {
  const send = createPodScopedFetch(owner.storageUrl, { fetch: owner.fetch });
  const url = settingsDocument(owner.storageUrl, app);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const base = store.getItem(key);
    const before = device.read();
    const stored = await readDocument(send, url);
    const theirs = stored?.settings ?? {};
    // A document that is gone or empty says nothing about what was chosen: as if never met, it
    // gets this device's settings.
    const met = base !== null && stored?.settings ? parseSettings(base) : undefined;
    const merged = mergeSettings(met, before, theirs);
    if (!sameSettings(merged, theirs)) {
      await requirePrivate(owner, send, stored ? url : settingsFolder(owner.storageUrl));
      if (!(await writeDocument(send, url, merged, stored))) continue;
    }
    // Something chosen while this was under way is kept, and sent by the next sync.
    const now = device.read();
    device.write(mergeSettings(before, now, merged));
    // What another version of the app wrote is not this one's to compare, so not agreed on.
    const agreed = new Map(Object.entries(device.read()));
    for (const name of keysOf(before, now)) {
      if (same(before[name], now[name])) continue;
      if (merged[name] === undefined) agreed.delete(name);
      else agreed.set(name, merged[name]);
    }
    store.setItem(key, JSON.stringify(Object.fromEntries(agreed)));
    return;
  }
  throw new Error("The settings keep changing elsewhere");
}
