// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createRequire } from "node:module";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WalletCopy } from "@/apps/wallet/state/offline-cache";
import { walletCacheKey, walletFilesDatabase } from "@/apps/wallet/state/offline-cache-key";
import { createWalletState } from "@/apps/wallet/state/wallet-state";
import { clearCopiedKeys, clearOfflineCopies, purgeDeviceKeys } from "@/lib/session/device-storage";

const { IDBFactory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
const owner = {
  webId: "https://alice.example/#me",
  storageUrl: "https://pod.example/",
  kind: "solid",
  id: "A",
} as const;
const folder = `${owner.storageUrl}wallet/`;
const first = `${folder}files/front`;
const second = `${folder}files/second`;
const date = new Date("2026-12-23");
function card(file: string, name = "Insurance"): WalletRecord {
  return {
    name,
    url: `${folder + name}.ttl`,
    etag: '"1"',
    kind: "insurance",
    created: date,
    modified: date,
    file,
  };
}
const bundle = (...items: WalletRecord[]) => ({ items, skippedRecords: 0, savedAt: date });
const picture = (text = "card", type = "image/jpeg") => new Blob([text], { type });
const pdf = picture("%PDF-1.4", "application/pdf");
const items = new Map<string, string>();
const storage = {
  get length() {
    return items.size;
  },
  key: (i: number) => [...items.keys()][i] ?? null,
  getItem: (key: string) => items.get(key) ?? null,
  setItem: (key: string, value: string) => void items.set(key, value),
  removeItem: (key: string) => void items.delete(key),
};
const make = (
  enabled: boolean | null = true,
  session: { webId: string; storageUrl: string } = owner,
) => new WalletCopy(session, storage, { enabled, offline: () => false });
const key = walletCacheKey(owner.webId, owner.storageUrl);
const databases = async () => (await indexedDB.databases()).map(({ name }) => name);

beforeEach(() => {
  items.clear();
  vi.stubGlobal("indexedDB", new IDBFactory());
});
afterEach(() => vi.unstubAllGlobals());

it("keeps an uploaded attachment only after the pod saves its card, and can read it on a fresh open", async () => {
  const copy = make();
  const repository = {
    list: vi.fn(async () => [card(second, "Other")]),
    read: vi.fn(),
    remove: vi.fn(),
    storeCredential: vi.fn(),
    credential: vi.fn(),
    preview: vi.fn(async () => pdf),
    upload: vi.fn(async () => first),
    save: vi.fn(async () => card(first)),
  };
  const state = createWalletState(repository, vi.fn(), { copy });
  await state.refresh();
  await vi.waitFor(async () =>
    expect((await make().files.read(second))?.type).toBe("application/pdf"),
  );
  const blob = new File(["pixels"], "private.jpg", { type: "image/jpeg" });
  repository.save.mockRejectedValueOnce(new Error("Couldn't save"));
  await expect(state.save(card(first), undefined, blob)).rejects.toThrow();
  expect(await copy.files.read(first)).toBeUndefined();
  await state.save(card(first), undefined, blob);
  const saved = await make().files.read(first);
  expect(await saved?.text()).toBe("pixels");
  expect(saved).not.toHaveProperty("name");
  expect(storage.getItem(key)).not.toContain("pixels");
  await state.refresh();
  expect(await copy.files.read(first)).toBeUndefined();
  expect(repository.preview).toHaveBeenCalledTimes(1);
  const sync = vi.spyOn(copy.files, "sync");
  repository.list.mockResolvedValueOnce([card(`${first}-new`)]);
  await state.refresh();
  state.dispose();
  await sync.mock.results[0]?.value;
  expect(repository.preview).toHaveBeenCalledTimes(1);
});

it("downloads only the missing attachment and reuses the rest of the saved list", async () => {
  const copy = make();
  copy.save(bundle(card(first), card(second, "Other")));
  expect(await copy.files.save(first, picture())).toBe(true);
  const missing = vi.fn(async () => pdf);
  await copy.files.sync(missing);
  expect(missing).toHaveBeenCalledExactlyOnceWith(second);
  await copy.files.sync(missing);
  expect(missing).toHaveBeenCalledOnce();
  expect(await (await copy.files.read(second))?.text()).toBe("%PDF-1.4");
});

it("keeps the next ticket offline even when the first attachment is gone on every refresh", async () => {
  const copy = make();
  copy.save(bundle(card(first), card(second, "Ticket")));
  const fetch = copy.wrap(async (url) =>
    url === first ? new Response(null, { status: 404 }) : new Response(pdf),
  );
  const download = vi.fn(async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Missing attachment");
    return response.blob();
  });
  await copy.files.sync(download);
  await copy.files.sync(download);
  expect(download.mock.calls).toEqual([[first], [second], [first]]);
  expect(await make().files.read(first)).toBeUndefined();
  expect(await (await make().files.read(second))?.text()).toBe("%PDF-1.4");
});

it("prunes a replaced file only when no saved card still uses it", async () => {
  const copy = make();
  copy.save(bundle(card(first), card(first, "Other")));
  await copy.files.save(first, picture());
  copy.change(card(first).url, card(second));
  expect(await copy.files.read(first)).toBeDefined();
  copy.change(card(first, "Other").url);
  expect(await copy.files.read(first)).toBeUndefined();
  await copy.files.sync();
  copy.save(bundle(card(first)));
  expect(await copy.files.read(first)).toBeUndefined();
});

it("does not keep an unlinked file, a credential, a subfolder, off-pod content or an unsafe preview", async () => {
  const copy = make();
  const no = [
    `${folder}credentials/vc`,
    `${folder}files/deep/pic`,
    "https://other.example/files/image",
  ];
  const preview = vi.fn(async () => picture("bad", "text/html"));
  copy.save(bundle(...no.map((file, index) => card(file, String(index))), card(first)), preview);
  await vi.waitFor(() => expect(preview).toHaveBeenCalledWith(first));
  expect(preview).toHaveBeenCalledOnce();
  for (const file of [second, ...no]) {
    expect(await copy.files.save(file, pdf)).toBe(false);
    expect(await copy.files.read(file)).toBeUndefined();
  }
  for (const invalid of [
    picture("x", "image/svg+xml"),
    picture(""),
    new Blob([new Uint8Array(10485761)], { type: "image/png" }),
  ]) {
    expect(await copy.files.save(first, invalid)).toBe(false);
  }
  expect(await copy.files.read(first)).toBeUndefined();
});

it("never shares a file with another WebID, and stops a late preview when settings turn off", async () => {
  const copy = make(null);
  const waiting = Promise.withResolvers<Blob>();
  const preview = vi.fn(() => waiting.promise);
  copy.save(bundle(card(first)), preview);
  expect(await databases()).toEqual([]);
  copy.setEnabled(true);
  await vi.waitFor(() => expect(preview).toHaveBeenCalledOnce());
  const other = make(true, { ...owner, webId: `${owner.webId}too` });
  other.save(bundle(card(first)));
  await other.files.save(first, pdf);
  expect(await copy.files.read(first)).toBeUndefined();
  copy.setEnabled(false);
  waiting.resolve(picture());
  expect(await copy.files.save(first, picture())).toBe(false);
  await vi.waitFor(async () => expect(await databases()).toHaveLength(1));
  expect(await (await other.files.read(first))?.text()).toBe("%PDF-1.4");
});

it.each([
  "off",
  "signout",
  "clear",
])("removes an absent Wallet's files on %s, even without database enumeration", async (what) => {
  const copy = make();
  copy.save(bundle(card(first)));
  await copy.files.save(first, picture());
  const name = walletFilesDatabase(key);
  expect(await databases()).toContain(name);
  if (what === "off") clearOfflineCopies(owner, storage);
  if (what === "signout") purgeDeviceKeys(owner, [], [storage]);
  if (what === "clear") clearCopiedKeys([owner.webId], storage);
  expect(await copy.files.save(first, picture("late"))).toBe(false);
  await vi.waitFor(async () => expect(await databases()).not.toContain(name));
  expect(await copy.files.read(first)).toBeUndefined();
});

it.each([
  401, 403, 404, 410,
])("forgets just the refused file on %s and clears all on folder refusal", async (status) => {
  const copy = make();
  copy.save(bundle(card(first), card(second, "Other")));
  await copy.files.save(first, picture());
  await copy.files.save(second, pdf);
  const request = copy.wrap(async () => new Response(null, { status }));
  await request(first);
  expect(await copy.files.read(first)).toBeUndefined();
  expect(await copy.files.read(second)).toBeDefined();
  await request(folder);
  expect(await copy.files.read(second)).toBeUndefined();
  await vi.waitFor(async () => expect(await databases()).toEqual([]));
});

it("leaves the card readable if the file is unreachable or device storage fails", async () => {
  const copy = make();
  copy.save(bundle(card(first)));
  await copy.files.sync(async () => {
    throw new TypeError("lost");
  });
  expect(await copy.files.read(first)).toBeUndefined();
  vi.stubGlobal("indexedDB", {
    open() {
      throw new Error("Not allowed");
    },
    deleteDatabase() {
      throw new Error("Not allowed");
    },
  });
  expect(await copy.files.save(first, pdf)).toBe(false);
  expect(await copy.files.read(first)).toBeUndefined();
  const confirmed = vi.fn();
  expect(await copy.files.preview(first, async () => pdf, confirmed)).toBe(pdf);
  expect(confirmed).toHaveBeenCalledExactlyOnceWith(false);
  expect(copy.standIn(true)?.items[0]?.file).toBe(first);
  copy.clear();
});

it("stores a checked preview and refuses late previews once a file or its folder is denied", async () => {
  const copy = make();
  copy.save(bundle(card(first)));
  const read = vi.fn(async () => picture("actual", "image/webp"));
  const opened = await copy.files.preview(first, read);
  expect(opened.type).toBe("image/webp");
  await vi.waitFor(async () => expect(await (await copy.files.read(first))?.text()).toBe("actual"));
  const held = Promise.withResolvers<Blob>();
  const late = copy.files.preview(first, () => held.promise);
  const forbidden = copy.wrap(async () => new Response(null, { status: 403 }));
  await forbidden(first);
  held.resolve(picture());
  await late;
  expect(await copy.files.read(first)).toBeUndefined();
  await forbidden(`${folder}files/.private/other`);
  expect(copy.standIn(true)).toBeDefined();
  await forbidden(`${folder}files/`, { method: "HEAD" });
  expect(copy.standIn(true)).toBeUndefined();
});

it("cannot restore a photo from a preview started before another tab was refused access", async () => {
  const viewing = make();
  const other = make();
  viewing.save(bundle(card(first)));
  expect(await viewing.files.save(first, picture())).toBe(true);
  expect(await other.files.read(first)).toBeDefined();
  const held = Promise.withResolvers<Blob>();
  const read = vi.fn(() => held.promise);
  const confirmation = Promise.withResolvers<boolean>();
  const preview = viewing.files.preview(first, read, confirmation.resolve);
  await vi.waitFor(() => expect(read).toHaveBeenCalledWith(first));
  await other.wrap(async () => new Response(null, { status: 403 }))(first);
  expect(await other.files.read(first)).toBeUndefined();
  held.resolve(picture("old preview"));
  await preview;
  const saved = await confirmation.promise;
  expect(await make().files.read(first)).toBeUndefined();
  expect(saved).toBe(false);
  expect(other.standIn(true)?.items).toEqual([card(first)]);
});

it("keeps a different photo being opened while a refusal and a list refresh arrive", async () => {
  const copy = make();
  copy.save(bundle(card(first), card(second, "Ticket")));
  const confirmation = Promise.withResolvers<boolean>();
  await copy.files.preview(
    second,
    async () => {
      await copy.files.forget(first);
      await make().files.sync();
      return pdf;
    },
    confirmation.resolve,
  );
  expect(await confirmation.promise).toBe(true);
  expect(await (await make().files.read(second))?.text()).toBe("%PDF-1.4");
});

it("rejects an old download after a refusal and a new read of the same URL, and keeps going", async () => {
  const syncing = make();
  const other = make();
  syncing.save(bundle(card(first), card(second, "Ticket")));
  const download = vi.fn(async (url: string) => {
    if (url === second) return pdf;
    await other.wrap(async () => new Response(null, { status: 403 }))(first);
    const saved = Promise.withResolvers<boolean>();
    await other.files.preview(first, async () => picture("fresh"), saved.resolve);
    await saved.promise;
    return picture("old");
  });
  await syncing.files.sync(download);
  expect(download.mock.calls).toEqual([[first], [second]]);
  expect(await (await other.files.read(first))?.text()).toBe("fresh");
  expect(await (await other.files.read(second))?.text()).toBe("%PDF-1.4");
});

it("checks the list again after opening IndexedDB and stops the next background read on folder refusal", async () => {
  const copy = make();
  copy.save(bundle(card(first), card(second, "Other")));
  const saving = copy.files.save(first, pdf);
  storage.removeItem(key);
  expect(await saving).toBe(false);
  copy.save(bundle(card(first), card(second, "Other")));
  const refuse = copy.wrap(async () => new Response(null, { status: 403 }));
  const download = vi.fn(async () => {
    await refuse(`${folder}files/`);
    throw new TypeError("refused");
  });
  await copy.files.sync(download);
  expect(download).toHaveBeenCalledExactlyOnceWith(first);
  expect(copy.standIn(true)).toBeUndefined();
});

it("makes room for an opened card, also when a file was already saved at its address", async () => {
  const copy = make();
  const files = Array.from({ length: 101 }, (_, i) => first + i);
  const add = (url: string, i: number) => card(url, String(i));
  copy.save(bundle(...files.map(add)));
  const preview = vi.fn(async (file: string) => picture(file));
  await copy.files.sync(preview);
  expect(preview).toHaveBeenCalledTimes(100);
  expect(await copy.files.read(`${first}100`)).toBeUndefined();
  expect(await copy.files.save(`${first}100`, pdf)).toBe(true);
  expect(await copy.files.read(`${first}0`)).toBeUndefined();
  expect(await copy.files.save(`${first}100`, picture("again"))).toBe(true);
  expect(await (await copy.files.read(`${first}100`))?.text()).toBe("again");
});

it("doesn't claim a write if the browser aborts a transaction or can't open the database", async () => {
  const copy = make();
  copy.save(bundle(card(first)));
  await copy.files.sync();
  const { IDBObjectStore } = createRequire(
    new URL("../../../packages/solid-offline/package.json", import.meta.url),
  )("fake-indexeddb") as { IDBObjectStore: typeof globalThis.IDBObjectStore };
  const write = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (
    this: IDBObjectStore,
  ) {
    this.transaction.abort();
    return {} as IDBRequest<IDBValidKey>;
  });
  expect(await copy.files.save(first, picture())).toBe(false);
  write.mockRestore();
  const bad = {
    open() {
      const req = {} as IDBOpenDBRequest;
      queueMicrotask(() => req.onerror?.(new Event("error")));
      return req;
    },
  };
  vi.stubGlobal("indexedDB", bad);
  expect(await copy.files.read(first)).toBeUndefined();
});

it("still saves later photos when the first preview is empty or too big for the remaining space", async () => {
  const copy = make();
  const third = `${first}-last`;
  copy.save(bundle(card(first), card(second, "Back"), card(third, "Third")));
  const large = picture();
  Object.defineProperty(large, "size", { value: 65 * 1024 * 1024 });
  const preview = vi.fn(async (url: string) =>
    url === first ? picture("") : url === second ? large : pdf,
  );
  await copy.files.sync(preview);
  expect(preview).toHaveBeenCalledTimes(3);
  expect(await (await copy.files.read(third))?.text()).toBe("%PDF-1.4");
  expect(await copy.files.read(first)).toBeUndefined();
  expect(await copy.files.read(second)).toBeUndefined();
});

it("stops downloading if the card list is cleared while the first preview is loading", async () => {
  const copy = make();
  copy.save(bundle(card(first), card(second, "Second")));
  const preview = vi.fn(async () => {
    storage.removeItem(key);
    return picture();
  });
  await copy.files.sync(preview);
  expect(preview).toHaveBeenCalledExactlyOnceWith(first);
  expect(await copy.files.read(first)).toBeUndefined();
});

it("stops late previews and refusals from a closed wallet reaching a new sign-in", async () => {
  const old = make();
  const cards = bundle(card(first));
  old.save(cards);
  const delayed = Promise.withResolvers<Blob>();
  const read = vi.fn(() => delayed.promise);
  const preview = old.files.preview(first, read);
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  const waiting = Promise.withResolvers<Response>();
  const refusal = old.wrap(() => waiting.promise)(folder);
  old.close();
  purgeDeviceKeys(owner, [], [storage]);
  const next = make();
  next.save(cards);
  await next.files.save(first, picture("new account session"));
  delayed.resolve(picture("late"));
  waiting.resolve(new Response(null, { status: 403 }));
  await Promise.all([preview, refusal]);
  old.clear();
  expect(await old.files.read(first)).toBeUndefined();
  expect(next.standIn(true)?.items[0]?.name).toBe("Insurance");
  expect(await (await next.files.read(first))?.text()).toBe("new account session");
});

it("never starts a pod read after Wallet closed while opening the file database", async () => {
  const copy = make();
  copy.save(bundle(card(first)));
  const read = vi.fn(async () => picture());
  const preview = copy.files.preview(first, read);
  copy.close();
  await expect(preview).rejects.toMatchObject({ name: "AbortError" });
  expect(read).not.toHaveBeenCalled();
});

it("can view a file online but cannot keep it if the card list disappeared during open", async () => {
  const copy = make();
  copy.save(bundle(card(first)));
  const confirmed = vi.fn();
  const preview = copy.files.preview(first, async () => pdf, confirmed);
  storage.removeItem(key);
  expect(await preview).toBe(pdf);
  expect(confirmed).toHaveBeenCalledExactlyOnceWith(false);
  copy.save(bundle(card(first)));
  expect(await copy.files.read(first)).toBeUndefined();
});

it("does not strand an accepted card behind blocked browser storage", async () => {
  const copy = make();
  const saved = card(first);
  const repo = {
    list: vi.fn(async () => []),
    read: vi.fn(),
    remove: vi.fn(),
    storeCredential: vi.fn(),
    credential: vi.fn(),
    preview: vi.fn(),
    upload: vi.fn(async () => first),
    save: vi.fn(async () => saved),
  };
  const rejected = vi.fn();
  const state = createWalletState(repo, rejected, { copy });
  await state.refresh();
  const complete = vi.fn();
  vi.useFakeTimers();
  try {
    vi.stubGlobal("indexedDB", { open: () => ({}) });
    const work = state.save(saved, undefined, picture()).then(complete);
    await vi.advanceTimersByTimeAsync(5000);
    expect(complete).toHaveBeenCalledWith(saved);
    await work;
    expect(state.getSnapshot()).toMatchObject({ busy: [], items: [saved], fileUnsaved: first });
    state.fileCopied(second);
    expect(state.getSnapshot().fileUnsaved).toBe(first);
    state.fileCopied(first);
    expect(state.getSnapshot().fileUnsaved).toBeUndefined();
    expect(copy.standIn(true)?.items).toEqual([saved]);
    expect(rejected).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    state.dispose();
  }
});

it("clears the offline copy if a refused attachment cannot be removed on its own", async () => {
  const copy = make();
  copy.save(bundle(card(first), card(second, "Other")));
  expect(await copy.files.save(first, picture())).toBe(true);
  const { IDBObjectStore } = createRequire(
    new URL("../../../packages/solid-offline/package.json", import.meta.url),
  )("fake-indexeddb") as { IDBObjectStore: typeof globalThis.IDBObjectStore };
  const deletion = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementationOnce(() => {
    throw new Error("Deletion failed");
  });
  try {
    await copy.wrap(async () => new Response(null, { status: 403 }))(first);
    expect(await make().files.read(first)).toBeUndefined();
    expect(copy.standIn(true)).toBeUndefined();
    await vi.waitFor(async () => expect(await databases()).toEqual([]));
  } finally {
    deletion.mockRestore();
  }
});

it("never tries to keep an upload when saved copies are turned off", async () => {
  const copy = make(false);
  expect(await copy.keepUpload(first, picture())).toBeUndefined();
  expect(await databases()).toEqual([]);
});

it("only confirms an opened file after the local write completes", async () => {
  const copy = make();
  copy.save(bundle(card(first)));
  const confirmed = vi.fn();
  const save = Promise.withResolvers<boolean>();
  const writing = vi.spyOn(copy.files, "save").mockReturnValueOnce(save.promise);
  await copy.files.preview(first, async () => pdf, confirmed);
  expect(confirmed).not.toHaveBeenCalled();
  save.resolve(false);
  await vi.waitFor(() => expect(confirmed).toHaveBeenCalledExactlyOnceWith(false));
  writing.mockRestore();
  const retried = vi.fn();
  await copy.files.preview(first, async () => pdf, retried);
  await vi.waitFor(() => expect(retried).toHaveBeenCalledExactlyOnceWith(true));
  expect(await (await copy.files.read(first))?.text()).toBe("%PDF-1.4");
});

it("does not confirm an opened file after the Wallet has closed during its write", async () => {
  const copy = make();
  copy.save(bundle(card(first)));
  const saving = Promise.withResolvers<boolean>();
  const confirmed = vi.fn();
  const save = vi.spyOn(copy.files, "save").mockReturnValueOnce(saving.promise);
  await copy.files.preview(first, async () => pdf, confirmed);
  expect(save).toHaveBeenCalledOnce();
  copy.close();
  saving.resolve(true);
  await saving.promise;
  expect(confirmed).not.toHaveBeenCalled();
});
