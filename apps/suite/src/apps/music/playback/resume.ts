// AUTHORED-BY Codex GPT-6
/**
 * Keep a fast local copy and send changes in order. The last observed change ID travels
 * with an offline edit, so a later connection never has to guess which device was newer.
 */
import { StorageError } from "@jeswr/storage-client";
import { PrivateContainerError } from "@/lib/private-container";
import type { PodSession } from "@/lib/session/pod-session";
import { boundedQueue, onDevice, queueKey, queueMemory, type SavedQueue } from "./memory";
import {
  type PodQueue,
  podQueue,
  type QueueChange,
  QueueChanged,
  type QueueVersion,
  queueChange,
  queueUrl,
  UnknownQueue,
} from "./pod-queue";

export type ResumeStatus =
  | "empty"
  | "saving"
  | "saved"
  | "unavailable"
  | "denied"
  | "full"
  | "private"
  | "invalid"
  | "missing"
  | "changed";
export interface QueueNotice {
  status: ResumeStatus;
  /** A choice applies only to the change we showed, including a cleared queue. */
  other?: QueueChange | null;
}
type Install = (queue: SavedQueue | null, chosen: boolean) => "ready" | "busy" | "missing";
interface Pending {
  change: QueueChange;
  /** null means there was no queue. Undefined means it hasn't been read yet. */
  base: string | null | undefined;
  /** A previous save may have reached the pod while this device was offline. */
  sending?: string | undefined;
}
const PROGRESS_INTERVAL = 15_000;
const RETRY_INTERVAL = 60_000;
const TIMEOUT = 30_000;
export type QueueSync = ReturnType<typeof syncQueue>;

export function syncQueue(session: () => PodSession, pod: PodQueue = podQueue(session)) {
  const account = session();
  const { webId: owner } = account;
  const key = queueKey(account);
  const device = queueMemory(account);
  const lifetime = new AbortController();
  const listeners = new Set<() => void>();
  let notice: QueueNotice = { status: "empty" };
  const report = (status: ResumeStatus) => {
    const choice = status === "changed" || status === "missing";
    if (
      (notice.status === status && (!choice || notice.other?.id === observed?.change.id)) ||
      lifetime.signal.aborted
    )
      return;
    notice = choice ? { status, other: observed?.change ?? null } : { status };
    for (const listener of listeners) listener();
  };
  const local = onDevice((storage) => {
    const record = JSON.parse(storage.getItem(key) ?? "null");
    const change = queueChange(record, owner);
    const base = record.base === null || typeof record.base === "string" ? record.base : undefined;
    const sending = typeof record.sending === "string" ? record.sending : undefined;
    return { change, base, sending, pending: record.pending === true };
  });
  let current = local?.change;
  let pending: Pending | undefined = local?.pending ? local : undefined;
  let observed: QueueVersion | null | undefined;
  let install: Install | undefined;
  let lastTry = 0;
  let busy = false;
  let requested = false;
  let recheck = false;
  let conflict = false;
  let received = false;
  let unsubscribe: (() => void) | undefined;
  const live = () => {
    const next = session();
    return (
      !lifetime.signal.aborted &&
      next.active?.() !== false &&
      next.webId === owner &&
      next.storageUrl === account.storageUrl &&
      next.mode === account.mode
    );
  };
  const cache = () => {
    onDevice((storage) => {
      if (!current) storage.removeItem(key);
      else
        storage.setItem(
          key,
          JSON.stringify({
            ...current,
            ...(pending ? { pending: true, base: pending.base, sending: pending.sending } : {}),
          }),
        );
    });
  };
  const copy = (queue: SavedQueue | null): QueueChange => ({
    version: 1,
    owner,
    id: crypto.randomUUID(),
    queue,
  });
  const acknowledge = (change: QueueChange, latest: Pending) => {
    conflict = false;
    received = true;
    if (latest.change.id === change.id) pending = undefined;
    else {
      // Another edit arrived during the write. It follows this version.
      latest.base = change.id;
      latest.sending = undefined;
    }
    cache();
    report(pending ? "saving" : "saved");
  };
  const receive = (remote: QueueVersion | null, chosen = false) => {
    observed = remote;
    const change = remote?.change;
    if (!chosen && pending) {
      if (change && (pending.change.id === change.id || pending.sending === change.id)) {
        acknowledge(change, pending);
        return;
      }
      if ((pending.base ?? null) === (change?.id ?? null)) {
        conflict = false;
        return;
      }
      conflict = true;
      report("changed");
      return;
    }
    if (!change && !current && !chosen) {
      // Older versions kept their queues only on this device.
      conflict = false;
      received = true;
      report("empty");
      return;
    }
    if (chosen || !received || change?.id !== current?.id || notice.status === "missing") {
      const result = install?.(change?.queue ?? null, chosen);
      if (result !== "ready" && !(result === "busy" && change?.id === current?.id)) {
        conflict = true;
        report(result === "missing" ? "missing" : "changed");
        return;
      }
      current = change;
      pending = undefined;
      cache();
    }
    received = true;
    conflict = false;
    report(change ? "saved" : "empty");
  };

  const run = async () => {
    if (busy || !live()) return;
    busy = true;
    try {
      while (requested && live()) {
        requested = false;
        lastTry = Date.now();
        const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(TIMEOUT)]);
        if (recheck || observed === undefined) {
          recheck = false;
          const remote = await pod.read(signal);
          if (!live()) return;
          // A pause on another device can arrive before this older answer.
          // Show just the new position, and don't write against the old one.
          if (recheck) continue;
          receive(remote);
        }
        if (!pending || conflict) continue;
        const sending = pending.change;
        pending.sending = sending.id;
        cache();
        report("saving");
        const result = await pod.write(sending, observed?.etag ?? null, signal);
        if (!live()) return;
        observed = result;
        acknowledge(sending, pending);
      }
    } catch (failure) {
      if (!live()) return;
      // After an ambiguous write, compare IDs before ever trying it again.
      let error = failure;
      observed = undefined;
      if (error instanceof QueueChanged) {
        try {
          recheck = false;
          const remote = await pod.read(
            AbortSignal.any([lifetime.signal, AbortSignal.timeout(TIMEOUT)]),
          );
          if (!live() || recheck) return;
          receive(remote);
          if (!conflict && pending) report("unavailable");
          return;
        } catch (reason) {
          // The fresh version couldn't be checked. Keep the pending copy here.
          error = reason;
        }
      }
      if (error instanceof StorageError) {
        if (error.code === "forbidden" || error.code === "unauthenticated") return report("denied");
        if (error.code === "insufficient-storage") return report("full");
      }
      report(
        error instanceof PrivateContainerError
          ? "private"
          : error instanceof UnknownQueue
            ? "invalid"
            : "unavailable",
      );
    } finally {
      busy = false;
      if (requested) void run();
    }
  };
  const request = () => {
    requested = true;
    void run();
  };
  const refresh = () => {
    recheck = true;
    request();
  };
  const edit = (queue: SavedQueue | null, progressOnly = false) => {
    if (!live()) return;
    if (!current || JSON.stringify(current.queue) !== JSON.stringify(queue)) {
      const base = pending
        ? pending.base
        : observed === undefined || conflict
          ? current?.id
          : (observed?.change.id ?? null);
      current = copy(queue);
      pending = { change: current, base, sending: pending?.sending };
      cache();
    }
    if (!pending || conflict) return;
    const { status } = notice;
    const failed =
      status === "unavailable" ||
      status === "private" ||
      status === "invalid" ||
      status === "denied" ||
      status === "full";
    if (progressOnly && Date.now() - lastTry < (failed ? RETRY_INTERVAL : PROGRESS_INTERVAL))
      return;
    request();
  };
  const dispose = () => {
    lifetime.abort();
    unsubscribe?.();
    window.removeEventListener("online", refresh);
    window.removeEventListener("focus", refresh);
    listeners.clear();
  };
  return {
    connect(apply: Install) {
      if (install || !live()) return;
      install = apply;
      unsubscribe = account.subscribe((url) => {
        // Changes may arrive during a save, including one after our own.
        // The loop coalesces notifications into a single follow-up read.
        if (url === queueUrl(account.storageUrl)) refresh();
      });
      window.addEventListener("online", refresh);
      window.addEventListener("focus", refresh);
      refresh();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => notice,
    refresh,
    load: device.load,
    save: (queue: SavedQueue, progressOnly = false) => edit(boundedQueue(queue), progressOnly),
    clear: () => edit(null),
    /** A choice resolves only the conflict shown. A further change causes a new conflict. */
    takeSaved(choice: QueueNotice) {
      if (live() && conflict && observed !== undefined && choice === notice)
        receive(observed, true);
    },
    keepHere(choice: QueueNotice) {
      if (!live() || !conflict || observed === undefined || choice !== notice) return;
      conflict = false;
      current = copy(current ? current.queue : (device.load() ?? null));
      pending = { change: current, base: observed?.change.id ?? null };
      cache();
      request();
    },
    dispose,
    signOut() {
      dispose();
      device.clear();
    },
  };
}
