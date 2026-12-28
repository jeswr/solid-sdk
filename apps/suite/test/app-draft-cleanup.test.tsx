// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
// sst-j25j: Publish's site notes and Events reply receipts are removed on sign-out.
import { toast } from "@jeswr/suite-ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { mailDraftLink, readMailDraft } from "../src/lib/mail-draft";
import {
  AppDraftCleanup,
  isAccountRecordKey,
  purgeAccountRecords,
} from "../src/lib/session/app-draft-cleanup";
import { entryFor } from "../src/lib/session/device-storage";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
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
  `recipes:copy:${account.webId}:box:${account.storageUrl}`,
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
  "recipes:device:anonymous:kitchen",
  `whiteboard.drafts.v1:${encodeURIComponent("https://bob.example/#me")}:${encodeURIComponent(account.storageUrl)}`,
  `recipes:note-drafts:${account.webId}:https://alice.example/recipes/soup`,
  "unrelated",
];
afterEach(() => localStorage.clear());

it("recognises only this account's site notes and receipts", () => {
  for (const key of mine) expect(isAccountRecordKey(key, account), key).toBe(true);
  for (const key of others) expect(isAccountRecordKey(key, account), key).toBe(false);
});

it("checks ownership without supplying the record's private contents", () => {
  const key = mine[0] as string;
  const entry = entryFor(key);
  if (!entry) throw new Error("Missing account record");
  localStorage.setItem(key, "Private text");
  const owns = vi.spyOn(entry, "owns");
  try {
    expect(isAccountRecordKey(key, account)).toBe(true);
    const value = owns.mock.calls[0]?.[2];
    expect(value?.()).toBeNull();
    expect(localStorage.getItem(key)).toBe("Private text");
  } finally {
    owns.mockRestore();
  }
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

it("forgets a pending Mail transfer at sign-out, even with storage blocked", async () => {
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<AppDraftCleanup />));
  const owner = { ...account, mode: account.kind, accountId: account.id };
  const params = new URL(
    mailDraftLink(owner, { title: "Personal", description: "Return link" }),
    location.href,
  ).searchParams;
  const other = { ...account, id: "someone else" };
  const otherOwner = { ...owner, accountId: other.id };
  const otherParams = new URL(
    mailDraftLink(otherOwner, { name: "Work", description: "Return link" }),
    location.href,
  ).searchParams;
  const draft = others[0] as string;
  localStorage.setItem(draft, "Still typing");
  await beforeSignOut(other);
  expect(localStorage.getItem(draft)).toBe("Still typing");
  expect(readMailDraft(otherOwner, "event", otherParams)).toBeUndefined();
  expect(readMailDraft(owner, "task", params)?.fields.get("title")).toBe("Personal");
  const blocked = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => {
    throw new Error("blocked");
  });
  try {
    await beforeSignOut(account);
    expect(readMailDraft(owner, "task", params)).toBeUndefined();
  } finally {
    blocked.mockRestore();
    await act(async () => root.unmount());
  }
});

it("does not bring back a Mail suggestion when the person switches away and back", async () => {
  const root = createRoot(document.createElement("div"));
  const switchTo = (active: SuiteAccount) =>
    act(async () =>
      root.render(
        <AccountsContext.Provider value={{ active } as AccountsContextValue}>
          <AppDraftCleanup />
        </AccountsContext.Provider>,
      ),
    );
  await switchTo(account);
  const owner = { ...account, mode: account.kind, accountId: account.id };
  const params = new URL(
    mailDraftLink(owner, { name: "Personal", description: "Return link" }),
    location.href,
  ).searchParams;
  expect(readMailDraft(owner, "event", params)?.fields.get("name")).toBe("Personal");
  await switchTo({ ...account, id: "work" });
  await switchTo(account);
  expect(readMailDraft(owner, "event", params)).toBeUndefined();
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
