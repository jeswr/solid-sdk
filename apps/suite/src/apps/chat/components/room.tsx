// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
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
  IconButton,
  Input,
  Label,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { Copy, Info, MessageSquare, UserPlus } from "lucide-react";
import { notFound, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useId, useRef, useState } from "react";
import { decodeIdentifierRef, decodeRef, encodeIdentifierRef, encodeRef } from "@/lib/refs";
import { useRouteParams } from "@/lib/route-params";
import { AppHeading, useAppShell } from "@/shell/app-frame";
import type { Message } from "../lib/client";
import { messageResource, roomContainer } from "../lib/model";
import { threadRoots } from "../lib/timeline";
import {
  useChat,
  useChatActions,
  useMessages,
  useReadPreferences,
  useRoom,
  useRooms,
  useSend,
} from "../state/chat-context";
import { AddPeopleDialog } from "./add-people";
import { ChatFailure, RoomName, useProfile } from "./chat-app";
import { Composer } from "./composer";
import { ThreadPane } from "./thread";
import { Timeline } from "./timeline";

function TaskDialog({
  message,
  url,
  onClose,
}: {
  message: Message;
  url: string;
  onClose: () => void;
}) {
  const actions = useChatActions();
  const [title, setTitle] = useState(message.content);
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
          const article = [...document.querySelectorAll<HTMLElement>("[data-message-id]")].find(
            (node) => node.dataset.messageId === message.id,
          );
          (
            article?.querySelector<HTMLButtonElement>('[aria-label="Message actions"]') ?? article
          )?.focus();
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
  const name = displayName || webId;
  return (
    <li className="chat-member" title={name}>
      <span aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
      <span className="sr-only">{name}</span>
    </li>
  );
}
/** The route of a room, or of one of its threads. */
export function roomHref(url: string, thread?: string): string {
  const room = `/chat/r/${encodeRef(url)}`;
  return thread === undefined ? room : `${room}/t/${encodeIdentifierRef(thread)}`;
}
export function RoomView({
  url,
  messageId,
  thread,
}: {
  url: string;
  messageId?: string | undefined;
  /** The open thread's first message; null when the thread link was not valid. */
  thread?: string | null | undefined;
}) {
  const router = useRouter();
  const room = useRoom(url);
  const joined = useRooms();
  const messages = useMessages(url, room.data?.created);
  const send = useSend(url);
  const actions = useChatActions();
  const { session, client, details, setDetails, setCurrentRoom } = useChat();
  const inShell = useAppShell();
  const [editing, setEditing] = useState<Message>();
  const [deleting, setDeleting] = useState<Message>();
  const [deleteModeration, setDeleteModeration] = useState(false);
  const [task, setTask] = useState<Message>();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const read = useRef(0);
  const [renderedAt, setRenderedAt] = useState(0);
  const [messageNotice, setMessageNotice] = useState("");
  const historyRequest = useRef(false);
  // A linked message or thread that isn't loaded yet is looked for in older pages.
  const seek = messageId ?? thread ?? undefined;
  const jump = useRef({ seek, pages: 0, cursor: "" });
  const [exhausted, setExhausted] = useState<string>();
  // The read position when the room opened, kept while it stays open so the "New messages"
  // line does not vanish as soon as the room is marked read.
  const preferences = useReadPreferences();
  const [openedRead, setOpenedRead] = useState<number | null>();
  useEffect(() => {
    if (openedRead === undefined && preferences.data)
      setOpenedRead(preferences.data.find((marker) => marker.roomId === url)?.lastRead ?? null);
  }, [openedRead, preferences.data, url]);
  const readKnown = openedRead !== undefined || preferences.status === "error";
  const member = room.data?.members.includes(session.webId);
  const isJoined = joined.data?.some((room) => room.url === url);
  useEffect(() => {
    setCurrentRoom(url);
  }, [url, setCurrentRoom]);
  useEffect(() => {
    if (jump.current.seek !== seek) {
      jump.current = { seek, pages: 0, cursor: "" };
      setMessageNotice("");
    }
    if (!seek || !messages.data || messages.status !== "ready") return;
    if (messages.data.messages.some((message) => message.id === seek)) {
      setMessageNotice("");
      return;
    }
    const cursor = messages.data.next?.toISOString();
    if (!cursor || jump.current.pages >= 4) {
      setExhausted(seek);
      if (messageId) setMessageNotice("This message couldn't be found in the loaded history.");
      return;
    }
    // A paging render can still expose the previous snapshot. Consume each cursor once.
    if (jump.current.cursor === cursor) return;
    jump.current.cursor = cursor;
    jump.current.pages++;
    historyRequest.current = true;
    messages.loadOlder();
  }, [seek, messageId, messages.data, messages.status, messages.loadOlder]);
  // Only mark the visible snapshot read while this tab has the user's attention.
  // A monotonic local fence prevents preference notifications causing a write loop.
  useEffect(() => {
    const mark = () => {
      if (
        document.visibilityState !== "visible" ||
        !document.hasFocus() ||
        !isJoined ||
        !messages.data ||
        !room.data ||
        !readKnown
      )
        return;
      const at = renderedAt;
      if (at <= read.current) return;
      read.current = at;
      void actions.markRead(url, new Date(at)).catch(() => {
        read.current = 0;
        toast.error("Couldn't save your read position");
      });
    };
    mark();
    addEventListener("focus", mark);
    document.addEventListener("visibilitychange", mark);
    return () => {
      removeEventListener("focus", mark);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [actions, url, isJoined, messages.data, room.data, renderedAt, readKnown]);
  const copy = () => {
    void navigator.clipboard.writeText(client.inviteLink(url, location.origin)).then(
      () => toast.success("Invite link copied"),
      () => toast.error("Couldn't copy invite link"),
    );
  };
  const notice = (
    <p key="message-notice" className="chat-message-notice" role="status" aria-atomic="true">
      {messageNotice}
    </p>
  );
  if (!room.data && room.status === "loading")
    return (
      <div className="chat-room">
        {notice}
        <LoadingSkeleton preset="list" label="Opening conversation" />
      </div>
    );
  if (!room.data)
    return (
      <div className="chat-state">
        {notice}
        <ChatFailure error={room.error} retry={room.retry} />
        <Composer
          url={url}
          send={send.send}
          editing={undefined}
          onEdit={setEditing}
          lastOwn={undefined}
          disabledReason="The room couldn't be loaded. Retry to send a message."
        />
      </div>
    );
  const data = room.data;
  const canModerate = data.memberContainers !== undefined && data.creator === session.webId;
  const canRewrite =
    data.creator === session.webId ||
    !!data.memberContainers?.some((member) => member.owner === session.webId);
  const list = messages.data?.messages ?? [];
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
    .filter((message) => message.author === session.webId && !message.deleted)
    .sort(
      (a, b) => (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id),
    )
    .at(-1);
  const attach = (file: File) => client.attach(url, file);
  const confirmDelete = (message: Message) => {
    setDeleteError("");
    setDeleteModeration(message.author !== session.webId);
    setDeleting(message);
  };
  const threadRoot =
    typeof thread === "string" ? (threadRoots(list).get(thread) ?? thread) : undefined;
  const rootMessage = list.find((message) => message.id === threadRoot);
  const threadState =
    thread === null
      ? "invalid"
      : rootMessage && rootMessage.inReplyTo === undefined
        ? "ready"
        : rootMessage || exhausted === thread || messages.status === "error"
          ? "missing"
          : "loading";
  const roomPane = (
    <div className="chat-room">
      <header className="chat-room-header">
        <span className="chat-room-symbol" aria-hidden="true">
          <MessageSquare size={22} />
        </span>
        <div className="chat-room-heading">
          <AppHeading>
            <RoomName room={data} />
          </AppHeading>
          <ul className="chat-members" aria-label={`${data.members.length} members`}>
            {data.members.slice(0, 4).map((member) => (
              <MemberAvatar key={member} webId={member} />
            ))}
            {data.members.length > 4 && <li>+{data.members.length - 4}</li>}
          </ul>
          {!session.subscribe && <p className="chat-hint">Updates every 30 s</p>}
        </div>
        {data.creator === session.webId &&
          data.memberContainers !== undefined &&
          !data.isDirect && (
            <IconButton label="Add people" variant="ghost" onClick={() => setAdding(true)}>
              <UserPlus size={18} aria-hidden="true" />
            </IconButton>
          )}
        <IconButton label="Copy invite link" variant="ghost" onClick={copy}>
          <Copy size={18} aria-hidden="true" />
        </IconButton>
        {isJoined && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void actions
                .leave(url)
                .catch(() => toast.error("Couldn't leave this room"))
                .finally(() => setBusy(false));
            }}
          >
            Leave room
          </Button>
        )}
        {!inShell && (
          <IconButton
            label={details ? "Hide details" : "Show details"}
            variant="ghost"
            aria-pressed={details}
            onClick={() => setDetails(!details)}
          >
            <Info size={20} aria-hidden="true" />
          </IconButton>
        )}
      </header>
      {room.status === "error" && <ChatFailure error={room.error} retry={room.retry} />}
      {messages.status === "error" && <ChatFailure error={messages.error} retry={messages.retry} />}
      {notice}
      {!messages.data && messages.status === "error" ? (
        <div className="chat-timeline" />
      ) : !messages.data ? (
        <LoadingSkeleton preset="list" label="Loading messages" />
      ) : (
        <Timeline
          url={url}
          messages={list}
          messageId={messageId}
          historyLoading={historyRequest}
          outgoing={send.data}
          loading={messages.status === "loading"}
          hasOlder={!!messages.data.next}
          canRewrite={canRewrite}
          canModerate={canModerate}
          onRendered={setRenderedAt}
          loadOlder={messages.loadOlder}
          onEdit={setEditing}
          onDelete={confirmDelete}
          onTask={setTask}
          retry={send.retry}
          discard={send.discard}
          onThread={(root) => router.push(roomHref(url, root))}
          lastRead={isJoined ? openedRead : undefined}
        />
      )}
      {joined.status === "error" && joined.data && (
        <ChatFailure error={joined.error} retry={joined.retry} />
      )}
      {joined.status === "error" && !joined.data ? (
        <ChatFailure error={joined.error} retry={joined.retry} />
      ) : !isJoined || !member ? (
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
      ) : (
        <Composer
          url={url}
          send={send.send}
          attach={attach}
          editing={editing}
          onEdit={setEditing}
          lastOwn={canRewrite ? lastOwn : undefined}
          disabledReason={
            !member
              ? "You aren't a member of this room. Ask its creator for posting access."
              : messages.status === "error"
                ? "Messages couldn't be loaded. Retry to send a message."
                : undefined
          }
        />
      )}
      <AlertDialog
        open={!!deleting}
        onOpenChange={(open) => !open && !busy && setDeleting(undefined)}
      >
        <AlertDialogContent className="chat-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteModeration ? "Remove message?" : "Delete message?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              The message text will be replaced with “Message deleted”. Replies keep their place.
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
                  deleting.author === session.webId
                    ? actions.remove(url, deleting.id)
                    : actions.moderate(url, deleting.id)
                )
                  .then(
                    () => setDeleting(undefined),
                    () => setDeleteError("Couldn't delete the message. Try again."),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Deleting…" : deleteModeration ? "Remove message" : "Delete message"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {task && <TaskDialog message={task} url={url} onClose={() => setTask(undefined)} />}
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
  if (thread === undefined) return roomPane;
  return (
    <div className="chat-room-split">
      {roomPane}
      <ThreadPane
        key={threadRoot ?? ""}
        url={url}
        root={threadRoot ?? ""}
        messages={list}
        outgoing={send.data}
        state={threadState}
        canRewrite={canRewrite}
        canModerate={canModerate}
        disabledReason={
          !isJoined || !member
            ? "Join this room to reply."
            : messages.status === "error"
              ? "Messages couldn't be loaded. Retry to send a message."
              : undefined
        }
        send={send.send}
        attach={attach}
        onDelete={confirmDelete}
        onTask={setTask}
        retry={send.retry}
        discard={send.discard}
        onClose={() => router.push(roomHref(url))}
      />
    </div>
  );
}
/**
 * Reads the room (and thread) refs on the client so the native export's placeholder pages work
 * too. It renders in the room's layout, so opening or closing a thread keeps the room mounted.
 */
export function RoomPageRoute() {
  const threadParams = useRouteParams<{ ref: string; msgRef?: string }>("/chat/r/[ref]/t/[msgRef]");
  const roomParams = useRouteParams<{ ref: string; msgRef?: string }>("/chat/r/[ref]");
  const pathname = usePathname();
  const params = threadParams?.msgRef !== undefined ? threadParams : roomParams;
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
  const messageReference = useSearchParams().get("message");
  const { client } = useChat();
  let url: string;
  let messageId: string | undefined;
  try {
    // Ordinary room links keep the pod-scope check below; only inbox Offers use the stricter
    // chat/rooms/<slug>/ normaliser, so existing rooms elsewhere in the pod still open.
    url = roomContainer(decodeRef(reference));
  } catch {
    return (
      <div className="chat-state" role="alert">
        <AppHeading>This room link isn't valid</AppHeading>
        <p>Ask the sender to copy the invite link again.</p>
        <a href="/chat">Back to Chat</a>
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
      messageResource(url, thread);
    } catch {
      thread = null;
    }
  }
  if (!client.canOpen(url))
    return (
      <div className="chat-state" role="alert">
        <AppHeading>This conversation is in another pod</AppHeading>
        <p>
          This conversation is in another pod. Opening conversations in other pods arrives with
          sign-in.
        </p>
        <a href="/chat">Back to Chat</a>
      </div>
    );
  return <RoomView key={url} url={url} messageId={messageId} thread={thread} />;
}
