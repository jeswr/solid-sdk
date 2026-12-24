// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, LoadingSkeleton } from "@jeswr/suite-ui";
import { Star } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { formatDateTime } from "@/lib/dates";
import { decodeRef, encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import type { ChatSearchRoom } from "../lib/client";
import { SearchError, type SearchSnippet } from "../lib/search";
import { useAsync, useChat, useRooms } from "../state/chat-context";
import { messageHref } from "../state/search-items";
import { ChatFailure, PersonName } from "./chat-app";
import { GoToDateButton } from "./past-messages";
import { RoomLink } from "./room-link";
import { starredHref } from "./starred";

function Snippet({ snippet }: { snippet: SearchSnippet }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const [start, end] of snippet.ranges) {
    parts.push(snippet.text.slice(cursor, start));
    parts.push(<mark key={start}>{snippet.text.slice(start, end)}</mark>);
    cursor = end;
  }
  parts.push(snippet.text.slice(cursor));
  return <p className="chat-search-snippet">{parts}</p>;
}
/** Direct messages are named after the other person, as in the sidebar. */
function SearchRoomName({ room, fallback }: { room: ChatSearchRoom; fallback: string }) {
  const { session } = useChat();
  if (room.isDirect) {
    const other = room.members.find((member) => member !== session.webId) ?? session.webId;
    return <PersonName webId={other} />;
  }
  return <>{room.name || fallback}</>;
}
export function ChatSearchRoute() {
  const params = useSearchParams();
  let room: string | undefined;
  try {
    room = decodeRef(params.get("in") ?? "");
  } catch {
    /* Not a conversation: every one of them is searched. */
  }
  return <ChatSearchPage query={params.get("q") ?? ""} room={room} />;
}
export const roomSearchHref = (room: string, term = "") =>
  `/chat/search?${new URLSearchParams({ ...(term ? { q: term } : {}), in: encodeRef(room) })}`;
/** The furthest back a search goes, in days; a first look covers less, which is quicker. */
const FURTHEST_DAYS = 366;
/** The search box for one conversation: the one at the top of the page searches them all. */
function RoomSearch({ room, term }: { room: string; term: string }) {
  const router = useRouter();
  const rooms = useRooms();
  const found = rooms.data?.find(({ url }) => url === room);
  const box = useRef<HTMLInputElement>(null);
  // Nothing asked yet: the reader came here to type.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on arrival
  useEffect(() => {
    if (!term) box.current?.focus();
  }, []);
  return (
    <>
      <AppHeading>
        Search in{" "}
        {found && !("error" in found) ? (
          <SearchRoomName room={found} fallback="this conversation" />
        ) : (
          "this conversation"
        )}
      </AppHeading>
      <search>
        <form
          className="chat-search-form"
          onSubmit={(event) => {
            event.preventDefault();
            router.push(roomSearchHref(room, box.current?.value.trim()));
          }}
        >
          <Input
            key={term}
            ref={box}
            type="search"
            aria-label="Search in this conversation"
            defaultValue={term}
            maxLength={500}
          />
          <Button type="submit">Search</Button>
        </form>
      </search>
      <p className="chat-search-links">
        <RoomLink href={`/chat/r/${encodeRef(room)}`}>Back to the conversation</RoomLink>
        <Link href={`/chat/search${term ? `?${new URLSearchParams({ q: term })}` : ""}`}>
          Search all conversations
        </Link>
      </p>
      {found && !("error" in found) && (
        <div className="chat-search-more">
          <GoToDateButton room={found} />
          <Button asChild variant="outline">
            <Link href={starredHref(room)}>
              <Star size={16} aria-hidden="true" />
              Starred messages
            </Link>
          </Button>
        </div>
      )}
    </>
  );
}
export function ChatSearchPage({
  query,
  room,
}: {
  query: string;
  /** Search only this conversation. */
  room?: string | undefined;
}) {
  const { client, setCurrentRoom } = useChat();
  const term = query.trim();
  // Only one asked for an older look: another search starts with a quick one again.
  const asked = `${room ?? ""} ${term}`;
  const [further, setFurther] = useState<string>();
  const days = further === asked ? FURTHEST_DAYS : undefined;
  const status = useRef<HTMLParagraphElement>(null);
  const search = useAsync(
    useCallback(
      async (signal: AbortSignal) => {
        if (!term) return null;
        const source = room ? `${term} in:"${room}"` : term;
        const options = { signal, ...(days ? { days } : {}) };
        try {
          return await client.search(source, {
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...options,
          });
        } catch (error) {
          if (!(error instanceof SearchError && error.code === "INVALID_TIME_ZONE")) throw error;
          signal.throwIfAborted();
          return client.search(source, { timeZone: "UTC", ...options });
        }
      },
      [client, term, room, days],
    ),
    false,
  );
  useEffect(() => setCurrentRoom(undefined), [setCurrentRoom]);
  const data = search.data;
  const queryError =
    search.error instanceof SearchError &&
    search.error.code !== "INVALID_MESSAGE" &&
    search.error.code !== "TOO_MANY_MESSAGES";
  const roomCount = new Set(data?.results.map(({ room }) => room.url)).size;
  return (
    <div className="chat-search-page">
      {room ? (
        <RoomSearch room={room} term={term} />
      ) : (
        <AppHeading>{term ? `Messages with “${term}”` : "Search messages"}</AppHeading>
      )}
      <p className="chat-hint">
        {room
          ? "To narrow it down, add from:name, on:YYYY-MM-DD or has:link."
          : term
            ? "To narrow it down, add from:name, in:room, on:YYYY-MM-DD or has:link."
            : "Search messages across your conversations with the search at the top of the page. To narrow it down, add from:name, in:room, on:YYYY-MM-DD or has:link."}
      </p>
      <p ref={status} role="status" aria-atomic="true" tabIndex={-1}>
        {term && search.status === "loading" ? (
          "Searching messages…"
        ) : term && search.status === "ready" && data ? (
          <>
            {data.results.length} {data.results.length === 1 ? "message" : "messages"} in{" "}
            {roomCount} {roomCount === 1 ? "room" : "rooms"}
            {data.truncationReasons.includes("rooms") &&
              `. Searched ${data.searchedRooms + data.skipped.length} rooms; other rooms were outside the room limit`}
            {data.truncationReasons.includes("days") &&
              `. Searched the last ${data.searchedDays} days; older history remains`}
            {data.truncationReasons.includes("results") && ". Showing the first 200 results"}
            {data.truncationReasons.includes("records") &&
              ". Some messages were outside the search record limit"}
            {data.droppedRecords > 0 && `. Skipped ${data.droppedRecords} records`}
          </>
        ) : (
          ""
        )}
      </p>
      {!term ? null : search.status === "loading" ? (
        // The persistent status line above already announces the search.
        <div aria-hidden="true">
          <LoadingSkeleton preset="list" label="Searching messages" />
        </div>
      ) : search.status === "error" ? (
        queryError ? (
          <div role="alert">
            <AppHeading level={2}>Check your search</AppHeading>
            <p>Use the filter examples above and a valid date or time zone.</p>
          </div>
        ) : (
          <ChatFailure error={search.error} retry={search.retry} />
        )
      ) : (
        data && (
          <>
            {data.skipped.length > 0 && (
              <div className="chat-search-skipped">
                <p>
                  Couldn't search {data.skipped.length}{" "}
                  {data.skipped.length === 1 ? "room" : "rooms"}:{" "}
                  {data.skipped.map((room, index) => (
                    <span key={room.url}>
                      {index > 0 && ", "}
                      <SearchRoomName room={room} fallback="Untitled room" />
                    </span>
                  ))}
                </p>
                <Button variant="outline" onClick={search.retry}>
                  Retry search
                </Button>
              </div>
            )}
            {!data.results.length ? (
              <p>No messages found. Try another word or filter.</p>
            ) : (
              <ul className="chat-search-results" aria-label="Search results">
                {data.results.map(({ room, message, snippet }) => (
                  <li key={message.id}>
                    <RoomLink className="chat-search-result" href={messageHref(room.url, message)}>
                      <span className="chat-search-meta">
                        <strong>
                          <PersonName webId={message.author ?? ""} />
                        </strong>
                        <span>
                          {room.isDirect ? "with" : "in"}{" "}
                          <SearchRoomName room={room} fallback="Untitled conversation" />
                        </span>
                        <time dateTime={message.published}>
                          {message.published ? formatDateTime(message.published) : "Unknown time"}
                        </time>
                      </span>
                      <Snippet snippet={snippet} />
                    </RoomLink>
                  </li>
                ))}
              </ul>
            )}
            {data.truncationReasons.includes("days") && data.searchedDays < FURTHEST_DAYS && (
              <Button
                variant="outline"
                className="chat-search-older"
                onClick={() => {
                  // The button goes while the search runs; what it found is said here.
                  status.current?.focus();
                  setFurther(asked);
                }}
              >
                Search older messages
              </Button>
            )}
          </>
        )
      )}
    </div>
  );
}
