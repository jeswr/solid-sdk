// AUTHORED-BY Claude Opus 5.5
/**
 * Storage keys the root layout's pre-hydration script reads. Kept free of imports so the server
 * layout never pulls client-only modules (such as `@jeswr/suite-ui`) into its bundle.
 */
export const ACCOUNTS_KEY = "suite.accounts.v1";
/** Each account's preferences live at this prefix plus its id. */
export const PREFERENCES_KEY_PREFIX = "suite.prefs.v1.";
