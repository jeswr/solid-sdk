// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useEffect } from "react";
import { forgetReplies } from "@/apps/events/lib/reply-session";
import { forgetMailDraft } from "@/lib/mail-draft";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import type { SuiteAccount } from "@/shell/session/types";
import { entryFor } from "./device-storage";

/** Starts the id of a message that offers back a bookmark edit which was not saved. */
export const UNSAVED_BOOKMARK = "bookmarks.unsaved:";
const TASK_DRAFT = "suite.tasks.draft.v1:";

type Owner = Pick<SuiteAccount, "webId" | "storageUrl" | "kind">;

/** The records of these apps that never outlive a session, of `DEVICE_KEYS`. Drafts do: they
 * are the only copy of unsaved work, so sign-out keeps and counts them and offers Discard. */
const RECORDS = ["publish:outdated:1:", "events:reply:", "recipes:device:", "recipes:copy:"];

/** Whether a device-storage key holds one of these records of this account. */
export function isAccountRecordKey(key: string, account: Owner): boolean {
  const entry = entryFor(key);
  return (
    !!entry &&
    RECORDS.includes(entry.prefix) &&
    entry.owns(key.slice(entry.prefix.length), { ...account, id: "" }, () => null)
  );
}

/** Remove this account's outdated-site notes of Publish and reply receipts of Events (sst-j25j),
 * and Recipes' notes on this device (shopping ticks, timers). */
export function purgeAccountRecords(storage: Storage | undefined, account: Owner): void {
  forgetReplies(account.webId);
  if (!storage) return;
  for (const key of Object.keys(storage)) {
    if (isAccountRecordKey(key, account)) storage.removeItem(key);
  }
}

/** Close the messages that offer this account's unsaved text back, or name what it was for. */
function closeOffers({ webId }: Pick<SuiteAccount, "webId">): void {
  const offers = [UNSAVED_BOOKMARK, TASK_DRAFT].map((start) => `${start}${webId}:`);
  for (const { id } of toast.getToasts())
    if (offers.some((start) => String(id).startsWith(start))) toast.dismiss(id);
}

/** Mounted once in the shell: these records and messages must not outlive the account's
 * session on a shared device. */
export function AppDraftCleanup() {
  const active = useOptionalAccounts()?.active;
  // Also covers switches and sign-out from another tab, which may skip beforeSignOut here.
  useEffect(() => {
    if (active) return () => forgetMailDraft(active);
  }, [active]);
  useEffect(
    () =>
      onBeforeSignOut(async (account) => {
        forgetMailDraft(account);
        closeOffers(account);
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
