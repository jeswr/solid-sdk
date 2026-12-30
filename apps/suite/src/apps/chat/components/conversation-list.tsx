// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
"use client";
import { Button, EmptyState, LoadingSkeleton, renderAsync } from "@jeswr/suite-ui";
import { ChevronRight, MessageSquare, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CreateButton } from "@/components/create-button";
import { useRoutePathname } from "@/lib/route-params";
import { AppHeading } from "@/shell/app-frame";
import { desktopPermission } from "@/shell/notifications/desktop";
import { useConnectionState } from "@/shell/sync/connection-state";
import {
  type ChatClient,
  isClosedRoom,
  type JoinedRoom,
  type Room,
  type RoomSummary,
  type UnreadableRoom,
} from "../lib/client";
import { roomSettings } from "../lib/model";
import { useDesktopAlerts } from "../state/alerts";
import { useChat, useRoomSummaries, useRooms, useSolidOsChats } from "../state/chat-context";
import { unreachable } from "../state/remembered";
import { useChatPreferences } from "../state/settings";
import { useUnreadTitle } from "../state/unread-title";
import { useArrival } from "./arrival";
import { ChatFailure } from "./chat-app";
import { ChatSettingsEntry } from "./chat-settings";
import {
  ConversationRow,
  isShown,
  type Latest,
  UnreadableRow,
  type Unsent,
} from "./conversation-row";
import "./chat-list.css";
import { Invitations } from "./invitations";
import { ReopenRooms } from "./remote-room";
import { RoomLink } from "./room-link";
import { BlockedUnknown, useHiddenRoom } from "./safety";
import { ReadReceiptsSwitch } from "./seen";
import { TypingSwitch } from "./typing";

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
/**
 * How many messages of each room wait to be read. What was just read counts at once, before the
 * rooms themselves are read again.
 */
function useUnread(summaries: Record<string, RoomSummary> | undefined): (url: string) => number {
  const read = useChatPreferences()?.read;
  return useMemo(() => {
    const markers = new Map(read?.map(({ roomId, lastRead }) => [roomId, lastRead ?? -Infinity]));
    return (url) => {
      const summary = summaries?.[url];
      if (!summary?.unread) return 0;
      const newest = Date.parse(summary.latest?.published ?? "");
      return newest <= (markers.get(url) ?? -Infinity) ? 0 : summary.unread;
    };
  }, [read, summaries]);
}
/** Unread messages that ask for attention: not those of a muted or archived conversation. */
function useRoomSignals(
  rooms: readonly Room[],
  summaries: Record<string, RoomSummary> | undefined,
) {
  const settings = useChatPreferences()?.settings;
  const unread = useUnread(summaries);
  useDesktopAlerts(rooms, summaries);
  useUnreadTitle(
    rooms.reduce((total, { url }) => {
      const { muted, archived, unread: marked } = roomSettings(settings, url);
      return muted || archived ? total : total + Math.max(unread(url), marked ? 1 : 0);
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
          <ConversationRow key={room.url} room={room} joined={false} now={now} />
        ))}
      </ul>
      <p className="chat-hint">Open a chat and add it to reply.</p>
    </section>
  );
}
type Filter = "all" | "unread" | "direct" | "rooms";
const FILTERS: readonly (readonly [Filter, string])[] = [
  ["all", "All"],
  ["unread", "Unread"],
  ["direct", "Direct"],
  ["rooms", "Rooms"],
];
/** Fewer conversations than this are seen at a glance. */
export const FILTERS_FROM = 6;
/** The filter chosen last, so that going back from a conversation shows the same list. */
const chosenFilter = new WeakMap<ChatClient, Filter>();
function Filters({ value, onChange }: { value: Filter; onChange: (value: Filter) => void }) {
  return (
    <fieldset className="chat-filters">
      <legend className="sr-only">Show</legend>
      {FILTERS.map(([filter, label]) => (
        <button
          key={filter}
          type="button"
          aria-pressed={value === filter}
          onClick={() => onChange(filter)}
        >
          {label}
        </button>
      ))}
    </fieldset>
  );
}
/** What was written in each conversation and not sent. The one on screen shows its own draft. */
function useDrafts(rooms: readonly Room[]): Map<string, { text: string; at: number }> {
  const { local } = useChat();
  const pathname = useRoutePathname();
  const read = () =>
    JSON.stringify(
      rooms.flatMap(({ url, solidOs }) => {
        const text = solidOs ? "" : local.draft(url);
        return text.trim() && !isShown(pathname, url) ? [[url, text, local.draftAt(url)]] : [];
      }),
    );
  const key = useSyncExternalStore(local.subscribe, read, () => "[]");
  return useMemo(
    () =>
      new Map(
        (JSON.parse(key) as [string, string, number][]).map(([url, text, at]) => [
          url,
          { text, at },
        ]),
      ),
    [key],
  );
}
function Conversations({ page }: { page: boolean }) {
  const { client, outbox } = useChat();
  const { rooms, hidden, joined } = useListedRooms();
  const summaries = useRoomSummaries(rooms.data);
  // The page already says so at the top; trying again would not help.
  const offline = useConnectionState() !== "online";
  const settings = useChatPreferences()?.settings;
  const unread = useUnread(summaries.data);
  const drafts = useDrafts(joined);
  const pathname = useRoutePathname();
  useRoomSignals(joined, summaries.data);
  const now = useMinute();
  const sorted = useMemo(() => {
    const newest = new Map<string, Latest>();
    const failed = new Map<string, Unsent>();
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
    for (const item of outbox) {
      if (item.published)
        offer(item.room, {
          author: item.author,
          content: item.content,
          published: item.published,
          sending: item.status === "sending",
        });
      if (item.status === "failed") failed.set(item.room, { kind: "failed", text: item.content });
    }
    // A conversation someone is still writing in stays near the top, at the time they last wrote.
    const order = ({ url }: Room): Latest | undefined => {
      const latest = newest.get(url);
      const draft = drafts.get(url);
      if (!draft || draft.at <= Date.parse(latest?.published ?? "")) return latest;
      if (!draft.at) return latest;
      return { author: undefined, content: "", published: new Date(draft.at).toISOString() };
    };
    return sortConversations(joined, order).map((room) => {
      const draft = drafts.get(room.url);
      return {
        room,
        latest: newest.get(room.url),
        unsent:
          failed.get(room.url) ?? (draft && ({ kind: "draft", text: draft.text } satisfies Unsent)),
        unread: unread(room.url),
        settings: roomSettings(settings, room.url),
      };
    });
  }, [joined, summaries.data, outbox, settings, unread, drafts]);
  type Entry = (typeof sorted)[number];
  const row = (entry: Entry) => <ConversationRow key={entry.room.url} {...entry} now={now} />;
  const unreadable = (rooms.data ?? []).filter(
    (room): room is UnreadableRoom => "error" in room && !hidden(room),
  );
  const [chosen, setChosen] = useState<Filter>(() => chosenFilter.get(client) ?? "all");
  const filtered =
    sorted.filter((entry) => !entry.settings.archived).length + unreadable.length >= FILTERS_FROM;
  const filter = filtered ? chosen : "all";
  // Opening an unread conversation reads it: it stays in the list until another is opened.
  const kept = useRef(new Set<string>());
  const wanted = ({ room, unread, settings }: Entry) =>
    filter === "all" ||
    (filter === "unread"
      ? unread > 0 || settings.unread || (kept.current.has(room.url) && isShown(pathname, room.url))
      : room.isDirect === (filter === "direct"));
  const shown = sorted.filter(wanted);
  useEffect(() => {
    kept.current = new Set(filter === "unread" ? shown.map(({ room }) => room.url) : []);
  });
  const listed = shown.filter((entry) => !entry.settings.archived);
  const archived = shown.filter((entry) => entry.settings.archived);
  const known = unreadable.filter(
    (room) =>
      filter === "all" ||
      (filter !== "unread" && (room.known?.partner !== undefined) === (filter === "direct")),
  );
  const closed = known.filter(isClosedRoom);
  const broken = known.filter((room) => !closed.includes(room));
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
      {filtered && (
        <Filters
          value={filter}
          onChange={(next) => {
            chosenFilter.set(client, next);
            setChosen(next);
          }}
        />
      )}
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
            {filter !== "all" && listed.length + broken.length === 0 && (
              <p className="chat-hint" role="status">
                {
                  {
                    unread: "No unread conversations.",
                    direct: "No direct messages here.",
                    rooms: "No rooms here.",
                  }[filter]
                }
              </p>
            )}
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
            <ChevronRight className="suite-rtl-mirror" size={16} aria-hidden="true" />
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
      {(filter === "all" || filter === "rooms") && <SolidOsChats joined={rooms.data} now={now} />}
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
      <BlockedUnknown />
      <ChatSettingsEntry>
        <ReadReceiptsSwitch />
        <TypingSwitch />
      </ChatSettingsEntry>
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
  const page = useRef<HTMLDivElement>(null);
  // Back from a conversation: at its row.
  useArrival("list", true, (from) => {
    const rows = [...(page.current?.querySelectorAll<HTMLElement>(".chat-room-link") ?? [])];
    return rows.find((row) => from.startsWith(row.getAttribute("href") ?? "none"));
  });
  return (
    <div ref={page} className="chat-list-page">
      <AppHeading className="sr-only">Chat</AppHeading>
      <nav className="chat-sidebar" aria-label="Conversations">
        <Conversations page />
      </nav>
      <CreateButton label="New conversation" place="phone" href="/chat/new" />
    </div>
  );
}
