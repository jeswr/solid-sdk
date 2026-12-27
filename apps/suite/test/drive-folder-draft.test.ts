// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  finishFolderDraft,
  folderDraft,
  saveFolderDraft,
} from "../src/apps/drive/state/folder-draft";
import { purgeDeviceKeys } from "../src/lib/session/device-storage";
import { unsavedDrafts } from "../src/shell/session/unsaved-drafts";

const alice = {
  mode: "demo" as const,
  kind: "demo" as const,
  id: "demo",
  name: "Me",
  webId: "https://pod.example/profile#me",
  displayName: "Me",
  storageUrl: "https://pod.example/",
  fetch: vi.fn(),
  subscribe: vi.fn(),
  reset: vi.fn(),
};
const parent = `${alice.storageUrl}drive/`;

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it("keeps the draft for just this account, tab and parent until sign-out", () => {
  const bob = { ...alice, webId: `${alice.webId}2` };
  const other = { ...alice, storageUrl: `${alice.storageUrl}more/` };
  saveFolderDraft(alice, parent, "First");
  expect(folderDraft({ ...alice }, parent)).toBe("First");
  expect(folderDraft(alice, `${parent}Work/`)).toBeUndefined();
  expect(folderDraft(bob, parent)).toBeUndefined();
  expect(folderDraft(other, parent)).toBeUndefined();
  expect(unsavedDrafts([alice])).toBe("Drive");
  expect(unsavedDrafts([bob, other])).toBeUndefined();
  saveFolderDraft(other, parent, "Other storage");
  purgeDeviceKeys(alice);
  expect(folderDraft(alice, parent)).toBeUndefined();
  expect(unsavedDrafts([alice])).toBeUndefined();
  expect(folderDraft(other, parent)).toBe("Other storage");
  expect(localStorage.length).toBe(0);
});

it("a slow success never clears a more recent draft", () => {
  saveFolderDraft(alice, parent, "Original");
  saveFolderDraft(alice, parent, "New draft");
  finishFolderDraft(alice, parent, "Original");
  expect(folderDraft(alice, parent)).toBe("New draft");
  finishFolderDraft(alice, parent, "New draft");
  expect(folderDraft(alice, parent)).toBeUndefined();
});

it("survives dismissal for the same session when the device refuses browser storage", () => {
  const blocked = () => {
    throw new Error("Blocked");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
  saveFolderDraft(alice, parent, "New draft");
  expect(folderDraft(alice, parent)).toBe("New draft");
  expect(folderDraft({ ...alice }, parent)).toBeUndefined();
  finishFolderDraft(alice, parent, "New draft");
  expect(folderDraft(alice, parent)).toBeUndefined();
});
