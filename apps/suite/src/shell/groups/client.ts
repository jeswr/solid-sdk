// AUTHORED-BY Codex GPT-6.1-Sol

import { createPodClient } from "@jeswr/storage-client";
import { GroupDirectory } from "@jeswr/suite-groups";
import type { PodSession } from "@/lib/session/types";

export interface GroupsSession {
  fetch: typeof globalThis.fetch;
  webId: string;
  storageUrl: string;
  /**
   * The session mode. Only "demo" selects the demo pod's owner-only check; absent or any other
   * mode takes the real effective-policy check, which is the safe default.
   */
  mode?: PodSession["mode"];
}
const clients = new WeakMap<typeof fetch, Map<string, Promise<GroupDirectory>>>();
/** Account-owned transports fence retained clients when the shell switches account. */
export function groupDirectory(session: GroupsSession): Promise<GroupDirectory> {
  let cache = clients.get(session.fetch);
  if (!cache) {
    cache = new Map();
    clients.set(session.fetch, cache);
  }
  const key = JSON.stringify([session.webId, session.storageUrl]);
  let pending = cache.get(key);
  if (!pending) {
    pending = createPodClient({ fetch: session.fetch, storage: session.storageUrl }).then(
      ({ storage }) => new GroupDirectory({ ...session, storage }),
    );
    cache.set(key, pending);
    void pending.catch(() => cache?.delete(key));
  }
  return pending;
}
