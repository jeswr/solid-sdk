// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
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
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import {
  accountPreferenceKey,
  legacyMailAccountKey,
  MAIL_ACCOUNT_KEY,
  readAccountPreference,
} from "@/shell/lib/account-storage";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { useOptionalUndo } from "@/shell/undo/provider";
import {
  folderIriFromKey,
  folderKey,
  leavesFolder,
  MailClient,
  type MessageView,
  mailErrorMessage,
  type Placement,
  placesOf,
  type ThreadPage,
  type ThreadRow,
  type ThreadView,
} from "../lib/client";
import type { Place } from "../lib/model";

interface Patch {
  id: number;
  thread: string;
  fields: Partial<ThreadRow> & { place?: Place | undefined; deleted?: boolean };
  confirmedAt?: number;
}
interface MailContextValue {
  client: MailClient;
  session: PodSession;
  account: string;
  setAccount: (account: string) => void;
  /** The chosen account once the pod's accounts are known; `account` is a guess until then. */
  settledAccount: () => Promise<string>;
  version: number;
  invalidate: () => void;
  patches: Patch[];
  mutate: (thread: string, fields: Patch["fields"], work: () => Promise<void>) => Promise<boolean>;
}
const Context = createContext<MailContextValue | null>(null);
/**
 * The chosen mail account is remembered per signed-in account, never across them. Without an
 * accounts provider (standalone previews, the native session) it is scoped to the WebID.
 */
export const mailAccountKey = (webId: string, accountId?: string) =>
  accountId ? accountPreferenceKey(MAIL_ACCOUNT_KEY, accountId) : legacyMailAccountKey(webId);
/** The pod account whose Mail last mounted in this tab: toasts are global and outlive a remount. */
let toastAccount: string | undefined;
export function MailProvider({ session, children }: { session: PodSession; children: ReactNode }) {
  const client = useMemo(
    () =>
      new MailClient(
        appFolderFetch(session, "mail"),
        session.storageUrl,
        session.webId,
        session.mode,
      ),
    [session],
  );
  const [account, choose] = useState("imported");
  const [version, setVersion] = useState(0);
  const versionRef = useRef(0);
  const nextId = useRef(0);
  const accountChoice = useRef(0);
  const settled = useRef<string | undefined>(undefined);
  const queue = useRef(Promise.resolve());
  const [patches, setPatches] = useState<Patch[]>([]);
  const invalidate = useCallback(() => {
    versionRef.current++;
    setVersion(versionRef.current);
  }, []);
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
  const setAccount = useCallback(
    (value: string) => {
      accountChoice.current++;
      settled.current = value;
      choose(value);
      if (!accountKey) return;
      try {
        localStorage.setItem(accountKey, value);
      } catch {
        /* Private browsing may disable storage. */
      }
    },
    [accountKey],
  );
  useEffect(() => {
    // An Undo or View toast raised for one pod account must not stay on screen under the next.
    const identity = JSON.stringify([session.webId, session.storageUrl]);
    if (toastAccount !== undefined && toastAccount !== identity) toast.dismiss();
    toastAccount = identity;
  }, [session.webId, session.storageUrl]);
  const settledAccount = useCallback(async () => {
    if (settled.current !== undefined) return settled.current;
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
    return saved && names.includes(saved) ? saved : (names[0] ?? "imported");
  }, [client, accountKey, accountId, session.webId]);
  useEffect(() => {
    let live = true;
    const choice = accountChoice.current;
    settled.current = undefined;
    void settledAccount().then(
      (name) => {
        if (!live || accountChoice.current !== choice) return;
        settled.current = name;
        choose(name);
      },
      () => {
        /* useAccounts exposes a retryable error in the sidebar. */
      },
    );
    return () => {
      live = false;
    };
  }, [settledAccount]);
  useEffect(() => {
    const root = new URL("mail/", session.storageUrl).href;
    let timer: ReturnType<typeof setTimeout>;
    const unsubscribe = session.subscribe((url) => {
      if (!url.startsWith(root)) return;
      clearTimeout(timer);
      timer = setTimeout(invalidate, 80);
    });
    const focus = () => invalidate();
    window.addEventListener("focus", focus);
    return () => {
      unsubscribe();
      clearTimeout(timer);
      window.removeEventListener("focus", focus);
    };
  }, [session, invalidate]);
  const mutate = useCallback(
    async (thread: string, fields: Patch["fields"], work: () => Promise<void>) => {
      const id = ++nextId.current;
      setPatches((current) => [...current, { id, thread, fields }]);
      let success = false;
      const operation = queue.current.then(async () => {
        try {
          await work();
          const confirmedAt = versionRef.current + 1;
          setPatches((current) =>
            current.map((patch) => (patch.id === id ? { ...patch, confirmedAt } : patch)),
          );
          success = true;
        } catch (error) {
          setPatches((current) => current.filter((patch) => patch.id !== id));
          toast.error(mailErrorMessage(error));
        } finally {
          invalidate();
        }
      });
      queue.current = operation;
      await operation;
      return success;
    },
    [invalidate],
  );
  const value = useMemo(
    () => ({
      client,
      session,
      account,
      setAccount,
      settledAccount,
      version,
      invalidate,
      patches,
      mutate,
    }),
    [client, session, account, setAccount, settledAccount, version, invalidate, patches, mutate],
  );
  return <Context value={value}>{children}</Context>;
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
  const { version } = useMail();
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
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return {
    status: state.key === key ? state.status : "loading",
    data: state.key === key ? state.data : undefined,
    error: state.error,
    retry,
    loadedVersion: state.loadedVersion,
  };
}
export function useAccounts() {
  const { client, session } = useMail();
  return useResource(() => client.accounts(), `accounts:${session.webId}`);
}
export function useFolders() {
  const { client, account } = useMail();
  return useResource(() => client.folders(account), `folders:${account}`);
}
type PatchedRow = ThreadRow & Patch["fields"];
function patched(row: ThreadRow, patches: Patch[], loadedVersion: number): PatchedRow {
  const value: PatchedRow = { ...row };
  for (const patch of patches) {
    if (
      patch.thread === row.iri &&
      (patch.confirmedAt === undefined || patch.confirmedAt > loadedVersion)
    )
      Object.assign(value, patch.fields);
  }
  return value;
}
/** Whether a row still belongs in the open folder (or, with no key, in search) after a move. */
function stays({ place, deleted }: PatchedRow, key?: string): boolean {
  return !deleted && (place === undefined || !leavesFolder(place, key));
}
const away = (place: Place) => place === "trash" || place === "spam";

export function useThreads(key: string, pageSize = 50) {
  const { client, account, patches } = useMail();
  const identity = `${account}:${key}:${pageSize}`;
  const [paging, setPaging] = useState({ key: identity, limit: pageSize });
  const limit = paging.key === identity ? paging.limit : pageSize;
  const result = useResource<ThreadPage>(
    () => client.threads(account, folderIriFromKey(client.root(account), key), 0, limit),
    `threads:${identity}`,
    String(limit),
  );
  const items = result.data?.items
    .map((row) => patched(row, patches, result.loadedVersion))
    .filter((row) => stays(row, key));
  return {
    ...result,
    data: result.data && { ...result.data, items: items ?? [] },
    loadMore: () => setPaging({ key: identity, limit: limit + pageSize }),
  };
}
export function useThread(iri: string) {
  const { client, patches, session } = useMail();
  const result = useResource<ThreadView>(
    () => client.thread(iri),
    `thread:${session.webId}:${iri}`,
  );
  const active = patches.filter(
    (p) =>
      p.thread === iri && (p.confirmedAt === undefined || p.confirmedAt > result.loadedVersion),
  );
  const fields: Patch["fields"] = {};
  for (const patch of active) Object.assign(fields, patch.fields);
  const data = result.data && {
    ...result.data,
    messages: result.data.messages.map((message) => ({
      ...message,
      ...(fields.unread === undefined ? {} : { read: !fields.unread }),
      ...(fields.starred === undefined ? {} : { starred: fields.starred }),
    })),
  };
  return { ...result, data };
}
export function useMailSearch(query: string) {
  const { client, account, patches } = useMail();
  const result = useResource(() => client.search(account, query), `search:${account}:${query}`);
  return {
    ...result,
    data: result.data
      ?.map((row) => patched(row, patches, result.loadedVersion))
      .filter((row) => stays(row)),
  };
}
function checkBatch(result: Awaited<ReturnType<MailClient["markRead"]>>) {
  if (result.failed.length) throw result.failed[0]?.error;
}
type Conversation = Pick<ThreadRow, "iri" | "subject">;
const MOVED: Record<Place, string> = {
  inbox: "Moved to Inbox",
  archive: "Archived",
  spam: "Moved to Spam",
  trash: "Moved to Trash",
};
/**
 * Where each message of a conversation goes, leaving out those that stay as they are. One that is
 * `placed` already is still filed again: an interrupted move may have left it on another list.
 */
function placement(
  messages: readonly MessageView[],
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
export function useMailActions() {
  const { client, mutate, invalidate } = useMail();
  const history = useOptionalUndo();
  const markRead = (iris: string[], read: boolean, thread: string) =>
    mutate(thread, { unread: !read }, async () => {
      checkBatch(await client.markRead(iris, read));
    });
  const star = (iris: string[], on: boolean, thread: string) =>
    mutate(thread, { starred: on }, async () => {
      for (const iri of iris) await client.star(iri, on);
    });
  /**
   * Moves conversations at once, with one message and one Undo for all of them. `from` is the
   * folder they are taken from: only its messages go back to the Inbox.
   */
  const move = async (conversations: readonly Conversation[], place: Place, from?: string) => {
    const before = new Map<string, Placement>();
    const results = await Promise.all(
      conversations.map(({ iri }) =>
        mutate(iri, { place }, async () => {
          const { messages } = await client.thread(iri);
          const change = placement(messages, place, from);
          const moving = new Set(change.filter((item) => !item.placed).map((item) => item.iri));
          // Kept even when the move fails part way, so Undo can repair either outcome.
          if (moving.size)
            before.set(
              iri,
              messages
                .filter((message) => moving.has(message.iri))
                .map((message) => ({ iri: message.iri, places: placesOf(message.labels) })),
            );
          checkBatch(await client.file(change));
        }),
      ),
    );
    if (before.size) {
      const label = results.includes(false)
        ? "Some mail couldn't be moved"
        : before.size === 1
          ? MOVED[place]
          : `${MOVED[place]}: ${before.size} conversations`;
      const undo = async () => {
        const back = await Promise.all(
          [...before].map(([iri, places]) =>
            mutate(iri, { place: undefined }, async () => {
              checkBatch(await client.file(places));
            }),
          ),
        );
        if (back.includes(false)) throw new Error("Some mail couldn't be moved back");
      };
      // The suite's own history, so that Ctrl+Z undoes it as well as the button.
      if (!history?.push({ label, undo }))
        toast(label, {
          duration: 8000,
          action: { label: "Undo", onClick: () => void undo().catch(() => undefined) },
        });
    }
    return results.every(Boolean);
  };
  /** Deletes what these conversations have in this place, and nothing else. Can't be undone. */
  const deleteForever = async (conversations: readonly Conversation[], place: "trash" | "spam") => {
    let gone = 0;
    const results = await Promise.all(
      conversations.map(({ iri }) =>
        mutate(iri, { deleted: true }, async () => {
          const { messages } = await client.thread(iri);
          // Also what the folder still lists after an interrupted move out of it.
          const listed = new Set(await client.messagesIn(client.accountOf(iri), place));
          const result = await client.deleteForever(
            messages
              .filter((m) => placesOf(m.labels).includes(place) || listed.has(m.iri))
              .map((m) => m.iri),
            place,
          );
          if (result.deleted) gone++;
          checkBatch(result);
        }),
      ),
    );
    const done = results.every(Boolean);
    if (done)
      toast(
        gone === 0
          ? `Nothing was deleted. This mail isn't in ${place === "trash" ? "Trash" : "Spam"} any more.`
          : gone === 1
            ? "Deleted for good"
            : `${gone} conversations deleted for good`,
      );
    return done;
  };
  /** Deletes everything in Trash or Spam, also what the list hasn't loaded. Can't be undone. */
  const empty = async (account: string, place: "trash" | "spam") => {
    const done = await mutate("", {}, async () => {
      checkBatch(await client.deleteForever(await client.messagesIn(account, place), place));
    });
    if (done) toast(place === "trash" ? "Trash emptied" : "Spam emptied");
    return done;
  };
  const label = async (conversations: readonly Conversation[], folder: string, on: boolean) => {
    const results = await Promise.all(
      conversations.map(({ iri }) =>
        mutate(iri, {}, async () => {
          const { messages } = await client.thread(iri);
          for (const message of messages)
            if (!message.draft) await client.label(message.iri, folder, on);
        }),
      ),
    );
    return results.every(Boolean);
  };
  const forRows = (rows: readonly ThreadRow[], kind: "read" | "star", on = true) =>
    Promise.all(
      rows.map((row) =>
        mutate(row.iri, kind === "read" ? { unread: !on } : { starred: on }, async () => {
          const iris = (await client.thread(row.iri)).messages.map((m) => m.iri);
          if (kind === "read") checkBatch(await client.markRead(iris, on));
          else for (const iri of iris) await client.star(iri, on);
        }),
      ),
    );
  return { markRead, star, move, deleteForever, empty, label, forRows, refresh: invalidate };
}
