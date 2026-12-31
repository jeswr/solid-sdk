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
import { appFolderFetch } from "@/lib/app-folder";
import { demoPublicFetch } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { useSuiteEnvironment } from "@/shell/environment";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import {
  ChatClient,
  classifyChatError,
  type JoinedRoom,
  type KnownRoom,
  MAX_QUIET_ROOMS,
  type Message,
  type Room,
  type RoomSummary,
} from "../lib/client";
import {
  blockedUrl,
  ChatModelError,
  formerBlockedUrl,
  type PollInput,
  pollText,
  type ReadPreferences,
  type RoomAboutInput,
  roomSettings,
} from "../lib/model";
import type { SolidOsChanges } from "../lib/model/solid-os-settings";
import { type Blocked, useBlockedPeople } from "./blocked";
import { isContact } from "./contact-people";
import { liveQueueFactory } from "./discard-unsent";
import { LIST_POLL_MS, podFeed, type RoomWatch, watchList, watchRoom } from "./live";
import {
  type AccessMark,
  ChatLocalState,
  dismissRoomInvitations,
  INVITATIONS_JOINED,
  settleRoomDismissal,
} from "./local-state";
import {
  ChatOutbox,
  chatOutboxNamespace,
  formerChatOutboxNamespace,
  type Outgoing,
  type SendDetails,
} from "./outbox";
import { peoplePhotos } from "./people-photos";
import { dropRecording } from "./recorder";
import { unreachable, useRemembered } from "./remembered";
import { RemoteRooms, roomGrantsFor } from "./remote-rooms";

export { LIST_POLL_MS, ROOM_POLL_MS } from "./live";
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
type Grant = NonNullable<Extract<PodSession, { mode: "solid" }>["grantResource"]>;
/**
 * How this session lets the person use their account in a room kept in another pod; undefined
 * where it can't (a demo pod, or an extension that decides for itself which pods it reaches).
 */
export const roomGrantOf = (session: ChatSession): Grant | undefined =>
  session.mode === "solid" ? session.grantResource : undefined;
export interface AsyncResult<T> {
  status: "loading" | "ready" | "error";
  data: T | undefined;
  error: unknown;
  retry: () => void;
}
export type SafetyQuestion = {
  /** Where focus goes when the question closes. */
  returnTo?: (() => HTMLElement | null | undefined) | undefined;
} & (
  | {
      kind: "block";
      webId: string;
      name: string;
      /** The address came from an invitation, which anyone can write. */
      claimed?: boolean;
    }
  | { kind: "blocked-people" }
  | { kind: "report"; room: Room; message: Message; name: string }
);
interface ChatContextValue {
  client: ChatClient;
  local: ChatLocalState;
  session: ChatSession;
  revision: number;
  invalidate: () => void;
  /** How often one room's messages were read again by themselves (see `useRoomUpdates`). */
  roomRevisions: Readonly<Record<string, number>>;
  /** Reads one room's messages again, without the rest of Chat. */
  refreshRoom: (url: string) => void;
  trackRooms: (rooms: JoinedRoom[]) => void;
  /** The open rooms in other pods (see `RemoteRooms`). */
  remote: RemoteRooms;
  /** Bumped whenever a room in another pod is opened or closed. */
  grantRevision: number;
  blocked: Blocked;
  /** The block, unblock or report question on screen (see `SafetyDialogs`). */
  safety: SafetyQuestion | undefined;
  askSafety: (question: SafetyQuestion | undefined) => void;
  outbox: Outgoing[];
  send: (room: string, text: string, inReplyTo?: string, details?: SendDetails) => void;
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new display name keeps the transport.
  const folderFetch = useMemo(
    () => appFolderFetch(session, "chat"),
    [session.fetch, session.storageUrl, session.webId, session.mode],
  );
  const sessionVersion = useOptionalAccounts()?.sessionVersion;
  const grants = roomGrantsFor(
    JSON.stringify([
      sessionVersion ?? null,
      session.mode === "solid" ? (session.accountId ?? null) : session.mode,
      session.webId,
      session.storageUrl,
    ]),
  );
  const local = useMemo(() => new ChatLocalState(session.webId), [session.webId]);
  const client = useMemo(() => {
    const made = new ChatClient(
      folderFetch,
      session.storageUrl,
      session.webId,
      publicFetch,
      session.displayName,
      notify,
      grants,
      session.mode,
    );
    made.inContacts = (person) => isContact(made, person);
    made.mendingNotes = {
      done: (room) => local.roomMended(room),
      finished: (room) => local.setRoomMended(room),
      unsure: (room, open) => {
        if (!local.accessMark(room)) local.setAccessMark(room, open ? "elsewhere" : "unchecked");
      },
    };
    return made;
  }, [
    folderFetch,
    session.storageUrl,
    session.webId,
    publicFetch,
    session.displayName,
    notify,
    grants,
    session.mode,
    local,
  ]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a recording belongs to its account
  useLayoutEffect(() => dropRecording, [session.webId, session.storageUrl]);
  const [revision, setRevision] = useState(0);
  const remote = useMemo(() => new RemoteRooms(client, local), [client, local]);
  const grantRevision = useSyncExternalStore(grants.subscribe, grants.snapshot, grants.snapshot);
  const blocked = useBlockedPeople(client, local);
  const [safety, askSafety] = useState<SafetyQuestion>();
  const { ids: blockedIds, reread: rereadBlocked } = blocked;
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
  const [tracked, setTracked] = useState<readonly string[]>([]);
  // Rooms in other pods are read beside the list, never as part of it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change or a new consent is the trigger
  useEffect(() => {
    remote.refresh(tracked);
  }, [remote, tracked, revision, grantRevision]);
  // Once the list is on screen, so that nothing the person waits for waits for this.
  useEffect(() => {
    if (!tracked.length) return;
    const left = new AbortController();
    void client.mendRooms(left.signal);
    return () => left.abort();
  }, [client, tracked]);
  // Leaving Chat, or the account: let go of everybody's pictures.
  useEffect(() => () => peoplePhotos(client).clear(), [client]);
  const [details, setDetails] = useState(false);
  const [currentRoom, setCurrentRoom] = useState<string>();
  const invalidate = useCallback(() => setRevision((value) => value + 1), []);
  const [roomRevisions, setRoomRevisions] = useState<Readonly<Record<string, number>>>({});
  const refreshRoom = useCallback(
    (url: string) => setRoomRevisions((value) => ({ ...value, [url]: (value[url] ?? 0) + 1 })),
    [],
  );
  // Before the reads below it start, so what they count and preview already leaves them out.
  const applied = useRef<{ client: ChatClient; ids: ReadonlySet<string> }>(undefined);
  useLayoutEffect(() => {
    const before = applied.current;
    applied.current = { client, ids: blockedIds };
    client.setBlocked(blockedIds);
    if (before && before.ids !== blockedIds) invalidate();
  }, [client, blockedIds, invalidate]);
  reread.current = invalidate;
  const trackRooms = useCallback((joined: JoinedRoom[]) => {
    const next = joined.map((room) => room.url);
    if (JSON.stringify(rooms.current) !== JSON.stringify(next)) {
      rooms.current = next;
      setTracked(next);
      window.dispatchEvent(new Event("suite-push-topics-changed"));
    }
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const changed = (url: string) => {
      // Presence changes are handled by the open room. They never change messages or unread counts.
      if (url.endsWith("/typing.ttl")) return;
      if (url === blockedUrl(session.storageUrl) || url === formerBlockedUrl(session.storageUrl))
        rereadBlocked.current();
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
    // A pod on a server tells this page about changes only when the page is returned to.
    const poll =
      session.mode === "demo" && session.subscribe
        ? undefined
        : setInterval(
            () => {
              if (
                !session.subscribe ||
                document.visibilityState === "visible" ||
                // Out of sight is when somebody who asked for alerts needs them.
                client.preferences.snapshot()?.settings.alerts
              )
                invalidate();
            },
            session.subscribe ? LIST_POLL_MS : 30_000,
          );
    return () => {
      unsubscribe?.();
      clearTimeout(timer);
      clearInterval(poll);
    };
  }, [client, session, invalidate, rereadBlocked]);
  // The conversation on screen is looked at by itself, more often.
  const opened = useRef(currentRoom);
  opened.current = currentRoom;
  useEffect(() => {
    if (mode === "demo") return;
    return watchList(
      client,
      () => rooms.current.filter((url) => url !== opened.current),
      invalidate,
    );
  }, [client, mode, invalidate]);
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
      roomRevisions,
      refreshRoom,
      trackRooms,
      remote,
      grantRevision,
      blocked,
      safety,
      askSafety,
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
      roomRevisions,
      refreshRoom,
      trackRooms,
      remote,
      grantRevision,
      blocked,
      safety,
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
  useDateRefresh();
  const value = useContext(Context);
  if (!value) throw new Error("ChatProvider is required");
  return value;
}

export function useAsync<T>(
  load: (signal: AbortSignal) => Promise<T>,
  refresh = true,
  resource: unknown = load,
  /** Reads again when this changes too. */
  also = 0,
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
  const key = refresh ? `${revision} ${also}` : "";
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
  const { client, trackRooms, remote, grantRevision } = useChat();
  const load = useCallback(() => client.joinedRooms(), [client]);
  const result = useRemembered(client, "rooms", useAsync(load), true);
  useEffect(() => {
    if (result.data) trackRooms(result.data);
  }, [result.data, trackRooms]);
  const read = useSyncExternalStore(remote.subscribe, remote.snapshot, remote.snapshot);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the store's own changes are the trigger
  const data = useMemo(
    () => result.data && remote.overlay(result.data),
    [result.data, remote, read, grantRevision],
  );
  return { ...result, data };
}
/** How long the rest of Chat may lag behind the open conversation, which is read by itself. */
const CATCH_UP_MS = 5_000;
/**
 * Keeps the conversation on screen up to date (see `live.ts`). A change there reads its messages
 * again at once, and the rest of Chat a moment later, unless something else has by then.
 */
export function useRoomUpdates(url: string, shown: readonly Message[] | undefined) {
  const { client, local, session, outbox, revision, invalidate, refreshRoom } = useChat();
  const caps = useSuiteEnvironment().SUITE_TEST_CAPS;
  const onScreen = useRef(shown);
  const read = useRef(revision);
  useLayoutEffect(() => {
    onScreen.current = shown;
    read.current = revision;
  }, [shown, revision]);
  const watched = session.mode !== "demo";
  const feed = useMemo(
    () =>
      watched && caps.liveUpdates !== false && client.canOpen(url) ? podFeed(session) : undefined,
    [watched, caps, client, url, session],
  );
  const watch = useRef<RoomWatch>(undefined);
  useEffect(() => {
    if (!watched) return;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const current = watchRoom({
      client,
      url,
      shown: () => onScreen.current,
      canReadTyping: (person) => client.typing.canRead(url, person),
      feed,
      changed: () => {
        refreshRoom(url);
        const before = read.current;
        rest ??= setTimeout(() => {
          rest = undefined;
          if (read.current === before) invalidate();
        }, CATCH_UP_MS);
      },
    });
    watch.current = current;
    let draft = local.draft(url);
    const typing = local.subscribe(() => {
      const next = local.draft(url);
      if (next !== draft) current.stir();
      draft = next;
    });
    return () => {
      typing();
      clearTimeout(rest);
      current.stop();
    };
  }, [client, local, feed, invalidate, refreshRoom, url, watched]);
  const sending = outbox.filter(({ room }) => room === url).length;
  useEffect(() => {
    if (sending) watch.current?.stir();
  }, [sending]);
}
/**
 * Chats SolidOS registered in the owner's type index, including unopened links. Read once per client,
 * not on every change: discovery is optional, so a failure only leaves the list out.
 */
export function useSolidOsChats() {
  const { client } = useChat();
  return useAsync(
    useCallback(
      (signal: AbortSignal) => client.solidOsChats({ signal, includeShared: true }),
      [client],
    ),
    false,
  );
}
export function useRoom(url: string) {
  const { client } = useChat();
  const room = useAsync(useCallback(() => client.room(url), [client, url]));
  // The conversation list has usually read it already; a pod that says no is believed.
  const known = room.status === "loading" || unreachable(room) ? client.knownRoom(url) : undefined;
  return { ...room, data: room.data ?? known };
}
export function useMessages(url: string, since?: string) {
  const { client, acknowledge, roomRevisions } = useChat();
  const resource = useMemo(() => ({ client, url }), [client, url]);
  const [paging, setPaging] = useState({ url, pages: 1 });
  const pages = paging.url === url ? paging.pages : 1;
  const read = useAsync(
    useCallback(
      async (signal: AbortSignal) => {
        let before = new Date();
        const all: Message[] = [];
        let next: Date | null = null;
        for (let page = 0; page < pages; page++) {
          const had = all.length;
          for (;;) {
            const result = await client.messages(url, {
              before,
              ...(since ? { since: new Date(since) } : {}),
            });
            all.push(...result.messages);
            next = result.next;
            if (next) before = next;
            // "Load earlier messages" shows some if there are any: a quiet time is passed over.
            if (!page || !next || all.length > had) break;
            const day = await client.dayBefore(url, next, signal).catch(() => undefined);
            signal.throwIfAborted();
            if (day === undefined) break;
            next = day;
            if (!day) break;
            before = day;
          }
          if (!next) break;
          // A room quiet for more than a week opens at its last conversation, not on a blank page.
          if (!page && !all.length) {
            const latest = await client
              .latestMessage(url, { withBlocked: true })
              .catch(() => undefined);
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
          (a, b) =>
            (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id),
        );
        return { messages, next };
      },
      [client, url, pages, since],
    ),
    true,
    resource,
    roomRevisions[url],
  );
  const result = useRemembered(client, `messages ${url}`, read);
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
  const { outbox, send, retrySend, discard } = useChat();
  // One list until the queue changes: the timeline works out its rows again for a new one.
  const data = useMemo(() => outbox.filter((item) => item.room === url), [outbox, url]);
  return useMemo(
    () => ({
      status: "ready" as const,
      data,
      error: undefined,
      retry: retrySend,
      discard,
      send: (text: string, inReplyTo?: string) => send(url, text, inReplyTo),
    }),
    [data, url, send, retrySend, discard],
  );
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
  const { client, remote } = useChat();
  const key = JSON.stringify(
    (rooms ?? []).flatMap((room) =>
      "error" in room || room.remote ? [] : [[room.url, room.created ?? null]],
    ),
  );
  const answer = useAsync(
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
  const result = useRemembered(client, "summaries", answer, true);
  const read = useSyncExternalStore(remote.subscribe, remote.snapshot, remote.snapshot);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the store's own changes are the trigger
  const elsewhere = useMemo(() => remote.summaries(), [remote, read]);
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
    // One's own pod not answering says nothing about rooms in others.
    if (!summaries) return Object.keys(elsewhere).length ? elsewhere : undefined;
    const found = quiet?.client === client ? quiet.found : {};
    return {
      ...elsewhere,
      ...Object.fromEntries(
        Object.entries(summaries).map(([url, summary]) => {
          const latest = summary.latest ?? found[url];
          return [url, latest ? { ...summary, latest } : summary];
        }),
      ),
    };
  }, [client, summaries, quiet, elsewhere]);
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
/** What still has to be settled about who can open this room (see local state). */
export function useAccessMark(url: string): AccessMark | undefined {
  const { local } = useChat();
  return useSyncExternalStore(
    local.subscribe,
    () => local.accessMark(url),
    () => undefined,
  );
}
/** Whether this room's access still has to be checked against its member list. */
export const useAccessUnchecked = (url: string): boolean => useAccessMark(url) === "unchecked";
/** What a failed change to a room's access leaves to be settled. */
const markAfter = (error: unknown): AccessMark | undefined =>
  error instanceof ChatModelError
    ? {
        "access-unverified": "unchecked" as const,
        "list-changed": "unchecked" as const,
        "access-elsewhere": "elsewhere" as const,
      }[error.code as string]
    : undefined;
export function useChatActions() {
  const { client, local, invalidate, refreshRoom } = useChat();
  return useMemo(() => {
    /**
     * A change to who is in a room. The room is marked before the first write and kept marked
     * until the outcome is known to be confirmed, so a cancelled dialog or a tab that closes
     * part-way still leaves a prompt to check access. Someone who still gets in by a folder's
     * rules leaves a mark of its own, which doesn't stand in the way of adding people.
     */
    async function membership<T>(url: string, change: () => Promise<T>): Promise<T> {
      let mark = local.accessMark(url);
      local.setAccessMark(url, "unchecked");
      try {
        return await change();
      } catch (error) {
        mark = markAfter(error) ?? mark;
        throw error;
      } finally {
        // A room already marked stays marked: only a recheck that confirms clears it.
        local.setAccessMark(url, mark);
        // Also after a failure: the member list on the pod may have changed.
        invalidate();
      }
    }
    async function join(url: string, known?: KnownRoom): Promise<void> {
      await client.join(url);
      if (known) local.setKnownRoom(url, known);
      window.dispatchEvent(
        new CustomEvent(INVITATIONS_JOINED, { detail: { webId: client.webId } }),
      );
      invalidate();
    }
    return {
      status: "ready" as const,
      data: client,
      error: undefined,
      retry: invalidate,
      join: (url: string) => join(url),
      addMembers: (url: string, people: readonly string[]) =>
        membership(url, () => client.addMembers(url, people)),
      removeMembers: (url: string, people: readonly string[]) =>
        membership(url, () => client.removeMembers(url, people)),
      /** `allowed` lets in people the member list has whom the owner never added. */
      async repairAccess(url: string, allowed?: readonly string[]) {
        const mark = local.accessMark(url);
        if (!mark) local.setAccessMark(url, "unchecked");
        try {
          const room = await (allowed
            ? client.repairAccess(url, allowed)
            : client.repairAccess(url));
          local.setAccessMark(url, undefined);
          return room;
        } catch (error) {
          local.setAccessMark(url, markAfter(error) ?? mark ?? "unchecked");
          throw error;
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
      /** Resolves to what puts the room back, under the name it was known by. */
      async leave(url: string): Promise<() => Promise<void>> {
        const known = local.knownRoom(url);
        await client.leave(url);
        local.setKnownRoom(url, undefined);
        dismissRoomInvitations(client.webId, url);
        invalidate();
        // Best effort: until it works, the next inbox check settles it, as before.
        await settleRoomDismissal(client, url).catch(() => undefined);
        return () => join(url, known);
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
      /** `id` and `at` stay the same when it is tried again, so it is never asked twice. */
      async sendPoll(url: string, poll: PollInput, { id, at }: { id: string; at: Date }) {
        await client.send(url, pollText(poll), { id, at, poll });
        invalidate();
      },
      async vote(url: string, subject: string, answers: readonly string[]) {
        try {
          await client.vote(url, subject, answers);
        } finally {
          // Also after a failure: the poll may have been closed or deleted meanwhile.
          refreshRoom(url);
        }
      },
      async closePoll(url: string, subject: string) {
        await client.closePoll(url, subject);
        refreshRoom(url);
      },
      async toTask(url: string, subject: string, task: { title: string; due?: Date }) {
        await client.toTask(url, subject, task);
        invalidate();
      },
      async markRead(url: string, at: Date) {
        // The others wait for this, so it goes beside the marker. It never fails out loud.
        void client.receipts.mark(url, at);
        await client.preferences.markRead(url, at);
        // Where that first read the settings, which say whether receipts are sent.
        void client.receipts.mark(url, at);
        invalidate();
      },
      /** Marks a conversation as read without opening it; resolves to what undoes that. */
      async markAllRead(url: string, latest?: string): Promise<() => Promise<void>> {
        const known = client.preferences.snapshot();
        const before = known?.read.find(({ roomId }) => roomId === url)?.lastRead ?? null;
        const { unread } = roomSettings(known?.settings, url);
        // Another person's clock may be ahead of this one.
        const at = new Date(Math.max(Date.now(), Date.parse(latest ?? "") || 0));
        await client.preferences.markRead(url, at);
        invalidate();
        return async () => {
          await client.preferences.unmarkRead(url, at, before, unread);
          invalidate();
        };
      },
      async setSolidOsDetails(url: string, changes: SolidOsChanges) {
        await client.setSolidOsDetails(url, changes);
        invalidate();
      },
      /** The creator's new name or description for a room. */
      async describeRoom(url: string, about: RoomAboutInput) {
        const room = await client.describeRoom(url, about);
        invalidate();
        return room;
      },
    };
  }, [client, local, invalidate, refreshRoom]);
}
