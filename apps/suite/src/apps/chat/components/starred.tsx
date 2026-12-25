// AUTHORED-BY Claude Opus 5.6
"use client";
/** Starring a message, the small star on one, and the page that lists them. */
import { Button, DropdownMenuItem, EmptyState, IconButton, LoadingSkeleton } from "@jeswr/suite-ui";
import { Star, StarOff } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDateTime } from "@/lib/dates";
import { decodeRef, encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import type { ChatClient, JoinedRoom, Message } from "../lib/client";
import { messageDay, type StarredMessage } from "../lib/model";
import { messageLine } from "../lib/text";
import { useChat, useRooms } from "../state/chat-context";
import { messageHref } from "../state/search-items";
import { useStarred } from "../state/starred";
import { ChatFailure, PersonName, RoomName } from "./chat-app";
import { roomHost } from "./remote-room";
import { RoomLink } from "./room-link";

/** The starred messages of every conversation, or of one. */
export const starredHref = (room?: string) =>
  room === undefined
    ? "/chat/starred"
    : `/chat/starred?${new URLSearchParams({ in: encodeRef(room) })}`;

/** The small star on a message that has one. Nothing on the others. */
export function StarMark({ id }: { id: string }) {
  const { isStarred } = useStarred();
  if (!isStarred(id)) return null;
  return (
    <span className="chat-star" role="img" aria-label="Starred" title="Starred">
      <Star size={12} aria-hidden="true" />
    </span>
  );
}
/** "Star message" or "Remove star", for a message's menu. Not for one that was deleted or not sent. */
export function StarMenuItem({ room, message }: { room: string; message: Message }) {
  const { isStarred, toggle } = useStarred();
  return (
    <DropdownMenuItem onSelect={() => toggle(room, message)}>
      {isStarred(message.id) ? "Remove star" : "Star message"}
    </DropdownMenuItem>
  );
}

/** How a starred message is now: "gone" once deleted, "unread" where its room can't be read. */
type Now = Message | "gone" | "unread";
/** Looks each message up once for as long as the list is open, a day of its room at a time. */
function useCurrent(
  client: ChatClient,
  stars: readonly StarredMessage[],
): ReadonlyMap<string, Now> {
  const [found, setFound] = useState<ReadonlyMap<string, Now>>(new Map());
  const asked = useRef(new Set<string>());
  // Only an account's own list is looked up with its session.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    const days = new Map<string, { room: string; day: Date; ids: string[] }>();
    const closed: string[] = [];
    for (const { id, room, published } of stars) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      const day = messageDay(id) ?? (published ? new Date(published) : undefined);
      if (!day || !(client.canOpen(room) || client.grants.isOpen(room))) {
        closed.push(id);
        continue;
      }
      const key = `${room} ${day.toISOString().slice(0, 10)}`;
      const same = days.get(key) ?? { room, day, ids: [] };
      same.ids.push(id);
      days.set(key, same);
    }
    const note = (ids: readonly string[], now: (id: string) => Now) => {
      if (live.current && ids.length)
        setFound((known) => new Map([...known, ...ids.map((id) => [id, now(id)] as const)]));
    };
    note(closed, () => "unread");
    for (const { room, day, ids } of days.values())
      void client.messages(room, { before: day, since: day, days: 1, background: true }).then(
        ({ messages }) =>
          note(ids, (id) => {
            // Starred the moment it was sent, it may since have been filed under its writer's folder.
            const message =
              messages.find((one) => one.id === id) ??
              messages.find((one) => one.id.split("#")[1] === id.split("#")[1]);
            return !message || message.deleted ? "gone" : message;
          }),
        () => note(ids, () => "unread"),
      );
  }, [client, stars]);
  return found;
}

/** Rows shown at first, and with each "Show more": each may be a day of a conversation to read. */
const PAGE = 30;
function Where({ url, room }: { url: string; room: JoinedRoom | undefined }) {
  if (room && !("error" in room))
    return (
      <>
        {room.isDirect ? "with" : "in"} <RoomName room={room} />
      </>
    );
  return <>in {room?.known?.name || `a conversation at ${roomHost(url)}`}</>;
}
export function StarredMessages({
  room,
}: {
  /** Only those of this conversation. */
  room?: string | undefined;
}) {
  const { client, session, blocked } = useChat();
  const { status, messages, error, remove, retry } = useStarred();
  const rooms = useRooms();
  const [pages, setPages] = useState(1);
  const list = useRef<HTMLUListElement>(null);
  const all = useMemo(
    () => messages?.filter((star) => room === undefined || star.room === room) ?? [],
    [messages, room],
  );
  const shown = useMemo(() => all.slice(0, pages * PAGE), [all, pages]);
  const current = useCurrent(client, shown);
  const known = new Map(rooms.data?.map((one) => [one.url, one]));
  if (status === "error" && !messages) return <ChatFailure error={error} retry={retry} />;
  if (!messages) return <LoadingSkeleton preset="list" label="Loading starred messages" />;
  if (!all.length)
    return (
      <EmptyState
        title="No starred messages"
        body="Star a message from its menu, and it's kept here for you. Only you can see your stars."
        icon={<Star aria-hidden="true" />}
      />
    );
  return (
    <>
      <ul ref={list} className="chat-search-results chat-starred" aria-label="Starred messages">
        {shown.map((star, index) => {
          const now = current.get(star.id);
          const message = typeof now === "object" ? now : undefined;
          const author = message ? message.author : star.author;
          // The room says who really wrote it, and they may be blocked.
          if (author && blocked.ids.has(author)) return null;
          const text = message ? messageLine(message.content, star.room).text : star.preview;
          return (
            <li key={star.id}>
              <RoomLink className="chat-search-result" href={messageHref(star.room, star)}>
                <span className="chat-search-meta">
                  <strong>
                    {author === session.webId ? "You" : <PersonName webId={author ?? ""} />}
                  </strong>
                  <span>
                    <Where url={star.room} room={known.get(star.room)} />
                  </span>
                  {star.published && (
                    <time dateTime={star.published}>{formatDateTime(star.published)}</time>
                  )}
                </span>
                {now === "gone" ? (
                  <span className="chat-deleted">This message was deleted</span>
                ) : (
                  <span className="chat-search-snippet chat-star-text" dir="auto">
                    {text}
                  </span>
                )}
                {now === "unread" && (
                  <span className="chat-hint">
                    Chat can't read this conversation now. This is how the message was when you
                    starred it.
                  </span>
                )}
              </RoomLink>
              <IconButton
                label="Remove star"
                variant="ghost"
                onClick={() => {
                  // The row goes: on to the one that takes its place, or the one before.
                  const buttons = [
                    ...(list.current?.querySelectorAll<HTMLElement>(":scope > li > button") ?? []),
                  ];
                  const next = buttons[index + 1] ?? buttons[index - 1];
                  (next ?? document.getElementById("main-content"))?.focus();
                  remove(star);
                }}
              >
                <StarOff size={18} aria-hidden="true" />
              </IconButton>
            </li>
          );
        })}
      </ul>
      {all.length > shown.length && (
        <Button variant="outline" onClick={() => setPages((count) => count + 1)}>
          Show more
        </Button>
      )}
    </>
  );
}
/** `/chat/starred`, or `/chat/starred?in=…` for one conversation. */
export function StarredRoute() {
  const params = useSearchParams();
  const { setCurrentRoom } = useChat();
  useEffect(() => setCurrentRoom(undefined), [setCurrentRoom]);
  let room: string | undefined;
  try {
    room = decodeRef(params.get("in") ?? "");
  } catch {
    /* Not a conversation: the stars in all of them are listed. */
  }
  return (
    <div className="chat-search-page">
      <AppHeading>Starred messages</AppHeading>
      {room !== undefined && (
        <p className="chat-search-links">
          <RoomLink href={`/chat/r/${encodeRef(room)}`}>Back to the conversation</RoomLink>
          <Link href={starredHref()}>Show stars in all conversations</Link>
        </p>
      )}
      <StarredMessages room={room} />
    </div>
  );
}
