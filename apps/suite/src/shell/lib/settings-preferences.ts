// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { locales } from "@jeswr/suite-i18n";
import { z } from "zod";
import { START_PAGE } from "./next";
import { parseRailPreferences } from "./preferences";

export const preferencesSchema = z.object({
  /** "" = never chosen (the device choice applies); "auto" = explicitly follow the browser. */
  locale: z.enum(["", "auto", ...locales]).catch(""),
  theme: z.enum(["system", "light", "dark"]).catch("system"),
  density: z.enum(["comfortable", "compact"]).catch("comfortable"),
  fontScale: z.enum(["90", "100", "110"]).catch("100"),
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
/** Each account's preferences live at this prefix plus its id; the language boot script reads it. */
export const PREFERENCES_KEY_PREFIX = "suite.prefs.v1.";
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
