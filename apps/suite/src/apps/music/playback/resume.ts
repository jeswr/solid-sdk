// AUTHORED-BY Codex GPT-6
/**
 * Keep a fast local copy and send changes in order. The last observed change ID travels
 * with an offline edit, so a later connection never has to guess which device was newer.
 */
import { StorageError } from "@jeswr/storage-client";
import { PrivateContainerError } from "@/lib/private-container";
import { boundedRead } from "@/lib/session/bounded-read";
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
  baseEtag?: string | undefined;
  /** A previous save may have reached the pod while this device was offline. */
  sending?: QueueChange | undefined;
}
/** The pod and the device both return the supported fields in a fixed order. */
function sameChange(a?: QueueChange | null, b?: QueueChange | null) {
  return a?.id === b?.id && JSON.stringify(a?.queue) === JSON.stringify(b?.queue);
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
      (notice.status === status && (!choice || sameChange(notice.other, observed?.change))) ||
      lifetime.signal.aborted
    )
      return;
    notice = choice ? { status, other: observed?.change ?? null } : { status };
    for (const listener of listeners) listener();
  };
  const readLocal = (storage: Storage) => {
    try {
      const record = JSON.parse(storage.getItem(key) ?? "null");
      const change = queueChange(record, owner);
      const base =
        record.base === null || typeof record.base === "string" ? record.base : undefined;
      const baseEtag = typeof record.baseEtag === "string" ? record.baseEtag : undefined;
      const sending =
        record.sending === change.id
          ? change
          : record.sent
            ? queueChange(record.sent, owner)
            : undefined;
      return { change, base, baseEtag, sending, pending: record.pending === true };
    } catch {
      return undefined;
    }
  };
  const local = onDevice(readLocal);
  let cached = local?.change;
  let current = local?.change;
  // This belongs to the queue we installed. A failed refresh can leave us
  // without an observed version, and an open choice can show a different one.
  let confirmedEtag = local?.baseEtag;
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
      // A late read or acknowledgement in this tab cannot replace another
      // tab's only copy of a newer unsent edit (including a clear).
      const other = readLocal(storage);
      if (other?.pending && !sameChange(other.change, cached) && !sameChange(other.change, current))
        return;
      if (!current) storage.removeItem(key);
      else
        storage.setItem(
          key,
          JSON.stringify({
            ...current,
            ...(pending
              ? {
                  pending: true,
                  base: pending.base,
                  baseEtag: pending.baseEtag,
                  sending: pending.sending?.id,
                  // Keep proof of an earlier, ambiguous send across a reload.
                  sent: pending.sending !== current ? pending.sending : undefined,
                }
              : { baseEtag: confirmedEtag }),
          }),
        );
      cached = current;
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
    confirmedEtag = observed?.etag;
    if (latest.change.id === change.id) pending = undefined;
    else {
      // Another edit arrived during the write. It follows this version.
      latest.base = change.id;
      latest.baseEtag = observed?.etag;
      latest.sending = undefined;
    }
    cache();
    report(pending ? "saving" : "saved");
  };
  const receive = (remote: QueueVersion | null, chosen = false) => {
    observed = remote;
    const change = remote?.change;
    if (!chosen && pending) {
      if (change && (sameChange(pending.change, change) || sameChange(pending.sending, change))) {
        acknowledge(change, pending);
        return;
      }
      if (
        (pending.base ?? null) === (change?.id ?? null) &&
        (pending.baseEtag === remote?.etag ||
          // Older device copies stored no version. Compare the entire base if
          // it is still here, otherwise keep the two versions for a decision.
          (!pending.baseEtag && !local?.pending && sameChange(local?.change, change)))
      ) {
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
    if (chosen || !received || !sameChange(change, current) || notice.status === "missing") {
      const result = install?.(change?.queue ?? null, chosen);
      if (result !== "ready" && !(result === "busy" && sameChange(change, current))) {
        conflict = true;
        report(result === "missing" ? "missing" : "changed");
        return;
      }
      current = change;
      pending = undefined;
      confirmedEtag = remote?.etag;
      cache();
    } else if (confirmedEtag !== remote?.etag) {
      confirmedEtag = remote?.etag;
      cache();
    }
    received = true;
    conflict = false;
    report(change ? "saved" : "empty");
  };

  // Some transports ignore cancellation. Release the queue even then. After a
  // timeout the next attempt reads the pod before deciding whether to write.
  const read = (signal: AbortSignal) => boundedRead(() => pod.read(signal), TIMEOUT, signal);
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
          const remote = await read(signal);
          if (!live()) return;
          // A pause on another device can arrive before this older answer.
          // Show just the new position, and don't write against the old one.
          if (recheck) continue;
          receive(remote);
        }
        if (!pending || conflict) continue;
        const sending = pending.change;
        pending.sending = sending;
        cache();
        report("saving");
        const result = await boundedRead(
          () => pod.write(sending, observed?.etag ?? null, signal),
          TIMEOUT,
          signal,
        );
        if (!live()) return;
        observed = result;
        acknowledge(sending, pending);
      }
    } catch (failure) {
      if (!live()) return;
      // After an ambiguous write, compare changes before ever trying it again.
      let error = failure;
      observed = undefined;
      if (error instanceof QueueChanged) {
        try {
          recheck = false;
          const remote = await read(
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
  let trailing: ReturnType<typeof setTimeout> | undefined;
  const request = () => {
    clearTimeout(trailing);
    trailing = undefined;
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
      pending = {
        change: current,
        base,
        baseEtag: pending ? pending.baseEtag : confirmedEtag,
        sending: pending?.sending,
      };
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
    const since = Date.now() - lastTry;
    if (progressOnly && since < (failed ? RETRY_INTERVAL : PROGRESS_INTERVAL)) {
      // A final tick can be the last event we receive. Keep the interval,
      // but don't describe that unsent position as already saved.
      if (!failed && !trailing) {
        trailing = setTimeout(() => {
          trailing = undefined;
          if (pending && !conflict && live()) request();
        }, PROGRESS_INTERVAL - Math.max(0, since));
        report("saving");
      }
      return;
    }
    request();
  };
  const dispose = () => {
    clearTimeout(trailing);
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
      pending = { change: current, base: observed?.change.id ?? null, baseEtag: observed?.etag };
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
