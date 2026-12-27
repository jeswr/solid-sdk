// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  type FolderReport,
  pendingReport,
  rememberReport,
  reportsFor,
} from "@/apps/drive/state/folder-retries";
import { purgeDeviceKeys } from "@/lib/session/device-storage";
import { unsavedDrafts } from "@/shell/session/unsaved-drafts";

const account = {
  mode: "demo" as const,
  kind: "demo" as const,
  id: "demo",
  name: "Me",
  displayName: "Me",
  webId: "https://pod.example/me/profile#me",
  storageUrl: "https://pod.example/me/",
  fetch: vi.fn(),
  subscribe: vi.fn(),
  reset: vi.fn(),
};
const folder = `${account.storageUrl}drive/Team/`;
const document = {
  name: "Sensitive title",
  app: "docs" as const,
  url: `${account.storageUrl}docs/plan.ttl`,
  shortcut: `${folder}plan.shortcut.ttl`,
};
const change = { webId: "https://person.example/guest#me", role: null, narrowOnly: true };
const report: FolderReport = { change, documents: [document], remaining: ["Prior notice"] };
const retry = () => reportsFor({ ...account }, folder);

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it("keeps just the unconfirmed choice for the same person in the same tab until resolution or sign-out", () => {
  const mine = { ...account };
  const other = { ...account, webId: "https://neighbour.example/profile#me" };
  rememberReport(mine, folder, report);
  expect(unsavedDrafts([account])).toBe("Drive");
  expect(unsavedDrafts([other])).toBeUndefined();
  expect(reportsFor(other, folder).size).toBe(0);
  expect(reportsFor({ ...account, storageUrl: `${account.storageUrl}work/` }, folder).size).toBe(0);
  expect(reportsFor({ ...account }, `${folder}sub/`).size).toBe(0);
  expect(retry().get(change.webId)).toMatchObject({
    change,
    checkFolder: true,
    remaining: [],
    documents: [{ url: document.url, shortcut: document.shortcut }],
  });
  expect(JSON.stringify(sessionStorage)).not.toMatch(/Sensitive title|Prior notice/);
  expect(localStorage.length).toBe(0);
  rememberReport(mine, folder, { ...report, documents: [] });
  expect(retry().size).toBe(0);
  expect(unsavedDrafts([account])).toBeUndefined();
  rememberReport(mine, folder, report);
  purgeDeviceKeys(account);
  expect(retry().size).toBe(0);
  expect(account.fetch).not.toHaveBeenCalled();
});

it("keeps the latest request across a reload without replacing the prior reminder if the write is refused", () => {
  const mine = { ...account };
  rememberReport(mine, folder, report);
  const pending = { ...report, change: { ...change, role: "viewer" as const, narrowOnly: false } };
  const settle = pendingReport(mine, folder, pending);
  expect(reportsFor(mine, folder).get(change.webId)).toEqual(report);
  expect(retry().get(change.webId)).toMatchObject({ change: pending.change, checkFolder: true });
  expect(JSON.stringify(sessionStorage)).not.toMatch(/Sensitive title|Prior notice/);
  settle();
  expect(retry().get(change.webId)).toMatchObject({ change });
  expect(account.fetch).not.toHaveBeenCalled();
});

it("doesn't restore a provisional change after sign-out", () => {
  let active = true;
  const mine = { ...account, active: () => active };
  rememberReport(mine, folder, report);
  const finish = pendingReport(mine, folder, report);
  active = false;
  purgeDeviceKeys(account);
  finish();
  expect(retry().size).toBe(0);
});

it("a forged reminder cannot name an unsupported role, the account owner, another folder or storage, or malformed addresses", () => {
  rememberReport({ ...account }, folder, report);
  const key = sessionStorage.key(0) as string;
  const entry = { ...change, files: [[document.shortcut, document.url]] };
  for (const replacement of [
    "{",
    "{}",
    "null",
    JSON.stringify([null, false]),
    ...[
      { webId: account.webId },
      { webId: 9 },
      { webId: "not a link" },
      { role: "owner" },
      { role: "group" },
      { narrowOnly: false },
      { narrowOnly: 1 },
      { files: "not a list" },
      { files: [null] },
      { files: [[document.shortcut, "https://pod.example/other/docs/file.ttl"]] },
      { files: [[`${folder}other/file.shortcut.ttl`, document.url]] },
      { files: [[`${folder}file.ttl`, document.url]] },
      { files: [[document.shortcut, 7]] },
    ].map((patch) => JSON.stringify([{ ...entry, ...patch }])),
  ]) {
    sessionStorage.setItem(key, replacement);
    expect(retry().size, replacement).toBe(0);
  }
  expect(account.fetch).not.toHaveBeenCalled();
});

it("keeps another failed change while the first is retried, even when storage is blocked", () => {
  const mine = { ...account };
  const fail = () => {
    throw new Error("Browser storage blocked");
  };
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(fail);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(fail);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(fail);
  const second = {
    ...report,
    change: { webId: "https://second.example/#me", role: "viewer" as const, narrowOnly: false },
  };
  rememberReport(mine, folder, report);
  rememberReport(mine, folder, second);
  rememberReport(mine, folder, { change, documents: [], remaining: [] });
  expect([...reportsFor(mine, folder).values()]).toEqual([second]);
  expect(retry().size).toBe(0);
});

it("doesn't recreate a cleared reminder from an old account's late reply", () => {
  rememberReport({ ...account, active: () => false }, folder, report);
  expect(retry().size).toBe(0);
  expect(sessionStorage.length).toBe(0);
});
