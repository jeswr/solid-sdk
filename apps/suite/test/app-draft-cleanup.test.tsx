// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
// sst-j25j: unsaved Publish/Slides drafts and Events reply receipts are removed on sign-out.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { openedWorkbooks, rememberWorkbook } from "../src/apps/sheets/lib/opened-shared";
import {
  AppDraftCleanup,
  isAccountDraftKey,
  purgeAccountDrafts,
} from "../src/lib/session/app-draft-cleanup";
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
];
const theirs = [
  `publish:editor:1:${JSON.stringify([account.webId, "demo:https://alice.example/", "p"])}`,
  `publish:editor:1:${JSON.stringify(["https://bob.example/#me", "solid:https://alice.example/", "p"])}`,
  "publish:editor:1:not json",
  `publish:outdated:1:${JSON.stringify([account.webId, "demo:https://alice.example/"])}`,
  `solid-slides:drafts:solid:${account.webId}:${account.storageUrl}x`,
  `solid-slides:drafts:demo:${account.webId}:${account.storageUrl}`,
  "events:reply:anonymous:https://host.example/events/e/index.ttl",
  "events:reply:https://bob.example/#me:https://host.example/events/e/index.ttl",
  "forms:answers:visitor:https://host.example/forms/f.ttl#form",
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
  await beforeSignOut(account);
  expect(localStorage.getItem(mine[0] as string)).toBeNull();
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
