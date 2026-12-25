// AUTHORED-BY Claude Opus 5.6
"use client";
/** The rows of the conversation list: what each says, and the menu each one has. */
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  CountBadge,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import {
  BellOff,
  CircleAlert,
  Clock3,
  File,
  Image as ImageIcon,
  Mic,
  MoreHorizontal,
  Pin,
} from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import {
  classifyChatError,
  isClosedRoom,
  type Room,
  roomTitle,
  type UnreadableRoom,
} from "../lib/client";
import { type RoomSettings, roomSettings } from "../lib/model";
import { type MessageLine, messageLine, personLabel, shortWhen } from "../lib/text";
import { useChat } from "../state/chat-context";
import { useChangeSettings } from "../state/settings";
import { ChatAvatar, directPartner, RoomAvatar } from "./avatar";
import { PersonName, RoomName, useProfile } from "./chat-app";
import { ConversationMenuItems, type ConversationMenuItemsProps } from "./conversation-menu";
import { roomHost } from "./remote-room";
import { RoomLink } from "./room-link";

/** The newest thing said in a room, whether or not the pod has it yet. */
export interface Latest {
  author: string | undefined;
  content: string;
  published: string;
  /** Not delivered yet. */
  sending?: boolean;
}
/** Something that comes before the newest message: words not sent, or not finished. */
export interface Unsent {
  kind: "failed" | "draft";
  text: string;
}

const kindIcon = { photo: ImageIcon, voice: Mic, file: File } as const;
const kindName = { photo: "Photo", voice: "Voice message", file: "File" } as const;
function Line({ line: { kind, text, words } }: { line: MessageLine }) {
  if (kind === "text") return text;
  const Icon = kindIcon[kind];
  return (
    <>
      <Icon className="chat-list-kind" size={14} aria-hidden="true" />
      {words && <span className="sr-only">{kindName[kind]}: </span>}
      {text}
    </>
  );
}
/** "You: " for one's own words, a first name in a room, and nothing for the person written to. */
function Preview({
  room,
  latest,
  unsent,
}: {
  room: Room;
  latest: Latest | undefined;
  unsent: Unsent | undefined;
}) {
  const { session } = useChat();
  if (unsent)
    return (
      <>
        {unsent.kind === "failed" && (
          <CircleAlert className="chat-list-kind chat-list-failed" size={14} aria-hidden="true" />
        )}
        <span className={unsent.kind === "failed" ? "chat-list-failed" : "chat-list-draft"}>
          {unsent.kind === "failed" ? "Not sent: " : "Draft: "}
        </span>
        <Line line={messageLine(unsent.text, room.url)} />
      </>
    );
  if (!latest) return null;
  return (
    <>
      {latest.sending && (
        <>
          <Clock3 className="chat-list-kind" size={14} aria-hidden="true" />
          <span className="sr-only">Sending. </span>
        </>
      )}
      {latest.author === session.webId
        ? "You: "
        : !room.isDirect && (
            <>
              <PersonName webId={latest.author ?? ""} first />:{" "}
            </>
          )}
      <Line line={messageLine(latest.content, room.url)} />
    </>
  );
}

/**
 * A row with its menu: on the button at its end, a right click, a long press, and the keyboard's
 * menu key. `children` gets what keeps a long press from also opening the conversation.
 */
function RowMenu({
  name,
  children,
  ...items
}: ConversationMenuItemsProps & {
  name: string;
  children: (guard: (event: MouseEvent) => void) => ReactNode;
}) {
  const [held, setHeld] = useState(false);
  const label = `Options for ${name}`;
  return (
    <ContextMenu onOpenChange={setHeld}>
      <ContextMenuTrigger asChild>
        <div className="chat-list-row">
          {children((event) => held && event.preventDefault())}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={label} variant="ghost" size="icon-sm" className="chat-list-more">
                <MoreHorizontal size={18} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" aria-label={label} className="chat-list-menu">
              <ConversationMenuItems {...items} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label={label} className="chat-list-menu">
        <ConversationMenuItems {...items} menu="context" />
      </ContextMenuContent>
    </ContextMenu>
  );
}
/** Whether a conversation, or a thread in it, is what the page shows. */
export const isShown = (pathname: string, url: string) => {
  const path = `/chat/r/${encodeRef(url)}`;
  return pathname === path || pathname.startsWith(`${path}/`);
};

export function ConversationRow({
  room,
  unread = 0,
  latest,
  unsent,
  settings = roomSettings(undefined, room.url),
  joined = true,
  now,
}: {
  room: Room;
  unread?: number;
  latest?: Latest | undefined;
  unsent?: Unsent | undefined;
  settings?: RoomSettings | undefined;
  joined?: boolean;
  now: Date;
}) {
  const { session } = useChat();
  const { changeRoom } = useChangeSettings();
  const pathname = useRoutePathname();
  const partner = room.isDirect ? directPartner(room, session.webId) : "";
  const { displayName } = useProfile(partner);
  const waiting = unread > 0 || settings.unread;
  return (
    <li>
      <RowMenu
        name={partner ? displayName || personLabel(partner) : roomTitle(room)}
        room={room}
        joined={joined}
        unread={unread}
        latest={latest?.published}
      >
        {(guard) => (
          <RoomLink
            href={`/chat/r/${encodeRef(room.url)}`}
            aria-current={isShown(pathname, room.url) ? "page" : undefined}
            className="chat-room-link"
            data-unread={waiting && !settings.muted ? "" : undefined}
            draggable={false}
            onClick={(event) => {
              guard(event);
              // Opening it is reading it, also when there is no new message to read.
              if (!event.defaultPrevented && settings.unread)
                void changeRoom(room.url, "unread", false);
            }}
          >
            <RoomAvatar room={room} />
            <span className="chat-room-text">
              <span className="chat-room-line">
                <span className="chat-room-label" dir="auto">
                  <RoomName room={room} />
                </span>
                {settings.pinned && (
                  <Pin className="chat-room-mark" size={14} aria-label="Pinned" />
                )}
                {settings.muted && (
                  <BellOff className="chat-room-mark" size={14} aria-label="Muted" />
                )}
                {latest && (
                  <time className="chat-room-time" dateTime={latest.published}>
                    {shortWhen(new Date(latest.published), now)}
                  </time>
                )}
              </span>
              {room.remote && <span className="chat-room-host">Kept at {roomHost(room.url)}</span>}
              {(latest || unsent || waiting) && (
                <span className="chat-room-line">
                  <span className="chat-room-preview">
                    <Preview room={room} latest={latest} unsent={unsent} />
                  </span>
                  {unread > 0 ? (
                    <CountBadge
                      count={unread}
                      className={`chat-list-count${settings.muted ? " chat-list-quiet" : ""}`}
                    />
                  ) : (
                    settings.unread && (
                      <span
                        className={`chat-list-dot${settings.muted ? " chat-list-quiet" : ""}`}
                        role="img"
                        aria-label="Marked as unread"
                      />
                    )
                  )}
                </span>
              )}
            </span>
          </RoomLink>
        )}
      </RowMenu>
    </li>
  );
}
/** A joined room that shows no messages for now, and why. */
export function UnreadableRow({ room }: { room: UnreadableRoom }) {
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
      <RowMenu
        name={name}
        room={{
          url: room.url,
          isDirect: room.known?.partner !== undefined,
          ...(own ? {} : { remote: true as const }),
        }}
        readable={false}
      >
        {(guard) => (
          <RoomLink
            href={`/chat/r/${encodeRef(room.url)}`}
            className={own ? undefined : "chat-room-link"}
            draggable={false}
            onClick={guard}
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
                  <span className="chat-room-label" dir="auto">
                    {name}
                  </span>
                  <span className="chat-room-preview">
                    {state}
                    {unsent && " · Message not sent"}
                  </span>
                </span>
              </>
            )}
          </RoomLink>
        )}
      </RowMenu>
    </li>
  );
}
