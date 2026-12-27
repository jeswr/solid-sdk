// AUTHORED-BY Codex
"use client";
import { latestSharedEntries } from "@jeswr/suite-sdk/shared";
import { useCallback } from "react";
import { nameAgreement } from "@/lib/other-pods/agreements";
import { isAnnouncedLocation } from "@/lib/shared/announced";
import { clearHiddenSharedForAccount } from "@/lib/shared/hidden";
import type { DriveItem } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { nameOf } from "../lib/files/paths";
import { resolveContentType } from "../lib/files/resolve-content-type";
import { useDrive } from "./drive-context";
import type { DrivePreferences } from "./prefs";

/** Legacy preferences have no MIME; infer only a listing hint, never override declared metadata. */
export function sharedContentType(name: string, contentType?: string): string | undefined {
  return resolveContentType(name, contentType);
}

export function latestShared(
  entries: DrivePreferences["openedShared"],
): DrivePreferences["openedShared"] {
  const announced = new Set(entries.filter((entry) => entry.announced).map((entry) => entry.url));
  // Announced is sticky: a later open of the same URL never lifts the preview-only rule.
  return latestSharedEntries(entries, (entry) => entry.openedAt).map((entry) =>
    announced.has(entry.url) && !entry.announced ? { ...entry, announced: true } : entry,
  );
}

/** Called only after a successful open, using the existing account-scoped preference writer. */
export function useRecordSharedOpen() {
  const { session, updatePrefs } = useDrive();
  return useCallback(
    (item: DriveItem) => {
      if (isOwnStorage(item.url, session.storageUrl)) return;
      clearHiddenSharedForAccount(session.webId, item.url);
      nameAgreement(session, item.url, item.name);
      const entry = {
        url: item.url,
        name: item.name,
        type: item.kind,
        ...(item.contentType !== undefined ? { contentType: item.contentType } : {}),
        ...(item.size !== undefined ? { size: item.size } : {}),
        ...(item.modified ? { modified: item.modified.toISOString() } : {}),
        openedAt: new Date().toISOString(),
        // Reached from an announced row: keep that provenance on the record.
        ...(isAnnouncedLocation(globalThis.location?.search) ? { announced: true } : {}),
      };
      updatePrefs((current) => {
        // A document opened again as a plain file keeps the title it was opened under.
        const known =
          item.name === nameOf(item.url)
            ? current.openedShared.findLast(({ url }) => url === item.url)?.name
            : undefined;
        return {
          ...current,
          openedShared: latestShared([
            ...current.openedShared,
            known === undefined ? entry : { ...entry, name: known },
          ]),
        };
      });
    },
    [session, updatePrefs],
  );
}
