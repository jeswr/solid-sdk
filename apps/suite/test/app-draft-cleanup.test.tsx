// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
// sst-j25j: Publish's site notes and Events reply receipts are removed on sign-out.
import { toast } from "@jeswr/suite-ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  AppDraftCleanup,
  isAccountRecordKey,
  purgeAccountRecords,
} from "../src/lib/session/app-draft-cleanup";
import { accountCapabilities } from "../src/lib/session/capabilities-cache";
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
  `publish:outdated:1:${JSON.stringify([account.webId, "solid:https://alice.example/"])}`,
  `events:reply:${account.webId}:https://host.example/events/e/index.ttl`,
  `recipes:device:${account.webId}:timers`,
];
const others = [
  // Unsaved work, which sign-out keeps, counts and offers to discard.
  `publish:editor:1:${JSON.stringify([account.webId, "solid:https://alice.example/", "p"])}`,
  `solid-slides:drafts:solid:${account.webId}:${account.storageUrl}`,
  `publish:outdated:1:${JSON.stringify(["https://bob.example/#me", "solid:https://alice.example/"])}`,
  "publish:outdated:1:not json",
  `publish:outdated:1:${JSON.stringify([account.webId, "demo:https://alice.example/"])}`,
  "events:reply:anonymous:https://host.example/events/e/index.ttl",
  "events:reply:https://bob.example/#me:https://host.example/events/e/index.ttl",
  `forms:answers:${account.webId}:https://host.example/forms/f.ttl#form`,
  "forms:answers:visitor:https://host.example/forms/f.ttl#form",
  "recipes:device:https://bob.example/#me:timers",
  `whiteboard.drafts.v1:${encodeURIComponent("https://bob.example/#me")}:${encodeURIComponent(account.storageUrl)}`,
  "unrelated",
];
afterEach(() => localStorage.clear());

it("recognises only this account's site notes and receipts", () => {
  for (const key of mine) expect(isAccountRecordKey(key, account), key).toBe(true);
  for (const key of others) expect(isAccountRecordKey(key, account), key).toBe(false);
});

it("purges this account's keys and keeps every other key", () => {
  for (const key of [...mine, ...others]) localStorage.setItem(key, "{}");
  purgeAccountRecords(localStorage, account);
  expect(Object.keys(localStorage).sort()).toEqual([...others].sort());
  expect(() => purgeAccountRecords(undefined, account)).not.toThrow();
});

it("runs on sign-out once mounted, and not after unmounting", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<AppDraftCleanup />));
  localStorage.setItem(mine[0] as string, "{}");
  await beforeSignOut(account);
  expect(localStorage.getItem(mine[0] as string)).toBeNull();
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

it("forgets what the account's pod supports", async () => {
  // Someone else may sign in to the same pod next, or the server may have changed.
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<AppDraftCleanup />));
  const kept = accountCapabilities(account);
  expect(accountCapabilities(account)).toBe(kept);
  await beforeSignOut(account);
  expect(accountCapabilities(account)).not.toBe(kept);
  await act(async () => root.unmount());
});

it("closes messages holding the account's unsaved text", async () => {
  // They never time out, and "Copy it" still copied the text after signing out.
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<AppDraftCleanup />));
  const bob = "https://bob.example/#me";
  const kept = [`bookmarks.unsaved:${bob}:1`, `suite.tasks.draft.v1:${bob}:t title Hi`, 7];
  for (const id of kept) toast.info("Theirs", { id });
  toast.error("Mine", { id: `bookmarks.unsaved:${account.webId}:1` });
  toast.info("Mine", { id: `suite.tasks.draft.v1:${account.webId}:t title Hi` });
  await beforeSignOut(account);
  expect(
    toast
      .getToasts()
      .map(({ id }) => id)
      .sort(),
  ).toEqual([...kept].sort());
  toast.dismiss();
  await act(async () => root.unmount());
});
