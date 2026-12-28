// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useOutbox as useDurableOutbox } from "@jeswr/suite-sdk/offline";
import { toast } from "@jeswr/suite-ui";
import { ConflictDialog } from "@jeswr/suite-ui/sync";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useOptionalAccounts } from "../../../shell/session/accounts-context";
import { useConnectionState } from "../../../shell/sync/connection-state";
import { EditConflict } from "../../../shell/sync/edit-conflict";
import { useEditSession } from "../../../shell/sync/edit-context";
import { useOutboxSession } from "../../../shell/sync/outbox-session";
import {
  purgeStaleTasksCaches,
  type Saved,
  TASKS_REPLAY,
  TasksOffline,
  tasksReplay,
} from "./offline";
import { browserDatabases, SavedDocuments } from "./saved-documents";
import type { TasksCache } from "./tasks-cache";
import { heldForTrash } from "./trash";

export function useTasksOffline(session: PodSession) {
  const connection = useConnectionState();
  const accounts = useOptionalAccounts();
  const legacy = useOutboxSession();
  const edits = useEditSession();
  const selected = edits === undefined ? legacy : edits;
  const shell =
    selected?.account.webId === session.webId &&
    (!selected.account.storageUrl || selected.account.storageUrl === session.storageUrl)
      ? selected
      : null;
  const current = useRef({ connection, shell });
  current.current = { connection, shell };
  const [offline] = useState(() => {
    let storage: Storage | undefined;
    try {
      storage = globalThis.localStorage;
    } catch {
      /* Private browsing may block it. */
    }
    const databases = browserDatabases();
    const savedKey = `${session.webId}\u0000${session.storageUrl}`;
    return new TasksOffline({
      webId: session.webId,
      storageUrl: session.storageUrl,
      fetch: session.fetch,
      online: () => current.current.connection === "online",
      edits: true,
      outbox: () =>
        current.current.shell?.account.webId === session.webId
          ? current.current.shell.outbox
          : null,
      storage,
      archive: databases && new SavedDocuments<Saved>(savedKey, databases),
      onTrashSkipped: (title, status) => {
        if (session.active?.() !== false) toast.warning(heldForTrash(title, status));
      },
      onEnqueue: () => {
        const { connection, shell } = current.current;
        if (connection === "online" && shell?.account.webId === session.webId)
          // The durable outbox serializes this drain after any active replay.
          void shell.adapter.reconnected().catch(() => {});
      },
    });
  });
  // The shell does not announce sign-out to Tasks: drop the cache of any account that is gone,
  // including accounts removed while Tasks was not mounted.
  useEffect(() => {
    if (!accounts) return;
    purgeStaleTasksCaches([session.webId, ...accounts.accounts.map((account) => account.webId)]);
  }, [accounts, session.webId]);
  useEffect(
    () => () => {
      if (accounts?.active && !accounts.isActiveAccount(accounts.active.id)) offline.clear();
    },
    [accounts, offline],
  );
  useEffect(() => {
    const close = offline.open();
    window.addEventListener("pagehide", offline.flushReads);
    return () => {
      window.removeEventListener("pagehide", offline.flushReads);
      close();
    };
  }, [offline]);
  // Records whether Tasks changes are queued, so a purge drops replay state nothing needs.
  useEffect(() => {
    if (!shell || shell.account.webId !== session.webId) return;
    return offline.watchQueue(shell.outbox);
  }, [offline, shell, session.webId]);
  useEffect(() => {
    if (edits && shell === edits) return edits.followTasks(offline);
  }, [edits, shell, offline]);
  // The earlier WebID-only queue may still contain changes made before the per-pod queue.
  useEffect(() => {
    if (
      !legacy?.storage ||
      legacy.account.webId !== session.webId ||
      (legacy.account.storageUrl && legacy.account.storageUrl !== session.storageUrl)
    )
      return;
    const unregister = legacy.registerReplayDelegate(TASKS_REPLAY, ({ fetch }) =>
      tasksReplay({
        webId: session.webId,
        storageUrl: session.storageUrl,
        fetch,
        outbox: legacy.outbox,
        mounted: offline,
        edits: false,
      }),
    );
    if (connection === "online") void legacy.adapter.reconnected().catch(() => {});
    return unregister;
  }, [offline, legacy, session, connection]);
  return offline;
}

const Changes = createContext<ReadonlyMap<string, string>>(new Map());
export function useTaskSync(url: string) {
  return useContext(Changes).get(url);
}

/** Tasks conflicts open on reconnect; the same records remain available in the shell sync sheet. */
export function TasksConflicts({
  children,
  cache,
  offline,
  webId,
}: {
  children?: ReactNode;
  cache: TasksCache;
  offline?: TasksOffline;
  webId: string;
}) {
  const legacy = useOutboxSession();
  const edits = useEditSession();
  const current = edits === undefined ? legacy : edits;
  const shell = current?.account.webId === webId ? current : null;
  const { pending, conflicts } = useDurableOutbox(shell?.outbox ?? null);
  const [dismissed, setDismissed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<{ id: string; text: string }>();
  const changes = useMemo(() => {
    const rows = new Map<string, string>();
    for (const item of pending) {
      if (item.guard?.tag !== TASKS_REPLAY || rows.has(item.url)) continue;
      rows.set(
        item.url,
        item.status === "conflict"
          ? "Review changes"
          : item.status === "failed"
            ? "Couldn't sync"
            : "Waiting to sync",
      );
    }
    return rows;
  }, [pending]);
  const previous = useRef(pending);
  useEffect(() => {
    const urls = previous.current
      .filter(
        (item) => item.guard?.tag === TASKS_REPLAY && !pending.some((next) => next.id === item.id),
      )
      .map((item) => item.url);
    previous.current = pending;
    for (const url of new Set(urls)) void cache.invalidate(url);
  }, [cache, pending]);
  const conflict = conflicts.find((conflict) =>
    pending.some((item) => item.id === conflict.itemId && item.guard?.tag === TASKS_REPLAY),
  );
  const item = pending.find((item) => item.id === conflict?.itemId);
  const conflictId = conflict?.id;
  useEffect(() => {
    if (edits || !offline || !conflictId) return;
    let active = true;
    void offline
      .conflictSummary(conflictId)
      .then((text) => {
        if (active) setSummary({ id: conflictId, text });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [edits, offline, conflictId]);
  return (
    <Changes.Provider value={changes}>
      {children}
      {edits && conflictId && dismissed !== conflictId && (
        <EditConflict id={conflictId} close={() => setDismissed(conflictId)} />
      )}
      <ConflictDialog
        open={!edits && !!conflict && dismissed !== conflict.id && !busy}
        onOpenChange={(open) => {
          if (!open) setDismissed(conflict?.id);
        }}
        conflict={
          conflict
            ? {
                id: conflict.id,
                name: item?.label ?? "Task",
                where: "Tasks",
                summary:
                  summary?.id === conflict.id
                    ? summary.text
                    : "Title, due date or completion changed elsewhere",
                changedAt: new Date(item?.createdAt ?? 0),
              }
            : null
        }
        onChoose={(choice) => {
          if (!shell || !conflict || busy) return;
          setBusy(true);
          void shell.adapter
            .resolve(conflict.id, choice)
            .catch(() =>
              toast.error("Couldn't sync this change. It is still saved on this device."),
            )
            .finally(() => setBusy(false));
        }}
      />
    </Changes.Provider>
  );
}
