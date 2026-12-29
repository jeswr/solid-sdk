// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// biome-ignore-all lint/suspicious/noArrayIndexKey: syntax tokens are stateless and replaced with each parsed message

"use client";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Copy, Paperclip } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { SuiteChip } from "@/components/chips";
import { encodeRef } from "@/lib/refs";
import {
  attachmentLabel,
  type BlockNode,
  type InlineNode,
  isAttachmentLink,
  largeEmoji,
  messageAttachments,
  parseMessageText,
} from "../lib/text";
import { MessageFiles } from "./attachments";

function Inline({ nodes, room }: { nodes: InlineNode[]; room?: string | undefined }) {
  return nodes.map((node, index) => (
    <Fragment key={index}>
      {node.type === "chip" ? (
        <SuiteChip reference={node.ref} />
      ) : node.type === "text" || node.type === "emoji" ? (
        node.value
      ) : node.type === "code" ? (
        <code>{node.value}</code>
      ) : node.type === "bold" ? (
        <strong>
          <Inline nodes={node.children} room={room} />
        </strong>
      ) : node.type === "italic" ? (
        <em>
          <Inline nodes={node.children} room={room} />
        </em>
      ) : node.type === "link" && room !== undefined && isAttachmentLink(node.href, room) ? (
        // A file uploaded to the room opens in Drive's preview, which reads it with the session.
        <Link href={`/drive/p/${encodeRef(node.href)}`} className="chat-attachment">
          <Paperclip size={14} aria-hidden="true" />
          {attachmentLabel(node.href)}
        </Link>
      ) : node.type === "link" ? (
        <a href={node.href} target="_blank" rel="noopener noreferrer nofollow">
          {node.label}
        </a>
      ) : node.type === "mention" && node.webId ? (
        <a href={node.webId} target="_blank" rel="noopener noreferrer nofollow">
          {node.label}
        </a>
      ) : node.type === "mention" ? (
        node.label
      ) : null}
    </Fragment>
  ));
}
/** `room` shows files uploaded to that room as files: below the words, or in the line they are in. */
export function MessageText({
  text,
  room,
  about,
}: {
  text: string;
  room?: string | undefined;
  /** Who sent it and when, said beside its pictures when one is opened. */
  about?: string | undefined;
}) {
  const parts = room === undefined ? { text, files: [] } : messageAttachments(text, room);
  return (
    <>
      {parts.text.trim() && <MessageWords text={parts.text} room={room} />}
      <MessageFiles files={parts.files} about={about} />
    </>
  );
}
/** Shorter than this, a message can't reach the lines at which it is cut (`.chat-long`). */
const LONG_TEXT = 700;
const LONG_LINES = 12;
const mayBeLong = (text: string) =>
  text.length > LONG_TEXT || text.split("\n", LONG_LINES + 1).length > LONG_LINES;
/**
 * Shows the first lines of a long message, with "Read more" over the last of them, so that adding
 * the button moves nothing on the page. All of it is there for a screen reader and for copying.
 */
function LongText({ children }: { children: ReactNode }) {
  const text = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const node = text.current;
    if (!node || open) return;
    const measure = () => setCut(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [open]);
  return (
    <div className="chat-long" data-open={open ? "" : undefined} data-cut={cut ? "" : undefined}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: not a control; it hears the focus of links inside, so that one past the cut is seen when the keyboard reaches it */}
      <div
        ref={text}
        className="chat-long-text"
        onFocus={(event) => {
          const edge = event.currentTarget.getBoundingClientRect().bottom;
          if (cut && event.target.getBoundingClientRect().bottom > edge) setOpen(true);
        }}
      >
        {children}
      </div>
      {(cut || open) && (
        <Button
          size="sm"
          variant="link"
          className="chat-long-toggle"
          aria-expanded={open}
          onClick={() => {
            // Closing a message scrolled past would leave the reader somewhere further down.
            if (open) text.current?.closest("article")?.scrollIntoView?.({ block: "nearest" });
            setOpen(!open);
          }}
        >
          {open ? "Show less" : "Read more"}
        </Button>
      )}
    </div>
  );
}
function CodeBlock({ code }: { code: string }) {
  return (
    <div className="chat-code">
      <pre>
        <code>{code}</code>
      </pre>
      <IconButton
        label="Copy code"
        variant="ghost"
        size="icon-sm"
        onClick={() =>
          void navigator.clipboard.writeText(code).then(
            () => toast.success("Code copied"),
            () => toast.error("Couldn't copy the code"),
          )
        }
      >
        <Copy size={14} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
/** How many emoji a message is, when it is a few of them and nothing else: they show large. */
function onlyEmoji(blocks: readonly BlockNode[]): number {
  const [block, another] = blocks;
  if (block?.type !== "paragraph" || another) return 0;
  let text = "";
  for (const node of block.children) {
    if (node.type !== "text" && node.type !== "emoji") return 0;
    text += node.value;
  }
  return largeEmoji(text);
}
function MessageWords({ text, room }: { text: string; room: string | undefined }) {
  const blocks = parseMessageText(text);
  const words = <Blocks blocks={blocks} room={room} />;
  return (
    <div className="chat-message-text" data-emoji={onlyEmoji(blocks) || undefined}>
      {mayBeLong(text) ? <LongText>{words}</LongText> : words}
    </div>
  );
}
function Blocks({ blocks, room }: { blocks: BlockNode[]; room: string | undefined }) {
  return blocks.map((block, index) => (
    <Fragment key={index}>
      {block.type === "paragraph" ? (
        <p dir="auto">
          <Inline nodes={block.children} room={room} />
        </p>
      ) : block.type === "quote" ? (
        <blockquote>
          <p dir="auto">
            <Inline nodes={block.children} room={room} />
          </p>
        </blockquote>
      ) : block.type === "codeBlock" ? (
        <CodeBlock code={block.value} />
      ) : (
        block.type === "list" &&
        (block.ordered ? (
          <ol start={block.start}>
            {block.items.map((item, i) => (
              <li key={i} dir="auto">
                <Inline nodes={item} room={room} />
              </li>
            ))}
          </ol>
        ) : (
          <ul>
            {block.items.map((item, i) => (
              <li key={i} dir="auto">
                <Inline nodes={item} room={room} />
              </li>
            ))}
          </ul>
        ))
      )}
    </Fragment>
  ));
}
