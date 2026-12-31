// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { appFolderFetch } from "@/lib/app-folder";
import { formatDateTime } from "@/lib/dates";
import { createConcurrentMapper } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import { sessionToast } from "@/lib/session/session-toast";
import { useDateRefresh } from "@/lib/use-date-format";
import {
  accountPreferenceKey,
  legacyMailAccountKey,
  MAIL_ACCOUNT_KEY,
  readAccountPreference,
} from "@/shell/lib/account-storage";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import type { Unsaved } from "@/shell/lib/unsaved";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useOptionalUndo } from "@/shell/undo/provider";
import { useLeftUnsaved } from "@/shell/unsaved/use-left-unsaved";
import {
  type Conversation,
  type FiledMessage,
  folderIriFromKey,
  folderKey,
  MailClient,
  mailErrorMessage,
  type Placement,
  placesOf,
  type ThreadPage,
  type ThreadRow,
  type ThreadView,
} from "../lib/client";
import {
  inboxMember,
  MailError,
  type MessageChange,
  type Place,
  returnTime,
  snoozed,
} from "../lib/model";
import { OFFLINE_CHARACTERS, OFFLINE_DAYS, OfflineMail } from "./offline-mail";
import {
  type Change,
  changeOf,
  missingFrom,
  type Patch,
  type PatchFields,
  patchedCount,
  patchRows,
  undone,
} from "./patches";

/** The conversations that could not be changed, and why. */
type Failed = Map<string, unknown>;
interface MailContextValue {
  client: MailClient;
  session: PodSession;
  account: string;
  accountReady: boolean;
  watchReturn: (at: number | undefined) => void;
  setAccount: (account: string) => void;
  /** The chosen account once the pod's accounts are known; `account` is a guess until then. */
  settledAccount: () => Promise<string>;
  version: number;
  /** What is shown comes from the copy on this device. */
  offlineCopy: boolean;
  invalidate: () => void;
  patches: Patch[];
  /** The conversations as last shown, for what a change does to the counts. */
  rows: ReadonlyMap<string, ThreadRow>;
  show: (rows: readonly ThreadRow[]) => void;
  /**
   * Shows changes at once and saves them after those made before. What fails is put back, with
   * one message. The lists are read again once everything waiting is saved.
   */
  run: (changes: readonly Change[], work: () => Promise<Failed>, act?: Act) => Promise<Failed>;
}
type Act = NonNullable<Unsaved["act"]>;
const Context = createContext<MailContextValue | null>(null);
/**
 * The chosen mail account is remembered per signed-in account, never across them. Without an
 * accounts provider (standalone previews, the native session) it is scoped to the WebID.
 */
export const mailAccountKey = (webId: string, accountId?: string) =>
  accountId ? accountPreferenceKey(MAIL_ACCOUNT_KEY, accountId) : legacyMailAccountKey(webId);
function failure(failed: Failed, changes: readonly Change[]): string {
  const reasons = new Map<string, string[]>();
  for (const { thread, subject } of changes) {
    if (!failed.has(thread)) continue;
    const reason = mailErrorMessage(failed.get(thread));
    const names = reasons.get(reason) ?? [];
    if (subject) names.push(subject);
    reasons.set(reason, names);
  }
  const details = [...reasons].map(([reason, names]) => [reason, ...names].join(" · ")).join(" ");
  const of = changes.length;
  if (of === 1) return details;
  return `${failed.size === of ? "The" : `${failed.size} of the`} ${of} conversations couldn't be changed. ${details}`;
}
/** How long Mail has been quiet before its copy for offline use is renewed. */
const COPY_MS = 1500;
/** The browser's storage for that copy. The demo's pod is on this device already. */
function copyStorage(mode: PodSession["mode"]): Storage | undefined {
  if (mode === "demo") return undefined;
  try {
    return globalThis.localStorage;
  } catch {
    return undefined; /* Private browsing may block it. */
  }
}
/** The pod account whose Mail last mounted in this tab: toasts are global and outlive a remount. */
let toastAccount: string | undefined;
export function MailProvider({ session, children }: { session: PodSession; children: ReactNode }) {
  const connection = useConnectionState();
  const latestConnection = useRef(connection);
  latestConnection.current = connection;
  const [offlineCopy, setOfflineCopy] = useState(false);
  const copy = useMemo(() => {
    const storage = copyStorage(session.mode);
    return (
      storage &&
      new OfflineMail(
        storage,
        session,
        () => latestConnection.current !== "online" || globalThis.navigator?.onLine === false,
        () => setOfflineCopy(true),
      )
    );
  }, [session]);
  // Settings > Offline governs the copy; unknown (null) while the settings load.
  const preferences = useOptionalPreferences();
  const keepOffline = !preferences || (preferences.ready ? preferences.preferences.offline : null);
  useEffect(() => {
    if (keepOffline !== null) copy?.setEnabled(keepOffline);
  }, [copy, keepOffline]);
  const client = useMemo(() => {
    const client = new MailClient(
      appFolderFetch(session, "mail"),
      session.storageUrl,
      session.webId,
      session.mode,
    );
    client.store.keep();
    if (copy) client.store.standIn(copy);
    return client;
  }, [session, copy]);
  const leftUnsaved = useLeftUnsaved(session);
  const [version, setVersion] = useState(0);
  const versionRef = useRef(0);
  const nextId = useRef(0);
  const accountChoice = useRef(0);
  const settled = useRef<string | undefined>(undefined);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  const mounted = useRef(true);
  const rows = useRef(new Map<string, ThreadRow>()).current;
  const [patches, setPatches] = useState<Patch[]>([]);
  const invalidate = useCallback(() => {
    versionRef.current++;
    setVersion(versionRef.current);
  }, []);
  // Sidebar, list and reader can be mounted together. One timer wakes them all,
  // including on a pageshow from the back-forward cache and after sleep.
  const [due, watchReturn] = useState<number>();
  const [returned, announceReturn] = useState<number>();
  useEffect(() => {
    if (returned === undefined) return;
    const clear = setTimeout(() => announceReturn(undefined), 8000);
    return () => clearTimeout(clear);
  }, [returned]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      if (due === undefined) return;
      clearTimeout(timer);
      const delay = due - Date.now();
      if (delay <= 0) {
        announceReturn(due);
        watchReturn(undefined);
        invalidate();
      } else timer = setTimeout(check, Math.min(delay, 60000));
    };
    const restore = () => {
      // A fast clock can have woken even the last snooze. Recompute both
      // views from the message dates when the person returns to the page.
      const now = Date.now();
      if (due === undefined || due > now) {
        announceReturn((last) => (last !== undefined && last > now ? undefined : last));
        invalidate();
      }
      check();
    };
    check();
    document.addEventListener("visibilitychange", restore);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", restore);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", restore);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", restore);
    };
  }, [due, invalidate]);
  // Only the active account this session is for (same WebID and storage) owns the choice: a
  // switch may publish the new active account a render before the new session arrives, and a
  // Solid and an extension account can share a WebID. With a provider but no owning account the
  // choice stays in memory; the WebID-scoped key is used only without a provider.
  const accounts = useOptionalAccounts();
  const active = accounts?.active;
  const accountId =
    active && active.webId === session.webId && active.storageUrl === session.storageUrl
      ? active.id
      : undefined;
  const accountKey = accountId || !accounts ? mailAccountKey(session.webId, accountId) : undefined;
  // A new session must settle its own mailbox before its signature can be
  // loaded or migrated. The old selection can still be here for one render.
  const [selected, choose] = useState<{
    client: MailClient;
    accountKey: string | undefined;
    name: string;
  }>();
  const accountReady = selected?.client === client && selected.accountKey === accountKey;
  const account = accountReady ? selected.name : "imported";
  const setAccount = useCallback(
    (value: string) => {
      accountChoice.current++;
      if (settled.current !== value) {
        watchReturn(undefined);
        announceReturn(undefined);
      }
      settled.current = value;
      choose({ client, accountKey, name: value });
      if (!accountKey) return;
      try {
        localStorage.setItem(accountKey, value);
      } catch {
        /* Private browsing may disable storage. */
      }
    },
    [accountKey, client],
  );
  useEffect(() => {
    // An Undo or View toast raised for one pod account must not stay on screen under the next.
    const identity = JSON.stringify([session.webId, session.storageUrl]);
    if (toastAccount !== undefined && toastAccount !== identity) toast.dismiss();
    toastAccount = identity;
  }, [session.webId, session.storageUrl]);
  const settledAccount = useCallback(async () => {
    if (settled.current !== undefined) return settled.current;
    const choice = accountChoice.current;
    const names = await client.accounts();
    let saved: string | null = null;
    try {
      // A WebID-scoped or device-wide choice from an older build moves into this account once.
      saved = accountId
        ? readAccountPreference(localStorage, MAIL_ACCOUNT_KEY, accountId, [
            legacyMailAccountKey(session.webId),
            MAIL_ACCOUNT_KEY,
          ])
        : accountKey
          ? localStorage.getItem(accountKey)
          : null;
    } catch {
      /* Use the first account. */
    }
    const name = saved && names.includes(saved) ? saved : (names[0] ?? "imported");
    // The person may have chosen one meanwhile, or this may be another person's session by now.
    if (accountChoice.current !== choice) return settled.current ?? name;
    settled.current = name;
    choose({ client, accountKey, name });
    return name;
  }, [client, accountKey, accountId, session.webId]);
  useEffect(() => {
    void settledAccount().catch(() => {
      /* useAccounts exposes a retryable error in the sidebar; the retried read settles it. */
    });
    return () => {
      accountChoice.current++;
      settled.current = undefined;
    };
  }, [settledAccount]);
  useEffect(() => {
    const root = new URL("mail/", session.storageUrl).href;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(invalidate, 80);
    };
    const unsubscribe = session.subscribe((url) => {
      if (!url.startsWith(root)) return;
      client.store.changed(url);
      // While changes are being saved nearly every one is our own, and a refresh follows them.
      if (!waiting.current) refresh();
    });
    const focus = () => {
      client.store.doubt();
      refresh();
    };
    window.addEventListener("focus", focus);
    return () => {
      unsubscribe();
      clearTimeout(timer);
      window.removeEventListener("focus", focus);
    };
  }, [client, session, invalidate]);
  // Back online: everything is read again, from the pod.
  useEffect(() => {
    if (connection !== "online" || !offlineCopy) return;
    setOfflineCopy(false);
    client.store.doubt();
    invalidate();
  }, [connection, offlineCopy, client, invalidate]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new version of the lists renews the copy
  useEffect(() => {
    if (!copy || !keepOffline || connection !== "online" || offlineCopy) return;
    let live = true;
    const renew = async () => {
      const name = await settledAccount();
      const since = new Date(Date.now() - OFFLINE_DAYS * 24 * 60 * 60 * 1000);
      try {
        const [accounts, mail] = await Promise.all([
          client.accounts(),
          client.recent(name, since, OFFLINE_CHARACTERS),
        ]);
        // Read while the connection was going, it could be the old copy itself.
        if (live && !copy.offline()) copy.save(name, mail, accounts);
      } catch (error) {
        // Mail that may no longer be read must not be readable offline either.
        if (live && error instanceof MailError && error.code === "forbidden") copy.forget(name);
      }
    };
    const timer = setTimeout(() => void renew().catch(() => undefined), COPY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [copy, keepOffline, connection, offlineCopy, client, account, settledAccount, version]);
  useEffect(() => {
    mounted.current = true;
    const release = warnBeforeLeaving(() => waiting.current > 0, {
      within: "/mail",
      // What fails after the person has left is reported by the shell.
      save: () => queue.current.then(() => true),
    });
    return () => {
      mounted.current = false;
      release();
    };
  }, []);
  const show = useCallback(
    (shown: readonly ThreadRow[]) => {
      for (const row of shown) rows.set(row.iri, row);
    },
    [rows],
  );
  const run = useCallback(
    (changes: readonly Change[], work: () => Promise<Failed>, act: Act = "save") => {
      const added = changes.map((change) => ({ ...change, id: ++nextId.current }));
      const ids = new Set(added.map(({ id }) => id));
      for (const { thread, fields } of changes) {
        const row = rows.get(thread);
        if (!row) continue;
        const { unread = row.unread, starred = row.starred, folders = row.folders } = fields;
        rows.set(thread, {
          ...row,
          unread,
          starred,
          ...(folders ? { folders } : {}),
          ...("snoozedUntil" in fields ? { snoozedUntil: fields.snoozedUntil } : {}),
        });
      }
      setPatches((current) => [...current, ...added]);
      waiting.current++;
      const attempt = () =>
        work().catch((error: unknown): Failed => new Map(changes.map((c) => [c.thread, error])));
      const lost = (failed: Failed): (Unsaved & { detail: string }) | undefined =>
        failed.size
          ? {
              app: "Mail",
              what: "mail",
              act,
              detail: failure(failed, changes),
              retry: () => attempt().then(lost),
            }
          : undefined;
      const operation = queue.current.then(async () => {
        const failed = await attempt();
        const confirmedAt = versionRef.current + 1;
        setPatches((current) =>
          current.flatMap((patch) => {
            if (!ids.has(patch.id)) return [patch];
            return failed.has(patch.thread) ? [] : [{ ...patch, confirmedAt }];
          }),
        );
        const unsaved = lost(failed);
        if (unsaved && mounted.current) sessionToast(session).error(unsaved.detail);
        else if (unsaved) leftUnsaved(unsaved);
        if (!--waiting.current) invalidate();
        return failed;
      });
      queue.current = operation;
      return operation;
    },
    [invalidate, leftUnsaved, rows, session],
  );
  const value = useMemo(
    () => ({
      client,
      session,
      account,
      accountReady,
      watchReturn,
      setAccount,
      settledAccount,
      version,
      offlineCopy,
      invalidate,
      patches,
      rows,
      show,
      run,
    }),
    [
      client,
      session,
      account,
      accountReady,
      setAccount,
      settledAccount,
      version,
      offlineCopy,
      invalidate,
      patches,
      rows,
      show,
      run,
    ],
  );
  return (
    <Context value={value}>
      <span className="sr-only" role="status" aria-live="polite">
        {returned !== undefined && <span key={returned}>Snoozed mail is back in your Inbox.</span>}
      </span>
      {children}
    </Context>
  );
}
export function useMail() {
  useDateRefresh();
  const value = useContext(Context);
  if (!value) throw new Error("MailProvider is required");
  return value;
}
export interface AsyncMail<T> {
  status: "loading" | "ready" | "error";
  data: T | undefined;
  error: unknown;
  retry: () => void;
  loadedVersion: number;
}
function useResource<T>(load: () => Promise<T>, key: string, requestArgs = ""): AsyncMail<T> {
  const { client, version } = useMail();
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const [state, setState] = useState<{
    key: string;
    status: AsyncMail<T>["status"];
    data?: T | undefined;
    error?: unknown;
    loadedVersion: number;
  }>({ key, status: "loading", loadedVersion: -1 });
  // The stable key describes arguments; version and attempt explicitly invalidate the request.
  // biome-ignore lint/correctness/useExhaustiveDependencies: load's closure is represented by key
  useEffect(() => {
    const request = ++generation.current;
    setState((old) => ({
      ...old,
      key,
      data: old.key === key ? old.data : undefined,
      status: "loading",
      error: undefined,
    }));
    void load().then(
      (data) => {
        if (generation.current === request)
          setState({ key, status: "ready", data, loadedVersion: version });
      },
      (error: unknown) => {
        if (generation.current === request)
          setState({ key, status: "error", error, loadedVersion: version });
      },
    );
    return () => {
      generation.current++;
    };
  }, [key, requestArgs, version, attempt]);
  const retry = useCallback(() => {
    client.store.doubt();
    setAttempt((n) => n + 1);
  }, [client]);
  return {
    status: state.key === key ? state.status : "loading",
    data: state.key === key ? state.data : undefined,
    error: state.error,
    retry,
    loadedVersion: state.loadedVersion,
  };
}
export function useAccounts() {
  const { client, session, settledAccount } = useMail();
  return useResource(async () => {
    const names = await client.accounts();
    await settledAccount();
    return names;
  }, `accounts:${session.webId}`);
}
/**
 * Reads for the shown account once it is the chosen one. Until the pod's accounts are known it is
 * a guess, whose folders would be empty; the guess's reads end when the choice replaces it.
 */
function useSettled(): <T>(read: () => Promise<T>) => Promise<T> {
  const { account, settledAccount } = useMail();
  return async (read) => {
    // When the accounts can't be read, the reason stands where the mail would.
    const chosen = await settledAccount();
    return chosen === account ? read() : new Promise(() => undefined);
  };
}
export function useFolders() {
  const { client, account, patches, watchReturn } = useMail();
  const settled = useSettled();
  const result = useResource(() => settled(() => client.folders(account)), `folders:${account}`);
  const inbox = result.data?.find((folder) => folder.key === "inbox");
  const due = inbox?.nextReturn?.getTime();
  useEffect(() => {
    if (result.status === "ready") watchReturn(due);
  }, [result.status, due, watchReturn]);
  const missing = missingFrom(patches, result.loadedVersion);
  const folders = result.data?.slice();
  // A virtual view, never a folder offered for filing.
  folders?.splice(1, 0, {
    key: "snoozed",
    iri: folderIriFromKey(client.root(account), "snoozed"),
    title: "Snoozed",
    system: true,
    stored: false,
    total: inbox?.sleeping?.total ?? 0,
    unread: inbox?.sleeping?.unread ?? 0,
  });
  return {
    ...result,
    data: folders?.map((folder) => ({
      ...folder,
      unread: patchedCount(folder.key, folder.unread, missing),
    })),
  };
}
/** The rows with the changes they don't have yet, remembered for the next change. */
function usePatchedRows(
  rows: readonly ThreadRow[] | undefined,
  loadedVersion: number,
  key?: string,
) {
  const { patches, show } = useMail();
  const shown = rows && patchRows(rows, missingFrom(patches, loadedVersion), key);
  useEffect(() => show(shown ?? []));
  return shown;
}

export function useThreads(key: string, pageSize = 50) {
  const { client, account, patches, show } = useMail();
  const settled = useSettled();
  const identity = `${account}:${key}:${pageSize}`;
  const [paging, setPaging] = useState({ key: identity, limit: pageSize });
  const limit = paging.key === identity ? paging.limit : pageSize;
  const result = useResource<ThreadPage>(
    () =>
      settled(() => client.threads(account, folderIriFromKey(client.root(account), key), 0, limit)),
    `threads:${identity}`,
    String(limit),
  );
  const items = usePatchedRows(result.data?.items, result.loadedVersion, key);
  /** Every conversation of the folder, also those the list hasn't come to yet. */
  const loadAll = async (): Promise<ThreadRow[]> => {
    const page = await client.threads(
      account,
      folderIriFromKey(client.root(account), key),
      0,
      Number.MAX_SAFE_INTEGER,
    );
    const all = patchRows(
      page.items,
      patches.filter(({ confirmedAt }) => confirmedAt === undefined),
      key,
    );
    show(all);
    return all;
  };
  return {
    ...result,
    data: result.data && {
      ...result.data,
      items: items ?? [],
      // Rows that are being moved away no longer count, though the folder still lists them.
      total: result.data.total - result.data.items.length + (items?.length ?? 0),
    },
    loadMore: () => setPaging({ key: identity, limit: limit + pageSize }),
    loadAll,
  };
}
export function useThread(iri: string) {
  const { client, patches, session } = useMail();
  const result = useResource<ThreadView>(
    () => client.thread(iri),
    `thread:${session.webId}:${iri}`,
  );
  const fields: PatchFields = {};
  for (const patch of missingFrom(patches, result.loadedVersion))
    if (patch.thread === iri) Object.assign(fields, patch.fields);
  const data = result.data && {
    ...result.data,
    ...("snoozedUntil" in fields ? { snoozedUntil: fields.snoozedUntil } : {}),
    messages: result.data.messages.map((message) => ({
      ...message,
      ...(fields.unread === undefined ? {} : { read: !fields.unread }),
      ...(fields.starred === undefined ? {} : { starred: fields.starred }),
    })),
  };
  return { ...result, data };
}
export function useMailSearch(query: string) {
  const { client, account } = useMail();
  const settled = useSettled();
  const result = useResource(
    () => settled(() => client.search(account, query)),
    `search:${account}:${query}`,
  );
  return { ...result, data: usePatchedRows(result.data, result.loadedVersion) };
}
const MOVED: Record<Place, string> = {
  inbox: "moved to Inbox",
  archive: "archived",
  spam: "moved to Spam",
  trash: "moved to Trash",
};
/** "Archived" for one conversation, "12 conversations archived" for more. */
const said = (what: string, conversations: number) =>
  conversations === 1
    ? `${what.charAt(0).toUpperCase()}${what.slice(1)}`
    : `${conversations} conversations ${what}`;
const away = (place: Place) => place === "trash" || place === "spam";
/**
 * Where each message of a conversation goes, leaving out those that stay as they are. One that is
 * `placed` already is still filed again: an interrupted move may have left it on another list.
 */
function placement(
  messages: readonly FiledMessage[],
  place: Place,
  from?: string,
): (Placement[number] & { placed: boolean })[] {
  return messages.flatMap(({ iri, draft, labels }) => {
    const now = placesOf(labels);
    // Back from Trash, something the reader sent belongs in Sent alone.
    const sent = labels.some((label) => folderKey(label) === "sent");
    const places: Place[] = place === "inbox" && sent ? [] : [place];
    const placed = now.length === places.length && places.every((p) => now.includes(p));
    // Only the mail in the folder it is taken from goes back to the Inbox, and mail already
    // deleted stays deleted when the rest of its conversation is archived or spam.
    const stay =
      place === "inbox" ? !now.some((p) => p === from) : place !== "trash" && now.some(away);
    return draft || (stay && !placed) ? [] : [{ iri, places, placed }];
  });
}
/** How long a move may take to look at the mail before Undo is offered without having done so. */
const OFFER_MS = 150;

export function useMailActions() {
  const { client, run, rows, show, invalidate, session } = useMail();
  const notify = sessionToast(session);
  const history = useOptionalUndo();
  const change = (thread: string, fields: PatchFields) =>
    changeOf(thread, rows.get(thread), fields);
  /** What is changed in each conversation, saved together. Unsent drafts are left alone. */
  const save = async (
    threads: Iterable<string>,
    plan: (thread: string, messages: FiledMessage[]) => Iterable<readonly [string, MessageChange]>,
    planned?: () => void,
    written?: Set<string>,
  ): Promise<Failed> => {
    const failed: Failed = new Map();
    const changes = new Map<string, MessageChange>();
    const threadOf = new Map<string, string>();
    await createConcurrentMapper(12)([...threads], async (thread) => {
      try {
        const messages = (await client.filed(thread)).filter(({ draft }) => !draft);
        for (const [iri, change] of plan(thread, messages)) {
          changes.set(iri, change);
          threadOf.set(iri, thread);
        }
      } catch (error) {
        failed.set(thread, error);
      }
    });
    planned?.();
    const result = await client.change(changes);
    if (written) for (const iri of result.done) written.add(iri);
    for (const { iri, error } of result.failed) {
      const thread = threadOf.get(iri) as string;
      if (!failed.has(thread)) failed.set(thread, error);
    }
    return failed;
  };
  const starring = (thread: string, starred: boolean): MessageChange => ({
    folders: { [folderIriFromKey(client.root(client.accountOf(thread)), "starred")]: starred },
  });
  /** Changes these messages of one conversation. */
  const these = async (iris: string[], change: MessageChange, thread: string): Promise<Failed> => {
    const { failed } = await client.change(new Map(iris.map((iri) => [iri, change])));
    return new Map(failed.slice(0, 1).map(({ error }) => [thread, error]));
  };
  const markRead = async (iris: string[], read: boolean, thread: string) => {
    const changes = [change(thread, { unread: !read })];
    return !(await run(changes, () => these(iris, { read }, thread))).size;
  };
  const star = async (iris: string[], starred: boolean, thread: string) => {
    const changes = [change(thread, { starred })];
    return !(await run(changes, () => these(iris, starring(thread, starred), thread))).size;
  };
  /**
   * Offers Undo through the suite's own history, so that Ctrl+Z undoes it as well as the button.
   * Without that history (false) the message alone has it.
   */
  const offerUndo = (label: string, undo: () => Promise<void>, id: string): boolean => {
    if (session.active?.() === false) return false;
    if (history?.push({ label, undo })) return true;
    notify(label, {
      id,
      duration: 8000,
      action: { label: "Undo", onClick: () => void undo().catch(() => undefined) },
    });
    return false;
  };
  /**
   * Marks every unread conversation of a folder as read. Undo makes the messages unread again
   * that were, and no others.
   */
  const markAllRead = async (all: () => Promise<readonly ThreadRow[]>) => {
    let unread: string[];
    try {
      unread = (await all()).filter((row) => row.unread).map(({ iri }) => iri);
    } catch (error) {
      notify.error(mailErrorMessage(error));
      return false;
    }
    if (!unread.length) return true;
    const threadOf = new Map<string, string>();
    const failed = await run(
      unread.map((iri) => change(iri, { unread: false })),
      () =>
        save(unread, (thread, messages) =>
          messages.flatMap(({ iri, read }) => {
            if (read) return [];
            threadOf.set(iri, thread);
            return [[iri, { read: true }] as const];
          }),
        ),
    );
    const done = unread.filter((iri) => !failed.has(iri));
    const undo = async () => {
      const back = await run(
        done.map((iri) => change(iri, { unread: true })),
        async () => {
          const messages = [...threadOf].filter(([, thread]) => !failed.has(thread));
          const result = await client.change(
            new Map(messages.map(([iri]) => [iri, { read: false }])),
          );
          return new Map(
            result.failed.map(({ iri, error }) => [threadOf.get(iri) as string, error]),
          );
        },
      );
      if (back.size) throw new Error("Some mail couldn't be marked as unread");
    };
    if (done.length)
      offerUndo(said("marked as read", done.length), undo, `mail-read-${crypto.randomUUID()}`);
    return !failed.size;
  };
  /**
   * Moves conversations at once, with one message and one Undo for all of them, offered while
   * they are still being saved. `from` is the folder they are taken from: only its messages go
   * back to the Inbox.
   */
  const move = async (conversations: readonly Conversation[], place: Place, from?: string) => {
    if (from === "drafts") return false;
    const threads = conversations.map(({ iri }) => iri);
    const shown = new Map(threads.map((iri) => [iri, rows.get(iri)]));
    const changes = threads.map((iri) => change(iri, { place, snoozedUntil: undefined }));
    const before = new Map<string, Map<string, MessageChange>>();
    const id = `mail-move-${crypto.randomUUID()}`;
    let offered = false;
    let taken = false;
    let inHistory = false;
    const undo = async () => {
      taken = true;
      const back = await run(
        changes.map((change) => undone(change, shown.get(change.thread))),
        () => save(before.keys(), (thread) => before.get(thread) as Map<string, MessageChange>),
        "put back",
      );
      if (back.size) throw new Error("Some mail couldn't be moved back");
    };
    const offer = (label: string) => {
      if (taken || (offered && inHistory)) return;
      offered = true;
      inHistory = offerUndo(label, undo, id);
    };
    const soon = setTimeout(() => offer(said(MOVED[place], threads.length)), OFFER_MS);
    const failed = await run(
      changes,
      () =>
        save(
          threads,
          (thread, messages) => {
            const moves = placement(messages, place, from);
            const original = new Map(messages.map((message) => [message.iri, message]));
            const undo = new Map<string, MessageChange>();
            for (const { iri, placed, places } of moves) {
              const message = original.get(iri);
              if (!placed && message)
                undo.set(iri, {
                  places: placesOf(message.labels),
                  ifPlaces: places,
                  ifSnoozedUntil: places.includes("inbox") ? (message.snoozedUntil ?? null) : null,
                  ...(message.snoozedUntil ? { snoozedUntil: message.snoozedUntil } : {}),
                });
            }
            // Kept even when the move fails part way, so Undo can repair either outcome.
            if (undo.size) before.set(thread, undo);
            return moves.map(({ iri, places }) => [iri, { places }]);
          },
          () => {
            clearTimeout(soon);
            if (before.size) offer(said(MOVED[place], before.size));
            else if (offered) toast.dismiss(id);
          },
        ),
      "move",
    );
    if (failed.size && before.size) offer("Some mail couldn't be moved");
    return !failed.size;
  };
  /** Deletes what these conversations have in this place, and nothing else. Can't be undone. */
  const deleteForever = async (conversations: readonly Conversation[], place: "trash" | "spam") => {
    const threads = conversations.map(({ iri }) => iri);
    let gone = 0;
    const work = async (): Promise<Failed> => {
      const failed: Failed = new Map();
      // Also what the folder still lists after an interrupted move out of it.
      const listed = new Set<string>();
      for (const account of new Set(threads.map((iri) => client.accountOf(iri))))
        for (const iri of await client.messagesIn(account, place)) listed.add(iri);
      const threadOf = new Map<string, string>();
      await createConcurrentMapper(12)(threads, async (thread) => {
        try {
          for (const { iri, labels } of await client.filed(thread))
            if (listed.has(iri) || placesOf(labels).includes(place)) threadOf.set(iri, thread);
        } catch (error) {
          failed.set(thread, error);
        }
      });
      const result = await client.deleteForever([...threadOf.keys()], place);
      gone = new Set(result.gone.map((iri) => threadOf.get(iri))).size;
      for (const { iri, error } of result.failed) failed.set(threadOf.get(iri) as string, error);
      return failed;
    };
    const changes = threads.map((iri) => change(iri, { deleted: place }));
    const done = !(await run(changes, work, "delete")).size;
    if (done)
      notify(
        gone === 0
          ? `Nothing was deleted. This mail isn't in ${place === "trash" ? "Trash" : "Spam"} any more.`
          : said("deleted for good", gone),
      );
    return done;
  };
  /** Deletes everything in Trash or Spam, also what the list hasn't loaded. Can't be undone. */
  const empty = async (account: string, place: "trash" | "spam") => {
    const root = client.root(account);
    // Those the list hasn't come to as well, so that they don't take the place of the others.
    const listed = await client
      .threads(account, folderIriFromKey(root, place), 0, Number.MAX_SAFE_INTEGER)
      .then(
        ({ items }) => items,
        () => [],
      );
    show(listed.filter(({ iri }) => !rows.has(iri)));
    const shown = [...rows.values()].filter(
      ({ iri, folders }) => iri.startsWith(root) && folders?.includes(place),
    );
    // Without a row to take away, the change still shows that something is being saved.
    const changes = shown.length
      ? shown.map(({ iri }) => change(iri, { deleted: place }))
      : [change("", {})];
    const work = async (): Promise<Failed> => {
      const iris = await client.messagesIn(account, place);
      const { failed } = await client.deleteForever(iris, place);
      if (failed[0]) throw failed[0].error;
      return new Map();
    };
    const done = !(await run(changes, work, "delete")).size;
    if (done) notify(place === "trash" ? "Trash emptied" : "Spam emptied");
    return done;
  };
  /** With the label's name it says what was done, and offers Undo. */
  const label = async (
    conversations: readonly Conversation[],
    folder: string,
    on: boolean,
    name?: string,
  ) => {
    const key = folderKey(folder);
    const threads = conversations.map(({ iri }) => iri);
    const shown = new Map(threads.map((iri) => [iri, rows.get(iri)]));
    /** The messages that changed, with their conversation: Undo leaves the others as they were. */
    const changed = new Map<string, string>();
    const changes = threads.map((iri) => {
      const folders = rows.get(iri)?.folders;
      if (!folders) return change(iri, {});
      const others = folders.filter((name) => name !== key);
      return change(iri, { folders: on ? [...others, key] : others });
    });
    const failed = await run(changes, () =>
      save(threads, (thread, messages) =>
        messages.map(({ iri, labels }) => {
          if (labels.includes(folder) !== on) changed.set(iri, thread);
          return [iri, { folders: { [folder]: on } }];
        }),
      ),
    );
    const undo = async () => {
      const undoing = changes.map((change) => undone(change, shown.get(change.thread)));
      const back = await run(undoing, async () => {
        const messages = [...changed].filter(([, thread]) => !failed.has(thread));
        const result = await client.change(
          new Map(messages.map(([iri]) => [iri, { folders: { [folder]: !on } }])),
        );
        return new Map(result.failed.map(({ iri, error }) => [changed.get(iri) as string, error]));
      });
      if (back.size) throw new Error("Some labels couldn't be put back");
    };
    const done = new Set([...changed.values()].filter((thread) => !failed.has(thread))).size;
    if (name !== undefined && done)
      offerUndo(said(`labelled “${name}”`, done), undo, `mail-label-${crypto.randomUUID()}`);
    else if (name !== undefined && !failed.size) notify(`Already labelled “${name}”`);
    return !failed.size;
  };
  const snooze = async (conversations: readonly Conversation[], until: Date | null) => {
    if (until && !snoozed(until)) {
      notify.error("Choose a time in the future.");
      return false;
    }
    const expected = new Map(conversations.map((row) => [row.iri, row]));
    const threads = [...expected.keys()];
    const shown = new Map(threads.map((iri) => [iri, rows.get(iri)]));
    const changes = conversations.map(({ iri, subject }) => {
      const folders = shown
        .get(iri)
        ?.folders?.map((key) =>
          key === "inbox" || key === "snoozed" ? (until ? "snoozed" : "inbox") : key,
        );
      return {
        ...change(iri, { snoozedUntil: until ?? undefined, ...(folders ? { folders } : {}) }),
        subject,
      };
    });
    const previous = new Map<string, Map<string, MessageChange>>();
    const next = new Map<string, Map<string, MessageChange>>();
    const partial = new Map<string, Set<string>>();
    const plan = (thread: string, messages: FiledMessage[]) => {
      // A different device may have changed the time while the chooser was open.
      // Also guard each member below against a change after this read.
      const current = returnTime(
        messages.map(({ labels, snoozedUntil }) => ({ folderIris: labels, snoozedUntil })),
      );
      const selected = expected.get(thread) as Conversation;
      if (current?.getTime() !== selected.snoozedUntil?.getTime())
        throw new MailError("conflict", 412);
      if (until && !snoozed(until)) throw new TypeError("Choose a time in the future.");
      const back = new Map<string, MessageChange>();
      const edits = new Map<string, MessageChange>();
      for (const { iri, labels, snoozedUntil } of messages) {
        if (!inboxMember(labels)) continue;
        back.set(iri, { snoozedUntil: snoozedUntil ?? null, ifSnoozedUntil: until });
        edits.set(iri, { snoozedUntil: until, ifSnoozedUntil: snoozedUntil ?? null });
      }
      // A new reply can leave the shared time unchanged. Keep the conversation
      // awake and continue with the other rows the person selected.
      const members = selected.inboxMessages;
      if (
        !edits.size ||
        (members && (members.length !== edits.size || members.some((iri) => !edits.has(iri))))
      )
        throw new MailError("conflict", 412);
      previous.set(thread, back);
      next.set(thread, edits);
      return edits;
    };
    const applyTimes = (patches: Change[], undo: boolean) => {
      let pending = patches.map(({ thread }) => thread);
      const restore = (thread: string) => {
        const saved = previous.get(thread) as Map<string, MessageChange>;
        const remaining = partial.get(thread);
        return remaining ? [...saved].filter(([iri]) => remaining.has(iri)) : saved;
      };
      const reverse = undo ? next : previous;
      return run(
        patches,
        async () => {
          const written = new Set<string>();
          const failed = await save(pending, undo ? restore : plan, undefined, written);
          // A retry after leaving Mail applies only to the failures. Already
          // successful conversations may have been changed again since.
          pending = [...failed.keys()];
          // The same protection applies when Undo itself stops part way through.
          const rollback = new Map(
            pending
              .flatMap((thread) => [...(reverse.get(thread) ?? [])])
              .filter(([iri]) => written.has(iri)),
          );
          if (rollback.size) {
            const result = await client.change(rollback).catch((error: unknown) => ({
              failed: Array.from(rollback.keys(), (iri) => ({ iri, error })),
            }));
            const stuck = new Map(result.failed.map(({ iri, error }) => [iri, error]));
            for (const thread of pending) {
              const members = [...(reverse.get(thread)?.keys() ?? [])].filter((iri) =>
                stuck.has(iri),
              );
              if (!members.length) continue;
              // These messages were saved. Keep their conditional Undo, even
              // though the conversation as a whole could not be rescheduled.
              if (!undo) partial.set(thread, new Set(members));
              const reasons = new Set(
                [failed.get(thread), ...members.map((iri) => stuck.get(iri))].map(mailErrorMessage),
              );
              failed.set(
                thread,
                new TypeError(`Some messages couldn't be put back. ${[...reasons].join(" ")}`),
              );
            }
          }
          return failed;
        },
        undo ? "put back" : "save",
      );
    };
    const failed = await applyTimes(changes, false);
    const done = changes.filter((c) => !failed.has(c.thread) || partial.has(c.thread));
    if (done.length) {
      const undo = async () => {
        const restore = done.map((c) => {
          // A partially saved row has no whole-conversation count to reverse.
          if (partial.has(c.thread)) return { thread: c.thread, subject: c.subject, fields: {} };
          const row = shown.get(c.thread);
          return { ...undone(c, row), subject: c.subject };
        });
        const back = await applyTimes(restore, true);
        if (back.size) throw new Error("Couldn't put the mail back.");
      };
      offerUndo(
        partial.size
          ? "Some messages changed"
          : said(
              until ? `snoozed until ${formatDateTime(until)}` : "returned to Inbox",
              done.length,
            ),
        undo,
        `mail-snooze-${crypto.randomUUID()}`,
      );
    }
    return !failed.size;
  };
  const forRows = async (shown: readonly ThreadRow[], kind: "read" | "star", on = true) => {
    const threads = shown.map(({ iri }) => iri);
    const changes = threads.map((iri) =>
      change(iri, kind === "read" ? { unread: !on } : { starred: on }),
    );
    const failed = await run(changes, () =>
      save(threads, (thread, messages) =>
        messages.map(({ iri }) => [iri, kind === "read" ? { read: on } : starring(thread, on)]),
      ),
    );
    return threads.map((iri) => !failed.has(iri));
  };
  return {
    markRead,
    markAllRead,
    snooze,
    star,
    move,
    deleteForever,
    empty,
    label,
    forRows,
    refresh: invalidate,
  };
}
