// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { archiveId, readArchive, setArchived } from "@/apps/wallet/state/archive";
import { walletArchiveKey } from "@/apps/wallet/state/offline-cache-key";

const owner = "https://alice.example/profile#me";
const storage = "https://pod.example/";
const key = walletArchiveKey(owner, storage);
const item = { url: "https://pod.example/wallet/membership.ttl", created: new Date("2026-12-01") };
const id = archiveId(key, item);
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

it("keys a card by its owner, storage, address and creation date without saving the address", () => {
  expect(id).toMatch(/^[a-f0-9]{64}$/);
  expect(archiveId(walletArchiveKey("other", storage), item)).not.toBe(id);
  expect(archiveId(walletArchiveKey(owner, "other"), item)).not.toBe(id);
  expect(archiveId(key, { ...item, created: new Date("2026-12-02") })).not.toBe(id);
  expect(archiveId(key, { ...item, url: "other" })).not.toBe(id);
  expect(setArchived(key, id, true)).toEqual(new Set([id]));
  expect(localStorage.getItem(key)).toBe(JSON.stringify([id]));
  expect(readArchive(key)).toEqual(new Set([id]));
});
it("keeps a choice made by another tab, skips damaged entries and removes the empty list", () => {
  const other = archiveId(key, { ...item, url: "other" });
  localStorage.setItem(key, JSON.stringify([other, "not an id", null, 42]));
  expect(setArchived(key, id, true)).toEqual(new Set([other, id]));
  expect(setArchived(key, other, false)).toEqual(new Set([id]));
  expect(setArchived(key, id, false)).toEqual(new Set());
  expect(localStorage.getItem(key)).toBeNull();
  expect(readArchive(key)).toEqual(new Set());
});
it("shows all cards and does not overwrite an unreadable list", () => {
  localStorage.setItem(key, JSON.stringify({}));
  expect(readArchive(key).size).toBe(0);
  localStorage.setItem(key, "{");
  expect(readArchive(key).size).toBe(0);
  expect(setArchived(key, id, true)).toBeUndefined();
  expect(localStorage.getItem(key)).toBe("{");
  vi.stubGlobal("localStorage", undefined);
  expect(readArchive(key).size).toBe(0);
  expect(setArchived(key, id, true)).toBeUndefined();
});
