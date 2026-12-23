// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
"use client";
import {
  Button,
  CountBadge,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingSkeleton,
  renderAsync,
  toast,
} from "@jeswr/suite-ui";
import { MessageSquare, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { AppFrame, AppHeading, useAppShell } from "@/shell/app-frame";
import { AppSession } from "@/shell/app-session";
import {
  classifyChatError,
  formerAttachment,
  type JoinedRoom,
  ownAttachment,
  type Room,
} from "../lib/client";
import { attachmentLabel, personLabel } from "../lib/text";
import {
  ChatProvider,
  useAsync,
  useChat,
  useReadPreferences,
  useRooms,
  useSolidOsChats,
  useUnread,
} from "../state/chat-context";
import { Invitations } from "./invitations";
import { canRemoveMember, DeleteFile, RemoveMember } from "./members";
import { ChatSearchField } from "./search-field";
import { ChatShortcuts } from "./shortcuts";

export function ChatFailure({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorState
      error={classifyChatError(error)}
      actions={{
        retry,
        reload: retry,
        home: "/chat",
        resolveConflict: retry,
        signIn: retry,
        switchAccount: "/chat",
      }}
    />
  );
}
export function useProfile(webId: string) {
  const { client, session } = useChat();
  const [name, setName] = useState("");
  useEffect(() => {
    let active = true;
    setName("");
    if (webId === session.webId) setName(session.displayName);
    else if (webId) void client.profile(webId).then((value) => active && setName(value));
    return () => {
      active = false;
    };
  }, [client, session, webId]);
  return { displayName: name, loading: !name && !!webId };
}
export function PersonName({ webId }: { webId: string }) {
  const { displayName } = useProfile(webId);
  return <>{displayName || (webId ? personLabel(webId) : "Unknown author")}</>;
}
/**
 * One member in the details pane: their profile name, or a plain label while it loads or when
 * the profile has none, never their WebID. Where the host is not already in the label, it is
 * shown under the name so two people with the same name can be told apart.
 */
function MemberRow({ room, webId, actor }: { room: Room; webId: string; actor: string }) {
  const { displayName } = useProfile(webId);
  const name = displayName || personLabel(webId);
  const host = URL.canParse(webId) ? new URL(webId).host : "";
  return (
    <li>
      <strong>{name}</strong>
      {host && !name.includes(host) && <span className="chat-member-host">{host}</span>}
      {canRemoveMember(room, actor, webId) && (
        <RemoveMember room={room} webId={webId} name={name} />
      )}
    </li>
  );
}
export function RoomName({ room }: { room: Room }) {
  const { session } = useChat();
  return room.isDirect ? (
    <PersonName webId={room.members.find((id) => id !== session.webId) ?? session.webId} />
  ) : (
    room.name || "Untitled room"
  );
}
function SidebarRow({ room, count }: { room: Room; count: number }) {
  const path = `/chat/r/${encodeRef(room.url)}`;
  const pathname = useRoutePathname();
  return (
    <li>
      <Link
        href={path}
        aria-current={pathname === path || pathname.startsWith(`${path}/`) ? "page" : undefined}
        className="chat-room-link"
      >
        <span className="chat-avatar" aria-hidden="true">
          {room.isDirect ? "@" : room.name.slice(0, 1).toUpperCase() || "#"}
        </span>
        <span className="chat-room-label">
          <RoomName room={room} />
        </span>
        {count > 0 && <CountBadge count={count} />}
      </Link>
    </li>
  );
}
export function ChatEmpty() {
  const inShell = useAppShell();
  return (
    <div className="chat-state">
      <AppHeading {...(inShell ? { className: "sr-only" } : {})}>Chat</AppHeading>
      <h2 className="sr-only">Conversations</h2>
      <EmptyState
        title="No conversations yet"
        body="Make a little space for a conversation. Your messages live in your pod."
        icon={<MessageSquare aria-hidden="true" />}
        primaryAction={
          <Button asChild>
            <Link href="/chat/new">Start a room</Link>
          </Button>
        }
      />
    </div>
  );
}
/**
 * Chats made in SolidOS elsewhere in the pod, found through its type index, that are not in the
 * joined list. They open read-only. Nothing shows while loading or when discovery fails: it is
 * optional, and the joined rooms carry their own states.
 */
function SolidOsChats({ joined }: { joined: readonly JoinedRoom[] | undefined }) {
  const found = useSolidOsChats();
  const known = new Set((joined ?? []).map((room) => room.url));
  const rooms = (found.data ?? []).filter((room) => !known.has(room.url));
  if (!rooms.length) return null;
  return (
    <section>
      <h2>Made in SolidOS</h2>
      <ul>
        {rooms.map((room) => (
          <SidebarRow key={room.url} room={room} count={0} />
        ))}
      </ul>
      <p className="chat-hint">Read them here; reply in SolidOS.</p>
    </section>
  );
}
function Sidebar() {
  const rooms = useRooms();
  const unread = useUnread();
  return (
    <nav className="chat-sidebar" aria-label="Conversations">
      <ChatSearchField />
      <Button asChild className="chat-new-room">
        <Link href="/chat/new">
          <Plus aria-hidden="true" size={18} />
          New room
        </Link>
      </Button>
      <Invitations />
      {renderAsync({
        loading: !rooms.data && rooms.status === "loading" && (
          <LoadingSkeleton preset="list" count={3} />
        ),
        error: rooms.status === "error" && <ChatFailure error={rooms.error} retry={rooms.retry} />,
        children: (
          <>
            {[false, true].map((direct) => (
              <section key={String(direct)}>
                <h2>{direct ? "Direct messages" : "Rooms"}</h2>
                <ul>
                  {rooms.data?.map((room) =>
                    "error" in room
                      ? !direct && (
                          <li key={room.url} className="chat-broken-room">
                            <Link href={`/chat/r/${encodeRef(room.url)}`}>Unavailable room</Link>
                          </li>
                        )
                      : room.isDirect === direct && (
                          <SidebarRow
                            key={room.url}
                            room={room}
                            count={unread.data?.[room.url] ?? 0}
                          />
                        ),
                  )}
                </ul>
                {rooms.data?.length === 0 && (
                  <p className="chat-hint">
                    {direct ? "Start a direct message with someone." : "Create a room to begin."}
                  </p>
                )}
              </section>
            ))}
          </>
        ),
      })}
      <SolidOsChats joined={rooms.data} />
      {unread.status === "error" && rooms.data && rooms.data.length > 0 && (
        <p className="chat-hint">
          Unread counts unavailable.{" "}
          <Button variant="ghost" size="sm" onClick={unread.retry}>
            Retry unread counts
          </Button>
        </p>
      )}
    </nav>
  );
}
function Details({ url }: { url: string }) {
  const { client, setDetails, session } = useChat();
  const inShell = useAppShell();
  const room = useAsync(useCallback(() => client.room(url), [client, url]));
  const files = useAsync(useCallback(() => client.files(url), [client, url]));
  return (
    <div className="chat-details">
      {!inShell && (
        <div className="chat-details-heading">
          <h2>Conversation details</h2>
          <IconButton label="Close details" variant="ghost" onClick={() => setDetails(false)}>
            <X size={18} aria-hidden="true" />
          </IconButton>
        </div>
      )}
      <h3>Members</h3>
      {room.status === "error" ? (
        <ChatFailure error={room.error} retry={room.retry} />
      ) : (
        <ul>
          {room.data?.members.map((webId) => (
            <MemberRow key={webId} room={room.data as Room} webId={webId} actor={session.webId} />
          ))}
        </ul>
      )}
      <h3>Files</h3>
      {files.status === "error" ? (
        <ChatFailure error={files.error} retry={files.retry} />
      ) : files.status === "loading" && !files.data ? (
        <LoadingSkeleton preset="list" count={2} />
      ) : files.data?.length ? (
        <ul>
          {files.data.map((file) => (
            <li key={file}>
              <Link href={`/drive/p/${encodeRef(file)}`}>{attachmentLabel(file)}</Link>
              {room.data && ownAttachment(room.data, session.webId, file) ? (
                <DeleteFile room={room.data} file={file} />
              ) : (
                room.data &&
                formerAttachment(room.data, session.webId, file) && (
                  <DeleteFile room={room.data} file={file} moderate />
                )
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>No files in this room.</p>
      )}
    </div>
  );
}
/** The pod account whose Chat last mounted in this tab: toasts are global and outlive a remount. */
let toastAccount: string | undefined;
/** A toast raised for one pod account must not stay on screen under the next. */
export function useAccountToasts(webId: string, storageUrl: string) {
  useEffect(() => {
    const identity = JSON.stringify([webId, storageUrl]);
    if (toastAccount !== undefined && toastAccount !== identity) toast.dismiss();
    toastAccount = identity;
  }, [webId, storageUrl]);
}
function Chrome({ children }: { children: ReactNode }) {
  const { details, setDetails, currentRoom, session } = useChat();
  const inShell = useAppShell();
  useAccountToasts(session.webId, session.storageUrl);
  return (
    <AppFrame
      app="chat"
      context={!inShell && <span className="chat-app-title">Chat</span>}
      sidebar={<Sidebar />}
      details={currentRoom && details ? <Details url={currentRoom} /> : undefined}
      detailsTitle="Conversation details"
      {...(currentRoom ? { detailsOpen: details } : {})}
      onDetailsOpenChange={setDetails}
      onDetailsClose={() => setDetails(false)}
    >
      <ChatShortcuts />
      {children}
    </AppFrame>
  );
}
export function ChatApp({ children }: { children: ReactNode }) {
  return (
    <AppSession name="Chat" className="chat-state" retry>
      {(session) => (
        <ChatProvider session={session}>
          <Chrome>{children}</Chrome>
        </ChatProvider>
      )}
    </AppSession>
  );
}

export function ChatLanding() {
  const rooms = useRooms();
  const preferences = useReadPreferences();
  const router = useRouter();
  const ready = rooms.status === "ready" && preferences.status === "ready";
  const joined = rooms.data ?? [];
  const mostRecent = [...(preferences.data ?? [])]
    .filter((marker) => joined.some((room) => room.url === marker.roomId))
    .sort((a, b) => (b.lastRead ?? -Infinity) - (a.lastRead ?? -Infinity))[0]?.roomId;
  const target = mostRecent ?? joined[0]?.url;
  useEffect(() => {
    if (ready && target) router.replace(`/chat/r/${encodeRef(target)}`);
  }, [router, ready, target]);
  if (rooms.status === "error") return <ChatFailure error={rooms.error} retry={rooms.retry} />;
  if (preferences.status === "error")
    return <ChatFailure error={preferences.error} retry={preferences.retry} />;
  return ready && !target ? (
    <ChatEmpty />
  ) : (
    <LoadingSkeleton preset="list" label="Loading conversations" />
  );
}
