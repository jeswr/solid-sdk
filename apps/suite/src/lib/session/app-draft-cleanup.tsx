// AUTHORED-BY Claude Opus 5.5
"use client";
import { useEffect } from "react";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import type { SuiteAccount } from "@/shell/session/types";

/** Whether a device-storage key holds an unsaved draft or reply receipt of this account. Keys:
 * Publish `publish:editor:1:[webId, "<mode>:<storage>", page]` and
 * `publish:outdated:1:[webId, "<mode>:<storage>"]`, Slides
 * `solid-slides:drafts:<mode>:<webId>:<storage>[:…]`, Events `events:reply:<webId>:<event>`,
 * Journal `journal:draft:1:[webId, storage, id]`, Tasks (this tab's session storage)
 * `suite.tasks.draft.v1:<webId>:<place>`, Whiteboard
 * `whiteboard.drafts.v1:<encoded webId>:<encoded storage>[:…]`. */
export function isAccountDraftKey(
  key: string,
  account: Pick<SuiteAccount, "webId" | "storageUrl" | "kind">,
): boolean {
  const { webId, storageUrl, kind } = account;
  const publish = ["publish:editor:1:", "publish:outdated:1:"].find((p) => key.startsWith(p));
  if (publish) {
    try {
      const parts: unknown = JSON.parse(key.slice(publish.length));
      return Array.isArray(parts) && parts[0] === webId && parts[1] === `${kind}:${storageUrl}`;
    } catch {
      return false;
    }
  }
  const journal = "journal:draft:1:";
  if (key.startsWith(journal)) {
    try {
      const parts: unknown = JSON.parse(key.slice(journal.length));
      return Array.isArray(parts) && parts[0] === webId && parts[1] === storageUrl;
    } catch {
      return false;
    }
  }
  if (key.startsWith(`suite.tasks.draft.v1:${webId}:`)) return true;
  const boards = `whiteboard.drafts.v1:${encodeURIComponent(webId)}:${encodeURIComponent(storageUrl)}`;
  if (key === boards || key.startsWith(`${boards}:`)) return true;
  const slides = `solid-slides:drafts:${kind}:${webId}:${storageUrl}`;
  if (key === slides || key.startsWith(`${slides}:`)) return true;
  return key.startsWith(`events:reply:${webId}:`);
}

/** Remove this account's Publish, Slides, Journal, Tasks and Whiteboard drafts, Publish's
 * outdated-site notes and Events reply receipts (sst-j25j). */
export function purgeAccountDrafts(
  storage: Storage | undefined,
  account: Pick<SuiteAccount, "webId" | "storageUrl" | "kind">,
): void {
  if (!storage) return;
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key !== null && isAccountDraftKey(key, account)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
}

/** Mounted once in the shell: unsaved app drafts and reply receipts must not outlive the
 * account's session on a shared device. */
export function AppDraftCleanup() {
  useEffect(
    () =>
      onBeforeSignOut(async (account) => {
        for (const open of [() => localStorage, () => sessionStorage]) {
          let storage: Storage | undefined;
          try {
            storage = open();
          } catch {
            /* Private browsing may block storage. */
          }
          purgeAccountDrafts(storage, account);
        }
      }),
    [],
  );
  return null;
}
