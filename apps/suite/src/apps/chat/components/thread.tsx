// AUTHORED-BY Claude Opus 5.5
"use client";
import { IconButton, LoadingSkeleton } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Message } from "../lib/client";
import { threadMessages } from "../lib/timeline";
import { type Outgoing, useChat } from "../state/chat-context";
import { Composer } from "./composer";
import { Timeline } from "./timeline";

/**
 * The side pane of `/chat/r/[ref]/t/[msgRef]`: a thread's first message, its replies and a reply
 * composer. Messages come from the room's timeline, so opening a thread never refetches. Key it
 * by the root so an edit in progress never carries over to another thread.
 */
export function ThreadPane({
  url,
  root,
  messages,
  outgoing,
  state,
  canRewrite,
  canModerate,
  disabledReason,
  send,
  attach,
  onDelete,
  onTask,
  retry,
  discard,
  onClose,
}: {
  url: string;
  root: string;
  messages: Message[];
  outgoing: Outgoing[];
  /** "loading" while the room's history is searched for the thread's first message. */
  state: "loading" | "ready" | "missing" | "invalid";
  canRewrite: boolean;
  canModerate: boolean;
  disabledReason: string | undefined;
  send: (text: string, inReplyTo: string) => void;
  attach?: ((file: File) => Promise<string>) | undefined;
  onDelete: (message: Message) => void;
  onTask: (message: Message) => void;
  retry: (id: string) => void;
  discard: (id: string) => void;
  onClose: () => void;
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
      ) : !ready ? (
        <p className="chat-state" role="status">
          {state === "invalid"
            ? "This thread link isn't valid."
            : "This thread couldn't be found in the loaded history."}
        </p>
      ) : (
        <>
          <Timeline
            url={url}
            thread={root}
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
            retry={retry}
            discard={discard}
          />
          {!replies.length && <p className="chat-hint chat-thread-empty">No replies yet.</p>}
          <Composer
            url={url}
            draftKey={root}
            label="Reply"
            send={(text) => send(text, root)}
            attach={attach}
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
