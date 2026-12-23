// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import { createPodClient } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { notifySavedText } from "@jeswr/suite-sdk/chips";
import { createOutbox } from "@jeswr/suite-sdk/offline";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { demoPublicFetch } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/pod-session";
import {
  ChatClient,
  classifyChatError,
  type JoinedRoom,
  MAX_QUIET_ROOMS,
  type Message,
  type RoomSummary,
} from "../lib/client";
import { ChatModelError, type ReadPreferences } from "../lib/model";
import { liveQueueFactory } from "./discard-unsent";
import { ChatLocalState, dismissRoomInvitations, INVITATIONS_JOINED } from "./local-state";
import {
  ChatOutbox,
  chatOutboxNamespace,
  formerChatOutboxNamespace,
  type Outgoing,
} from "./outbox";

export type { Outgoing } from "./outbox";

/** The factory a live queue opens its database through, where the browser has IndexedDB. */
function live(): { idb?: IDBFactory } {
  const idb = liveQueueFactory();
  return idb ? { idb } : {};
}

/** A pod session whose change feed may be absent (the polling path); distributes over session modes. */
export type ChatSession = PodSession extends infer S
  ? S extends PodSession
    ? Omit<S, "subscribe"> & { subscribe?: PodSession["subscribe"] }
    : never
  : never;
/** Extension sessions provide a credential-free fetch for other people's public profiles. */
function publicFetchOf(session: ChatSession): typeof globalThis.fetch {
  if (session.mode === "demo") return demoPublicFetch(session);
  return session.mode === "extension" ? session.publicFetch : globalThis.fetch;
}
/** `notifyAgents`: in-browser demo pods have no reachable inboxes, so invitations are links. */
export function canNotify(session: Pick<ChatSession, "mode">): boolean {
  return session.mode !== "demo";
}
export interface AsyncResult<T> {
  status: "loading" | "ready" | "error";
  data: T | undefined;
  error: unknown;
  retry: () => void;
}
interface ChatContextValue {
  client: ChatClient;
  local: ChatLocalState;
  session: ChatSession;
  revision: number;
  invalidate: () => void;
  trackRooms: (rooms: JoinedRoom[]) => void;
  outbox: Outgoing[];
  send: (room: string, text: string, inReplyTo?: string) => void;
  retrySend: (id: string) => void;
  discard: (id: string) => void;
  acknowledge: (ids: ReadonlySet<string>, stored?: readonly Message[]) => void;
  details: boolean;
  setDetails: (open: boolean) => void;
  currentRoom: string | undefined;
  /** Also takes an updater, so a room view clears only its own URL on unmount (#620 F5). */
  setCurrentRoom: (
    url: string | undefined | ((current: string | undefined) => string | undefined),
  ) => void;
}
const Context = createContext<ChatContextValue | null>(null);
export function ChatProvider({ session, children }: { session: ChatSession; children: ReactNode }) {
  const publicFetch = useMemo(() => publicFetchOf(session), [session]);
  const notify = canNotify(session);
  const client = useMemo(
    () =>
      new ChatClient(
        session.fetch,
        session.storageUrl,
        session.webId,
        publicFetch,
        session.displayName,
        notify,
      ),
    [session.fetch, session.storageUrl, session.webId, publicFetch, session.displayName, notify],
  );
  const [revision, setRevision] = useState(0);
  const local = useMemo(() => new ChatLocalState(session.webId), [session.webId]);
  const notifySaved = useRef<(message: Message) => void>(() => {});
  useLayoutEffect(() => {
    notifySaved.current = (message) => {
      void notifySavedText(session, message.id, "", message.content, "Chat message").catch(
        () => {},
      );
    };
    return () => {
      notifySaved.current = () => {};
    };
  }, [session]);
  // The queue belongs to the account (WebID and storage), not to the client object: a rebuilt
  // client (a new session version or display name) must not drop rows held in memory.
  const reread = useRef(() => {});
  const latest = useRef(client);
  const current = useRef(session);
  useLayoutEffect(() => {
    latest.current = client;
    current.current = session;
  }, [client, session]);
  const { webId, storageUrl } = session;
  const mode = session.mode;
  const queue = useMemo(() => {
    const account = {
      webId,
      storageUrl,
      send: (...args: Parameters<ChatClient["send"]>) => latest.current.send(...args),
    };
    return new ChatOutbox(
      account,
      () => navigator.onLine !== false,
      () => ({
        // Chat's own queue: the shell's replay and sync sheet never handle chat intents. Its
        // database is opened so that a refresh never recreates one a Discard deleted (r9 L7).
        outbox: createOutbox({ webId, namespace: chatOutboxNamespace(storageUrl), ...live() }),
        former: () => {
          const namespace = formerChatOutboxNamespace(storageUrl);
          return namespace ? createOutbox({ webId, namespace, ...live() }) : undefined;
        },
        storage: async () =>
          mode === "demo"
            ? createMemoryStorage({ root: storageUrl, protocol: "solid" })
            : (
                await createPodClient({
                  fetch: (input, init) => latest.current.fetch(input, init),
                  storage: storageUrl,
                })
              ).storage,
      }),
      (message) => {
        notifySaved.current(message);
      },
      // The newest session knows an account switch or sign-out before React commits it.
      () => current.current.active?.() ?? true,
      () => current.current,
      // Another tab sent or discarded a queued message: read the timeline again.
      () => reread.current(),
    );
  }, [webId, storageUrl, mode]);
  const outbox = useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot);
  const rooms = useRef<string[]>([]);
  const [details, setDetails] = useState(false);
  const [currentRoom, setCurrentRoom] = useState<string>();
  const invalidate = useCallback(() => setRevision((value) => value + 1), []);
  reread.current = invalidate;
  const trackRooms = useCallback((joined: JoinedRoom[]) => {
    const next = joined.map((room) => room.url);
    if (JSON.stringify(rooms.current) !== JSON.stringify(next)) {
      rooms.current = next;
      window.dispatchEvent(new Event("suite-push-topics-changed"));
    }
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const changed = (url: string) => {
      if (
        url === session.storageUrl ||
        url.startsWith(`${session.storageUrl}chat/`) ||
        url === `${session.storageUrl}settings/chat-preferences.json` ||
        rooms.current.some((room) => url.startsWith(room))
      ) {
        clearTimeout(timer);
        timer = setTimeout(invalidate, 30);
      }
    };
    const unsubscribe = session.subscribe?.(changed);
    const poll = session.subscribe ? undefined : setInterval(invalidate, 30_000);
    return () => {
      unsubscribe?.();
      clearTimeout(timer);
      clearInterval(poll);
    };
  }, [session, invalidate]);
  useEffect(() => {
    const disconnect = queue.connect();
    const online = () => {
      queue.flush();
      invalidate();
    };
    addEventListener("online", online);
    queue.flush();
    return () => {
      disconnect();
      removeEventListener("online", online);
    };
  }, [queue, invalidate]);
  // A rebuilt session may follow a fenced attempt: resume any rows it left pending.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the session object is the trigger
  useEffect(() => {
    queue.flush();
  }, [queue, session]);
  const send = queue.send;
  const retrySend = queue.retry;
  const discard = queue.discard;
  const acknowledge = queue.acknowledge;
  const value = useMemo(
    () => ({
      client,
      local,
      session,
      revision,
      invalidate,
      trackRooms,
      outbox,
      send,
      retrySend,
      discard,
      acknowledge,
      details,
      setDetails,
      currentRoom,
      setCurrentRoom,
    }),
    [
      client,
      local,
      session,
      revision,
      invalidate,
      trackRooms,
      outbox,
      send,
      retrySend,
      discard,
      acknowledge,
      details,
      currentRoom,
    ],
  );
  return <Context value={value}>{children}</Context>;
}
export function useChat() {
  const value = useContext(Context);
  if (!value) throw new Error("ChatProvider is required");
  return value;
}

export function useAsync<T>(
  load: (signal: AbortSignal) => Promise<T>,
  refresh = true,
  resource: unknown = load,
): AsyncResult<T> {
  const { revision } = useChat();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Omit<AsyncResult<T>, "retry"> & { resource: unknown }>({
    resource,
    status: "loading",
    data: undefined,
    error: undefined,
  });
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const key = refresh ? revision : 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: key and attempt invalidate the current read
  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    setState((current) => ({
      resource,
      status: "loading",
      data: current.resource === resource ? current.data : undefined,
      error: undefined,
    }));
    void load(controller.signal).then(
      (data) => live && setState({ resource, status: "ready", data, error: undefined }),
      (error: unknown) =>
        live &&
        setState((current) => ({
          resource,
          status: "error",
          data:
            current.resource === resource && classifyChatError(error) === "unreachable"
              ? current.data
              : undefined,
          error,
        })),
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [load, key, attempt, resource]);
  return state.resource === resource
    ? { status: state.status, data: state.data, error: state.error, retry }
    : { status: "loading", data: undefined, error: undefined, retry };
}
export function useRooms() {
  const { client, trackRooms } = useChat();
  const load = useCallback(() => client.joinedRooms(), [client]);
  const result = useAsync(load);
  useEffect(() => {
    if (result.data) trackRooms(result.data);
  }, [result.data, trackRooms]);
  return result;
}
/**
 * Chats SolidOS registered in the owner's type index (read-only rooms). Read once per client,
 * not on every change: discovery is optional, so a failure only leaves the list out.
 */
export function useSolidOsChats() {
  const { client } = useChat();
  return useAsync(
    useCallback((signal: AbortSignal) => client.solidOsChats({ signal }), [client]),
    false,
  );
}
export function useRoom(url: string) {
  const { client } = useChat();
  return useAsync(useCallback(() => client.room(url), [client, url]));
}
export function useMessages(url: string, since?: string) {
  const { client, acknowledge } = useChat();
  const resource = useMemo(() => ({ client, url }), [client, url]);
  const [paging, setPaging] = useState({ url, pages: 1 });
  const pages = paging.url === url ? paging.pages : 1;
  const result = useAsync(
    useCallback(async () => {
      let before = new Date();
      const all: Message[] = [];
      let next: Date | null = null;
      for (let page = 0; page < pages; page++) {
        const result = await client.messages(url, {
          before,
          ...(since ? { since: new Date(since) } : {}),
        });
        all.push(...result.messages);
        next = result.next;
        if (!next) break;
        before = next;
        // A room quiet for more than a week opens at its last conversation, not on a blank page.
        if (!page && !all.length) {
          const latest = await client.latestMessage(url).catch(() => undefined);
          const at = new Date(latest?.published ?? NaN);
          if (at.getTime() < next.getTime() + 86_400_000) {
            const week = await client.messages(url, {
              before: at,
              ...(since ? { since: new Date(since) } : {}),
            });
            all.push(...week.messages);
            next = week.next;
            if (!next) break;
            before = next;
          }
        }
      }
      const messages = [...new Map(all.map((message) => [message.id, message])).values()].sort(
        (a, b) => (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id),
      );
      return { messages, next };
    }, [client, url, pages, since]),
    true,
    resource,
  );
  useEffect(() => {
    if (result.data)
      acknowledge(new Set(result.data.messages.map((message) => message.id)), result.data.messages);
  }, [result.data, acknowledge]);
  const loadOlder = useCallback(() => setPaging({ url, pages: pages + 1 }), [url, pages]);
  return { ...result, loadOlder };
}
export function useDraft(url: string) {
  const { local } = useChat();
  const draft = useSyncExternalStore(
    local.subscribe,
    () => local.draft(url),
    () => "",
  );
  return [draft, (text: string) => local.setDraft(url, text)] as const;
}
export function useSend(url: string) {
  const chat = useChat();
  return {
    status: "ready" as const,
    data: chat.outbox.filter((item) => item.room === url),
    error: undefined,
    retry: chat.retrySend,
    discard: chat.discard,
    send: (text: string, inReplyTo?: string) => chat.send(url, text, inReplyTo),
  };
}
/**
 * Unread counts and latest messages for the conversation list. One read of each room's last seven
 * days answers both; a room quiet for longer is looked up once per visit, after that read, two
 * rooms at a time and at most `MAX_QUIET_ROOMS` of them. The previous answers stay on screen
 * while a refresh runs.
 */
export function useRoomSummaries(
  rooms: readonly JoinedRoom[] | undefined,
): AsyncResult<Record<string, RoomSummary>> {
  const { client } = useChat();
  const key = JSON.stringify(
    (rooms ?? []).flatMap((room) => ("error" in room ? [] : [[room.url, room.created ?? null]])),
  );
  const result = useAsync(
    useCallback(
      (signal: AbortSignal) =>
        client.roomSummaries(
          (JSON.parse(key) as [string, string | null][]).map(([url, created]) => ({
            url,
            created: created ?? undefined,
          })),
          { signal },
        ),
      [client, key],
    ),
    true,
    client,
  );
  const [quiet, setQuiet] = useState<{ client: ChatClient; found: Record<string, Message> }>();
  const summaries = result.data;
  useEffect(() => {
    if (!summaries) return;
    let live = true;
    const urls = Object.entries(summaries)
      .filter(([, summary]) => !summary.latest && summary.older)
      .map(([url]) => url)
      .slice(0, MAX_QUIET_ROOMS);
    if (!urls.length) return;
    void (async () => {
      const found: Record<string, Message> = {};
      const next = async () => {
        for (let url = urls.shift(); live && url !== undefined; url = urls.shift()) {
          // A preview is optional: a room that cannot be looked up simply shows none.
          const message = await client.latestMessage(url).catch(() => undefined);
          if (message) found[url] = message;
        }
      };
      await Promise.all([next(), next()]);
      if (live) setQuiet({ client, found });
    })();
    return () => {
      live = false;
    };
  }, [client, summaries]);
  const data = useMemo(() => {
    if (!summaries || quiet?.client !== client) return summaries;
    return Object.fromEntries(
      Object.entries(summaries).map(([url, summary]) => {
        const latest = summary.latest ?? quiet.found[url];
        return [url, latest ? { ...summary, latest } : summary];
      }),
    );
  }, [client, summaries, quiet]);
  return { ...result, data };
}
export function useReadPreferences() {
  const { client } = useChat();
  return useAsync(
    useCallback(
      async (): Promise<ReadPreferences> => (await client.preferences.read()).data,
      [client],
    ),
  );
}
/** Whether this room's access still has to be checked against its member list (see local state). */
export function useAccessUnchecked(url: string): boolean {
  const { local } = useChat();
  return useSyncExternalStore(
    local.subscribe,
    () => local.accessUnchecked(url),
    () => false,
  );
}
export function useChatActions() {
  const { client, local, invalidate } = useChat();
  return useMemo(() => {
    /**
     * A change to who is in a room. The room is marked before the first write and kept marked
     * until the outcome is known to be confirmed, so a cancelled dialog or a tab that closes
     * part-way still leaves a prompt to check access.
     */
    async function membership<T>(url: string, change: () => Promise<T>): Promise<T> {
      const marked = local.accessUnchecked(url);
      local.setAccessUnchecked(url, true);
      let confirmed = !marked;
      try {
        return await change();
      } catch (error) {
        if (error instanceof ChatModelError && error.code === "access-unverified")
          confirmed = false;
        throw error;
      } finally {
        // A room already marked stays marked: only a recheck that confirms clears it.
        if (confirmed) local.setAccessUnchecked(url, false);
        // Also after a failure: the member list on the pod may have changed.
        invalidate();
      }
    }
    return {
      status: "ready" as const,
      data: client,
      error: undefined,
      retry: invalidate,
      async join(url: string) {
        await client.join(url);
        window.dispatchEvent(
          new CustomEvent(INVITATIONS_JOINED, { detail: { webId: client.webId } }),
        );
        invalidate();
      },
      addMembers: (url: string, people: readonly string[]) =>
        membership(url, () => client.addMembers(url, people)),
      removeMembers: (url: string, people: readonly string[]) =>
        membership(url, () => client.removeMembers(url, people)),
      async repairAccess(url: string) {
        local.setAccessUnchecked(url, true);
        try {
          const room = await client.repairAccess(url);
          local.setAccessUnchecked(url, false);
          return room;
        } finally {
          invalidate();
        }
      },
      async deleteAttachment(url: string, file: string, moderate = false) {
        try {
          await client.deleteAttachment(url, file, { moderate });
        } finally {
          invalidate();
        }
      },
      async leave(url: string) {
        await client.leave(url);
        dismissRoomInvitations(client.webId, url);
        invalidate();
      },
      async edit(url: string, subject: string, text: string) {
        await client.edit(url, subject, text);
        invalidate();
      },
      async moderate(url: string, subject: string) {
        await client.moderate(url, subject);
        invalidate();
      },
      async remove(url: string, subject: string) {
        await client.remove(url, subject);
        invalidate();
      },
      async react(url: string, subject: string, emoji: string) {
        await client.react(url, subject, emoji);
        invalidate();
      },
      async toTask(url: string, subject: string, task: { title: string; due?: Date }) {
        await client.toTask(url, subject, task);
        invalidate();
      },
      async markRead(url: string, at: Date) {
        await client.preferences.markRead(url, at);
        invalidate();
      },
    };
  }, [client, local, invalidate]);
}
