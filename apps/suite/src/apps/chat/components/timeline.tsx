// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { ArrowDown, MoreHorizontal, SmilePlus } from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { dateLocale, formatTime } from "@/lib/dates";
import type { Message, Room } from "../lib/client";
import { messagePlainText, personLabel } from "../lib/text";
import {
  buildTimeline,
  mainTimeline,
  type ThreadSummary,
  threadMessages,
  threadSummaries,
  unlandedSends,
  visibleReactions,
} from "../lib/timeline";
import { type Outgoing, useChat, useChatActions } from "../state/chat-context";
import { ChatAvatar } from "./avatar";
import { useProfile } from "./chat-app";
import { EmojiChoices, emojiKeys, REACTION_EMOJI } from "./emoji";
import { fragment, messageElement } from "./message-focus";
import { MessageText } from "./message-text";
import { PersonMenu } from "./person-menu";

type TimelineMessage = Message & {
  status?: "sending" | "failed" | undefined;
  unsaved?: true | undefined;
  kept?: true | undefined;
  stale?: true | undefined;
  queueId?: string | undefined;
};
function dayLabel(day: string) {
  const now = new Date();
  const key = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  if (day === key(now)) return "Today";
  now.setDate(now.getDate() - 1);
  return day === key(now)
    ? "Yesterday"
    : new Date(`${day}T12:00:00`).toLocaleDateString(dateLocale(), {
        weekday: "long",
        day: "numeric",
        month: "long",
        ...(day.slice(0, 4) === String(now.getFullYear()) ? {} : { year: "numeric" }),
      });
}
/** Pages read without being asked for, to fill the screen when a room opens. */
const MAX_FILLS = 4;
/** The message being read, and how far down the list its top edge is. */
interface Place {
  id: string;
  top: number;
}
const articles = (list: HTMLElement) => [
  ...list.querySelectorAll<HTMLElement>("[data-message-id]"),
];
/** The first message at least partly in view. */
function placeIn(list: HTMLElement): Place | null {
  const edge = list.getBoundingClientRect().top;
  const first = articles(list).find((row) => row.getBoundingClientRect().bottom > edge);
  return first
    ? { id: first.dataset.messageId as string, top: first.getBoundingClientRect().top - edge }
    : null;
}
function MessageArticle({
  url,
  message,
  grouped,
  tabIndex,
  onFocus,
  onEdit,
  onDelete,
  onTask,
  retry,
  discard,
  canRewrite,
  canModerate = false,
  readOnly = false,
  direct = false,
  highlighted,
  thread,
  onThread,
  room,
  onQuote,
}: {
  url: string;
  message: TimelineMessage;
  grouped: boolean;
  tabIndex: number;
  onFocus: () => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message) => void;
  onTask: (message: Message) => void;
  retry: (id: string) => void;
  discard: (id: string) => void;
  canRewrite: boolean;
  canModerate?: boolean;
  /** A room Chat only reads (a SolidOS chat): no reactions. */
  readOnly?: boolean;
  /** A direct message: a person's menu leaves out opening the conversation already open. */
  direct?: boolean;
  highlighted: boolean;
  /** The replies to this message, shown in the main timeline only. */
  thread?: ThreadSummary | undefined;
  /** Opens the thread rooted at the given message; absent inside a thread. */
  onThread?: ((root: string) => void) | undefined;
  /** The conversation, for a report to say where it was written and who runs it. */
  room?: Room | undefined;
  onQuote?: ((message: Message) => void) | undefined;
}) {
  const { session, blocked, askSafety } = useChat();
  const actions = useChatActions();
  const [shown, setShown] = useState(false);
  const isBlocked = message.author !== undefined && blocked.ids.has(message.author);
  const article = useRef<HTMLElement>(null);
  // A ref guards double submits; chips stay focusable (aria-disabled) so focus is never dropped.
  // IconButton's `disabled` is aria-disabled too, so the picker returns focus to its trigger.
  const busy = useRef(false);
  const [reacting, setReacting] = useState(false);
  const chips = useRef<HTMLFieldSetElement>(null);
  const addReaction = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  /** What the menu does once it has let go of the focus: it starts something in the composer. */
  const afterMenu = useRef<(() => void) | undefined>(undefined);
  const react = (emoji: string) => {
    if (busy.current) return;
    busy.current = true;
    refocus.current = !!chips.current?.contains(document.activeElement);
    setReacting(true);
    void actions
      .react(url, message.id, emoji)
      .catch(() => {
        refocus.current = false;
        toast.error("Couldn't update reaction");
      })
      .finally(() => {
        busy.current = false;
        setReacting(false);
      });
  };
  // Removing the last reaction of an emoji unmounts the focused chip; keep focus in the message.
  useLayoutEffect(() => {
    // Only the first refresh after a finished write may move focus; a chip that survives that
    // refresh clears the request, so a later poll never steals focus or scrolls the timeline.
    if (!message.reactions || !refocus.current || busy.current) return;
    refocus.current = false;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    addReaction.current?.focus();
  }, [message.reactions]);
  const { shown: chosen, hidden } = visibleReactions(message.reactions);
  const profile = useProfile(message.author ?? "");
  const name =
    profile.displayName || (message.author ? personLabel(message.author) : "Unknown author");
  const time = message.published ? formatTime(message.published) : "Unknown time";
  if (isBlocked && !shown)
    return (
      <article
        ref={article}
        className="chat-message chat-blocked-message"
        data-message-id={message.id}
        data-highlighted={highlighted ? "" : undefined}
        tabIndex={tabIndex}
        aria-label={`Message from someone you blocked, ${time}`}
        onFocus={onFocus}
      >
        <p>Message from someone you blocked</p>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setShown(true);
            article.current?.focus({ preventScroll: true });
          }}
        >
          Show
        </Button>
      </article>
    );
  return (
    <article
      ref={article}
      className="chat-message"
      data-message-id={message.id}
      data-highlighted={highlighted ? "" : undefined}
      data-grouped={grouped ? "" : undefined}
      tabIndex={tabIndex}
      aria-label={`${name}, ${time}`}
      onFocus={onFocus}
    >
      {grouped ? (
        <span className="chat-avatar-space" aria-hidden="true" />
      ) : (
        <PersonMenu webId={message.author ?? ""} name={name} direct={direct} decorative>
          <ChatAvatar id={message.author ?? ""} name={name} />
        </PersonMenu>
      )}
      <div className="chat-message-body">
        <div className="chat-message-meta">
          {!grouped && (
            <PersonMenu webId={message.author ?? ""} name={name} direct={direct}>
              <strong>{name}</strong>
            </PersonMenu>
          )}
          <time className="chat-timestamp" dateTime={message.published} title={message.published}>
            {time}
          </time>
          {message.edited && <span className="chat-edited">edited</span>}
          {isBlocked && (
            <Button
              size="sm"
              variant="link"
              className="chat-hide-message"
              onClick={() => {
                setShown(false);
                article.current?.focus({ preventScroll: true });
              }}
            >
              Hide
            </Button>
          )}
        </div>
        {message.deleted ? (
          <p className="chat-deleted">Message deleted</p>
        ) : (
          <MessageText text={message.content} room={url} />
        )}
        {message.task && !message.deleted && (
          <p className="chat-task-marker">Task: {message.task.title}</p>
        )}
        {onThread && thread && (
          <Button
            size="sm"
            variant="link"
            className="chat-thread-summary"
            onClick={() => onThread(message.id)}
          >
            {thread.count} {thread.count === 1 ? "reply" : "replies"}
            {thread.lastReply && (
              <span className="chat-hint"> · last reply {formatTime(thread.lastReply)}</span>
            )}
          </Button>
        )}
        {onThread && message.inReplyTo !== undefined && !message.status && (
          <Button
            size="sm"
            variant="link"
            className="chat-thread-summary"
            onClick={() => onThread(message.inReplyTo as string)}
          >
            Replied in a thread · View thread
          </Button>
        )}
        {!message.deleted && !message.status && message.reactions.length > 0 && (
          <fieldset ref={chips} className="chat-reactions" aria-label="Reactions">
            {chosen.map(({ emoji, count, reactedByMe }) => (
              <Button
                key={emoji}
                size="sm"
                variant="outline"
                className="chat-reaction"
                aria-pressed={reactedByMe}
                aria-label={`${emoji} ${count} ${count === 1 ? "reaction" : "reactions"}${reactedByMe ? ", including you" : ""}`}
                aria-disabled={reacting || readOnly || undefined}
                onClick={() => !readOnly && react(emoji)}
              >
                <span aria-hidden="true">{emoji}</span> {count}
              </Button>
            ))}
            {hidden > 0 && <span className="chat-reaction-more">+{hidden} more</span>}
          </fieldset>
        )}
        {message.status === "sending" && <p className="chat-delivery">Sending…</p>}
        {message.status === "failed" && (
          <div className="chat-send-failure" role="status">
            <span>
              {message.stale
                ? "Not sent: this message was written over a day ago, and the room may have changed since. Retry sends it to the room as it is now."
                : message.kept
                  ? "Not sent. It's kept on this device until you retry or discard it."
                  : message.unsaved
                    ? "Couldn't send message. It wasn't saved for offline sending."
                    : "Couldn't send message."}
            </span>
            <Button size="sm" variant="outline" onClick={() => retry(message.id)}>
              Retry
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                discard(message.id);
                // Discard cannot stop a request another tab already has on the wire (#601 F11).
                if (message.queueId)
                  toast(
                    "Message discarded. If another open tab was already sending it, it may still arrive.",
                  );
              }}
            >
              Discard
            </Button>
          </div>
        )}
      </div>
      {!message.deleted && !message.status && (
        <div className="chat-message-tools">
          {!readOnly && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  ref={addReaction}
                  label="Add reaction"
                  className="chat-message-react"
                  size="icon-sm"
                  variant="ghost"
                  disabled={reacting}
                >
                  <SmilePlus size={18} aria-hidden="true" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="chat-reaction-picker"
                aria-label="Add reaction"
                onKeyDownCapture={emojiKeys}
              >
                <EmojiChoices emoji={REACTION_EMOJI} verb="React with" onPick={react} />
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                label="Message actions"
                className="chat-message-menu"
                size="icon-sm"
                variant="ghost"
              >
                <MoreHorizontal size={18} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="chat-message-actions"
              onCloseAutoFocus={(event) => {
                const next = afterMenu.current;
                if (!next) return;
                afterMenu.current = undefined;
                // On to the message field, not back to the menu's button.
                event.preventDefault();
                next();
              }}
            >
              {onQuote && (
                <DropdownMenuItem
                  onSelect={() => {
                    afterMenu.current = () => onQuote(message);
                  }}
                >
                  Reply with a quote
                </DropdownMenuItem>
              )}
              {!readOnly && (
                <DropdownMenuGroup
                  className="chat-reaction-picker"
                  aria-label="Add reaction"
                  onKeyDownCapture={emojiKeys}
                >
                  <EmojiChoices emoji={REACTION_EMOJI} verb="React with" onPick={react} />
                </DropdownMenuGroup>
              )}
              {message.author === session.webId && canRewrite && (
                <>
                  <DropdownMenuItem
                    onSelect={() => {
                      afterMenu.current = () => onEdit(message);
                    }}
                  >
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onDelete(message)}>Delete</DropdownMenuItem>
                </>
              )}
              {message.author !== session.webId && canModerate && (
                <DropdownMenuItem onSelect={() => onDelete(message)}>
                  Remove message
                </DropdownMenuItem>
              )}
              {!canRewrite && (
                <DropdownMenuLabel className="chat-hint">
                  {readOnly
                    ? "Chat shows this SolidOS chat read-only"
                    : "Editing needs write access to this room"}
                </DropdownMenuLabel>
              )}
              {onThread && (
                <DropdownMenuItem onSelect={() => onThread(message.inReplyTo ?? message.id)}>
                  Reply in thread
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => onTask(message)}>Turn into task</DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  void navigator.clipboard.writeText(messagePlainText(message.content, url)).then(
                    () => toast.success("Message copied"),
                    () => toast.error("Couldn't copy message"),
                  );
                }}
              >
                Copy text
              </DropdownMenuItem>
              {message.author !== session.webId && room && (
                <DropdownMenuItem
                  onSelect={() =>
                    askSafety({
                      kind: "report",
                      room,
                      message,
                      name,
                      returnTo: () => messageElement(message.id, onThread === undefined),
                    })
                  }
                >
                  Report message
                </DropdownMenuItem>
              )}
              {message.author !== undefined && message.author !== session.webId && !isBlocked && (
                <DropdownMenuItem
                  onSelect={() =>
                    askSafety({
                      kind: "block",
                      webId: message.author as string,
                      name,
                      returnTo: () => messageElement(message.id, onThread === undefined),
                    })
                  }
                >
                  Block {name}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </article>
  );
}
export function Timeline({
  url,
  messages,
  messageId,
  historyLoading,
  outgoing,
  loading,
  hasOlder,
  loadOlder,
  onEdit,
  onDelete,
  onTask,
  retry,
  discard,
  canRewrite,
  canModerate = false,
  readOnly = false,
  direct = false,
  onRendered,
  thread,
  onThread,
  lastRead,
  room,
  blank,
  onQuote,
}: {
  url: string;
  messages: Message[];
  messageId?: string | undefined;
  historyLoading?: RefObject<boolean>;
  outgoing: Outgoing[];
  loading: boolean;
  hasOlder: boolean;
  loadOlder: () => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message) => void;
  onTask: (message: Message) => void;
  retry: (id: string) => void;
  discard: (id: string) => void;
  canRewrite: boolean;
  canModerate?: boolean;
  /** A room Chat only reads (a SolidOS chat): no reactions, edits or replies. */
  readOnly?: boolean;
  /** The conversation is a direct message with one person. */
  direct?: boolean;
  onRendered?: (at: number) => void;
  /** Show only this thread (its root, then its replies) instead of the room's main timeline. */
  thread?: string | undefined;
  /** Opens a thread from the main timeline. */
  onThread?: ((root: string) => void) | undefined;
  /**
   * The reader's last-read time when the room opened (null: never read). A "New messages" line
   * then marks the first later message from someone else; undefined shows no line.
   */
  lastRead?: number | null | undefined;
  /** The conversation the messages are from; without it, none can be reported. */
  room?: Room | undefined;
  /** What an empty list says instead of being the beginning of the conversation. */
  blank?: string | undefined;
  /** Starts a message that quotes this one; absent where there is nowhere to write it. */
  onQuote?: ((message: Message) => void) | undefined;
}) {
  const { session, blocked } = useChat();
  const blockedIds = blocked.ids;
  const isBlocked = (message: Message) =>
    message.author !== undefined && blockedIds.has(message.author);
  const scroll = useRef<HTMLDivElement>(null);
  /** Where the reader is, unless they are following the latest message. */
  const place = useRef<Place | null>(null);
  /** The messages on screen when older ones were last asked for. */
  const askedFrom = useRef<Message[] | undefined>(undefined);
  /** Whether the room has been opened at its "New messages" line, or needs no such line. */
  const opened = useRef(false);
  const known = useRef<Set<string> | null>(null);
  const nearBottom = useRef(true);
  const lastTop = useRef(0);
  /** Keeps the latest message in view, unless a scroll up is still on its way to `onScroll`. */
  const stayAtBottom = useCallback((node: HTMLElement) => {
    if (
      node.scrollTop < lastTop.current &&
      node.scrollHeight - node.scrollTop - node.clientHeight >= 60
    )
      return;
    node.scrollTop = node.scrollHeight;
    lastTop.current = node.scrollTop;
  }, []);
  /** Keeps the reader at what is in view now, whatever the list does next. */
  const stayHere = useCallback((node: HTMLElement) => {
    place.current = placeIn(node);
    lastTop.current = node.scrollTop;
  }, []);
  // How the "Jump to latest" button reads: shown while scrolled up, counting what has arrived.
  const [away, setAway] = useState(false);
  const [missed, setMissed] = useState(0);
  const sent = useRef<Set<string> | null>(null);
  const ownHistoryRequest = useRef(false);
  const historyRequest = historyLoading ?? ownHistoryRequest;
  const [announcement, setAnnouncement] = useState("");
  const [focused, setFocused] = useState<string>();
  const target = useRef<string | undefined>(undefined);
  const [windowStart, setWindowStart] = useState(0);
  const heights = useRef(new Map<string, number>());
  const jumpedTo = useRef<string | undefined>(undefined);
  const [highlighted, setHighlighted] = useState<string>();
  const { all, summaries } = useMemo(() => {
    const merged = [
      ...new Map<string, TimelineMessage>(
        [...unlandedSends(outgoing, messages), ...messages].map((message) => [message.id, message]),
      ).values(),
    ].sort(
      (a, b) => (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id),
    );
    return thread === undefined
      ? { all: mainTimeline(merged), summaries: threadSummaries(merged) }
      : { all: threadMessages(merged, thread), summaries: undefined };
  }, [messages, outgoing, thread]);
  const rows = useMemo(() => {
    const items = buildTimeline(
      {
        roomId: url,
        lastRead: 253402300799999,
        messages: all.map((message) => ({
          ...message,
          roomId: url,
          senderId: message.author || "unknown",
          timestamp: message.published ? Date.parse(message.published) : 0,
        })),
      },
      { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, groupWithinMinutes: 5 },
    ).items;
    let day: string | undefined;
    return items.flatMap((item) => {
      if (item.kind === "day-divider") {
        day = item.date;
        return [];
      }
      if (item.kind !== "message-group") return [];
      return item.messages.map((message, index) => {
        const divider = day;
        day = undefined;
        return { message, grouped: index > 0, day: divider };
      });
    });
  }, [all, url]);
  const isOthers = ({ message }: { message: TimelineMessage }) =>
    message.author !== session.webId && !isBlocked(message) && !message.status && !message.deleted;
  // Writing here means having read what came before, on this device or another.
  const answered = rows.reduce(
    (at, { message }) =>
      message.author === session.webId && !message.status && message.published
        ? Math.max(at, Date.parse(message.published))
        : at,
    Number.NEGATIVE_INFINITY,
  );
  const readUntil = Math.max(answered, lastRead ?? Number.NEGATIVE_INFINITY);
  const firstUnread =
    lastRead === undefined
      ? undefined
      : rows.find(
          (row) =>
            isOthers(row) &&
            row.message.published !== undefined &&
            Date.parse(row.message.published) > readUntil,
        )?.message.id;
  const virtual = rows.length > 200;
  const start = virtual ? Math.max(0, Math.min(windowStart, rows.length - 200)) : 0;
  const rendered = rows.slice(start, start + 200);
  // A sent message's address changes when it reaches the pod (its document is then known). Its
  // row must stay the same element: a picture in it would load twice, and an open menu or dialog
  // would close. Only a repeated author and fragment falls back to the whole address.
  const usedKeys = new Set<string>();
  const rowKey = ({ author, id }: TimelineMessage) => {
    const short = `${author ?? ""} ${fragment(id)}`;
    const key = usedKeys.has(short) ? id : short;
    usedKeys.add(key);
    return key;
  };
  const rowIndex = (id: string | undefined) => {
    const exact = rows.findIndex(({ message }) => message.id === id);
    if (exact >= 0 || id === undefined) return exact;
    return rows.findIndex(({ message }) => fragment(message.id) === fragment(id));
  };
  /** How many rows from the start of the list have come into view: up to the lower edge. */
  const seenRows = () => {
    const node = scroll.current;
    if (!node) return 0;
    const edge = node.getBoundingClientRect().bottom;
    const seen = articles(node).findLast((row) => row.getBoundingClientRect().top <= edge);
    return seen ? rowIndex(seen.dataset.messageId) + 1 : 0;
  };
  /** Messages from others still below what is in view. */
  const newBelow = () => rows.slice(seenRows()).filter(isOthers).length;
  /** Say how far the reader has got. Following the latest message also covers its threads. */
  const report = () => {
    if (!onRendered) return;
    const all = nearBottom.current && thread === undefined && start + 200 >= rows.length;
    const seen: readonly TimelineMessage[] = all
      ? [...rendered.map(({ message }) => message), ...messages]
      : rows.slice(start, seenRows()).map(({ message }) => message);
    onRendered(
      seen.reduce(
        (at, message) =>
          !message.status && message.published ? Math.max(at, Date.parse(message.published)) : at,
        0,
      ),
    );
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is on screen is the trigger
  useEffect(report, [rows, start, onRendered, firstUnread]);
  const heightOf = (id: string) => heights.current.get(id) ?? 80;
  const topHeight = rows.slice(0, start).reduce((sum, row) => sum + heightOf(row.message.id), 0);
  const bottomHeight = rows
    .slice(start + 200)
    .reduce((sum, row) => sum + heightOf(row.message.id), 0);
  useEffect(() => {
    const ids = new Set(messages.map((message) => message.id));
    if (known.current) {
      const added = messages.filter(
        (message) =>
          !known.current?.has(message.id) &&
          message.author !== session.webId &&
          !(message.author !== undefined && blockedIds.has(message.author)) &&
          !message.deleted,
      );
      // A page of older messages is never announced.
      if (!historyRequest.current && added.length)
        setAnnouncement(
          `${added.length} new ${added.length === 1 ? "message" : "messages"}. ${added.map((message) => messagePlainText(message.content, url)).join(" ")}`,
        );
      // Only what this list shows below: a reply elsewhere is not something to jump to.
      const below = added.filter((message) =>
        thread === undefined ? !message.inReplyTo : message.inReplyTo === thread,
      ).length;
      if (!historyRequest.current && !nearBottom.current && below) {
        setAway(true);
        setMissed((count) => count + below);
      }
    }
    known.current = ids;
    if (!loading) historyRequest.current = false;
  }, [messages, thread, session.webId, loading, historyRequest, url, blockedIds]);
  // Sending from further up the history shows the message just sent.
  useLayoutEffect(() => {
    const ids = new Set(
      outgoing
        .filter((message) => (message.inReplyTo === undefined) === (thread === undefined))
        .map((message) => fragment(message.id)),
    );
    // Not one being delivered, which only changes its address, nor one from another tab, which
    // arrives here already in the queue.
    if (
      sent.current &&
      outgoing.some(
        (message) =>
          !message.queueId &&
          ids.has(fragment(message.id)) &&
          !sent.current?.has(fragment(message.id)),
      )
    ) {
      nearBottom.current = true;
      lastTop.current = 0;
      place.current = null;
    }
    sent.current = ids;
  }, [outgoing, thread]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: rowIndex and newBelow only read `rows`
  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node) return;
    for (const row of node.querySelectorAll<HTMLElement>("[data-row-id]"))
      heights.current.set(row.dataset.rowId as string, row.getBoundingClientRect().height);
    // A pending deep link owns the window; automatic bottom scrolling could unmount its article.
    if (
      messageId &&
      jumpedTo.current !== messageId &&
      rows.some((row) => row.message.id === messageId)
    ) {
      opened.current = true;
      nearBottom.current = false;
      place.current = null;
      return;
    }
    if (!opened.current && lastRead !== undefined && rows.length) {
      const index = nearBottom.current && !messageId ? rowIndex(firstUnread) : -1;
      if (virtual && index >= 0 && (index < start || index >= start + 200)) {
        setWindowStart(Math.max(0, Math.min(rows.length - 200, index - 30)));
        return;
      }
      opened.current = true;
      const line = index < 0 ? null : node.querySelector<HTMLElement>(".chat-unread-line");
      if (line) {
        // With the day it was written, where that starts here too.
        const start = line.previousElementSibling ?? line;
        const top = start.getBoundingClientRect().top - node.getBoundingClientRect().top;
        // Everything new fits: the latest message is the better place to be.
        if (node.scrollHeight - (node.scrollTop + top) > node.clientHeight) {
          node.scrollTop += top;
          nearBottom.current = false;
          stayHere(node);
          setAway(true);
          setMissed(newBelow());
          return;
        }
      }
    }
    if (nearBottom.current) {
      if (virtual && start !== rows.length - 200) setWindowStart(rows.length - 200);
      else stayAtBottom(node);
      return;
    }
    // Whatever was added, changed or taken away, what is being read stays where it is.
    const mark = place.current;
    const index = mark ? rowIndex(mark.id) : -1;
    if (!mark || index < 0) {
      stayHere(node);
      return;
    }
    if (virtual && (index < start || index >= start + 200)) {
      setWindowStart(Math.max(0, Math.min(rows.length - 200, index - 30)));
      return;
    }
    const id = rows[index]?.message.id as string;
    const target = articles(node).find((row) => row.dataset.messageId === id);
    if (!target) return;
    // A scroll the page has not been told about yet is the reader's own: it is kept.
    const scrolled = node.scrollTop - lastTop.current;
    node.scrollTop +=
      target.getBoundingClientRect().top - node.getBoundingClientRect().top - (mark.top - scrolled);
    stayHere(node);
  }, [messageId, rows, start, virtual, stayAtBottom, stayHere, firstUnread, lastRead]);
  useLayoutEffect(() => {
    if (!messageId) {
      jumpedTo.current = undefined;
      return;
    }
    if (jumpedTo.current === messageId) return;
    const index = rows.findIndex((row) => row.message.id === messageId);
    if (index < 0) return;
    nearBottom.current = false;
    place.current = null;
    target.current = messageId;
    setFocused(messageId);
    if (virtual && (index < start || index >= start + 200)) {
      setWindowStart(Math.max(0, Math.min(rows.length - 200, index - 30)));
      return;
    }
    const article = [
      ...(scroll.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? []),
    ].find((node) => node.dataset.messageId === messageId);
    if (!article) return;
    jumpedTo.current = messageId;
    article.scrollIntoView?.({ block: "center", behavior: "auto" });
    if (scroll.current) stayHere(scroll.current);
    if (
      !(
        document.activeElement instanceof Element &&
        document.activeElement.closest(
          'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]',
        )
      )
    )
      article.focus({ preventScroll: true });
    setHighlighted(messageId);
  }, [messageId, rows, start, virtual, stayHere]);
  useEffect(() => {
    if (!highlighted) return;
    const timer = setTimeout(() => setHighlighted(undefined), 3000);
    return () => clearTimeout(timer);
  }, [highlighted]);
  // A taller composer, a phone's keyboard or a rotated screen must not cover the latest message.
  useEffect(() => {
    const node = scroll.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (nearBottom.current) stayAtBottom(node);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [stayAtBottom]);
  const settle = () => {
    setAway(!nearBottom.current);
    if (nearBottom.current) setMissed(0);
    else if (missed) setMissed((count) => Math.min(count, newBelow()));
  };
  const jumpToLatest = () => {
    const node = scroll.current;
    if (!node) return;
    nearBottom.current = true;
    place.current = null;
    if (virtual) setWindowStart(rows.length - 200);
    node.scrollTop = node.scrollHeight;
    lastTop.current = node.scrollTop;
    settle();
    // The button is about to go: keep the keyboard in the messages.
    node.focus({ preventScroll: true });
  };
  const older = (filling = false) => {
    if (loading || !hasOlder) return;
    askedFrom.current = messages;
    // Filling the screen keeps the latest message in view; anyone else stays where they are.
    if (!filling || !nearBottom.current) {
      if (scroll.current && !place.current) stayHere(scroll.current);
      nearBottom.current = false;
    }
    historyRequest.current = true;
    loadOlder();
  };
  // Read ahead, so that scrolling up does not stop at every page. After a page that failed, wait
  // for the reader to reach the top and ask again.
  const fills = useRef(0);
  const failedAt = useRef<Message[] | undefined>(undefined);
  const nearTop = (node: HTMLElement) =>
    node.scrollTop <= (failedAt.current === messages ? 2 : node.clientHeight);
  // Still near the top once a page has arrived, because it held nothing for this list, or the
  // room opened with less than fills the screen: go on. A page that failed brings no new
  // messages, and is asked for again only by the reader.
  const askOlder = useRef(older);
  askOlder.current = older;
  useEffect(() => {
    if (loading) return;
    const asked = askedFrom.current;
    askedFrom.current = undefined;
    if (asked === messages) {
      failedAt.current = messages;
      return;
    }
    const node = scroll.current;
    if (!node?.clientHeight || failedAt.current === messages) return;
    // A few pages at most: a quiet room is no reason to read all of its history.
    const short = node.scrollHeight <= node.clientHeight && fills.current < MAX_FILLS;
    if (short) fills.current++;
    if (short || (asked && !nearBottom.current && node.scrollTop <= node.clientHeight))
      askOlder.current(short);
  }, [loading, messages]);
  const focusIndex = (index: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, index))];
    if (!row) return;
    setFocused(row.message.id);
    target.current = row.message.id;
    if (virtual) setWindowStart(Math.max(0, Math.min(rows.length - 200, index - 30)));
    nearBottom.current = false;
    // The message about to have the focus is the place now.
    place.current = null;
    const article = () =>
      [...(scroll.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])].find(
        (node) => node.dataset.messageId === row.message.id,
      );
    // Focus a rendered row now, so Enter right after an arrow key acts on the new row; a row
    // outside the virtual window is focused once it has rendered.
    const rendered = article();
    if (rendered) rendered.focus();
    else requestAnimationFrame(() => article()?.focus());
  };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    // A picture's dialog is outside the list on the page, but its keys arrive here too.
    if (
      event.target instanceof Element &&
      event.target.closest("button,a,[role=menu],[role=dialog]")
    )
      return;
    // A fast second key press arrives before the first one's focus has rendered, so read the
    // latest target from a ref rather than from state or the DOM.
    const current = target.current ?? focused;
    const index = rows.findIndex((row) => row.message.id === current);
    if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      focusIndex(
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? rows.length - 1
            : index < 0
              ? event.key === "ArrowUp"
                ? rows.length - 1
                : 0
              : index + (event.key === "ArrowUp" ? -1 : 1),
      );
    }
    if (
      (event.key === "Enter" || (event.key === "F10" && event.shiftKey)) &&
      event.target instanceof HTMLElement &&
      event.target.matches("article")
    ) {
      event.preventDefault();
      event.target.querySelector<HTMLButtonElement>('[aria-label="Message actions"]')?.focus();
      event.target
        .querySelector<HTMLButtonElement>('[aria-label="Message actions"]')
        ?.dispatchEvent(
          new globalThis.KeyboardEvent("keydown", {
            key: "ArrowDown",
            bubbles: true,
            cancelable: true,
          }),
        );
    }
  };
  const log = (
    <div
      className="chat-timeline"
      ref={scroll}
      role="log"
      aria-label="Messages"
      aria-live="polite"
      aria-relevant="additions text"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the message log is a keyboard navigation entry point
      tabIndex={0}
      onKeyDown={keyboard}
      onScroll={() => {
        const node = scroll.current;
        if (!node) return;
        nearBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
        lastTop.current = node.scrollTop;
        place.current = nearBottom.current ? null : placeIn(node);
        settle();
        report();
        if (virtual) {
          let cumulative = 0;
          let index = 0;
          while (index < rows.length && cumulative < node.scrollTop) {
            cumulative += heightOf(rows[index]?.message.id as string);
            index++;
          }
          const nextStart = Math.max(0, Math.min(rows.length - 200, index - 30));
          if (nextStart !== start) setWindowStart(nextStart);
        }
        if (nearTop(node) && node.scrollHeight > node.clientHeight) older(nearBottom.current);
      }}
      // At the very top there is nothing left to scroll, so no scroll says more is wanted.
      onWheel={(event) => {
        // A picture's dialog is outside the list on the page, but its wheel arrives here too.
        const node = event.currentTarget;
        if (event.deltaY < 0 && node.scrollTop <= 2 && node.contains(event.target as Node)) older();
      }}
    >
      <div aria-live="off">
        <div className="chat-history-action">
          {hasOlder && (
            <Button variant="ghost" size="sm" onClick={() => older()} disabled={loading}>
              {loading ? "Loading earlier messages…" : "Load earlier messages"}
            </Button>
          )}
        </div>
        {virtual && <div style={{ height: topHeight }} aria-hidden="true" />}
        {rendered.map(({ message, grouped, day }) => (
          <div key={rowKey(message)} data-row-id={message.id}>
            {day && (
              <div className="chat-day">
                <span>{dayLabel(day)}</span>
              </div>
            )}
            {firstUnread === message.id && (
              <div className="chat-day chat-unread-line">
                <span>New messages</span>
              </div>
            )}
            <MessageArticle
              url={url}
              message={message}
              // The "New messages" line starts a new block, so its first message says whose it is.
              grouped={grouped && firstUnread !== message.id}
              direct={direct}
              highlighted={highlighted === message.id}
              tabIndex={focused === message.id ? 0 : -1}
              onFocus={() => setFocused(message.id)}
              onEdit={onEdit}
              onDelete={onDelete}
              onTask={onTask}
              retry={retry}
              discard={discard}
              canRewrite={canRewrite}
              canModerate={canModerate}
              readOnly={readOnly}
              thread={summaries?.get(message.id)}
              onThread={thread === undefined ? onThread : undefined}
              room={room}
              onQuote={onQuote}
            />
          </div>
        ))}
        {virtual && <div style={{ height: bottomHeight }} aria-hidden="true" />}
        {!all.length && !loading && blank !== undefined && (
          <p className="chat-first-message">{blank}</p>
        )}
        {!all.length && !loading && !hasOlder && blank === undefined && (
          <p className="chat-first-message">
            This is the beginning of your conversation. Say hello.
          </p>
        )}
      </div>
      <div className="sr-only" aria-atomic="true">
        {announcement}
      </div>
    </div>
  );
  return (
    <div className="chat-timeline-frame">
      {log}
      {away && rows.length > 0 && (
        <Button variant="outline" size="sm" className="chat-jump" onClick={jumpToLatest}>
          <ArrowDown size={16} aria-hidden="true" />
          {missed > 0 ? `${missed} new ${missed === 1 ? "message" : "messages"}` : "Jump to latest"}
        </Button>
      )}
    </div>
  );
}
