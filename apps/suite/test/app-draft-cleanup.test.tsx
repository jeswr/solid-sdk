// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
// sst-j25j: unsaved Publish/Slides drafts and Events reply receipts are removed on sign-out.
import { toast } from "@jeswr/suite-ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { openedWorkbooks, rememberWorkbook } from "../src/apps/sheets/lib/opened-shared";
import {
  AppDraftCleanup,
  isAccountDraftKey,
  purgeAccountDrafts,
} from "../src/lib/session/app-draft-cleanup";
import { AccountsContext } from "../src/shell/session/accounts-context";
import { beforeSignOut } from "../src/shell/session/sign-out-cleanup";
import type { SuiteAccount } from "../src/shell/session/types";

const account: SuiteAccount = {
  id: "a",
  webId: "https://alice.example/profile#me",
  name: "Alice",
  storageUrl: "https://alice.example/",
  kind: "solid",
};
const mine = [
  `publish:editor:1:${JSON.stringify([account.webId, "solid:https://alice.example/", "p"])}`,
  `publish:outdated:1:${JSON.stringify([account.webId, "solid:https://alice.example/"])}`,
  `solid-slides:drafts:solid:${account.webId}:${account.storageUrl}`,
  `solid-slides:drafts:solid:${account.webId}:${account.storageUrl}:window:1`,
  `events:reply:${account.webId}:https://host.example/events/e/index.ttl`,
  `forms:answers:${account.webId}:https://host.example/forms/f.ttl#form`,
  `recipes:device:${account.webId}:timers`,
  `journal:draft:1:${JSON.stringify([account.webId, "https://alice.example/", "new"])}`,
  `whiteboard.drafts.v1:${encodeURIComponent(account.webId)}:${encodeURIComponent(account.storageUrl)}`,
  `whiteboard.drafts.v1:${encodeURIComponent(account.webId)}:${encodeURIComponent(account.storageUrl)}:board`,
  `suite.tasks.draft.v1:${account.webId}:composer`,
];
const theirs = [
  `publish:editor:1:${JSON.stringify([account.webId, "demo:https://alice.example/", "p"])}`,
  `publish:editor:1:${JSON.stringify(["https://bob.example/#me", "solid:https://alice.example/", "p"])}`,
  "publish:editor:1:not json",
  `journal:draft:1:${JSON.stringify([account.webId, "https://other.example/", "new"])}`,
  `journal:draft:1:${JSON.stringify(["https://bob.example/#me", "https://alice.example/", "new"])}`,
  "journal:draft:1:not json",
  "suite.tasks.draft.v1:https://bob.example/#me:composer",
  `publish:outdated:1:${JSON.stringify([account.webId, "demo:https://alice.example/"])}`,
  `solid-slides:drafts:solid:${account.webId}:${account.storageUrl}x`,
  `solid-slides:drafts:demo:${account.webId}:${account.storageUrl}`,
  "events:reply:anonymous:https://host.example/events/e/index.ttl",
  "events:reply:https://bob.example/#me:https://host.example/events/e/index.ttl",
  "forms:answers:visitor:https://host.example/forms/f.ttl#form",
  "recipes:device:https://bob.example/#me:timers",
  `whiteboard.drafts.v1:${encodeURIComponent("https://bob.example/#me")}:${encodeURIComponent(account.storageUrl)}`,
  "unrelated",
];
afterEach(() => localStorage.clear());

it("recognises only this account's draft and receipt keys", () => {
  for (const key of mine) expect(isAccountDraftKey(key, account), key).toBe(true);
  for (const key of theirs) expect(isAccountDraftKey(key, account), key).toBe(false);
});

it("purges this account's keys and keeps every other key", () => {
  for (const key of [...mine, ...theirs]) localStorage.setItem(key, "{}");
  purgeAccountDrafts(localStorage, account);
  expect(Object.keys(localStorage).sort()).toEqual([...theirs].sort());
  expect(() => purgeAccountDrafts(undefined, account)).not.toThrow();
});

it("runs on sign-out once mounted, and not after unmounting", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<AppDraftCleanup />));
  localStorage.setItem(mine[0] as string, "{}");
  rememberWorkbook(account.webId, "https://bob.example/sheets/plan/", "Bob's plan");
  const task = mine.at(-1) as string;
  sessionStorage.setItem(task, "{}");
  await beforeSignOut(account);
  expect(localStorage.getItem(mine[0] as string)).toBeNull();
  expect(sessionStorage.getItem(task)).toBeNull();
  expect(openedWorkbooks(account.webId)).toEqual([]);
  localStorage.setItem(mine[0] as string, "{}");
  const blocked = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => {
    throw new Error("blocked");
  });
  await expect(beforeSignOut(account)).resolves.toBeUndefined();
  blocked.mockRestore();
  await act(async () => root.unmount());
  expect(beforeSignOut(account)).toBeUndefined();
  expect(localStorage.getItem(mine[0] as string)).toBe("{}");
});

it("closes messages holding the account's unsaved text, and stops late Whiteboard drafts", async () => {
  // They never time out, and "Copy it" still copied the text after signing out.
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = (accounts: SuiteAccount[]) =>
    act(async () =>
      root.render(
        <AccountsContext value={{ accounts } as never}>
          <AppDraftCleanup />
        </AccountsContext>,
      ),
    );
  const open = () => toast.getToasts().map(({ id }) => id);
  const bob = "https://bob.example/#me";
  const kept = [`bookmarks.unsaved:${bob}:1`, `suite.tasks.draft.v1:${bob}:t title Hi`, 7];
  for (const id of kept) toast.info("Theirs", { id });
  toast.error("Mine", { id: `bookmarks.unsaved:${account.webId}:1` });
  toast.info("Mine", { id: `suite.tasks.draft.v1:${account.webId}:t title Hi` });
  localStorage.setItem("whiteboard.drafts.owner", account.webId);
  // Signed in with the same WebID on another pod: its open boards keep their drafts.
  await render([account, { ...account, id: "b", storageUrl: "https://other.example/" }]);
  await beforeSignOut(account);
  expect(open().sort()).toEqual([...kept].sort());
  expect(localStorage.getItem("whiteboard.drafts.owner")).toBe(account.webId);
  await render([account]);
  await beforeSignOut(account);
  expect(localStorage.getItem("whiteboard.drafts.owner")).toBe("");
  toast.dismiss();
  await act(async () => root.unmount());
});
