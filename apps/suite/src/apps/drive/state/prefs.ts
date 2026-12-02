// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
"use client";
/**
 * Drive preferences (04-drive §5.2 prefs schema) kept in localStorage per
 * account until `usePreferences("drive")` (SDK-APP-11) stores them in the pod.
 */

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { FOLDER_COLOURS, type FolderColour } from "../lib/model/prefs";

export const drivePreferencesSchema = z.object({
  starred: z.array(z.string()).default([]),
  openedShared: z
    .array(
      z.object({
        url: z.string(),
        openedAt: z.string(),
        name: z.string().optional(),
        type: z.enum(["file", "folder"]).optional(),
        contentType: z.string().optional(),
        size: z.number().int().nonnegative().optional(),
        modified: z.iso.datetime({ offset: true }).optional(),
        /** Arrived as an unverified inbox announcement: previewed, never routed natively. */
        announced: z.boolean().optional(),
      }),
    )
    .default([]),
  view: z.enum(["list", "grid"]).default("list"),
  sort: z
    .object({ key: z.enum(["name", "modified", "size"]), dir: z.enum(["asc", "desc"]) })
    .default({ key: "name", dir: "asc" }),
  /**
   * Folder address to colour token (04-drive §1.1). A stored value this build does not know
   * drops the colours only, never the rest of the preferences.
   */
  colours: z.record(z.string(), z.enum(FOLDER_COLOURS)).default({}).catch({}),
});
export type DrivePreferences = z.infer<typeof drivePreferencesSchema>;

/** Remove an absent resource and, for containers, every descendant reference. */
export function pruneDeleted(prefs: DrivePreferences, urls: readonly string[]): DrivePreferences {
  const keep = (candidate: string) =>
    !urls.some((url) => candidate === url || (url.endsWith("/") && candidate.startsWith(url)));
  return {
    ...prefs,
    starred: prefs.starred.filter(keep),
    openedShared: prefs.openedShared.filter(({ url }) => keep(url)),
    ...(prefs.colours
      ? { colours: Object.fromEntries(Object.entries(prefs.colours).filter(([url]) => keep(url))) }
      : {}),
  };
}

/** Set, or with `undefined` clear, the colour of each folder. */
export function withFolderColour(
  prefs: DrivePreferences,
  urls: readonly string[],
  colour: FolderColour | undefined,
): DrivePreferences {
  const colours = { ...prefs.colours };
  for (const url of urls) {
    if (colour) colours[url] = colour;
    else delete colours[url];
  }
  return { ...prefs, colours };
}

const DEFAULTS = drivePreferencesSchema.parse({});
const listeners = new Set<() => void>();
/** Preferences that storage refused to save, kept for the rest of the session. */
const unsaved = new Map<string, DrivePreferences>();

export function drivePreferencesKey(webId: string): string {
  return `suite.drive.prefs.${webId}`;
}

function load(webId: string): DrivePreferences {
  const memory = unsaved.get(drivePreferencesKey(webId));
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(drivePreferencesKey(webId));
    if (!raw) return DEFAULTS;
    const parsed = drivePreferencesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export function useDrivePreferences(webId: string) {
  const [snapshot, setSnapshot] = useState({ webId, prefs: DEFAULTS });
  useEffect(() => {
    const sync = () => setSnapshot({ webId, prefs: load(webId) });
    sync();
    listeners.add(sync);
    const onStorage = (event: StorageEvent) => event.key === drivePreferencesKey(webId) && sync();
    addEventListener("storage", onStorage);
    return () => {
      listeners.delete(sync);
      removeEventListener("storage", onStorage);
    };
  }, [webId]);
  const update = useCallback(
    (change: (current: DrivePreferences) => DrivePreferences) => {
      const next = change(load(webId));
      try {
        localStorage.setItem(drivePreferencesKey(webId), JSON.stringify(next));
        unsaved.delete(drivePreferencesKey(webId));
      } catch {
        // Storage can be unavailable (private mode or full); keep the value in memory
        // so listeners reloading preferences do not revert it.
        unsaved.set(drivePreferencesKey(webId), next);
      }
      setSnapshot({ webId, prefs: next });
      for (const listener of listeners) listener();
    },
    [webId],
  );
  return [snapshot.webId === webId ? snapshot.prefs : DEFAULTS, update] as const;
}
