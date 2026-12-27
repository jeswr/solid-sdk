// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { AccountsContextValue } from "@/shell/session/accounts-provider";

/** The old session must still reject. A writer can retire its original device
 * copy without receiving any response data from a session that has ended. */
export class PutCompletedAfterSignOut extends Error {}

// The demo pod returns 205 for a completed update. A 202 is still pending.
export const completedPut = (response: Response) => [200, 201, 204, 205].includes(response.status);

export function accountReply(
  response: Response,
  active: boolean,
  input: RequestInfo | URL,
  init?: RequestInit,
) {
  if (active) return response;
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (method.toUpperCase() === "PUT" && completedPut(response))
    throw new PutCompletedAfterSignOut("Sign in to continue");
  throw new Error("Sign in to continue");
}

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
