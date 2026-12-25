// AUTHORED-BY Claude Opus 5.6
import type { AccountsContextValue } from "@/shell/session/accounts-provider";

/**
 * Send as exactly this account: its own account-bound fetch, never the provider's active-account
 * fetch, so a switch can never move a request onto another account's credentials. Older preview
 * adapters without `fetchFor` keep their single-account fetch.
 */
export function accountFetch(
  latest: { current: AccountsContextValue },
  account: NonNullable<AccountsContextValue["active"]>,
): typeof fetch {
  let bound: typeof fetch | undefined;
  return async (input, init) => {
    const accounts = latest.current;
    if (!accounts.fetchFor) return await accounts.fetch(input, init);
    // A handle that has ended (sign-out, expiry, new sign-in) is replaced by the current one.
    bound ??= accounts.fetchFor(account);
    try {
      return await bound(input, init);
    } catch (error) {
      bound = undefined;
      throw error;
    }
  };
}
