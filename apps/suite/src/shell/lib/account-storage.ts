// AUTHORED-BY Claude Opus 5.5
/**
 * Per-account browser-local app preferences (02-suite-shell §5: nothing one account chose is
 * visible under another). Each value lives under `<base>.v1.<accountId>`. A value written by an
 * older build under a device-wide (or WebID-scoped) key is moved, once, into the first account
 * that reads it, and the old key is removed so no later account inherits it.
 */

/** Docs: the documents the person starred. */
export const DOCS_STARRED_KEY = "suite.docs.starred";
/** Mail: the mail account last chosen in the sidebar. */
export const MAIL_ACCOUNT_KEY = "suite.mail.account";
const BASES = [DOCS_STARRED_KEY, MAIL_ACCOUNT_KEY] as const;
export type AccountPreference = (typeof BASES)[number];

const VERSION = ".v1.";
export const accountPreferenceKey = (base: AccountPreference, accountId: string) =>
  `${base}${VERSION}${accountId}`;
/** The WebID-scoped Mail key used before the account-id key; read only to migrate it. */
export const legacyMailAccountKey = (webId: string) =>
  `${MAIL_ACCOUNT_KEY}:${JSON.stringify([webId])}`;

/**
 * Read an account's value. When it has none, the first legacy key holding a value is moved into
 * the account's key; every legacy key is then removed so the value is claimed exactly once.
 */
export function readAccountPreference(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  base: AccountPreference,
  accountId: string,
  legacyKeys: readonly string[] = [base],
): string | null {
  const key = accountPreferenceKey(base, accountId);
  const own = storage.getItem(key);
  if (own !== null) return own;
  const legacy = legacyKeys.map((item) => storage.getItem(item)).find((value) => value !== null);
  if (legacy === undefined) return null;
  storage.setItem(key, legacy);
  for (const item of legacyKeys) storage.removeItem(item);
  return legacy;
}

/**
 * Forget the app preferences of one signed-out account (its legacy WebID-scoped Mail key
 * included), or, with no account, every account's values. Either way the device-wide legacy
 * values go too: they record no owner, so a value no account has claimed by now could
 * otherwise pass to whoever signs in next.
 */
export function clearAccountPreferences(
  storage: Pick<Storage, "length" | "key" | "removeItem">,
  account?: { id: string; webId: string },
): void {
  if (account) {
    for (const base of BASES) storage.removeItem(accountPreferenceKey(base, account.id));
    storage.removeItem(legacyMailAccountKey(account.webId));
    for (const base of BASES) storage.removeItem(base);
    return;
  }
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (
      key !== null &&
      BASES.some(
        (base) => key === base || key.startsWith(`${base}${VERSION}`) || key.startsWith(`${base}:`),
      )
    )
      storage.removeItem(key);
  }
}
