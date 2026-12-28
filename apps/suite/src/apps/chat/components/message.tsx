// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
/** One message as a bubble: the reader's own on the right, everyone else's on the left. */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { Clock, MoreHorizontal, Reply } from "lucide-react";
import { useRef, useState } from "react";
import { formatTime } from "@/lib/dates";
import type { Message, Room } from "../lib/client";
import { messagePlainText, personLabel } from "../lib/text";
import type { ThreadSummary } from "../lib/timeline";
import { useChat } from "../state/chat-context";
import type { MessageSeen } from "../state/seen";
import { useTouchMessage } from "../state/touch-message";
import { ChatAvatar } from "./avatar";
import { useProfile } from "./chat-app";
import { ReactionBar } from "./emoji";
import { canForward, ForwardDialog, ForwardedMark } from "./forward";
import { messageElement } from "./message-focus";
import { copyMessageLink } from "./message-link";
import { MessageText } from "./message-text";
import { PersonMenu } from "./person-menu";
import { PollCard } from "./poll";
import {
  AddReaction,
  AllReactions,
  ReactionChips,
  ReactionMenuItems,
  useReactions,
} from "./reactions";
import { MessageInfoDialog, MessageTicks } from "./seen";
import { StarMark, StarMenuItem } from "./starred";

export type TimelineMessage = Message & {
  status?: "sending" | "failed" | undefined;
  unsaved?: true | undefined;
  kept?: true | undefined;
  stale?: true | undefined;
  queueId?: string | undefined;
  /** Written here and not read back yet: only the queue's own copy of a message has it. */
  localId?: string | undefined;
};
/** The pod has it. Who has seen it is known once the conversation has been read again. */
const JUST_SENT: MessageSeen = { status: "sent", seen: [], waiting: [] };

/** What a conversation lets the reader do with its messages. */
export interface MessageActions {
  onEdit: (message: Message) => void;
  onDelete: (message: Message) => void;
  onTask: (message: Message) => void;
  retry: (id: string) => void;
  discard: (id: string) => void;
  canRewrite: boolean;
  canModerate?: boolean | undefined;
  /** A room Chat only reads (a SolidOS chat): no reactions, edits or replies. */
  readOnly?: boolean | undefined;
  /** The conversation is a direct message with one person: nobody has to be named in it. */
  direct?: boolean | undefined;
  /** The conversation, for a report to say where it was written and who runs it. */
  room?: Room | undefined;
  /** Starts a message that quotes this one; absent where there is nowhere to write it. */
  onQuote?: ((message: Message) => void) | undefined;
  /** Opens the thread rooted at the given message; absent inside a thread. */
  onThread?: ((root: string) => void) | undefined;
  /** A thread can have its own older weeks that the room refresh does not cover. */
  refreshThread?: (() => void) | undefined;
  /** Who has seen each of the reader's own messages. */
  seen?: ReadonlyMap<string, MessageSeen> | undefined;
}
export function MessageArticle({
  url,
  message,
  grouped,
  tabIndex,
  onFocus,
  highlighted,
  thread,
  onEdit,
  onDelete,
  onTask,
  retry,
  discard,
  canRewrite,
  canModerate = false,
  readOnly = false,
  direct = false,
  room,
  onQuote,
  onThread,
  refreshThread,
  seen,
}: MessageActions & {
  url: string;
  message: TimelineMessage;
  /** It follows another by the same person, a moment later. */
  grouped: boolean;
  tabIndex: number;
  onFocus: () => void;
  highlighted: boolean;
  /** The replies to this message, shown in the main timeline only. */
  thread?: ThreadSummary | undefined;
}) {
  const { session, blocked, askSafety } = useChat();
  const [shown, setShown] = useState(false);
  const [menu, setMenu] = useState<"keys" | "touch">();
  const [dialog, setDialog] = useState<"info" | "forward">();
  const own = message.author !== undefined && message.author === session.webId;
  const isBlocked = message.author !== undefined && blocked.ids.has(message.author);
  const article = useRef<HTMLElement>(null);
  const reactions = useReactions(url, message, { readOnly, fallback: article });
  /** What a menu item leads to, once the menu has let go of the focus. */
  const next = useRef<() => void>(undefined);
  const after = (action: () => void) => () => {
    next.current = action;
  };
  const settled = !message.deleted && !message.status;
  const reply = settled
    ? onQuote
      ? () => onQuote(message)
      : onThread && (() => onThread(message.inReplyTo ?? message.id))
    : undefined;
  const touch = useTouchMessage(article, {
    onHold: settled ? () => setMenu("touch") : undefined,
    onSwipe: readOnly ? undefined : reply,
  });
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
  // This one, in the room or the thread, unless a refresh has put another in its place.
  const back = () => (article.current?.isConnected ? article.current : messageElement(message.id));
  return (
    <article
      ref={article}
      className="chat-message"
      data-message-id={message.id}
      data-own={own ? "" : undefined}
      data-direct={direct ? "" : undefined}
      data-highlighted={highlighted ? "" : undefined}
      data-grouped={grouped ? "" : undefined}
      tabIndex={tabIndex}
      aria-label={`${name}, ${time}`}
      onFocus={onFocus}
      {...touch}
    >
      {!own &&
        !direct &&
        (grouped ? (
          <span className="chat-avatar-space" aria-hidden="true" />
        ) : (
          <PersonMenu webId={message.author ?? ""} name={name} direct={direct} decorative>
            <ChatAvatar id={message.author ?? ""} name={name} />
          </PersonMenu>
        ))}
      <div className="chat-message-body">
        <div className="chat-bubble">
          {!own && !direct && !grouped && (
            <div className="chat-message-name">
              <PersonMenu webId={message.author ?? ""} name={name} direct={direct}>
                <strong dir="auto">{name}</strong>
              </PersonMenu>
            </div>
          )}
          {message.forwarded && !message.deleted && <ForwardedMark />}
          <div className="chat-bubble-line">
            {message.deleted ? (
              <p className="chat-deleted">Message deleted</p>
            ) : message.poll && settled ? (
              <PollCard
                url={url}
                message={message}
                poll={message.poll}
                own={own}
                readOnly={readOnly}
                refreshThread={refreshThread}
              />
            ) : (
              <MessageText text={message.content} room={url} about={`${name}, ${time}`} />
            )}
            {/* Keeps the words and the time apart when the message is read or copied as text. */}{" "}
            <div className="chat-message-meta">
              {settled && <StarMark id={message.id} />}
              {message.edited && <span className="chat-edited">edited</span>}
              <time
                className="chat-timestamp"
                dateTime={message.published}
                title={message.published}
              >
                {time}
              </time>
              {message.status === "sending" ? (
                <span className="chat-delivery">
                  <Clock size={12} aria-hidden="true" />
                  <span className="sr-only">Sending…</span>
                </span>
              ) : (
                own &&
                settled && (
                  <MessageTicks
                    seen={
                      seen?.get(message.id) ??
                      (message.localId === undefined ? undefined : JUST_SENT)
                    }
                  />
                )
              )}
            </div>
          </div>
        </div>
        {message.task && !message.deleted && (
          <p className="chat-task-marker">Task: {message.task.title}</p>
        )}
        {settled && <ReactionChips reactions={reactions} />}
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
      {settled && (
        <div className="chat-message-tools">
          {!readOnly && <AddReaction reactions={reactions} />}
          {readOnly && <AllReactions reactions={reactions} />}
          <DropdownMenu
            open={menu !== undefined}
            onOpenChange={(open) => setMenu(open ? "keys" : undefined)}
          >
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
              collisionPadding={8}
              className="chat-message-actions"
              data-touch={menu === "touch" ? "" : undefined}
              onCloseAutoFocus={(event) => {
                if (reactions.menuClosed(event)) return;
                const action = next.current;
                if (!action) return;
                next.current = undefined;
                event.preventDefault();
                action();
              }}
            >
              {/* Under a finger the reactions come first, all in view, as on any phone. */}
              {menu === "touch" && !readOnly && (
                <>
                  <div className="chat-menu-reactions">
                    <ReactionBar
                      onPick={reactions.react}
                      onMore={() => reactions.openAfterMenu("all")}
                    />
                  </div>
                  <DropdownMenuSeparator />
                </>
              )}
              {onQuote && (
                <DropdownMenuItem onSelect={after(() => onQuote(message))}>
                  Reply with a quote
                </DropdownMenuItem>
              )}
              {onThread && (
                <DropdownMenuItem onSelect={() => onThread(message.inReplyTo ?? message.id)}>
                  Reply in thread
                </DropdownMenuItem>
              )}
              <ReactionMenuItems reactions={reactions} picker={menu !== "touch"} />
              {canForward(message) && (
                <DropdownMenuItem onSelect={after(() => setDialog("forward"))}>
                  Forward
                </DropdownMenuItem>
              )}
              <StarMenuItem room={url} message={message} />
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
              <DropdownMenuItem onSelect={() => copyMessageLink(url, message)}>
                Copy link
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onTask(message)}>Turn into task</DropdownMenuItem>
              {own && seen?.has(message.id) && (
                <DropdownMenuItem onSelect={after(() => setDialog("info"))}>
                  Message info
                </DropdownMenuItem>
              )}
              {own && canRewrite && (
                <>
                  {/* People have voted on what it says. */}
                  {!message.poll && (
                    <DropdownMenuItem onSelect={after(() => onEdit(message))}>
                      Edit
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => onDelete(message)}>Delete</DropdownMenuItem>
                </>
              )}
              {!own && canModerate && (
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
              {!own && room && (
                <DropdownMenuItem
                  onSelect={() =>
                    askSafety({ kind: "report", room, message, name, returnTo: back })
                  }
                >
                  Report message
                </DropdownMenuItem>
              )}
              {!own && message.author !== undefined && !isBlocked && (
                <DropdownMenuItem
                  onSelect={() =>
                    askSafety({
                      kind: "block",
                      webId: message.author as string,
                      name,
                      returnTo: back,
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
      {/* Comes into view from the side as the message is pulled across. */}
      {reply && !readOnly && (
        <span className="chat-swipe-mark" aria-hidden="true">
          <Reply className="suite-rtl-mirror" size={18} />
        </span>
      )}
      {dialog === "forward" && (
        <ForwardDialog
          message={message}
          room={url}
          back={back}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog === "info" && (
        <MessageInfoDialog
          seen={seen?.get(message.id)}
          onClose={() => setDialog(undefined)}
          returnTo={back}
        />
      )}
    </article>
  );
}
