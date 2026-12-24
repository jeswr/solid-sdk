// AUTHORED-BY Codex GPT-6.1-Sol
import { z } from "zod";
import type { SuiteAccount } from "../session/types";
import { ACCOUNTS_KEY } from "./storage-keys";

export { ACCOUNTS_KEY };

const publicAccount = z.object({
  id: z.string().min(1),
  webId: z.url({ protocol: /^https?$/ }),
  name: z.string().min(1),
  photoUrl: z.url({ protocol: /^https?$/ }).optional(),
  storageUrl: z.url({ protocol: /^https?$/ }),
  issuer: z.url({ protocol: /^https?$/ }).optional(),
  kind: z.enum(["demo", "solid", "extension"]),
});
export interface AccountsState {
  accounts: SuiteAccount[];
  activeId: string | null;
}
export const emptyAccounts: AccountsState = { accounts: [], activeId: null };
export type AccountsAction =
  | { type: "remember"; account: SuiteAccount }
  | { type: "switch"; id: string }
  | { type: "remove"; id: string }
  | { type: "clear" };

export function accountsReducer(state: AccountsState, action: AccountsAction): AccountsState {
  switch (action.type) {
    case "remember":
      return {
        accounts: [...state.accounts.filter((a) => a.id !== action.account.id), action.account],
        activeId: action.account.id,
      };
    case "switch":
      return state.accounts.some((a) => a.id === action.id)
        ? { ...state, activeId: action.id }
        : state;
    case "remove": {
      const accounts = state.accounts.filter((a) => a.id !== action.id);
      return {
        accounts,
        activeId: state.activeId === action.id ? (accounts[0]?.id ?? null) : state.activeId,
      };
    }
    case "clear":
      return { accounts: [], activeId: null };
  }
}

export type AccountDisplay = Partial<Pick<SuiteAccount, "name" | "photoUrl">>;
/**
 * Apply a display-only change (a rename or new photo saved during onboarding) to one account.
 * The account object is updated in place, so the live session that holds it (and every fence
 * comparing it by identity) is untouched; the returned state is new, so React re-renders and the
 * provider persists it. Values the account store would refuse are ignored (sst-6d96).
 */
export function applyAccountDisplay(
  state: AccountsState,
  id: string,
  display: AccountDisplay,
): AccountsState {
  const account = state.accounts.find((item) => item.id === id);
  if (!account) return state;
  const checked = publicAccount
    .pick({ name: true, photoUrl: true })
    .partial()
    .safeParse({ name: display.name?.trim(), photoUrl: display.photoUrl });
  if (!checked.success) return state;
  if (checked.data.name) account.name = checked.data.name;
  if (checked.data.photoUrl) account.photoUrl = checked.data.photoUrl;
  return { ...state, accounts: [...state.accounts] };
}

export function parseAccounts(value: string | null): AccountsState {
  try {
    const parsed: unknown = JSON.parse(value ?? "null");
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("accounts" in parsed) ||
      !Array.isArray(parsed.accounts)
    )
      return { ...emptyAccounts };
    const accounts: SuiteAccount[] = [];
    for (const item of parsed.accounts) {
      const account = publicAccount.safeParse(item);
      if (account.success && !accounts.some((a) => a.id === account.data.id))
        accounts.push(account.data as SuiteAccount);
    }
    const activeId =
      "activeId" in parsed && accounts.some((a) => a.id === parsed.activeId)
        ? String(parsed.activeId)
        : null;
    return { accounts, activeId };
  } catch {
    return { ...emptyAccounts };
  }
}
/** Round-tripping through the allowlist drops tokens and future private fields. */
export function serializeAccounts(state: AccountsState): string {
  return JSON.stringify(parseAccounts(JSON.stringify(state)));
}

/**
 * What a tab stores: its own list, and the accounts another tab added that it does not show.
 * `removed` are the accounts this tab is taking off the device's list. A tab that lists no one
 * leaves the stored choice of account to the tabs that do.
 */
export function mergeAccounts(
  own: AccountsState,
  stored: AccountsState,
  removed: readonly string[] = [],
): AccountsState {
  const others = stored.accounts.filter(
    ({ id }) => !removed.includes(id) && !own.accounts.some((account) => account.id === id),
  );
  return {
    accounts: [...own.accounts, ...others],
    activeId:
      own.activeId ?? (others.some(({ id }) => id === stored.activeId) ? stored.activeId : null),
  };
}
