// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  CountBadge,
  EmptyState,
  Label,
  LoadingSkeleton,
  renderAsync,
  Switch,
} from "@jeswr/suite-ui";
import { BellOff, ChevronRight, MessageSquare, Pin, Plus } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { CreateButton } from "@/components/create-button";
import { encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { AppHeading } from "@/shell/app-frame";
import { desktopPermission, requestDesktopPermission } from "@/shell/notifications/desktop";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import {
  classifyChatError,
  isClosedRoom,
  type JoinedRoom,
  type Room,
  type RoomSummary,
  type UnreadableRoom,
} from "../lib/client";
import { type RoomSettings, roomSettings } from "../lib/model";
import { messagePreview, shortWhen } from "../lib/text";
import { useDesktopAlerts } from "../state/alerts";
import { useChat, useRoomSummaries, useRooms, useSolidOsChats } from "../state/chat-context";
import { unreachable } from "../state/remembered";
import { useChangeSettings, useChatPreferences } from "../state/settings";
import { useUnreadTitle } from "../state/unread-title";
import { ChatAvatar, RoomAvatar } from "./avatar";
import { ChatFailure, PersonName, RoomName } from "./chat-app";
import { Invitations } from "./invitations";
import { ReopenRooms, roomHost } from "./remote-room";
import { RoomLink } from "./room-link";
import { BlockedPeopleEntry, useHiddenRoom } from "./safety";

/** The newest thing said in a room, whether or not the pod has it yet. */
interface Latest {
  author: string | undefined;
  content: string;
  published: string;
}
const MINUTE = 60_000;
/** The current minute, so "Yesterday" and today's times stay right on an open page. */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), MINUTE);
    return () => clearInterval(timer);
  }, []);
  return now;
}
/** "You: " for one's own words, a first name in a room, and nothing for the person written to. */
function Preview({ room, latest }: { room: Room; latest: Latest }) {
  const { session } = useChat();
  return (
    <>
      {latest.author === session.webId
        ? "You: "
        : !room.isDirect && (
            <>
              <PersonName webId={latest.author ?? ""} first />:{" "}
            </>
          )}
      {messagePreview(latest.content, room.url)}
    </>
  );
}
function ConversationRow({
  room,
  unread = 0,
  latest,
  settings,
  now,
}: {
  room: Room;
  unread?: number;
  latest?: Latest | undefined;
  settings?: RoomSettings | undefined;
  now: Date;
}) {
  const path = `/chat/r/${encodeRef(room.url)}`;
  const pathname = useRoutePathname();
  return (
    <li>
      <RoomLink
        href={path}
        aria-current={pathname === path || pathname.startsWith(`${path}/`) ? "page" : undefined}
        className="chat-room-link"
        data-unread={unread > 0 && !settings?.muted ? "" : undefined}
      >
        <RoomAvatar room={room} />
        <span className="chat-room-text">
          <span className="chat-room-line">
            <span className="chat-room-label">
              <RoomName room={room} />
            </span>
            {settings?.pinned && <Pin className="chat-room-mark" size={14} aria-label="Pinned" />}
            {settings?.muted && <BellOff className="chat-room-mark" size={14} aria-label="Muted" />}
            {latest && (
              <time className="chat-room-time" dateTime={latest.published}>
                {shortWhen(new Date(latest.published), now)}
              </time>
            )}
          </span>
          {room.remote && <span className="chat-room-host">Kept at {roomHost(room.url)}</span>}
          {(latest || unread > 0) && (
            <span className="chat-room-line">
              <span className="chat-room-preview">
                {latest && <Preview room={room} latest={latest} />}
              </span>
              {unread > 0 && <CountBadge count={unread} />}
            </span>
          )}
        </span>
      </RoomLink>
    </li>
  );
}
/** A joined room that shows no messages for now, and why. */
function UnreadableRow({ room }: { room: UnreadableRoom }) {
  const { client, outbox } = useChat();
  const own = client.canOpen(room.url);
  const host = roomHost(room.url);
  const name = room.known?.name || (own ? "Unavailable room" : `Conversation at ${host}`);
  const unsent = outbox.some((item) => item.room === room.url && item.status === "failed");
  const category = classifyChatError(room.error);
  const state = own
    ? undefined
    : isClosedRoom(room)
      ? `Kept at ${host}`
      : room.error === undefined
        ? "Opening…"
        : category === "unreachable"
          ? `${host} isn't answering`
          : category === "reauth" || category === "forbidden"
            ? `${host} didn't let you in`
            : "Couldn't be opened";
  return (
    <li className={own ? "chat-broken-room" : undefined}>
      <RoomLink
        href={`/chat/r/${encodeRef(room.url)}`}
        className={own ? undefined : "chat-room-link"}
      >
        {own ? (
          name
        ) : (
          <>
            <ChatAvatar
              id={room.known?.partner ?? room.url}
              name={name}
              room={!room.known?.partner}
            />
            <span className="chat-room-text">
              <span className="chat-room-label">{name}</span>
              <span className="chat-room-preview">
                {state}
                {unsent && " · Message not sent"}
              </span>
            </span>
          </>
        )}
      </RoomLink>
    </li>
  );
}
/** Unread messages that ask for attention: not those of a muted or archived conversation. */
function useRoomSignals(
  rooms: readonly Room[],
  summaries: Record<string, RoomSummary> | undefined,
) {
  const settings = useChatPreferences()?.settings;
  useDesktopAlerts(rooms, summaries);
  useUnreadTitle(
    rooms.reduce((total, { url }) => {
      const { muted, archived } = roomSettings(settings, url);
      return muted || archived ? total : total + (summaries?.[url]?.unread ?? 0);
    }, 0),
  );
}
/** The rooms the list can show. */
function useListedRooms() {
  const rooms = useRooms();
  const hidden = useHiddenRoom();
  const joined = useMemo(
    () => (rooms.data ?? []).filter((room): room is Room => !("error" in room) && !hidden(room)),
    [rooms.data, hidden],
  );
  return { rooms, hidden, joined };
}
function Watch() {
  const { rooms, joined } = useListedRooms();
  useRoomSignals(joined, useRoomSummaries(rooms.data).data);
  return null;
}
/** Listens for new messages where the list is not on screen to do it, for whoever wants alerts. */
export function BackgroundWatch() {
  const wanted = useChatPreferences()?.settings.alerts;
  return wanted && desktopPermission() === "granted" ? <Watch /> : null;
}
/** Asks the browser only when it is switched on here. */
function AlertsSwitch() {
  const id = useId();
  const settings = useChatPreferences()?.settings;
  const { change } = useChangeSettings();
  const needsConnection = useNeedsConnection();
  const [permission, setPermission] = useState(desktopPermission);
  const [busy, setBusy] = useState(false);
  if (permission === "unsupported" || !settings) return null;
  const set = async (on: boolean) => {
    const allowed = on ? await requestDesktopPermission() : permission;
    setPermission(allowed);
    if (!on || allowed === "granted") await change((now) => ({ ...now, alerts: on }));
  };
  return (
    <div className="chat-alerts">
      <Switch
        id={id}
        checked={settings.alerts && permission === "granted"}
        disabled={busy || permission === "denied" || needsConnection.disabled}
        aria-describedby={`${id}-hint`}
        onCheckedChange={(on) => {
          setBusy(true);
          void set(on).finally(() => setBusy(false));
        }}
      />
      <Label htmlFor={id}>Desktop alerts</Label>
      <p className="chat-hint" id={`${id}-hint`}>
        {permission === "denied"
          ? "Your browser blocks alerts from this site. Allow them in its settings first."
          : "For new messages, while Chat is open in the background."}
      </p>
    </div>
  );
}
/** Newest conversation first; one with no known message sorts by when it was made. */
export function sortConversations(
  rooms: readonly Room[],
  latest: (room: Room) => Latest | undefined,
): Room[] {
  const at = (room: Room) => {
    const time = Date.parse(latest(room)?.published ?? room.created ?? "");
    return Number.isNaN(time) ? 0 : time;
  };
  return [...rooms].sort((a, b) => at(b) - at(a) || (a.url < b.url ? -1 : 1));
}
/**
 * Chats made in SolidOS elsewhere in the pod, found through its type index, that are not in the
 * joined list. They open read-only. Nothing shows while loading or when discovery fails: it is
 * optional, and the joined rooms carry their own states.
 */
function SolidOsChats({ joined, now }: { joined: readonly JoinedRoom[] | undefined; now: Date }) {
  const found = useSolidOsChats();
  const known = new Set((joined ?? []).map((room) => room.url));
  const rooms = (found.data ?? []).filter((room) => !known.has(room.url));
  if (!rooms.length) return null;
  return (
    <section>
      <h2>Made in SolidOS</h2>
      <ul>
        {rooms.map((room) => (
          <ConversationRow key={room.url} room={room} now={now} />
        ))}
      </ul>
      <p className="chat-hint">Read them here; reply in SolidOS.</p>
    </section>
  );
}
function Conversations({ page }: { page: boolean }) {
  const { outbox } = useChat();
  const { rooms, hidden, joined } = useListedRooms();
  const summaries = useRoomSummaries(rooms.data);
  // The page already says so at the top; trying again would not help.
  const offline = useConnectionState() !== "online";
  const settings = useChatPreferences()?.settings;
  useRoomSignals(joined, summaries.data);
  const now = useMinute();
  const sorted = useMemo(() => {
    const newest = new Map<string, Latest>();
    const offer = (room: string, message: Latest) => {
      const current = newest.get(room);
      if (!current || Date.parse(message.published) >= Date.parse(current.published))
        newest.set(room, message);
    };
    for (const [url, { latest }] of Object.entries(summaries.data ?? {}))
      if (latest?.published)
        offer(url, {
          author: latest.author,
          content: latest.content,
          published: latest.published,
        });
    // A message on its way shows at once, as it does in the room.
    for (const item of outbox)
      if (item.published)
        offer(item.room, {
          author: item.author,
          content: item.content,
          published: item.published,
        });
    return sortConversations(joined, (room) => newest.get(room.url)).map((room) => ({
      room,
      latest: newest.get(room.url),
      unread: (summaries.data?.[room.url] as RoomSummary | undefined)?.unread ?? 0,
      settings: roomSettings(settings, room.url),
    }));
  }, [joined, summaries.data, outbox, settings]);
  const row = (entry: (typeof sorted)[number]) => (
    <ConversationRow key={entry.room.url} {...entry} now={now} />
  );
  const listed = sorted.filter((entry) => !entry.settings.archived);
  const archived = sorted.filter((entry) => entry.settings.archived);
  const unreadable = (rooms.data ?? []).filter(
    (room): room is UnreadableRoom => "error" in room && !hidden(room),
  );
  const closed = unreadable.filter(isClosedRoom);
  const broken = unreadable.filter((room) => !closed.includes(room));
  return (
    <>
      {/* On a phone the page has the round button of the other apps instead. */}
      <Button asChild className={page ? "chat-new-room chat-new-room-page" : "chat-new-room"}>
        <RoomLink href="/chat/new">
          <Plus aria-hidden="true" size={18} />
          New conversation
        </RoomLink>
      </Button>
      <Invitations />
      {renderAsync({
        loading: !rooms.data && rooms.status === "loading" && (
          <LoadingSkeleton preset="list" count={3} />
        ),
        error: rooms.status === "error" && !(rooms.data && unreachable(rooms)) && (
          <ChatFailure error={rooms.error} retry={rooms.retry} />
        ),
        children: (
          <section>
            <h2 className="sr-only">Conversations</h2>
            {rooms.data?.length === 0 ? (
              page ? (
                <EmptyState
                  title="No conversations yet"
                  body="Message one person or start a room for a group. Your messages live in your pod."
                  icon={<MessageSquare aria-hidden="true" />}
                />
              ) : (
                <p className="chat-hint">Your rooms and direct messages show here.</p>
              )
            ) : (
              <ul>
                {listed.filter((entry) => entry.settings.pinned).map(row)}
                {listed.filter((entry) => !entry.settings.pinned).map(row)}
                {broken.map((room) => (
                  <UnreadableRow key={room.url} room={room} />
                ))}
              </ul>
            )}
          </section>
        ),
      })}
      {archived.length > 0 && (
        <details className="chat-archived">
          <summary>
            <ChevronRight size={16} aria-hidden="true" />
            Archived ({archived.length})
          </summary>
          <ul>{archived.map(row)}</ul>
        </details>
      )}
      {closed.length > 0 && (
        <section className="chat-closed-rooms">
          <h2>In other pods</h2>
          <ul>
            {closed.map((room) => (
              <UnreadableRow key={room.url} room={room} />
            ))}
          </ul>
          <p className="chat-hint">
            Chat asks before it opens these with your account, once each time you start it.
          </p>
          <ReopenRooms rooms={closed.map((room) => room.url)} />
        </section>
      )}
      <SolidOsChats joined={rooms.data} now={now} />
      {rooms.data && unreachable(rooms) ? (
        <p className="chat-hint" role="status">
          Can't reach your storage. This is the list as it was last read.
        </p>
      ) : (
        summaries.status === "error" &&
        !offline &&
        joined.length > 0 && (
          <p className="chat-hint">
            Couldn't check for new messages.{" "}
            <Button variant="ghost" size="sm" onClick={summaries.retry}>
              Try again
            </Button>
          </p>
        )
      )}
      <BlockedPeopleEntry />
      {joined.length > 0 && <AlertsSwitch />}
    </>
  );
}
/** The conversation list as the app's sidebar. */
export function ConversationsNav() {
  return (
    <nav className="chat-sidebar" aria-label="Conversations">
      <Conversations page={false} />
    </nav>
  );
}
/** The conversation list as the page itself, where there is no room for a sidebar. */
export function ConversationsPage() {
  return (
    <div className="chat-list-page">
      <AppHeading className="sr-only">Chat</AppHeading>
      <nav className="chat-sidebar" aria-label="Conversations">
        <Conversations page />
      </nav>
      <CreateButton label="New conversation" place="phone" href="/chat/new" />
    </div>
  );
}
