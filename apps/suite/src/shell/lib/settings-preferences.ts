// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { locales } from "@jeswr/suite-i18n";
import { z } from "zod";
import { START_PAGE } from "./next";
import { parseRailPreferences } from "./preferences";
import { PREFERENCES_KEY_PREFIX } from "./storage-keys";

/** In Date.getDay order. A missing choice keeps the earlier per-app preferences. */
export const weekDays = [0, 1, 2, 3, 4, 5, 6] as const;
export const preferencesSchema = z.object({
  /** "" = never chosen (the device choice applies); "auto" = explicitly follow the browser. */
  locale: z.enum(["", "auto", ...locales]).catch(""),
  theme: z.enum(["system", "light", "dark"]).catch("system"),
  density: z.enum(["comfortable", "compact"]).catch("comfortable"),
  fontScale: z.enum(["90", "100", "110"]).catch("100"),
  /** "system" = the clock that is usual for the date locale. */
  timeFormat: z.enum(["system", "12", "24"]).catch("system"),
  weekStart: z.literal(weekDays).nullable().catch(null),
  motion: z.enum(["system", "reduce"]).catch("system"),
  appColours: z.boolean().catch(true),
  startPage: z.enum(["/home", "/drive", "/docs", "/tasks", "/permissions"]).catch(START_PAGE),
  notifications: z
    .object({
      shared: z.boolean().catch(true),
      requests: z.boolean().catch(true),
      comments: z.boolean().catch(true),
      tasks: z.boolean().catch(true),
      conflicts: z.boolean().catch(true),
      storage: z.boolean().catch(true),
      system: z.boolean().catch(true),
    })
    .catch({
      shared: true,
      requests: true,
      comments: true,
      tasks: true,
      conflicts: true,
      storage: true,
      system: true,
    }),
  /** Per-account opt-in to desktop pop-ups; browser permission alone never turns them on. */
  desktop: z.boolean().catch(false),
  quietHours: z
    .object({
      enabled: z.boolean().catch(false),
      start: z
        .string()
        .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)
        .catch("22:00"),
      end: z
        .string()
        .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)
        .catch("08:00"),
    })
    .catch({ enabled: false, start: "22:00", end: "08:00" }),
  summary: z
    .object({
      mode: z.enum(["off", "hourly", "daily", "twice-daily"]).catch("off"),
      time: z
        .string()
        .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)
        .catch("09:00"),
      secondTime: z
        .string()
        .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u)
        .catch("17:00"),
      urgentImmediately: z.boolean().catch(true),
    })
    .catch({ mode: "off", time: "09:00", secondTime: "17:00", urgentImmediately: true }),
  offline: z.boolean().catch(true),
  /** Set once the first-use offline hint toast has been shown for this account. */
  offlineHintSeen: z.boolean().catch(false),
  technicalDetails: z.boolean().catch(false),
  accountIds: z.boolean().catch(false),
  /** Rail pins (02-suite-shell §3, `usePreferences("rail")`): per account, never per device. */
  rail: z
    .object({ pinned: z.array(z.unknown()) })
    .transform(parseRailPreferences)
    .catch(() => parseRailPreferences(null)),
  onboarding: z.enum(["not-started", "complete", "skipped"]).catch("not-started"),
});
export type Preferences = z.output<typeof preferencesSchema>;
export const defaultPreferences: Preferences = preferencesSchema.parse({});
export { PREFERENCES_KEY_PREFIX };
export const preferencesKey = (accountId: string) => `${PREFERENCES_KEY_PREFIX}${accountId}`;

/** Malformed fields fall back independently, preserving valid preferences. */
export function parsePreferences(raw: string | null): Preferences {
  try {
    return preferencesSchema.parse(JSON.parse(raw ?? "{}"));
  } catch {
    return preferencesSchema.parse({});
  }
}

/** The device-wide rail key used before pins moved into each account's preferences. */
export const LEGACY_RAIL_KEY = "suite.rail.v1";

/**
 * Parse an account's stored preferences, adopting the legacy device-wide rail pins only when the
 * account has never saved its own. `migrated` tells the caller to persist the result and retire
 * the legacy key, so the pins move exactly once and never leak into a second account.
 */
export function readPreferences(
  raw: string | null,
  legacyRail: string | null,
): { preferences: Preferences; migrated: boolean } {
  const preferences = parsePreferences(raw);
  if (legacyRail === null || hasOwnRail(raw)) return { preferences, migrated: false };
  let legacy: unknown;
  try {
    legacy = JSON.parse(legacyRail);
  } catch {
    // A corrupt legacy value is still retired; the account keeps its defaults.
    return { preferences, migrated: true };
  }
  return { preferences: { ...preferences, rail: parseRailPreferences(legacy) }, migrated: true };
}

function hasOwnRail(raw: string | null): boolean {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    return typeof value === "object" && value !== null && Object.hasOwn(value, "rail");
  } catch {
    return false;
  }
}

export function mergePreferences(current: Preferences, patch: unknown): Preferences {
  const values = z.record(z.string(), z.unknown()).safeParse(patch);
  if (!values.success) return preferencesSchema.parse(current);
  const object = values.data;
  const nested = (key: "notifications" | "quietHours" | "summary") => {
    const value = z.record(z.string(), z.unknown()).safeParse(object[key]);
    return value.success ? { ...current[key], ...value.data } : current[key];
  };
  return preferencesSchema.parse({
    ...current,
    ...object,
    notifications: nested("notifications"),
    quietHours: nested("quietHours"),
    summary: nested("summary"),
  });
}

/**
 * Account-wide choices kept in the account's pod (`@jeswr/suite-sdk/preferences`), so they follow
 * the account to other devices (sst-85f3). Device choices stay in this browser only: the language
 * (its "" value means "this device's choice"), desktop pop-ups (they need this browser's
 * permission), offline copies and the offline hint.
 */
export const POD_SYNCED_KEYS = [
  "rail",
  "theme",
  "density",
  "fontScale",
  "timeFormat",
  "weekStart",
  "motion",
  "appColours",
  "startPage",
  "notifications",
  "quietHours",
  "summary",
  "technicalDetails",
  "accountIds",
  "onboarding",
] as const satisfies readonly (keyof Preferences)[];
export type PodSyncedKey = (typeof POD_SYNCED_KEYS)[number];
export type PodPreferences = Partial<Pick<Preferences, PodSyncedKey>>;
/** The pod preference key (one JSON file) holding the shell's account-wide choices. */
export const POD_PREFERENCES_KEY = "shell";

export function isPodSyncedKey(key: string): key is PodSyncedKey {
  return (POD_SYNCED_KEYS as readonly string[]).includes(key);
}

/** The account-wide part of an account's preferences, as written to the pod. */
export function podPreferences(preferences: Preferences): PodPreferences {
  return Object.fromEntries(POD_SYNCED_KEYS.map((key) => [key, preferences[key]]));
}

/**
 * Read the pod's copy: only the synced keys, each parsed like a local value (an invalid field
 * falls back on its own). Anything that is not an object means "nothing saved yet".
 */
export const podPreferencesSchema = {
  parse(value: unknown): PodPreferences | null {
    const record = z.record(z.string(), z.unknown()).safeParse(value);
    if (!record.success) return null;
    const parsed = preferencesSchema.parse(record.data);
    return Object.fromEntries(
      POD_SYNCED_KEYS.filter((key) => Object.hasOwn(record.data, key)).map((key) => [
        key,
        parsed[key],
      ]),
    );
  },
};

/** Whether applying the pod's copy would change this account's account-wide choices. */
export function differsFromPod(local: Preferences, remote: PodPreferences): boolean {
  const merged = mergePreferences(local, remote);
  return JSON.stringify(podPreferences(merged)) !== JSON.stringify(podPreferences(local));
}

/**
 * Per account, what this browser knows about the pod copy (review B M1, M2): whether it has
 * reconciled with the pod at least once, and the account-wide keys edited here that the pod store
 * has not yet been given. Both stay in browser storage so they survive a reload.
 */
export const POD_SYNC_KEY_PREFIX = "suite.prefs.pod.v1.";
export interface PodSyncState {
  adopted: boolean;
  dirty: PodSyncedKey[];
}
export const podSyncKey = (accountId: string) => `${POD_SYNC_KEY_PREFIX}${accountId}`;

const podSyncStateSchema = z
  .object({ adopted: z.boolean().catch(false), dirty: z.array(z.string()).catch([]) })
  .catch({ adopted: false, dirty: [] });

export function parsePodSyncState(raw: string | null): PodSyncState {
  let value: unknown = null;
  try {
    value = JSON.parse(raw ?? "null");
  } catch {
    /* A corrupt record means nothing is known yet. */
  }
  const parsed = podSyncStateSchema.parse(value);
  return { adopted: parsed.adopted, dirty: parsed.dirty.filter(isPodSyncedKey) };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The account-wide keys whose value on this browser differs from the default. */
export function customisedKeys(preferences: Preferences): PodSyncedKey[] {
  return POD_SYNCED_KEYS.filter((key) => !same(preferences[key], defaultPreferences[key]));
}

/**
 * Reconcile this browser's choices with the pod copy: the keys in `keep` stay as they are here,
 * every other key takes the pod's value. Returns the part of the pod copy to apply, and whether the
 * pod needs the merged copy (a kept key differs from the pod's).
 */
export function reconcilePod(
  local: Preferences,
  remote: PodPreferences,
  keep: readonly PodSyncedKey[],
): { incoming: PodPreferences; push: boolean } {
  const incoming = Object.fromEntries(
    Object.entries(remote).filter(([key]) => !keep.includes(key as PodSyncedKey)),
  ) as PodPreferences;
  return { incoming, push: keep.some((key) => !same(local[key], remote[key])) };
}

/** Drop the dirty keys whose local value is the one the pod store was given. */
export function acknowledgeKeys(
  dirty: readonly PodSyncedKey[],
  local: Preferences,
  sent: PodPreferences,
): PodSyncedKey[] {
  return dirty.filter((key) => !same(local[key], sent[key]));
}
