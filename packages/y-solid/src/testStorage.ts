// AUTHORED-BY Claude Fable 5.2
//
// Test-only helpers (NOT exported from the package): memory StorageClients for both
// protocols, fault injection, and a hand-driven NotificationsClient.
import type {
  ChangeEvent,
  NotificationsClient,
  Subscription,
  SubscriptionState,
} from "@jeswr/pod-notifications";
import type { StorageClient } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import type { ProviderTimers } from "./provider.js";

export const PROTOCOLS = ["solid", "lws"] as const;
export const ROOT = "https://memory.example/";

/** A memory storage with an empty document container; LWS chooses the container's URL. */
export async function makeStorage(
  protocol: "solid" | "lws",
  options: { pageSize?: number } = {},
): Promise<{ storage: StorageClient; container: string }> {
  const storage = createMemoryStorage({ protocol, root: ROOT, ...options });
  const { url } = await storage.create(ROOT, null, { kind: "container", name: "doc" });
  return { storage, container: url };
}

/** A view of `storage` with some methods replaced. */
export function override<T extends StorageClient>(storage: T, methods: Partial<StorageClient>): T {
  return Object.create(
    storage,
    Object.fromEntries(Object.entries(methods).map(([key, value]) => [key, { value }])),
  ) as T;
}

/** Every resource URL directly in `container`. */
export async function members(storage: StorageClient, container: string): Promise<string[]> {
  const urls: string[] = [];
  for await (const entry of storage.listAll(container)) urls.push(entry.url);
  return urls;
}

/** Store raw bytes as a member, the way a v1 client or a foreign writer would. */
export async function putRaw(
  storage: StorageClient,
  container: string,
  name: string,
  bytes: Uint8Array,
): Promise<string> {
  const { url } = await storage.create(container, bytes, {
    contentType: "application/octet-stream",
    name,
  });
  return url;
}

/** Timers that fire only when the test says so. */
export class ManualTimers implements ProviderTimers {
  private sequence = 0;
  readonly pending = new Map<number, { callback: () => void; delayMs: number }>();

  setTimeout(callback: () => void, delayMs: number): unknown {
    this.pending.set(++this.sequence, { callback, delayMs });
    return this.sequence;
  }

  clearTimeout(handle: unknown): void {
    this.pending.delete(handle as number);
  }

  /** Delays of the scheduled timers, oldest first. */
  get delays(): number[] {
    return [...this.pending.values()].map((timer) => timer.delayMs);
  }

  /** Fire every timer scheduled so far. */
  runAll(): void {
    for (const [handle, timer] of [...this.pending]) {
      this.pending.delete(handle);
      timer.callback();
    }
  }
}

/** A NotificationsClient whose single subscription the test drives by hand. */
export function fakeNotifications(options: { failSubscribe?: Error; gate?: Promise<void> } = {}) {
  const handlers = {
    change: new Set<(event: ChangeEvent) => void>(),
    resync: new Set<(since: Date) => void>(),
    state: new Set<(state: SubscriptionState) => void>(),
  };
  const calls = { subscribe: [] as (readonly string[])[], close: 0 };
  const subscription = {
    topics: [] as readonly string[],
    state: "live" as SubscriptionState,
    channel: "websocket" as const,
    on(event: keyof typeof handlers, handler: never) {
      handlers[event].add(handler);
      return () => handlers[event].delete(handler);
    },
    async close() {
      calls.close++;
    },
    async *[Symbol.asyncIterator]() {},
  } as unknown as Subscription;
  const client: NotificationsClient = {
    async subscribe(topics) {
      calls.subscribe.push(topics);
      await options.gate;
      if (options.failSubscribe) throw options.failSubscribe;
      return subscription;
    },
    plan: () => ({ channel: "websocket", reason: "test" }),
  };
  return {
    client,
    calls,
    listenerCount: () => handlers.change.size + handlers.resync.size + handlers.state.size,
    change(event: Partial<ChangeEvent> & { object: string }) {
      const full: ChangeEvent = {
        type: "Create",
        objectKind: "resource",
        published: new Date(0),
        id: `${event.object}#test`,
        via: "websocket",
        raw: null,
        ...event,
      };
      for (const handler of [...handlers.change]) handler(full);
    },
    resync() {
      for (const handler of [...handlers.resync]) handler(new Date(0));
    },
    state(state: SubscriptionState) {
      for (const handler of [...handlers.state]) handler(state);
    },
  };
}

/** Let queued microtasks and already-due macrotasks run. */
export async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
