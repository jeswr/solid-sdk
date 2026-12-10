// AUTHORED-BY Codex GPT-6.1-Sol
import { expect, it, vi } from "vitest";
import type { SuiteNotification } from "../src/shell/lib/notifications-model";
import {
  createDemoNotificationSource,
  demoNotifications,
} from "../src/shell/notifications/demo-source";
import {
  addLocalNotification,
  createLocalNotificationStore,
  localNotificationSource,
  removeLocalNotifications,
} from "../src/shell/notifications/local-store";

it("falls back to isolated memory with dates, dedupe, subscriptions, read writes and cancellation", async () => {
  const store = createLocalNotificationStore("one", undefined);
  const other = createLocalNotificationStore("two", undefined);
  const item = demoNotifications()[0]!;
  const changed = vi.fn();
  const stop = store.subscribe!(changed);
  await Promise.all([store.add(item), store.add({ ...item, title: "Updated" })]);
  const signal = new AbortController().signal;
  expect(await store.list(signal)).toEqual([{ ...item, title: "Updated" }]);
  await store.markRead!([item.id, "absent"]);
  const items = await store.list(signal);
  expect(items[0]?.read).toBe(true);
  expect(items[0]?.createdAt).toBeInstanceOf(Date);
  items[0]!.title = "Mutated copy";
  expect((await store.list(signal))[0]?.title).toBe("Updated");
  expect(await other.list(signal)).toEqual([]);
  expect(changed).toHaveBeenCalledTimes(3);
  stop();
  await store.add(item);
  expect(changed).toHaveBeenCalledTimes(3);
  const abort = new AbortController();
  abort.abort();
  await expect(store.list(abort.signal)).rejects.toThrow();
});
it("keeps a read event read when its producer announces it again", async () => {
  const store = createLocalNotificationStore("again", undefined);
  const item = demoNotifications()[0]!;
  await store.add({ ...item, read: false });
  await store.markRead!([item.id]);
  await store.add({ ...item, read: false });
  const [saved] = await store.list(new AbortController().signal);
  expect(saved?.read).toBe(true);
});
it("recovers from an IndexedDB open error and shares the app-local entry point", async () => {
  const factory = {
    open() {
      throw new Error("Storage blocked");
    },
  } as unknown as IDBFactory;
  const store = createLocalNotificationStore("blocked", factory);
  const item = demoNotifications()[0]!;
  await store.add(item);
  expect(await store.list(new AbortController().signal)).toEqual([item]);
  const source = localNotificationSource("entry-point");
  expect(localNotificationSource("entry-point")).toBe(source);
  await addLocalNotification("entry-point", item);
  expect(await source.list(new AbortController().signal)).toEqual([item]);
});
it("demo has six fictional events, four unread, and confirms decisions in memory", async () => {
  const demo = createDemoNotificationSource();
  const signal = new AbortController().signal;
  const items = await demo.list(signal);
  expect(items).toHaveLength(6);
  expect(items.filter((item) => !item.read)).toHaveLength(4);
  const item = items.find((item) => item.request)!;
  await demo.decide(item.request!, { approve: true, role: "editor", duration: "day" });
  expect((await demo.list(signal)).find((n) => n.id === item.id)?.outcome).toBe(
    "Approved for Editor",
  );
  await demo.decide(item.request!, { approve: false });
  expect((await demo.list(signal)).find((n) => n.id === item.id)?.outcome).toBe("Denied");
});

it("persists events and read status in the account's IndexedDB events store", async () => {
  const { createRequire } = await import("node:module");
  const { IDBFactory } = createRequire(
    new URL("../../../packages/solid-offline/package.json", import.meta.url),
  )("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
  const factory = new IDBFactory();
  const open = vi.spyOn(factory, "open");
  const store = createLocalNotificationStore("durable", factory);
  const item = demoNotifications()[0]!;
  await store.add(item);
  await store.markRead!([item.id]);
  const reopened = createLocalNotificationStore("durable", factory);
  expect(await reopened.list(new AbortController().signal)).toEqual([{ ...item, read: true }]);
  expect(open).toHaveBeenCalledWith("suite-notifications-durable", 1);
  const anotherAccount = createLocalNotificationStore("unrelated", factory);
  expect(await anotherAccount.list(new AbortController().signal)).toEqual([]);
});

it("closes its connection on versionchange so saved copies can be cleared", async () => {
  const { createRequire } = await import("node:module");
  const { IDBFactory } = createRequire(
    new URL("../../../packages/solid-offline/package.json", import.meta.url),
  )("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
  const factory = new IDBFactory();
  const store = createLocalNotificationStore("clearable", factory);
  const item = demoNotifications()[0]!;
  await store.add(item);
  const blocked = vi.fn();
  await new Promise<void>((resolve, reject) => {
    const request = factory.deleteDatabase("suite-notifications-clearable");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = blocked;
  });
  expect(blocked).not.toHaveBeenCalled();
  // The store reopens lazily on the next write.
  await expect(store.markRead!([item.id])).resolves.toBeUndefined();
});

it("F3: markUnread reports IndexedDB failures, rolls memory back and succeeds on retry", async () => {
  const { createRequire } = await import("node:module");
  const fake = createRequire(
    new URL("../../../packages/solid-offline/package.json", import.meta.url),
  )("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBDatabase: typeof IDBDatabase };
  const factory = new fake.IDBFactory();
  const store = createLocalNotificationStore("strict", factory);
  const item = { ...demoNotifications()[0]!, read: true };
  await store.add(item);
  const original = fake.IDBDatabase.prototype.transaction;
  const transaction = vi
    .spyOn(fake.IDBDatabase.prototype, "transaction")
    .mockImplementation(function (this: IDBDatabase, ...args: Parameters<typeof original>) {
      if (args[1] === "readwrite") throw new Error("quota");
      return original.apply(this, args);
    });
  await expect(store.markUnread!([item.id])).rejects.toThrow("quota");
  transaction.mockRestore();
  const signal = new AbortController().signal;
  expect((await store.list(signal))[0]?.read).toBe(true);
  await expect(store.markUnread!([item.id])).resolves.toBeUndefined();
  expect((await store.list(signal))[0]?.read).toBe(false);
  // Non-strict writes keep their forgiving behaviour.
  const reopened = createLocalNotificationStore("strict", factory);
  expect((await reopened.list(signal))[0]?.read).toBe(false);
});
it("F3: markUnread rejects when IndexedDB cannot open, while markRead stays memory-only", async () => {
  const factory = {
    open() {
      throw new Error("Storage blocked");
    },
  } as unknown as IDBFactory;
  const store = createLocalNotificationStore("blocked-strict", factory);
  const item = { ...demoNotifications()[0]!, read: false };
  await store.add(item);
  await store.markRead!([item.id]);
  await expect(store.markUnread!([item.id])).rejects.toThrow("unavailable");
  expect((await store.list(new AbortController().signal))[0]?.read).toBe(true);
});

it("removes the selected events from memory and IndexedDB, and never rejects (review F7)", async () => {
  const { createRequire } = await import("node:module");
  const fake = createRequire(
    new URL("../../../packages/solid-offline/package.json", import.meta.url),
  )("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBDatabase: typeof IDBDatabase };
  const factory = new fake.IDBFactory();
  const store = createLocalNotificationStore("removal", factory);
  const [first, second] = demoNotifications() as [SuiteNotification, SuiteNotification];
  await store.add(first);
  await store.add(second);
  const listener = vi.fn();
  store.subscribe?.(listener);
  // Nothing selected: nothing written, nobody told.
  await store.remove(() => false);
  expect(listener).not.toHaveBeenCalled();
  await store.remove((item) => item.id === first.id);
  expect(listener).toHaveBeenCalledOnce();
  const signal = new AbortController().signal;
  expect((await store.list(signal)).map(({ id }) => id)).toEqual([second.id]);
  const reopened = createLocalNotificationStore("removal", factory);
  expect((await reopened.list(signal)).map(({ id }) => id)).toEqual([second.id]);
  // A failed delete still removes the event from memory and resolves.
  const original = fake.IDBDatabase.prototype.transaction;
  const transaction = vi
    .spyOn(fake.IDBDatabase.prototype, "transaction")
    .mockImplementation(function (this: IDBDatabase, ...args: Parameters<typeof original>) {
      if (args[1] === "readwrite") throw new Error("quota");
      return original.apply(this, args);
    });
  await expect(reopened.remove(() => true)).resolves.toBeUndefined();
  transaction.mockRestore();
  expect(await reopened.list(signal)).toEqual([]);
  // A throwing selector is contained too.
  await expect(
    store.remove(() => {
      throw new Error("bad selector");
    }),
  ).resolves.toBeUndefined();
});

it("removes events in memory when IndexedDB is unavailable", async () => {
  const store = createLocalNotificationStore("removal-memory", undefined);
  const item = demoNotifications()[0] as SuiteNotification;
  await store.add(item);
  await removeLocalNotifications("removal-shared", () => true);
  await store.remove((event) => event.id === item.id);
  expect(await store.list(new AbortController().signal)).toEqual([]);
});

async function fakeIndexedDb() {
  const { createRequire } = await import("node:module");
  return createRequire(new URL("../../../packages/solid-offline/package.json", import.meta.url))(
    "fake-indexeddb",
  ) as { IDBFactory: new () => IDBFactory };
}

it("never creates the database of an account that never had one when removing (review L2)", async () => {
  const factory = new (await fakeIndexedDb()).IDBFactory();
  const open = vi.spyOn(factory, "open");
  const listener = vi.fn();
  const store = createLocalNotificationStore("never-had-one", factory);
  store.subscribe?.(listener);
  await store.remove(() => true);
  expect(open).not.toHaveBeenCalled();
  expect((await factory.databases()).map(({ name }) => name)).toEqual([]);
  expect(listener).not.toHaveBeenCalled();
  // Events kept in memory only (storage failed earlier) are still removed, without a database.
  const blocked = createLocalNotificationStore("memory-only", factory);
  open.mockImplementationOnce(() => {
    throw new Error("Storage blocked");
  });
  const item = demoNotifications()[0] as SuiteNotification;
  await blocked.add(item);
  blocked.subscribe?.(listener);
  await blocked.remove((event) => event.id === item.id);
  expect(listener).toHaveBeenCalledOnce();
  expect((await factory.databases()).map(({ name }) => name)).toEqual([]);
  expect(await blocked.list(new AbortController().signal)).toEqual([]);
});

it("retries storage an earlier failure marked unavailable, so removed rows leave the disk (review L2)", async () => {
  const factory = new (await fakeIndexedDb()).IDBFactory();
  const item = demoNotifications()[0] as SuiteNotification;
  await createLocalNotificationStore("retry", factory).add(item);
  const open = vi.spyOn(factory, "open").mockImplementationOnce(() => {
    throw new Error("Storage busy");
  });
  const store = createLocalNotificationStore("retry", factory);
  const signal = new AbortController().signal;
  // The failed open leaves this store memory-only: it does not see the saved event.
  expect(await store.list(signal)).toEqual([]);
  await store.remove((event) => event.id === item.id);
  expect(open).toHaveBeenCalledTimes(2);
  expect(await createLocalNotificationStore("retry", factory).list(signal)).toEqual([]);
});

it("opens the database to remove when the browser cannot list databases (review L2)", async () => {
  const factory = new (await fakeIndexedDb()).IDBFactory();
  const item = demoNotifications()[0] as SuiteNotification;
  const signal = new AbortController().signal;
  for (const databases of [
    () => Promise.reject(new Error("unsupported")),
    undefined as unknown as IDBFactory["databases"],
  ]) {
    await createLocalNotificationStore("unlisted", factory).add(item);
    const listing = vi.spyOn(factory, "databases").mockImplementation(databases);
    await createLocalNotificationStore("unlisted", factory).remove(() => true);
    listing.mockRestore();
    expect(await createLocalNotificationStore("unlisted", factory).list(signal)).toEqual([]);
  }
});

it("closes the connection an earlier failure left open before reopening to remove (review L8)", async () => {
  const { createRequire } = await import("node:module");
  const fake = createRequire(
    new URL("../../../packages/solid-offline/package.json", import.meta.url),
  )("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBDatabase: typeof IDBDatabase };
  const factory = new fake.IDBFactory();
  const store = createLocalNotificationStore("stale", factory);
  const [first, second] = demoNotifications() as [SuiteNotification, SuiteNotification];
  await store.add(first);
  // A failed write marks storage unavailable while its connection stays open.
  const original = fake.IDBDatabase.prototype.transaction;
  const transaction = vi
    .spyOn(fake.IDBDatabase.prototype, "transaction")
    .mockImplementation(function (this: IDBDatabase, ...args: Parameters<typeof original>) {
      if (args[1] === "readwrite") throw new Error("quota");
      return original.apply(this, args);
    });
  await store.add(second);
  transaction.mockRestore();
  const close = vi.spyOn(fake.IDBDatabase.prototype, "close");
  const open = vi.spyOn(factory, "open");
  await store.remove(() => true);
  expect(close).toHaveBeenCalledOnce();
  expect(close.mock.invocationCallOrder[0]).toBeLessThan(
    open.mock.invocationCallOrder[0] as number,
  );
  close.mockRestore();
  // Nothing else holds the database open: deleting it is not blocked.
  const blocked = vi.fn();
  await store.list(new AbortController().signal);
  await new Promise<void>((resolve, reject) => {
    const request = factory.deleteDatabase("suite-notifications-stale");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = blocked;
  });
  expect(blocked).not.toHaveBeenCalled();
});
