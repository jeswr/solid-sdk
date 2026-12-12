// AUTHORED-BY Claude Opus 5.5
import { DEVICE_LOCALE_KEY, localeBootScript } from "@jeswr/suite-i18n";
import { ACCOUNTS_KEY, PREFERENCES_KEY_PREFIX } from "./storage-keys";

/**
 * The root layout's pre-hydration language script. It reads the persisted active account's own
 * language preference (the account the next cold load restores), so a device key written by a
 * tab holding another account never decides the first paint; the device key applies only when
 * no account is active. A constant, so the native build's CSP hash keeps matching.
 */
export const LOCALE_BOOT_SCRIPT = localeBootScript(DEVICE_LOCALE_KEY, {
  accountsKey: ACCOUNTS_KEY,
  preferencesKeyPrefix: PREFERENCES_KEY_PREFIX,
});
