// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import type { SuiteAccount } from "@/shell/session/types";
import { entryFor } from "./device-storage";

type Owner = Pick<SuiteAccount, "webId" | "storageUrl" | "kind">;

/** The drafts and receipts that never outlive a session, of `DEVICE_KEYS`. */
const DRAFTS = [
  "publish:editor:1:",
  "publish:outdated:1:",
  "solid-slides:drafts:",
  "events:reply:",
];

/** Whether a device-storage key holds an unsaved draft or reply receipt of this account. */
export function isAccountDraftKey(key: string, account: Owner): boolean {
  const entry = entryFor(key);
  return (
    !!entry &&
    DRAFTS.includes(entry.prefix) &&
    entry.owns(key.slice(entry.prefix.length), { ...account, id: "" }, () => null)
  );
}

/** Remove this account's Publish and Slides drafts, Publish's outdated-site notes and Events
 * reply receipts (sst-j25j). */
export function purgeAccountDrafts(storage: Storage | undefined, account: Owner): void {
  if (!storage) return;
  for (const key of Object.keys(storage))
    if (isAccountDraftKey(key, account)) storage.removeItem(key);
}

/** Mounted once in the shell: unsaved app drafts and reply receipts must not outlive the
 * account's session on a shared device. */
export function AppDraftCleanup() {
  useEffect(
    () =>
      onBeforeSignOut(async (account) => {
        let storage: Storage | undefined;
        try {
          storage = localStorage;
        } catch {
          /* Private browsing may block storage. */
        }
        purgeAccountDrafts(storage, account);
      }),
    [],
  );
  return null;
}
