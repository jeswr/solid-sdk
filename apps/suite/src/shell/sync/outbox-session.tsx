// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";

import { createPodClient, type StorageClient } from "@jeswr/storage-client";
import {
  createOutbox,
  type GuardPolicy,
  type Outbox,
  type QueueingStorageClient,
  type ReplayDelegate,
  withOutbox,
} from "@jeswr/suite-sdk/offline";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { createRealOutbox, outboxTransport } from "../lib/real-outbox";
import { useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { keepOpening } from "./opening";

interface OutboxSession {
  account: SuiteAccount;
  outbox: Outbox;
  adapter: ReturnType<typeof createRealOutbox>;
  storage: QueueingStorageClient | null;
  signal: AbortSignal;
  /** Register trusted scope requirements for this session, including while storage opens. */
  registerGuardPolicy(tag: string, matches: GuardPolicy): () => void;
  /**
   * Register after storage opens, in a useEffect keyed on this session. Replacement
   * unregisters automatically; callers must register again for the next session.
   */
  registerReplayDelegate(
    tag: string,
    factory: (session: {
      fetch: typeof globalThis.fetch;
      storageUrl: string;
      webId: string;
      storage: StorageClient;
      signal: AbortSignal;
    }) => ReplayDelegate,
  ): () => void;
}
const Context = createContext<OutboxSession | null>(null);

/** Own the queue's listeners and client for exactly the active shell session. Never purge. */
export function OutboxSessionProvider({ children }: { children: ReactNode }) {
  const accounts = useAccounts();
  const latest = useRef(accounts);
  latest.current = accounts;
  const account = accounts.active;
  const version = accounts.sessionVersion;
  const ready = accounts.status === "ready" && !accounts.unverified;
  const [session, setSession] = useState<OutboxSession | null>(null);
  useEffect(() => {
    if (!ready || !account || account.kind === "demo") return;
    const controller = new AbortController();
    const active = () =>
      latest.current.active === account &&
      latest.current.isActiveAccount(account.id, version) &&
      latest.current.isSignedInAccount?.(account.id) !== false;
    const check = () => {
      controller.signal.throwIfAborted();
      if (!active()) throw new Error("The outbox account is no longer active");
    };
    const fetch = outboxTransport(
      (input, init) => latest.current.fetch(input, init),
      active,
      controller.signal,
    );
    const outbox = createOutbox({ webId: account.webId, automaticRetry: true });
    let storage: StorageClient | null = null;
    const real = createRealOutbox({
      outbox,
      storage: () => (active() ? storage : null),
      signal: controller.signal,
    });
    let reopen = () => Promise.resolve();
    // What a person asks for opens the storage first, if it is still shut.
    const adapter: typeof real = {
      ...real,
      retry: async (id) => {
        await reopen();
        await real.retry(id);
      },
      retryAll: async () => {
        await reopen();
        await real.retryAll();
      },
      resolve: async (id, choice) => {
        await reopen();
        await real.resolve(id, choice);
      },
    };
    const opened: OutboxSession = {
      account,
      outbox,
      adapter,
      storage: null,
      signal: controller.signal,
      registerGuardPolicy(tag, matches) {
        check();
        return outbox.registerGuardPolicy(tag, (operation) => {
          check();
          return matches(operation);
        });
      },
      registerReplayDelegate(tag, factory) {
        check();
        if (!storage) throw new Error("Your storage is still opening. Please try again.");
        const delegate = factory({
          fetch,
          storageUrl: account.storageUrl,
          webId: account.webId,
          storage,
          signal: controller.signal,
        });
        return outbox.registerDelegate(tag, async (delivery, ctx) => {
          check();
          const result = await delegate(delivery, ctx);
          check();
          return result;
        });
      },
    };
    setSession(opened);
    // The hydrated queue is kept and shown while this keeps trying.
    reopen = keepOpening(
      (signal) => createPodClient({ storage: account.storageUrl, fetch, signal }),
      (client) => {
        if (!active()) return;
        storage = client.storage;
        setSession({ ...opened, storage: withOutbox(storage, outbox) });
      },
      controller.signal,
    );
    return () => {
      controller.abort();
      adapter.dispose();
      outbox.close();
    };
  }, [account, ready, version]);
  const current = ready && session?.account === account && !session.signal.aborted ? session : null;
  return <Context.Provider value={current}>{children}</Context.Provider>;
}

export function useOutboxSession() {
  return useContext(Context);
}
