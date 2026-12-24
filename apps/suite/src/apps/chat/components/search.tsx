// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect } from "react";
import { formatDateTime } from "@/lib/dates";
import { encodeIdentifierRef, encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import type { ChatSearchRoom } from "../lib/client";
import { SearchError, type SearchSnippet } from "../lib/search";
import { useAsync, useChat } from "../state/chat-context";
import { ChatFailure, PersonName } from "./chat-app";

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
  return <ChatSearchPage query={params.get("q") ?? ""} />;
}
function resultHref(room: string, message: string, reply: boolean) {
  let href = "/chat";
  try {
    href = `/chat/r/${encodeRef(room)}`;
    // A reply lives in its thread, which the thread route opens from the reply itself.
    if (reply) return `${href}/t/${encodeIdentifierRef(message)}`;
    return `${href}?message=${encodeIdentifierRef(message)}`;
  } catch {
    return href;
  }
}
export function ChatSearchPage({ query }: { query: string }) {
  const { client, setCurrentRoom } = useChat();
  const term = query.trim();
  const search = useAsync(
    useCallback(
      async (signal: AbortSignal) => {
        if (!term) return null;
        try {
          return await client.search(term, {
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            signal,
          });
        } catch (error) {
          if (!(error instanceof SearchError && error.code === "INVALID_TIME_ZONE")) throw error;
          signal.throwIfAborted();
          return client.search(term, { timeZone: "UTC", signal });
        }
      },
      [client, term],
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
      <AppHeading>{term ? `Messages with “${term}”` : "Search messages"}</AppHeading>
      <p className="chat-hint">
        {term
          ? "To narrow it down, add from:name, in:room, on:YYYY-MM-DD or has:link."
          : "Search messages across your conversations with the search at the top of the page. To narrow it down, add from:name, in:room, on:YYYY-MM-DD or has:link."}
      </p>
      <p role="status" aria-atomic="true">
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
                    <Link
                      className="chat-search-result"
                      href={resultHref(room.url, message.id, message.inReplyTo !== undefined)}
                    >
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
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )
      )}
    </div>
  );
}
