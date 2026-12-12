// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { DEVICE_LOCALE_KEY } from "@jeswr/suite-i18n";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ACCOUNTS_KEY, serializeAccounts } from "../src/shell/lib/accounts-store";
import { LOCALE_BOOT_SCRIPT } from "../src/shell/lib/locale-boot";
import { preferencesKey } from "../src/shell/lib/settings-preferences";
import type { SuiteAccount } from "../src/shell/session/types";

const account = (id: string): SuiteAccount => ({
  id,
  webId: `https://${id}.example/profile/card#me`,
  name: id,
  storageUrl: `https://${id}.example/`,
  kind: "demo",
});
const boot = (languages: readonly string[]) => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
  new Function(LOCALE_BOOT_SCRIPT)();
  return [document.documentElement.lang, document.documentElement.dir];
};

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});
afterEach(() => vi.restoreAllMocks());

it("paints the persisted active account's language, not another tab's device key (sst-r9m1)", () => {
  localStorage.setItem(
    ACCOUNTS_KEY,
    serializeAccounts({ accounts: [account("alice"), account("bob")], activeId: "bob" }),
  );
  localStorage.setItem(preferencesKey("alice"), JSON.stringify({ locale: "de" }));
  localStorage.setItem(preferencesKey("bob"), JSON.stringify({ locale: "ar" }));
  // A tab still holding Alice mirrored her choice to the device key.
  localStorage.setItem(DEVICE_LOCALE_KEY, "de");
  expect(boot(["fr"])).toEqual(["ar", "rtl"]);
  // Bob chose Automatic: the browser decides, never Alice's device-key value.
  localStorage.setItem(preferencesKey("bob"), JSON.stringify({ locale: "auto" }));
  expect(boot(["fr"])).toEqual(["fr", "ltr"]);
});

it("uses the device key when no account is active", () => {
  localStorage.setItem(DEVICE_LOCALE_KEY, "es");
  expect(boot(["fr"])).toEqual(["es", "ltr"]);
});
