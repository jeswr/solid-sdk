// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { WalletPrivacyError, type WalletRecord, WalletUnsupportedError } from "@jeswr/solid-wallet";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, expect, it, vi } from "vitest";
import { WalletCopy, walletCopyStorage } from "@/apps/wallet/state/offline-cache";
import { WALLET_CACHE_PREFIX, walletCacheKey } from "@/apps/wallet/state/offline-cache-key";
import { createWalletState, savedWalletState } from "@/apps/wallet/state/wallet-state";
import { MAX_CACHE_CHARS } from "@/lib/offline/read-cache";

const ROOT = "https://pod.example/";
const WEBID = `${ROOT}profile/card#me`;
const FOLDER = `${ROOT}wallet/`;
const KEY = walletCacheKey(WEBID, ROOT);
const gym: WalletRecord = {
  url: `${FOLDER}gym.ttl`,
  etag: '"1"',
  name: "Gym",
  kind: "membership",
  identifier: "0042",
  tags: ["sport"],
  favourite: true,
  created: new Date("2026-11-11T10:00:00Z"),
  modified: new Date("2026-11-12T10:00:00Z"),
  expires: new Date("2027-11-11"),
};
const library: WalletRecord = {
  url: `${FOLDER}library.ttl`,
  etag: null,
  name: "Library",
  kind: "library-card",
  created: gym.created,
  modified: gym.modified,
};
const cards = { items: [gym, library], skippedRecords: 1, savedAt: new Date("2026-12-01T09:30Z") };

function memory() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => void items.set(key, value)),
    removeItem: vi.fn((key: string) => void items.delete(key)),
  };
}
function fixture(
  enabled: boolean | null = true,
  storage: ReturnType<typeof memory> | null = memory(),
) {
  const device = { offline: true };
  const copy = new WalletCopy({ webId: WEBID, storageUrl: ROOT }, storage, {
    enabled,
    offline: () => device.offline,
  });
  return { copy, device, storage: storage as ReturnType<typeof memory> };
}
/** A pod that answers with `status`, or whose fetch throws. */
function pod(copy: WalletCopy) {
  const answer: { status: number; error?: unknown } = { status: 200 };
  const fetch = copy.wrap(async () => {
    if (answer.error) throw answer.error;
    return new Response(null, { status: answer.status });
  });
  return { answer, fetch };
}
afterEach(() => vi.unstubAllGlobals());

it("keeps the cards whole, and shows them only while the device is offline", () => {
  const { copy, device, storage } = fixture();
  expect(KEY).toBe(`${WALLET_CACHE_PREFIX}${WEBID}\u0000${ROOT}`);
  expect(copy.standIn()).toBeUndefined();
  copy.save(cards);
  expect([...storage.items.keys()]).toEqual([KEY]);
  // As a new page reads it.
  expect(
    new WalletCopy({ webId: WEBID, storageUrl: ROOT }, storage, {
      enabled: true,
      offline: () => true,
    }).standIn(),
  ).toEqual(cards);
  device.offline = false;
  expect(copy.standIn()).toBeUndefined();
});

it("treats a copy it cannot read, or part of one, as no copy", () => {
  const { copy, storage } = fixture();
  copy.save(cards);
  const good = JSON.parse(storage.items.get(KEY) as string);
  for (const bad of [
    "{",
    "null",
    { ...good, savedAt: "yesterday" },
    { ...good, items: [good.items[0], { ...good.items[1], name: 7 }] },
    { ...good, items: [{ ...good.items[0], expires: "soon" }] },
    { ...good, items: [{ ...good.items[0], created: undefined }] },
  ]) {
    storage.items.set(KEY, typeof bad === "string" ? bad : JSON.stringify(bad));
    expect(copy.standIn()).toBeUndefined();
  }
});

it("follows Settings > Offline, and writes nothing until the setting is known", () => {
  const { copy, storage } = fixture(null);
  copy.setEnabled(true);
  expect(storage.setItem).not.toHaveBeenCalled();
  const unknown = fixture(null);
  unknown.copy.save(cards);
  unknown.copy.change(gym.url);
  expect(unknown.storage.setItem).not.toHaveBeenCalled();
  unknown.copy.setEnabled(true);
  expect(unknown.copy.standIn()?.items).toEqual([library]);
  unknown.copy.setEnabled(false);
  expect(unknown.storage.items.size).toBe(0);
  unknown.copy.save(cards);
  expect(unknown.storage.items.size).toBe(0);
  unknown.storage.items.set(KEY, JSON.stringify(cards));
  expect(unknown.copy.standIn()).toBeUndefined();
});

it("follows changes to a saved list, and never starts one", () => {
  const { copy, storage } = fixture();
  copy.change(gym.url, gym);
  expect(storage.items.size).toBe(0);
  copy.save(cards);
  copy.change(gym.url, { ...gym, name: "Climbing" });
  expect(copy.standIn()?.items.map(({ name }) => name)).toEqual(["Library", "Climbing"]);
  copy.change(library.url);
  expect(copy.standIn()).toMatchObject({ items: [{ name: "Climbing" }], savedAt: cards.savedAt });
});

it("keeps no copy when it is too large or the browser refuses it", () => {
  const { copy, storage } = fixture();
  copy.save(cards);
  copy.save({ ...cards, items: [{ ...gym, notes: "x".repeat(MAX_CACHE_CHARS) }] });
  expect(storage.items.size).toBe(0);
  copy.save(cards);
  storage.setItem.mockImplementationOnce(() => {
    throw new Error("full");
  });
  storage.removeItem.mockImplementationOnce(() => {
    throw new Error("blocked");
  });
  expect(() => copy.save(cards)).not.toThrow();
  const none = fixture(true, null);
  none.copy.save(cards);
  expect(none.copy.unsaved).toBe(true);
  expect(none.copy.standIn()).toBeUndefined();
  none.copy.clear();
});

it("copes without browser storage", () => {
  const storage = memory();
  vi.stubGlobal("localStorage", storage);
  expect(walletCopyStorage()).toBe(storage);
  vi.stubGlobal("localStorage", undefined);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("blocked");
    },
  });
  expect(walletCopyStorage()).toBeNull();
});

it.each([
  ["GET", 401, gym.url, true],
  ["GET", 403, FOLDER, true],
  ["HEAD", 403, `${FOLDER}.acl`, true],
  ["HEAD", 404, FOLDER, true],
  ["GET", 410, FOLDER, true],
  // One card deleted elsewhere, or a folder with no access document of its own, refuses nothing.
  ["GET", 404, gym.url, false],
  ["GET", 404, `${FOLDER}.acl`, false],
  ["GET", 403, `${FOLDER}files/scan`, false],
  ["GET", 403, `${FOLDER}credentials/one.json`, false],
  ["GET", 401, `${ROOT}settings/`, false],
  ["PUT", 403, gym.url, false],
  ["GET", 503, gym.url, false],
  ["GET", 200, gym.url, false],
])("%s answered %i for %s drops the copy: %s", async (method, status, url, dropped) => {
  const { copy } = fixture();
  copy.save(cards);
  const { answer, fetch } = pod(copy);
  answer.status = status;
  const lost = copy.watch();
  expect((await fetch(url, { method })).status).toBe(status);
  expect(copy.standIn() === undefined).toBe(dropped);
  // A concurrent preview refusal is local to the attachment.
  expect(lost.denied()).toBe(status === 403 && dropped);
  expect(copy.watch().denied()).toBe(false);
  // Refused outranks offline: these cards may no longer be shown.
  if (dropped)
    expect(lost.failure(new StorageError("forbidden", { method, url }))).toBe("answered");
});

it("tells a pod it couldn't reach from one that answered", async () => {
  const { copy, device } = fixture();
  const kept = () => {
    device.offline = true;
    const held = copy.standIn() !== undefined;
    device.offline = false;
    return held;
  };
  copy.save(cards);
  device.offline = false;
  const { answer, fetch } = pod(copy);
  // The privacy check says no more than "not proven" when a request fails.
  let lost = copy.watch();
  answer.error = new TypeError("Failed to fetch");
  await expect(fetch(FOLDER)).rejects.toBe(answer.error);
  expect(lost.failure(new WalletPrivacyError())).toBe("unreached");
  expect(kept()).toBe(true);
  // Nor did a request that ran into a time limit.
  lost = copy.watch();
  answer.error = new DOMException("Too slow", "TimeoutError");
  await expect(fetch(FOLDER, { signal: AbortSignal.abort() })).rejects.toBe(answer.error);
  expect(lost.silent()).toBe(true);
  expect(lost.failure(new WalletPrivacyError())).toBe("unreached");
  // With an answer to something else, that answer may have been that the folder is shared.
  lost = copy.watch();
  await expect(fetch(FOLDER)).rejects.toBe(answer.error);
  delete answer.error;
  await fetch(`${FOLDER}.acl`);
  expect(lost.silent()).toBe(false);
  expect(lost.failure(new WalletPrivacyError())).toBe("failing");
  expect(kept()).toBe(true);
  answer.error = new TypeError("Failed to fetch");
  // A session that ended, and a read Wallet gave up itself, are not a lost connection.
  lost = copy.watch();
  await expect(fetch(FOLDER, { signal: AbortSignal.abort() })).rejects.toBe(answer.error);
  answer.error = new Error("Sign in to continue");
  await expect(fetch(FOLDER)).rejects.toBe(answer.error);
  expect(lost.failure(answer.error)).toBe("answered");
  expect(kept()).toBe(true);
  // The privacy check hides why it couldn't ask. The cards wait for the next sign-in.
  expect(lost.failure(new WalletPrivacyError())).toBe("answered");
  expect(kept()).toBe(true);
  // Nor is a server that is failing, which says nothing about who can see the folder.
  lost = copy.watch();
  delete answer.error;
  answer.status = 503;
  await fetch(`${FOLDER}.acl`);
  expect(lost.failure(new WalletPrivacyError())).toBe("failing");
  expect(kept()).toBe(true);
  for (const refusal of [new WalletPrivacyError(), new WalletUnsupportedError()]) {
    copy.save(cards);
    expect(copy.watch().failure(refusal)).toBe("answered");
    expect(kept()).toBe(false);
  }
  device.offline = true;
  expect(copy.watch().failure(new Error("any"))).toBe("unreached");
});

/* ---------------------------------------------------------------- the state that uses it */

function wallet() {
  const { copy, device, storage } = fixture();
  const repository = {
    read: vi.fn(async () => gym),
    list: vi.fn(async (invalid?: (url: string) => void) => {
      invalid?.(`${FOLDER}broken.ttl`);
      return [gym];
    }),
    save: vi.fn(async (data) => ({ ...data, url: library.url, etag: '"2"' })),
    remove: vi.fn(async () => {}),
    upload: vi.fn(),
    storeCredential: vi.fn(),
    credential: vi.fn(),
    preview: vi.fn(),
  };
  device.offline = false;
  return {
    copy,
    device,
    storage,
    repository,
    state: createWalletState(repository, vi.fn(), { copy }),
  };
}
const savedNames = ({ copy, device }: Pick<ReturnType<typeof wallet>, "copy" | "device">) => {
  const before = device.offline;
  device.offline = true;
  const names = copy.standIn()?.items.map(({ name }) => name);
  device.offline = before;
  return names;
};

it("saves each load, card and delete, also a delete that finishes after Wallet closes", async () => {
  const opened = wallet();
  const { state, repository } = opened;
  await state.refresh();
  expect(savedNames(opened)).toEqual(["Gym"]);
  expect(state.getSnapshot()).toMatchObject({ stale: false, loadedAt: expect.any(Date) });
  await state.save(library);
  expect(savedNames(opened)).toEqual(["Gym", "Library"]);
  repository.save.mockRejectedValueOnce(new Error("no"));
  await expect(state.save({ ...library, name: "Lost" })).rejects.toThrow("no");
  expect(savedNames(opened)).toEqual(["Gym", "Library"]);
  state.remove(gym);
  expect(savedNames(opened)).toEqual(["Gym", "Library"]);
  state.dispose();
  await vi.waitFor(() => expect(savedNames(opened)).toEqual(["Library"]));
});

it("keeps cards on the screen when a refresh can't reach the pod, until one can", async () => {
  const { state, device, repository, copy } = wallet();
  await state.refresh();
  const { loadedAt } = state.getSnapshot();
  device.offline = true;
  repository.list.mockRejectedValueOnce(new Error("network"));
  await state.refresh();
  expect(state.getSnapshot()).toMatchObject({
    phase: "ready",
    items: [gym],
    stale: true,
    loadedAt,
  });
  device.offline = false;
  await state.refresh();
  expect(state.getSnapshot()).toMatchObject({ phase: "ready", items: [gym], stale: false });
  // An answer that they may no longer be read is another matter.
  repository.list.mockRejectedValueOnce(new WalletPrivacyError());
  await state.refresh();
  expect(state.getSnapshot()).toMatchObject({ phase: "error", items: [] });
  device.offline = true;
  expect(copy.standIn()).toBeUndefined();
});

it("shows the copy when the connection goes during the first load", async () => {
  const { state, device, repository, copy } = wallet();
  copy.save(cards);
  device.offline = true;
  repository.list.mockRejectedValue(new Error("network"));
  await state.refresh();
  expect(state.getSnapshot()).toMatchObject({
    ...{ phase: "ready", items: cards.items, stale: true },
    ...{ skippedRecords: 1, loadedAt: cards.savedAt },
  });
  const bare = wallet();
  bare.device.offline = true;
  bare.repository.list.mockRejectedValue(new Error("network"));
  await bare.state.refresh();
  expect(bare.state.getSnapshot()).toMatchObject({ phase: "error", items: [] });
});

it("opens the copy with no way to write", async () => {
  const reopen = vi.fn();
  const state = savedWalletState(cards, reopen);
  expect(state.getSnapshot()).toMatchObject({ phase: "ready", items: cards.items, stale: true });
  await expect(state.save({ ...gym, name: "Changed" }, gym)).rejects.toThrow(/needs a connection/);
  await expect(state.repository.preview("x")).rejects.toThrow(/needs a connection/);
  expect(state.getSnapshot().items).toHaveLength(2);
  await state.refresh();
  expect(reopen).toHaveBeenCalledOnce();
});
