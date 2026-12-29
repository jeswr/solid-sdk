// AUTHORED-BY Claude Opus 5.5
//
// Test-only helpers (not exported, excluded from the build): a memory storage-client with a
// prepared document container, and a hookable wrapper for injecting races and failures.

import type { StorageClient } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { Y_PROTOCOL_V1 } from "./live.js";

export const ROOT = "https://pod.example/";

export interface TestStorage {
  storage: StorageClient;
  container: string;
}

/** A memory storage (Solid or LWS) with an empty document container. */
export async function makeStorage(protocol: "solid" | "lws" = "solid"): Promise<TestStorage> {
  const storage = createMemoryStorage({ protocol, root: ROOT });
  const created = await storage.create(ROOT, null, { kind: "container", name: "doc" });
  return { storage, container: created.url };
}

type Method = keyof StorageClient;
export type Hook = (method: Method, args: unknown[]) => Promise<void> | void;

/** Wrap a storage so `hook` runs before each call (it may throw or await to stage a race). */
export function hooked(storage: StorageClient, hook: Hook): StorageClient {
  const wrapped: Record<string, unknown> = { ...storage };
  for (const method of ["list", "head", "read", "create", "delete", "write"] as const) {
    const original = storage[method] as (...args: unknown[]) => Promise<unknown>;
    wrapped[method] = async (...args: unknown[]) => {
      await hook(method, args);
      return original(...args);
    };
  }
  const listAll = storage.listAll;
  wrapped.listAll = (...args: Parameters<StorageClient["listAll"]>) => {
    const inner = listAll(...args);
    return {
      async *[Symbol.asyncIterator]() {
        await hook("listAll", args);
        yield* inner;
      },
    };
  };
  return wrapped as unknown as StorageClient;
}

/** The same storage, advertising a y-protocol-v1 relay. */
export function withRealtime(
  storage: StorageClient,
  endpoint: string | null = `${ROOT}.sync/tickets`,
  protocols: string[] = [Y_PROTOCOL_V1],
): StorageClient {
  return {
    ...storage,
    features: {
      ...storage.features,
      realtimeCollab: {
        state: "available",
        evidence: "test",
        detail: endpoint === null ? { protocols } : { endpoint, protocols },
      },
    },
  };
}

/** Raw member bodies of a container (for assertions). */
export async function members(storage: StorageClient, container: string): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of storage.listAll(container)) out.push(entry.url);
  return out.sort();
}
