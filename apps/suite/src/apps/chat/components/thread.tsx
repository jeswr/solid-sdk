// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, IconButton, LoadingSkeleton } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Message, Room } from "../lib/client";
import { threadMessages } from "../lib/timeline";
import { type Outgoing, useChat } from "../state/chat-context";
import { Composer } from "./composer";
import type { MessageActions } from "./message";
import { Timeline } from "./timeline";

/**
 * The side pane of `/chat/r/[ref]/t/[msgRef]`: a thread's first message, its replies and a reply
 * composer. Messages come from the room's timeline (plus, for an old thread, the weeks it started
 * in). `partial` says days between those weeks and the loaded history were not read, so replies
 * may be missing. Key it by the root so an edit in progress never carries over to another thread.
 */
export function ThreadPane({
  url,
  root,
  messageId,
  messages,
  outgoing,
  state,
  partial = false,
  loadOlder,
  reload,
  canRewrite,
  canModerate,
  disabledReason,
  send,
  attach,
  detach,
  onDelete,
  onTask,
  retry,
  discard,
  onClose,
  room,
  seen,
}: {
  url: string;
  root: string;
  /** A reply a link names: it is brought into view and marked. */
  messageId?: string | undefined;
  messages: Message[];
  outgoing: Outgoing[];
  /** "loading" while the room's history is searched for the thread's first message. */
  state: "loading" | "ready" | "missing" | "invalid" | "restricted";
  /** Replies between the thread's first weeks and the loaded history may not be shown. */
  partial?: boolean | undefined;
  /** Loads another page of the room's history (shown with `partial`). */
  loadOlder?: (() => void) | undefined;
  /** Reads the thread's own history again after a poll change or an explicit retry. */
  reload?: (() => void) | undefined;
  canRewrite: boolean;
  canModerate: boolean;
  disabledReason: string | undefined;
  send: (text: string, inReplyTo: string) => void;
  attach?: ((file: File) => Promise<string>) | undefined;
  detach?: ((address: string) => Promise<void>) | undefined;
  onDelete: (message: Message) => void;
  onTask: (message: Message) => void;
  retry: (id: string) => void;
  discard: (id: string) => void;
  onClose: () => void;
  room?: Room | undefined;
  seen?: MessageActions["seen"];
}) {
  const { session } = useChat();
  const [editing, setEditing] = useState<Message>();
  const pane = useRef<HTMLElement>(null);
  const heading = useId();
  const ready = state === "ready";
  // Opening a thread puts the cursor in its reply field, ready to type.
  useEffect(() => {
    if (ready) pane.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  }, [ready]);
  const replies = threadMessages([...messages, ...outgoing], root).slice(1);
  // Up arrow in an empty reply field edits the reader's newest delivered reply.
  const lastOwn = canRewrite
    ? threadMessages(messages, root)
        .slice(1)
        .filter((message) => message.author === session.webId && !message.deleted)
        .at(-1)
    : undefined;
  return (
    <aside
      ref={pane}
      className="chat-thread"
      aria-labelledby={heading}
      onKeyDown={(event) => {
        // Escape closes the pane unless a menu, dialog or edit is using it.
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          editing ||
          (event.target instanceof Element && event.target.closest("[role=menu]"))
        )
          return;
        event.preventDefault();
        onClose();
      }}
    >
      <header className="chat-thread-header">
        <h2 id={heading}>Thread</h2>
        <IconButton label="Close thread" variant="ghost" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </IconButton>
      </header>
      {state === "loading" ? (
        <LoadingSkeleton preset="list" label="Loading thread" />
      ) : !ready && state !== "restricted" ? (
        <div className="chat-state">
          <p role="status">
            {state === "invalid"
              ? "This thread link isn't valid."
              : "This thread couldn't be found in the loaded history."}
          </p>
          {state === "missing" && reload && (
            <Button variant="outline" size="sm" onClick={reload}>
              Try again
            </Button>
          )}
        </div>
      ) : (
        <>
          {ready && partial && (
            <div className="chat-thread-partial">
              <p className="chat-hint" role="note">
                Some replies between the start of this thread and recent messages may be missing.
              </p>
              {loadOlder && (
                <Button variant="outline" size="sm" onClick={loadOlder}>
                  Load older messages
                </Button>
              )}
            </div>
          )}
          {ready && (
            <Timeline
              url={url}
              thread={root}
              messageId={messageId === root ? undefined : messageId}
              messages={messages}
              outgoing={outgoing}
              loading={false}
              hasOlder={false}
              loadOlder={() => {}}
              canRewrite={canRewrite}
              canModerate={canModerate}
              onEdit={setEditing}
              onDelete={onDelete}
              onTask={onTask}
              refreshThread={reload}
              retry={retry}
              discard={discard}
              room={room}
              direct={room?.isDirect}
              seen={seen}
            />
          )}
          {!replies.length && <p className="chat-hint chat-thread-empty">No replies yet.</p>}
          <Composer
            url={url}
            room={room}
            draftKey={root}
            label="Reply"
            send={(text) => send(text, root)}
            attach={attach}
            detach={detach}
            editing={editing}
            onEdit={setEditing}
            lastOwn={lastOwn}
            disabledReason={disabledReason}
          />
        </>
      )}
    </aside>
  );
}
