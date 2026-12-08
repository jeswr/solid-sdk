// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import { useStarred } from "../src/apps/docs/hooks/use-starred";
import {
  accountPreferenceKey,
  clearAccountPreferences,
  DOCS_STARRED_KEY,
  legacyMailAccountKey,
  MAIL_ACCOUNT_KEY,
  readAccountPreference,
} from "../src/shell/lib/account-storage";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import type { SuiteAccount } from "../src/shell/session/types";
import { act, h, mount } from "./drive-ui-dom";

const account = (id: string): SuiteAccount => ({
  id,
  kind: "solid",
  name: id,
  webId: `https://pod.test/${id}#me`,
  storageUrl: `https://pod.test/${id}/`,
});

it("moves a device-wide value into the first account that reads it, once", () => {
  localStorage.clear();
  localStorage.setItem(DOCS_STARRED_KEY, '["https://pod.test/a"]');
  expect(readAccountPreference(localStorage, DOCS_STARRED_KEY, "one")).toBe(
    '["https://pod.test/a"]',
  );
  expect(localStorage.getItem(DOCS_STARRED_KEY)).toBeNull();
  expect(localStorage.getItem(accountPreferenceKey(DOCS_STARRED_KEY, "one"))).toBe(
    '["https://pod.test/a"]',
  );
  // The next account starts empty: the old value was claimed.
  expect(readAccountPreference(localStorage, DOCS_STARRED_KEY, "two")).toBeNull();
  // An account's own value wins over a legacy value written later by an older tab.
  localStorage.setItem(DOCS_STARRED_KEY, '["https://pod.test/b"]');
  expect(readAccountPreference(localStorage, DOCS_STARRED_KEY, "one")).toBe(
    '["https://pod.test/a"]',
  );
});

it("prefers the WebID-scoped Mail key over the device-wide one and retires both", () => {
  localStorage.clear();
  const webId = "https://pod.test/one#me";
  localStorage.setItem(legacyMailAccountKey(webId), "work");
  localStorage.setItem(MAIL_ACCOUNT_KEY, "imported");
  expect(
    readAccountPreference(localStorage, MAIL_ACCOUNT_KEY, "one", [
      legacyMailAccountKey(webId),
      MAIL_ACCOUNT_KEY,
    ]),
  ).toBe("work");
  expect(localStorage.getItem(legacyMailAccountKey(webId))).toBeNull();
  expect(localStorage.getItem(MAIL_ACCOUNT_KEY)).toBeNull();
  expect(localStorage.getItem(accountPreferenceKey(MAIL_ACCOUNT_KEY, "one"))).toBe("work");
});

it("clears one account's preferences on its sign-out, or every account's on sign-out-all", () => {
  localStorage.clear();
  for (const id of ["one", "two"]) {
    localStorage.setItem(accountPreferenceKey(DOCS_STARRED_KEY, id), "[]");
    localStorage.setItem(accountPreferenceKey(MAIL_ACCOUNT_KEY, id), "imported");
    localStorage.setItem(legacyMailAccountKey(account(id).webId), "imported");
  }
  localStorage.setItem(DOCS_STARRED_KEY, "[]");
  localStorage.setItem("suite.docs.view", "grid");
  clearAccountPreferences(localStorage, account("one"));
  expect(localStorage.getItem(accountPreferenceKey(DOCS_STARRED_KEY, "one"))).toBeNull();
  expect(localStorage.getItem(accountPreferenceKey(MAIL_ACCOUNT_KEY, "one"))).toBeNull();
  expect(localStorage.getItem(legacyMailAccountKey(account("one").webId))).toBeNull();
  expect(localStorage.getItem(accountPreferenceKey(DOCS_STARRED_KEY, "two"))).toBe("[]");
  expect(localStorage.getItem(DOCS_STARRED_KEY)).toBe("[]");
  clearAccountPreferences(localStorage);
  expect(Object.keys(localStorage)).toEqual(["suite.docs.view"]);
});

let starred: ReturnType<typeof useStarred>;
function Probe() {
  starred = useStarred();
  return null;
}
const withAccount = (active: SuiteAccount | null) =>
  h(AccountsContext.Provider, { value: { active } as AccountsContextValue }, h(Probe));

it("keeps Docs stars per active account and migrates the device-wide list into the first", async () => {
  localStorage.clear();
  localStorage.setItem(DOCS_STARRED_KEY, '["https://pod.test/plan"]');
  const view = await mount(withAccount(account("one")));
  expect(starred.starred).toEqual(["https://pod.test/plan"]);
  await act(() => starred.toggle("https://pod.test/notes"));
  expect(JSON.parse(localStorage.getItem("suite.docs.starred.v1.one") ?? "null")).toEqual([
    "https://pod.test/plan",
    "https://pod.test/notes",
  ]);
  expect(localStorage.getItem(DOCS_STARRED_KEY)).toBeNull();
  await view.unmount();
  const other = await mount(withAccount(account("two")));
  expect(starred.starred).toEqual([]);
  await act(() => starred.toggle("https://pod.test/two"));
  expect(localStorage.getItem("suite.docs.starred.v1.two")).toBe('["https://pod.test/two"]');
  expect(localStorage.getItem("suite.docs.starred.v1.one")).toContain("notes");
  await other.unmount();
});
