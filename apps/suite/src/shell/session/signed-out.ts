// AUTHORED-BY Claude Opus 5.6
import { parseAccounts, serializeAccounts } from "../lib/accounts-store";
import type { SuiteAccount } from "./types";

/**
 * Accounts signed out in this browser whose sign-in is not known to be deleted yet. Written before
 * sign-out waits for anything: a closed tab cannot undo it, and other tabs hear of it at once
 * through the `storage` event. Public account details only, as in the account list itself.
 */
export const SIGNED_OUT_KEY = "suite.accounts.signing-out.v1";

/** The accounts in a stored value of SIGNED_OUT_KEY; none when it is unset or malformed. */
export const parseSignedOut = (value: string | null): SuiteAccount[] =>
  parseAccounts(value).accounts;

/** None where browser storage is blocked. */
export function signedOutAccounts(): SuiteAccount[] {
  try {
    return parseSignedOut(localStorage.getItem(SIGNED_OUT_KEY));
  } catch {
    return [];
  }
}

/** Record that these accounts are signed out, or (`false`) that nothing is left to do for them. */
export function markSignedOut(accounts: readonly SuiteAccount[], signedOut: boolean): void {
  if (!accounts.length) return;
  try {
    const stored = signedOutAccounts();
    const others = stored.filter(({ id }) => !accounts.some((account) => account.id === id));
    const next = signedOut ? [...others, ...accounts] : others;
    if (next.length)
      localStorage.setItem(SIGNED_OUT_KEY, serializeAccounts({ accounts: next, activeId: null }));
    else localStorage.removeItem(SIGNED_OUT_KEY);
  } catch {
    /* Blocked storage: the backend's own record is all there is. */
  }
}
