// AUTHORED-BY Claude Opus 5.6
"use client";
import { useLayoutEffect, useRef } from "react";
import { ownUnsaved } from "../lib/unsaved";
import { useAccounts } from "../session/accounts-provider";

/**
 * Mounted once in the shell. Messages about changes that were not saved (`reportUnsaved`) belong
 * to the account that made them: a switch or sign-out closes them, and a save that fails later
 * is not reported to whoever uses the suite then.
 */
export function UnsavedNotices() {
  const accounts = useAccounts();
  const latest = useRef(accounts);
  latest.current = accounts;
  const { webId, storageUrl } = accounts.active ?? {};
  // biome-ignore lint/correctness/useExhaustiveDependencies: another account closes the messages of the last
  useLayoutEffect(
    () =>
      ownUnsaved(() => {
        const { active, getActiveAccount } = latest.current;
        // The rendered account can lag a switch that React has not committed yet.
        return getActiveAccount ? getActiveAccount() : (active ?? undefined);
      }),
    [webId, storageUrl],
  );
  return null;
}
