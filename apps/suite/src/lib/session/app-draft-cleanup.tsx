// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import type { SuiteAccount } from "@/shell/session/types";
import { entryFor } from "./device-storage";

type Owner = Pick<SuiteAccount, "webId" | "storageUrl" | "kind">;

/** The records of these apps that never outlive a session, of `DEVICE_KEYS`. Drafts do: they
 * are the only copy of unsaved work, so sign-out keeps and counts them and offers Discard. */
const RECORDS = ["publish:outdated:1:", "events:reply:"];

/** Whether a device-storage key holds one of these records of this account. */
export function isAccountRecordKey(key: string, account: Owner): boolean {
  const entry = entryFor(key);
  return (
    !!entry &&
    RECORDS.includes(entry.prefix) &&
    entry.owns(key.slice(entry.prefix.length), { ...account, id: "" }, () => null)
  );
}

/** Remove this account's outdated-site notes of Publish and reply receipts of Events (sst-j25j). */
export function purgeAccountRecords(storage: Storage | undefined, account: Owner): void {
  if (!storage) return;
  for (const key of Object.keys(storage))
    if (isAccountRecordKey(key, account)) storage.removeItem(key);
}

/** Mounted once in the shell: these records must not outlive the account's session on a shared
 * device. */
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
        purgeAccountRecords(storage, account);
      }),
    [],
  );
  return null;
}
