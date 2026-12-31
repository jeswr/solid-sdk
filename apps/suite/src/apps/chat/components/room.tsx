// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Label,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { ArrowLeft, CloudOff, MoreHorizontal, Star, UserPlus } from "lucide-react";
import Link from "next/link";
import { notFound, usePathname, useSearchParams } from "next/navigation";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { decodeIdentifierRef, decodeRef, encodeIdentifierRef, encodeRef } from "@/lib/refs";
import { matchRouteParams } from "@/lib/route-params";
import { AppHeading } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { RequiresOnline } from "@/shell/sync/requires-online";
import { classifyChatError, type Message, remoteRoom, roomTitle } from "../lib/client";
import { messageDay, messageResource, roomContainer } from "../lib/model";
import { solidOsResource } from "../lib/model/long-chat";
import { messagePreview, personLabel } from "../lib/text";
import { threadRoots } from "../lib/timeline";
import {
  useChat,
  useChatActions,
  useMessages,
  useReadPreferences,
  useRoom,
  useRooms,
  useRoomUpdates,
  useSend,
} from "../state/chat-context";
import { readPastDay, usePastMessages } from "../state/past-messages";
import { unreachable } from "../state/remembered";
import { useSeen } from "../state/seen";
import { useTyping } from "../state/typing";
import { useConversationTitle } from "../state/unread-title";
import { AddPeopleDialog } from "./add-people";
import { useArrival } from "./arrival";
import { ChatAvatar, directPartner, RoomAvatar } from "./avatar";
import { ChatFailure, PersonName, RoomName, useProfile } from "./chat-app";
import { Composer } from "./composer";
import { ConversationMenuItems } from "./conversation-menu";
import { focusMessage } from "./message-focus";
import { PastBar } from "./past-messages";
import { PersonMenu } from "./person-menu";
import { RemoteFailure, RoomGate, roomHost } from "./remote-room";
import { openRoom, RoomLink } from "./room-link";
import { UnblockButton } from "./safety";
import { starredHref } from "./starred";
import { ThreadPane } from "./thread";
import { Timeline } from "./timeline";
import { TypingNow } from "./typing";
import { AccessCheck } from "./who-else";

const MESSAGE_ACTIONS = '[aria-label="Message actions"]';
/** A message somebody is doing something with, and whether they chose it in the thread pane. */
interface Chosen {
  message: Message;
  inThread: boolean;
}
function TaskDialog({
  message,
  inThread,
  url,
  onClose,
}: Chosen & {
  url: string;
  onClose: () => void;
}) {
  const actions = useChatActions();
  const [title, setTitle] = useState(() => messagePreview(message.content, url));
  const [due, setDue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        className="chat-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusMessage(message.id, { inThread, part: MESSAGE_ACTIONS });
        }}
      >
        <DialogHeader>
          <DialogTitle>Turn into task</DialogTitle>
          <DialogDescription>
            Give this message a task title and an optional due date.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSaving(true);
            setError("");
            void actions
              .toTask(url, message.id, {
                title: title.trim(),
                ...(due ? { due: new Date(`${due}T12:00:00Z`) } : {}),
              })
              .then(
                () => {
                  toast.success("Task created");
                  onClose();
                },
                () => setError("Couldn't create the task. Try again."),
              )
              .finally(() => setSaving(false));
          }}
        >
          <Label htmlFor={`${id}-title`}>Task title</Label>
          <Input
            dir="auto"
            id={`${id}-title`}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            required
          />
          <Label htmlFor={`${id}-due`}>Due date (optional)</Label>
          <Input
            id={`${id}-due`}
            type="date"
            value={due}
            onChange={(event) => setDue(event.target.value)}
          />
          {error && <p role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={!title.trim() || saving}>
              {saving ? "Creating…" : "Create task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function MemberAvatar({ webId }: { webId: string }) {
  const { displayName } = useProfile(webId);
  const name = displayName || personLabel(webId);
  return (
    <li title={name}>
      <PersonMenu webId={webId} name={name} className="chat-member">
        <ChatAvatar id={webId} name={name} small />
        <span className="sr-only">{name}</span>
      </PersonMenu>
    </li>
  );
}
/** The person in a direct message, as the way to what can be done with them. */
function DirectAvatar({ webId, children }: { webId: string; children: ReactNode }) {
  const { displayName } = useProfile(webId);
  const name = displayName || personLabel(webId);
  return (
    <PersonMenu webId={webId} name={name} direct>
      {children}
      <span className="sr-only">{name}</span>
    </PersonMenu>
  );
}
/** Shown where the conversation list is a page of its own rather than a sidebar. */
function BackLink() {
  return (
    <RoomLink href="/chat" className="chat-back" aria-label="Back to conversations">
      <ArrowLeft className="suite-rtl-mirror" size={20} aria-hidden="true" />
    </RoomLink>
  );
}
/** One line for a conversation shown as it was last read. What is written meanwhile is queued. */
function AwayNote({
  offline,
  writes,
  retry,
}: {
  offline: boolean;
  writes: boolean;
  retry: () => void;
}) {
  return (
    <div className="chat-away" role="status">
      <CloudOff size={14} aria-hidden="true" />
      <span>
        {offline ? "Offline" : "Can't reach your storage"}
        {writes && ". Messages you write are kept and sent later."}
      </span>
      {!offline && (
        <Button variant="link" size="sm" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}
/** Days of a room's history a thread loads from the day it started. */
const THREAD_HISTORY_DAYS = 7;
/** Weeks a thread opened from a reply may read while following it to its first message. */
const THREAD_HISTORY_HOPS = 3;
/** How long a read of a thread's own weeks counts as current. */
const THREAD_HISTORY_FRESH_MS = 60_000;
/** The route of a room, or of one of its threads. */
export function roomHref(url: string, thread?: string): string {
  const room = `/chat/r/${encodeRef(url)}`;
  return thread === undefined ? room : `${room}/t/${encodeIdentifierRef(thread)}`;
}
const DAY_MS = 86400000;
/** The least time between two writes of how far a room has been read. */
export const READ_SAVE_MS = 3_000;
/**
 * Whether days lie unread between the weeks read for a thread (`[from, to)` in UTC days) and the
 * room history loaded so far. `next` is the paging cursor: the newest day not loaded yet, or
 * null when the history is loaded back to the room's first day.
 */
export function threadGap(weeks: readonly (readonly [number, number])[], next: Date | null) {
  if (!weeks.length || !next) return false;
  const sorted = [...weeks].sort((a, b) => a[0] - b[0]);
  let end = (sorted[0] as readonly [number, number])[1];
  for (const [from, to] of sorted) {
    if (from > end) return true;
    end = Math.max(end, to);
  }
  return next.getTime() + DAY_MS > end;
}
/** Whether `id` is loaded but the first message of the thread it belongs to is not. */
function startsUnloaded(loaded: readonly Message[], id: string): boolean {
  const byId = new Map(loaded.map((message) => [message.id, message]));
  let current = byId.get(id);
  for (let step = 0; step < loaded.length && current?.inReplyTo !== undefined; step++) {
    const parent = byId.get(current.inReplyTo);
    if (!parent) return true;
    current = parent;
  }
  return false;
}
export function RoomView({
  url,
  messageId,
  thread,
  day,
}: {
  url: string;
  /** Opens the conversation at that day instead of its latest messages. */
  day?: string | undefined;
  messageId?: string | undefined;
  /** The open thread's first message; null when the thread link was not valid. */
  thread?: string | null | undefined;
}) {
  const { session, client, local, blocked, details, setDetails, setCurrentRoom } = useChat();
  const room = useRoom(url);
  const named = room.data;
  const partnerProfile = useProfile((named?.isDirect && directPartner(named, session.webId)) || "");
  useConversationTitle(named && (partnerProfile.displayName || roomTitle(named)));
  const joined = useRooms();
  const messages = useMessages(url, room.data?.created);
  useRoomUpdates(url, messages.data?.messages);
  const send = useSend(url);
  const seen = useSeen(room.data, messages.data?.messages);
  const typing = useTyping(url, messages.data?.messages);
  const actions = useChatActions();
  const composer = useRef<() => void>(null);
  const [editing, setEditing] = useState<Message>();
  const [deleting, setDeleting] = useState<Chosen>();
  /** The message the question was about, while the question goes away. */
  const asked = useRef<Chosen & { deleted?: boolean }>(undefined);
  const [said, setSaid] = useState("");
  const [deleteModeration, setDeleteModeration] = useState(false);
  const [task, setTask] = useState<Chosen>();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  // Adding people here started and was never confirmed: the creator is asked to check access.
  const [deleteError, setDeleteError] = useState("");
  const read = useRef(0);
  const readSaved = useRef(0);
  const saveRead = useRef<() => void>(undefined);
  const [renderedAt, setRenderedAt] = useState(0);
  const historyRequest = useRef(false);
  // A linked message or thread that isn't loaded yet is looked for in older pages.
  const seek = messageId ?? thread ?? undefined;
  const jump = useRef({ seek, pages: 0, cursor: "" });
  const [exhausted, setExhausted] = useState<string>();
  // An old day, or an old message a link names, is read where it is instead of from today back.
  const past = usePastMessages(
    url,
    { day, message: thread === undefined && exhausted === messageId ? messageId : undefined },
    room.data?.created,
  );
  const pastReply = past?.data?.reply;
  useEffect(() => {
    if (pastReply && messageId !== undefined) openRoom(roomHref(url, messageId), { replace: true });
  }, [pastReply, messageId, url]);
  const isJoined = joined.data?.some((room) => room.url === url);
  // The read position when the room opened, kept while it stays open so the "New messages"
  // line does not vanish as soon as the room is marked read. A room joined from here was already
  // on screen, so it gets no such line.
  const preferences = useReadPreferences();
  const [opened, setOpened] = useState<{ lastRead: number | null | undefined }>();
  useEffect(() => {
    if (opened || joined.status === "loading" || preferences.status === "loading") return;
    const marker = preferences.data?.find((marker) => marker.roomId === url);
    setOpened({
      lastRead: isJoined && preferences.data ? (marker?.lastRead ?? null) : undefined,
    });
  }, [opened, joined.status, isJoined, preferences.status, preferences.data, url]);
  // Older messages on screen say nothing about whether the latest have been read.
  const looksBack = useRef(false);
  looksBack.current = !!past;
  // Until it is known where to open the room, nothing on screen counts as read.
  const onRendered = useCallback(
    (at: number) => {
      if (opened && !looksBack.current) setRenderedAt((known) => Math.max(known, at));
    },
    [opened],
  );
  const offline = useConnectionState() !== "online";
  const [cutOff, setCutOff] = useState(false);
  const failed = [room, messages, joined].some(unreachable);
  // Stays while the next attempt is on its way, so the note does not come and go with each one.
  useEffect(() => {
    if (failed) setCutOff(true);
    else if ([room, messages, joined].every(({ status }) => status !== "loading")) setCutOff(false);
  }, [failed, room, messages, joined]);
  const away = offline || failed || cutOff;
  // LongChat uses the server's access rules. Its list of participants is not a grant.
  const member = room.data?.solidOs || room.data?.members.includes(session.webId);
  useEffect(() => {
    setCurrentRoom(url);
    // Leaving the room (to search or a new chat) drops its details toggle (#620 F5).
    return () => setCurrentRoom((current) => (current === url ? undefined : current));
  }, [url, setCurrentRoom]);
  useEffect(() => {
    if (jump.current.seek !== seek) {
      jump.current = { seek, pages: 0, cursor: "" };
    }
    if (!seek || !messages.data || messages.status !== "ready") return;
    if (messages.data.messages.some((message) => message.id === seek)) return;
    const cursor = messages.data.next?.toISOString();
    if (!cursor || jump.current.pages >= 4) {
      setExhausted(seek);
      return;
    }
    // A paging render can still expose the previous snapshot. Consume each cursor once.
    if (jump.current.cursor === cursor) return;
    jump.current.cursor = cursor;
    jump.current.pages++;
    historyRequest.current = true;
    messages.loadOlder();
  }, [seek, messages.data, messages.status, messages.loadOlder]);
  // A link to a reply opens the thread it belongs to, which shows the reply in context.
  const linkedReply =
    messageId !== undefined &&
    thread === undefined &&
    messages.data?.messages.find((message) => message.id === messageId)?.inReplyTo !== undefined;
  useEffect(() => {
    if (linkedReply && messageId !== undefined)
      openRoom(roomHref(url, messageId), { replace: true });
  }, [linkedReply, messageId, url]);
  // A thread that started before the loaded history loads the week it started in itself, so an
  // old thread opens with its first message and its first replies.
  const [threadHistory, setThreadHistory] = useState<{
    thread: string;
    messages: Message[];
    /** The weeks read, as `[from, to)` in UTC days. */
    weeks: [number, number][];
  }>();
  const refreshed = messages.data;
  // The same goes for a loaded reply whose first message is not loaded (a link to a recent reply
  // in an old thread).
  const orphan = typeof thread === "string" && startsUnloaded(refreshed?.messages ?? [], thread);
  const needsHistory = typeof thread === "string" && (exhausted === thread || orphan);
  // The loaded message the read starts from: a change to what it answers changes what is read.
  const anchor =
    typeof thread === "string"
      ? refreshed?.messages.find(({ id }) => id === thread)?.inReplyTo
      : undefined;
  const [threadReload, setThreadReload] = useState(0);
  // Closing a thread leaves the reader at the message it started from.
  const openThread = useRef<string>(undefined);
  useEffect(() => {
    const root = openThread.current;
    if (thread !== undefined || root === undefined) return;
    openThread.current = undefined;
    if (document.activeElement && document.activeElement !== document.body) return;
    focusMessage(root, { part: ".chat-thread-summary" });
  }, [thread]);
  // The thread's own weeks are read when the thread opens. A timeline refresh (every send,
  // notification or poll) reads them again when the last read failed, or is over a minute old,
  // so an edit, delete or reaction on an old message still shows.
  const threadRead = useRef<{ key: string; settled: boolean; at: number }>(undefined);
  useEffect(() => {
    if (typeof thread !== "string") {
      threadRead.current = undefined;
      return;
    }
    if (!needsHistory || !refreshed) return;
    const key = JSON.stringify([thread, anchor ?? null, threadReload]);
    const last = threadRead.current;
    if (last?.key === key && last.settled && Date.now() - last.at < THREAD_HISTORY_FRESH_MS) return;
    threadRead.current = { key, settled: false, at: 0 };
    const controller = new AbortController();
    void (async () => {
      const found = new Map<string, Message>();
      const weeks: [number, number][] = [];
      let settled = true;
      // Opened from a reply, the message it answers names the day to read next (bounded).
      let target = thread;
      for (let hop = 0; hop < THREAD_HISTORY_HOPS; hop++) {
        const since = messageDay(target);
        if (!since) break;
        try {
          const page = await client.messages(url, {
            since,
            before: new Date(since.getTime() + (THREAD_HISTORY_DAYS - 1) * DAY_MS),
            days: THREAD_HISTORY_DAYS,
            signal: controller.signal,
          });
          for (const message of page.messages) found.set(message.id, message);
          weeks.push([since.getTime(), since.getTime() + THREAD_HISTORY_DAYS * DAY_MS]);
        } catch {
          settled = false;
          break;
        }
        let first = found.get(target) ?? refreshed.messages.find(({ id }) => id === target);
        for (let step = 0; step < found.size && first?.inReplyTo !== undefined; step++) {
          const parent = found.get(first.inReplyTo);
          if (!parent) break;
          first = parent;
        }
        if (first?.inReplyTo === undefined) break;
        target = first.inReplyTo;
      }
      if (controller.signal.aborted) return;
      threadRead.current = { key, settled, at: Date.now() };
      setThreadHistory({ thread, messages: [...found.values()], weeks });
    })();
    return () => controller.abort();
  }, [client, needsHistory, refreshed, thread, url, anchor, threadReload]);
  useArrival(url, !!room.data, () => document.querySelector<HTMLElement>(".chat-room-name"));
  const onScreen = useRef<string>(undefined);
  useLayoutEffect(() => {
    onScreen.current = url;
    return () => {
      onScreen.current = undefined;
    };
  }, [url]);
  // Only mark the visible snapshot read while this tab has the user's attention.
  // A monotonic local fence prevents preference notifications causing a write loop.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const mark = (now = false) => {
      clearTimeout(timer);
      if (
        document.visibilityState !== "visible" ||
        !document.hasFocus() ||
        !isJoined ||
        !messages.data ||
        !room.data ||
        offline
      )
        return;
      const at = renderedAt;
      if (at <= read.current) return;
      // Reading down a long list moves this with every scroll: one write covers a few seconds.
      const wait = readSaved.current + READ_SAVE_MS - Date.now();
      if (wait > 0 && !now) {
        timer = setTimeout(mark, wait);
        return;
      }
      read.current = at;
      readSaved.current = Date.now();
      void actions.markRead(url, new Date(at)).catch((error: unknown) => {
        read.current = 0;
        if (classifyChatError(error) !== "unreachable")
          toast.error("Couldn't save your read position");
      });
    };
    const again = () => mark();
    saveRead.current = () => mark(true);
    mark();
    addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearTimeout(timer);
      removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [actions, url, isJoined, messages.data, room.data, renderedAt, offline]);
  useEffect(() => () => saveRead.current?.(), []);
  const notice = (
    <p
      key="message-notice"
      className="chat-message-notice sr-only"
      role="status"
      aria-atomic="true"
    >
      {said}
    </p>
  );
  // Every state shares this wrapper, so the notice above stays one element for a screen reader,
  // and opening a thread does not mount the room again and lose the reader's place.
  const split = (pane: ReactNode, side?: ReactNode) => (
    <div className="chat-room-split" data-thread={side ? "" : undefined}>
      {pane}
      {side}
    </div>
  );
  const failure = (error: unknown, retry: () => void) =>
    client.canOpen(url) ? (
      <ChatFailure error={error} retry={retry} />
    ) : (
      <RemoteFailure url={url} error={error} retry={retry} />
    );
  if (!room.data && room.status === "loading")
    return split(
      <div className="chat-room">
        <header className="chat-room-header">
          <BackLink />
        </header>
        {notice}
        <LoadingSkeleton preset="list" label="Opening conversation" />
      </div>,
    );
  if (!room.data)
    return split(
      <div className="chat-state">
        {notice}
        {failure(room.error, room.retry)}
        <Composer
          url={url}
          send={send.send}
          editing={undefined}
          onEdit={setEditing}
          lastOwn={undefined}
          disabledReason="The room couldn't be loaded. Retry to send a message."
        />
      </div>,
    );
  const data = room.data;
  const restricted = data.memberContainers?.length === 0;
  // Only what is in one's own pod is one's own to run, whatever a room elsewhere says.
  const runs = !data.remote && data.creator === session.webId;
  const canModerate = runs && data.memberContainers !== undefined;
  const partner = data.isDirect ? directPartner(data, session.webId) : undefined;
  const blockedPartner = partner && blocked.ids.has(partner) ? partner : undefined;
  // The list of rooms can't be read just now: a room open here is taken to be in it.
  const inList = isJoined || (away && !joined.data);
  const preview = !!data.solidOs && !isJoined;
  const canWrite = !preview && inList && !!member && !blockedPartner;
  /** Messages are there and may not be read, as opposed to a pod that doesn't answer. */
  const unread = messages.status === "error" && !offline && !unreachable(messages);
  /** The note says it already; a pod elsewhere that doesn't answer has its own message. */
  const noted = (result: Parameters<typeof unreachable>[0]) =>
    offline || (!data.remote && unreachable(result));
  const retryAll = () => {
    for (const result of [room, messages, joined, preferences])
      if (result.status === "error") result.retry();
  };
  const canRewrite = data.solidOs
    ? !preview
    : data.creator === session.webId ||
      !!data.memberContainers?.some((member) => member.owner === session.webId);
  const list = messages.data?.messages ?? [];
  const view = past ?? messages;
  // A delivered send stays in the outbox until the timeline rereads it; the shortcut must reach
  // it meanwhile. Reread messages win, so a later edit or delete is never shadowed.
  const lastOwn = [
    ...new Map(
      [...send.data.filter((item) => !item.status), ...list].map((message) => [
        message.id,
        message,
      ]),
    ).values(),
  ]
    .filter((message) => message.author === session.webId && !message.deleted && !message.poll)
    .sort(
      (a, b) => (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id),
    )
    .at(-1);
  /** What is written while looking back belongs with the latest messages: go there. */
  const sendHere = (text: string) => {
    send.send(text);
    written();
  };
  const written = () => {
    // Whoever answers has read what was new.
    setOpened({ lastRead: undefined });
    // A voice message can take a while to upload: someone may be elsewhere by then.
    if (past && onScreen.current === url) openRoom(roomHref(url), { replace: true });
  };
  const attach = (file: File) => client.attach(url, file);
  const detach = (address: string) => client.deleteAttachment(url, address);
  /** Between two people a quoted line is enough of a reply, with no thread to open. */
  const quote = (message: Message) => {
    setEditing(undefined);
    local.setDraft(
      url,
      `> ${messagePreview(message.content, url)}\n\n${local.draft(url).trimStart()}`,
    );
    composer.current?.();
  };
  const confirmDelete = (message: Message, inThread = false) => {
    setDeleteError("");
    setSaid("");
    setDeleteModeration(message.author !== session.webId);
    asked.current = { message, inThread };
    setDeleting(asked.current);
  };
  // The thread pane also sees the thread's own week; the room's timeline stays continuous.
  const own = threadHistory && threadHistory.thread === thread ? threadHistory.messages : undefined;
  const threadList = own?.length
    ? [...new Map([...own, ...list].map((message) => [message.id, message])).values()].sort(
        (a, b) => (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id),
      )
    : list;
  const threadRoot =
    typeof thread === "string" ? (threadRoots(threadList).get(thread) ?? thread) : undefined;
  const rootMessage = threadList.find((message) => message.id === threadRoot);
  if (threadRoot !== undefined) openThread.current = threadRoot;
  const threadState =
    thread === null
      ? "invalid"
      : restricted
        ? "restricted"
        : rootMessage && rootMessage.inReplyTo === undefined
          ? "ready"
          : messages.status === "error" || (needsHistory ? own : rootMessage)
            ? "missing"
            : "loading";
  const roomPane = (
    <div className="chat-room">
      <header className="chat-room-header">
        <BackLink />
        {data.isDirect ? (
          <DirectAvatar webId={directPartner(data, session.webId)}>
            <RoomAvatar room={data} />
          </DirectAvatar>
        ) : (
          <RoomAvatar room={data} />
        )}
        <div className="chat-room-heading">
          <AppHeading>
            {/* The name leads to who is in it and what was shared, as in any messenger. */}
            <button
              type="button"
              className="chat-room-name"
              title="Conversation details"
              aria-expanded={details}
              onClick={() => setDetails(!details)}
            >
              <RoomName room={data} />
            </button>
          </AppHeading>
          {!data.isDirect && (
            <>
              <ul
                className="chat-members"
                aria-label={`${data.members.length} ${data.members.length === 1 ? "member" : "members"}`}
              >
                {data.members.slice(0, 4).map((member) => (
                  <MemberAvatar key={member} webId={member} />
                ))}
                {data.members.length > 4 && <li>+{data.members.length - 4}</li>}
              </ul>
              <p className="chat-member-count">
                {data.members.length} {data.members.length === 1 ? "member" : "members"}
              </p>
            </>
          )}
          {data.remote && <p className="chat-hint">Kept at {roomHost(url)}</p>}
        </div>
        {runs && data.memberContainers !== undefined && !data.isDirect && (
          <RequiresOnline>
            <IconButton label="Add people" variant="ghost" onClick={() => setAdding(true)}>
              <UserPlus size={18} aria-hidden="true" />
            </IconButton>
          </RequiresOnline>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Conversation options" variant="ghost">
              <MoreHorizontal size={18} aria-hidden="true" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" aria-label="Conversation options">
            <ConversationMenuItems room={data} joined={inList} />
            {inList && (
              <DropdownMenuItem asChild>
                <Link href={starredHref(url)}>
                  <Star size={16} aria-hidden="true" />
                  Starred messages
                </Link>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {!adding && runs && data.memberContainers !== undefined && <AccessCheck url={url} />}
      {(offline || (away && !data.remote)) && (
        <AwayNote writes={canWrite} offline={offline} retry={retryAll} />
      )}
      {room.status === "error" && !noted(room) && failure(room.error, room.retry)}
      {messages.status === "error" &&
        !noted(messages) &&
        // One pod that doesn't answer is one problem, not two.
        (!data.remote || room.status !== "error") &&
        failure(messages.error, messages.retry)}
      {notice}
      {restricted || (!messages.data && messages.status === "error" && !away) ? (
        <div className="chat-timeline" />
      ) : !messages.data && !away ? (
        <LoadingSkeleton preset="list" label="Loading messages" />
      ) : (
        <Timeline
          key={past ? "past" : "latest"}
          url={url}
          room={data.solidOs ? undefined : data}
          messages={view.data?.messages ?? []}
          messageId={past ? past.data?.landed : messageId}
          {...(past ? {} : { historyLoading: historyRequest })}
          outgoing={past ? [] : send.data}
          loading={view.status === "loading" && !!view.data}
          hasOlder={!!view.data?.next}
          blank={
            past
              ? ""
              : messages.data
                ? undefined
                : "Messages show here once Chat can reach this conversation again."
          }
          canRewrite={canRewrite}
          canModerate={canModerate}
          readOnly={preview}
          direct={data.isDirect}
          onRendered={onRendered}
          loadOlder={view.loadOlder}
          onEdit={setEditing}
          onDelete={confirmDelete}
          onTask={(message) => setTask({ message, inThread: false })}
          retry={send.retry}
          discard={send.discard}
          onThread={preview ? undefined : (root) => openRoom(roomHref(url, root))}
          onQuote={data.isDirect && canWrite && !unread ? quote : undefined}
          lastRead={past ? undefined : opened?.lastRead}
          seen={seen}
        />
      )}
      {past && <PastBar past={past} onLatest={() => openRoom(roomHref(url), { replace: true })} />}
      {joined.status === "error" && joined.data && !noted(joined) && (
        <ChatFailure error={joined.error} retry={joined.retry} />
      )}
      {joined.status === "error" && !joined.data && !away ? (
        <ChatFailure error={joined.error} retry={joined.retry} />
      ) : preview ? (
        <div className="chat-join">
          <p>This chat was made in SolidOS. Add it to reply if you have permission.</p>
          <Button
            disabled={busy || joined.status !== "ready"}
            onClick={() => {
              setBusy(true);
              void actions
                .join(url)
                .catch(() => toast.error("Couldn't add this chat to your list"))
                .finally(() => setBusy(false));
            }}
          >
            {busy ? "Adding…" : "Add to my chats"}
          </Button>
        </div>
      ) : !inList || !member ? (
        <div className="chat-join">
          <p>
            {!member
              ? isJoined
                ? "This account is not a member. Ask the room creator for posting access."
                : "You can't join because this account is not a member of this room. Ask the room creator to add you."
              : "Join this conversation to keep it in your room list."}
          </p>
          <Button
            disabled={
              busy || isJoined || joined.status !== "ready" || room.status !== "ready" || !member
            }
            onClick={() => {
              setBusy(true);
              void actions
                .join(url)
                .catch(() => toast.error("Couldn't join this room"))
                .finally(() => setBusy(false));
            }}
          >
            {busy ? "Joining…" : "Join room"}
          </Button>
        </div>
      ) : blockedPartner ? (
        <div className="chat-join">
          <p>
            You blocked <PersonName webId={blockedPartner} />. Unblock them to write here.
          </p>
          <UnblockButton webId={blockedPartner} name={personLabel(blockedPartner)} />
        </div>
      ) : (
        <>
          {data.solidOs && (
            <p className="chat-hint">
              Messages sent here are unsigned and appear in red in SolidOS. Chat does not check
              signatures. Earlier versions stay on the pod.
            </p>
          )}
          {!past && <TypingNow people={typing.people} />}
          <Composer
            url={url}
            room={data}
            focus={composer}
            send={sendHere}
            onTyping={typing.onTyping}
            attach={attach}
            detach={detach}
            poll={
              data.memberContainers?.some(({ owner }) => owner === session.webId)
                ? async (input, attempt) => {
                    await actions.sendPoll(url, input, attempt);
                    if (onScreen.current === url) written();
                  }
                : undefined
            }
            editing={editing}
            onEdit={setEditing}
            lastOwn={canRewrite ? lastOwn : undefined}
            disabledReason={
              !member
                ? "You aren't a member of this room. Ask its creator for posting access."
                : unread
                  ? "Messages couldn't be loaded. Retry to send a message."
                  : undefined
            }
          />
        </>
      )}
      <AlertDialog
        open={!!deleting}
        onOpenChange={(open) => !open && !busy && setDeleting(undefined)}
      >
        <AlertDialogContent
          className="chat-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const { message, inThread, deleted } = asked.current ?? {};
            // A deleted message stays in its place, without the button that led here.
            if (message)
              focusMessage(message.id, {
                inThread: !!inThread,
                ...(deleted ? {} : { part: MESSAGE_ACTIONS }),
              });
            // Said once the question is gone: until then the page behind it is not read.
            if (deleted) setSaid(deleteModeration ? "Message removed" : "Message deleted");
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteModeration ? "Remove message?" : "Delete message?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {data.solidOs
                ? "The chat will show a deletion. The original text stays on the pod."
                : "The message text will be replaced with “Message deleted”. Replies keep their place. This can't be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && <p role="alert">{deleteError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                if (!deleting) return;
                setBusy(true);
                void (
                  deleting.message.author === session.webId
                    ? actions.remove(url, deleting.message.id)
                    : actions.moderate(url, deleting.message.id)
                )
                  .then(
                    () => {
                      asked.current = { ...deleting, deleted: true };
                      setDeleting(undefined);
                    },
                    (error) =>
                      setDeleteError(
                        classifyChatError(error) === "forbidden"
                          ? "You don't have access"
                          : "Couldn't delete the message. Try again.",
                      ),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Deleting…" : deleteModeration ? "Remove message" : "Delete message"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {task && <TaskDialog {...task} url={url} onClose={() => setTask(undefined)} />}
      {adding && (
        <AddPeopleDialog
          room={data}
          onClose={() => {
            setAdding(false);
            room.retry();
          }}
        />
      )}
    </div>
  );
  return split(
    roomPane,
    thread !== undefined && (
      <ThreadPane
        key={threadRoot ?? ""}
        url={url}
        room={data}
        root={threadRoot ?? ""}
        messageId={thread ?? undefined}
        messages={restricted ? [] : threadList}
        seen={seen}
        outgoing={restricted ? [] : send.data}
        state={threadState}
        partial={
          !!own?.length && threadGap(threadHistory?.weeks ?? [], messages.data?.next ?? null)
        }
        loadOlder={messages.loadOlder}
        reload={needsHistory ? () => setThreadReload((value) => value + 1) : undefined}
        canRewrite={canRewrite}
        canModerate={canModerate}
        disabledReason={
          preview
            ? "Add this chat to reply."
            : !inList || !member
              ? "Join this room to reply."
              : blockedPartner
                ? "You blocked this person. Unblock them to reply."
                : unread
                  ? "Messages couldn't be loaded. Retry to send a message."
                  : undefined
        }
        send={send.send}
        attach={attach}
        detach={detach}
        onDelete={(message) => confirmDelete(message, true)}
        onTask={(message) => setTask({ message, inThread: true })}
        retry={send.retry}
        discard={send.discard}
        onClose={() => openRoom(roomHref(url))}
      />
    ),
  );
}
/**
 * Reads the room (and thread) refs on the client so the native export's placeholder pages work
 * too. Chat's own layout renders it, so opening or closing a thread keeps the room mounted.
 */
export function RoomPageRoute() {
  const pathname = usePathname();
  // Not the router's own parameters: `openRoom` changes the address without it.
  const params = (matchRouteParams("/chat/r/[ref]/t/[msgRef]", pathname ?? "") ??
    matchRouteParams("/chat/r/[ref]", pathname ?? "")) as
    | { ref: string; msgRef?: string }
    | undefined;
  if (!params) {
    if (!pathname || pathname.split("/").includes("__"))
      return (
        <div className="chat-state" role="status">
          Opening this conversation…
        </div>
      );
    notFound();
  }
  return <RoomRoute reference={params.ref} thread={params.msgRef} />;
}
export function RoomRoute({
  reference,
  thread,
}: {
  reference: string;
  thread?: string | undefined;
}) {
  return (
    <Suspense>
      <RoomRouteContent reference={reference} thread={thread} />
    </Suspense>
  );
}
function RoomRouteContent({
  reference,
  thread: threadReference,
}: {
  reference: string;
  thread?: string | undefined;
}) {
  const search = useSearchParams();
  const messageReference = search.get("message");
  const { client } = useChat();
  let url: string;
  let messageId: string | undefined;
  try {
    // A room elsewhere in one's own pod still opens; one in another pod has to be in the
    // chat/rooms/<slug>/ form an invitation uses (see RoomGate).
    url = roomContainer(decodeRef(reference));
    // One spelling of the address, so what is asked about is exactly what is opened.
    url = remoteRoom(url, client.storageUrl) ?? url;
  } catch {
    return (
      <div className="chat-state" role="alert">
        <AppHeading>This room link isn't valid</AppHeading>
        <p>Ask the sender to copy the invite link again.</p>
        <RoomLink href="/chat">Back to Chat</RoomLink>
      </div>
    );
  }
  // A malformed message hint must never invalidate an otherwise usable room link.
  try {
    if (messageReference) messageId = decodeIdentifierRef(messageReference);
  } catch {
    messageId = undefined;
  }
  // A thread names a message of this room; any other link opens the room with a notice.
  let thread: string | null | undefined;
  if (threadReference !== undefined) {
    try {
      thread = decodeIdentifierRef(threadReference);
      if (thread.includes("/chat.ttl#")) solidOsResource(url, thread);
      else messageResource(url, thread);
    } catch {
      thread = null;
    }
  }
  return (
    <RoomGate key={url} url={url}>
      <RoomView
        url={url}
        messageId={messageId}
        thread={thread}
        day={readPastDay(search.get("on"))}
      />
    </RoomGate>
  );
}
