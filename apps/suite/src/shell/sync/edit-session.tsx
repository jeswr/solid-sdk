// AUTHORED-BY Codex GPT-6
"use client";
import { createPodClient, type StorageClient, StorageError } from "@jeswr/storage-client";
import { createOutbox, type ReplayDelegate } from "@jeswr/suite-sdk/offline";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { TasksOffline } from "@/apps/tasks/state/offline";
import { boundedRead } from "@/lib/session/bounded-read";
import { editNamespace, strongVersion } from "@/lib/session/edit-scope";
import { createRealOutbox, outboxTransport } from "../lib/real-outbox";
import { useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { EditContext, type EditSession, type EditVersions, stalledEdit } from "./edit-context";
import { keepOpening } from "./opening";
import { useOutboxSession } from "./outbox-session";

interface OpenEdits extends EditSession {
  connect(storage: StorageClient | null): void;
  close(): void;
}

/** The queue accepts edits before the sign-in check finishes. Only delivery needs authority. */
export function openEdits(
  account: SuiteAccount,
  send: typeof globalThis.fetch,
  authorized: () => boolean,
): OpenEdits {
  const controller = new AbortController();
  const { signal } = controller;
  const { webId, storageUrl } = account;
  const canSend = () => authorized() && globalThis.navigator?.onLine !== false;
  const fetch = outboxTransport(send, canSend, signal);
  const outbox = createOutbox({
    webId,
    namespace: editNamespace(storageUrl),
    automaticRetry: true,
  });
  let client: StorageClient | null = null;
  let mounted: TasksOffline | undefined;
  const approved = new Map<string, { etag: string | null; overwrite: boolean }>();
  // These checks run before the outbox's own delivery deadline. Bound the
  // whole read, including the body, even if the transport ignores abort.
  const readForChoice = async <T,>(read: (request: AbortSignal) => Promise<T>) => {
    const limit = new AbortController();
    const request = AbortSignal.any([signal, limit.signal]);
    try {
      return await boundedRead(() => read(request), 30_000, signal, globalThis);
    } finally {
      limit.abort();
    }
  };
  // Some pods identify the RDF representation on GET but give HEAD no
  // usable version. During a choice the SDK checks HEAD again. Supply the
  // fresh GET version only for that conflict, still checked against the
  // version shown and used as a condition on any replacement.
  const forDecisions = (storage: StorageClient) => {
    const head: StorageClient["head"] = async (url, options) => {
      const result = await storage.head(url, options);
      if (
        strongVersion(result.etag) ||
        !outbox
          .conflicts()
          .some((row) => row.url === url && strongVersion(approved.get(row.id)?.etag))
      )
        return result;
      signal.throwIfAborted();
      if (!canSend()) throw new Error("Reconnect to compare versions.");
      const read = await storage.read(url, {
        accept: "text/turtle, application/ld+json;q=0.9",
        revalidate: true,
        signal: options?.signal ?? signal,
      });
      void read.body?.cancel().catch(() => {});
      if (read.url !== url || read.status !== 200 || !strongVersion(read.etag))
        throw new Error("Couldn't check the current version.");
      return { ...result, etag: read.etag };
    };
    // Keep the client's other methods on their original receiver.
    return new Proxy(storage, {
      get(target, key) {
        if (key === "head") return head;
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  // An unreadable document can also mean that a privacy check failed. Only a
  // fresh, authenticated status check can say there is no item at the old URL.
  const checkVersion = async (url: string, request: AbortSignal) => {
    request.throwIfAborted();
    if (!client || !canSend()) throw new Error("Reconnect to compare versions.");
    try {
      const { etag } = await client.head(url, { revalidate: true, signal: request });
      return { missing: false, etag };
    } catch (error) {
      if (error instanceof StorageError && (error.code === "not-found" || error.status === 410))
        return { missing: true };
      throw error;
    }
  };
  const adapter = createRealOutbox({
    outbox,
    storage: () => (canSend() ? client : null),
    signal,
  });
  // Even a row that lost its guard cannot fall through to a plain JSON PUT.
  const journal = new URL("journal/", storageUrl).href;
  const register = (tag: string, forJournal: boolean, replay: ReplayDelegate) => {
    outbox.registerGuardPolicy(tag, ({ url }) => url.startsWith(journal) === forJournal);
    outbox.registerDelegate(tag, async (delivery, ctx) => {
      signal.throwIfAborted();
      if (!canSend()) throw new TypeError("Waiting to reconnect");
      if (delivery.purpose === "resolve-mine") {
        // The SDK rechecks the resource before replacing it. Only allow the version
        // shown in this person's dialog, even if the pod changed again before HEAD.
        const conflict = outbox.conflicts().find(({ url }) => url === delivery.url);
        const approval = conflict && approved.get(conflict.id);
        if (
          !approval?.overwrite ||
          !strongVersion(delivery.ifMatch) ||
          approval.etag !== delivery.ifMatch
        )
          throw new Error("This changed again. Review both versions.");
      }
      const result = await replay(delivery, ctx);
      signal.throwIfAborted();
      return result;
    });
  };
  register("tasks.intent.v1", false, async (delivery, ctx) => {
    const { tasksReplay } = await import("@/apps/tasks/state/offline");
    return tasksReplay({
      webId,
      storageUrl,
      fetch,
      outbox,
      mounted,
      demo: account.kind === "demo",
    })(delivery, ctx);
  });
  register("journal.entry.v1", true, async (delivery, ctx) => {
    const { journalReplay } = await import("@/apps/journal/offline/replay");
    return journalReplay(account, fetch, account.kind === "demo", outbox)(delivery, ctx);
  });
  // Real accounts share the shell's discovered storage. Open the on-device demo lazily.
  let opening = false;
  const openDemo = () => {
    if (opening || signal.aborted || !canSend() || !outbox.pending().length) return;
    opening = true;
    keepOpening(
      (signal) => createPodClient({ storage: storageUrl, fetch, signal }),
      ({ storage }) => {
        client = forDecisions(storage);
        void adapter.reconnected().catch(() => {});
      },
      signal,
    );
  };
  const stop = account.kind === "demo" ? outbox.on("change", openDemo) : undefined;
  if (stop) window.addEventListener("online", openDemo, { signal });
  return {
    account,
    outbox,
    signal,
    adapter,
    async review(id) {
      signal.throwIfAborted();
      const conflict = outbox.conflicts().find((entry) => entry.id === id);
      const item = outbox.pending().find((row) => row.id === (conflict?.itemId ?? id));
      // A failed delivery can be inspected locally even if the pod will no
      // longer let us read it. Only a real conflict compares both versions.
      if (!item || !authorized() || (conflict ? !client || !canSend() : !stalledEdit(item)))
        throw new Error("Reconnect to compare versions.");
      const { url } = item;
      const tag = item.guard?.tag;
      const body = await outbox.localBody(item.id);
      const read = async (
        storage: StorageClient | null,
        request: AbortSignal,
      ): Promise<EditVersions> => {
        request.throwIfAborted();
        if (tag === "journal.entry.v1") {
          const { reviewJournal } = await import("@/apps/journal/offline/replay");
          return reviewJournal(
            account,
            url,
            body,
            storage,
            fetch,
            account.kind === "demo",
            request,
          );
        }
        if (tag === "tasks.intent.v1") {
          const { reviewTask } = await import("@/apps/tasks/state/offline");
          return reviewTask(
            storageUrl,
            url,
            body,
            storage ? outboxTransport(fetch, canSend, request) : undefined,
          );
        }
        throw new Error("Unknown edit");
      };
      const local = () => read(null, signal);
      const review = conflict
        ? await readForChoice(async (request) => {
            const versions = await read(client, request);
            if (
              versions.theirs === undefined &&
              (await checkVersion(url, request).catch(() => null))?.missing
            )
              return { ...versions, missing: true };
            return versions;
          }).catch(local)
        : await local();
      signal.throwIfAborted();
      if (!authorized()) throw new Error("Sign in again to review this change.");
      return review;
    },
    async choose(id, choice, reviewed) {
      if (approved.has(id)) throw new Error("A choice is already being saved.");
      const conflict = outbox.conflicts().find((entry) => entry.id === id);
      const allowed =
        choice === "both"
          ? reviewed.canCopy
          : strongVersion(reviewed.etag) || (choice === "theirs" && reviewed.missing);
      if (!conflict || !allowed || (reviewed.move && choice !== "theirs"))
        throw new Error("Review the latest version first.");
      approved.set(id, {
        etag: choice === "both" ? null : (reviewed.etag ?? null),
        overwrite: choice === "mine",
      });
      try {
        if (choice === "theirs") {
          // The SDK drops the device copy without a write. Don't throw it away
          // if the version the person chose to keep has disappeared or changed.
          const current = await readForChoice((request) => checkVersion(conflict.url, request));
          if (reviewed.missing ? !current.missing : current.etag !== reviewed.etag)
            throw new Error("This changed again. Review both versions.");
        }
        await adapter.resolve(id, choice);
      } finally {
        approved.delete(id);
      }
    },
    followTasks(store) {
      mounted = store;
      return () => {
        if (mounted === store) mounted = undefined;
      };
    },
    connect(storage) {
      if (account.kind === "demo") openDemo();
      else client = storage && forDecisions(storage);
      if (client) void adapter.reconnected().catch(() => {});
    },
    close() {
      controller.abort();
      stop?.();
      adapter.dispose();
      outbox.close();
    },
  };
}

export function EditSessionProvider({ children }: { children: ReactNode }) {
  const accounts = useAccounts();
  const primary = useOutboxSession();
  const latest = useRef(accounts);
  latest.current = accounts;
  const { active, status, sessionVersion, unverified } = accounts;
  const [edits, setEdits] = useState<OpenEdits | null>(null);
  useEffect(() => {
    if (!active || status !== "ready") return;
    try {
      const queue = openEdits(
        active,
        (input, init) => latest.current.fetch(input, init),
        () =>
          latest.current.active === active &&
          !latest.current.unverified &&
          latest.current.isActiveAccount(active.id, sessionVersion) &&
          latest.current.isSignedInAccount?.(active.id) !== false,
      );
      setEdits(queue);
      return () => queue.close();
    } catch {
      // Blocked IndexedDB: callers can still save online. An offline save must keep its draft.
      setEdits(null);
    }
  }, [active, sessionVersion, status]);
  const current =
    status === "ready" && edits?.account === active && !edits.signal.aborted ? edits : null;
  const storage = primary?.storage ?? null;
  useEffect(() => {
    if (!unverified) current?.connect(storage);
  }, [current, storage, unverified]);
  return <EditContext.Provider value={current}>{children}</EditContext.Provider>;
}
