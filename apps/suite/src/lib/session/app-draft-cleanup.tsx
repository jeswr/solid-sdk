// AUTHORED-BY Claude Opus 5.5
"use client";
import { toast } from "@jeswr/suite-ui";
import { useEffect, useRef } from "react";
import { forgetOthersWorkbooks } from "@/apps/sheets/lib/collaboration/device-copies";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import type { SuiteAccount } from "@/shell/session/types";

/** Starts the id of a message that offers back a bookmark edit which was not saved. */
export const UNSAVED_BOOKMARK = "bookmarks.unsaved:";
const TASK_DRAFT = "suite.tasks.draft.v1:";
const BOARD_WRITER = "whiteboard.drafts.owner";

/** Whether a device-storage key holds an unsaved draft or reply receipt of this account. Keys:
 * Publish `publish:editor:1:[webId, "<mode>:<storage>", page]` and
 * `publish:outdated:1:[webId, "<mode>:<storage>"]`, Slides
 * `solid-slides:drafts:<mode>:<webId>:<storage>[:…]`, Events `events:reply:<webId>:<event>`, Forms
 * `forms:answers:<webId>:<form>`, Recipes `recipes:device:<webId>:<name>` (shopping ticks and
 * running timers), Journal `journal:draft:1:[webId, storage, id]`, Tasks (this tab's session
 * storage) `suite.tasks.draft.v1:<webId>:<place>`, Whiteboard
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
  if (key.startsWith(`${TASK_DRAFT}${webId}:`)) return true;
  const boards = `whiteboard.drafts.v1:${encodeURIComponent(webId)}:${encodeURIComponent(storageUrl)}`;
  if (key === boards || key.startsWith(`${boards}:`)) return true;
  const slides = `solid-slides:drafts:${kind}:${webId}:${storageUrl}`;
  if (key === slides || key.startsWith(`${slides}:`)) return true;
  return ["events:reply", "forms:answers", "recipes:device"].some((app) =>
    key.startsWith(`${app}:${webId}:`),
  );
}

/** Remove this account's Publish, Slides, Forms, Journal, Tasks and Whiteboard drafts, Publish's
 * outdated-site notes, Events reply receipts (sst-j25j) and Recipes device notes. */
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

/** Close the messages that offer this account's unsaved text back, or name what it was for. */
function closeOffers({ webId }: Pick<SuiteAccount, "webId">): void {
  const offers = [UNSAVED_BOOKMARK, TASK_DRAFT].map((start) => `${start}${webId}:`);
  for (const { id } of toast.getToasts())
    if (offers.some((start) => String(id).startsWith(start))) toast.dismiss(id);
}

/** Mounted once in the shell: unsaved app drafts, reply receipts and other people's spreadsheets
 * must not outlive the account's session on a shared device. */
export function AppDraftCleanup() {
  const accounts = useRef<ReturnType<typeof useOptionalAccounts>>(null);
  accounts.current = useOptionalAccounts();
  useEffect(
    () =>
      onBeforeSignOut(async (account) => {
        closeOffers(account);
        const { id, webId } = account;
        const signedInAgain = accounts.current?.accounts.some(
          (other) => other.id !== id && other.webId === webId,
        );
        for (const open of [() => localStorage, () => sessionStorage]) {
          let storage: Storage | undefined;
          try {
            storage = open();
          } catch {
            /* Private browsing may block storage. */
          }
          purgeAccountDrafts(storage, account);
          // Whiteboard writes drafts only for this owner, so a save that fails later adds none.
          if (!signedInAgain && storage?.getItem(BOARD_WRITER) === webId)
            storage.setItem(BOARD_WRITER, "");
        }
        await forgetOthersWorkbooks(account);
      }),
    [],
  );
  return null;
}
