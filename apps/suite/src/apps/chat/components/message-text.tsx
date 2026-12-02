// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// biome-ignore-all lint/suspicious/noArrayIndexKey: syntax tokens are stateless and replaced with each parsed message

import { Paperclip } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { SuiteChip } from "@/components/chips";
import { encodeRef } from "@/lib/refs";
import { attachmentLabel, type InlineNode, isAttachmentLink, parseMessageText } from "../lib/text";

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
/** `room` turns links to files uploaded to that room into attachment links. */
export function MessageText({ text, room }: { text: string; room?: string | undefined }) {
  return (
    <div className="chat-message-text">
      {parseMessageText(text).map((block, index) => (
        <Fragment key={index}>
          {block.type === "paragraph" ? (
            <p>
              <Inline nodes={block.children} room={room} />
            </p>
          ) : block.type === "quote" ? (
            <blockquote>
              <Inline nodes={block.children} room={room} />
            </blockquote>
          ) : block.type === "codeBlock" ? (
            <pre>
              <code>{block.value}</code>
            </pre>
          ) : (
            block.type === "list" &&
            (block.ordered ? (
              <ol start={block.start}>
                {block.items.map((item, i) => (
                  <li key={i}>
                    <Inline nodes={item} room={room} />
                  </li>
                ))}
              </ol>
            ) : (
              <ul>
                {block.items.map((item, i) => (
                  <li key={i}>
                    <Inline nodes={item} room={room} />
                  </li>
                ))}
              </ul>
            ))
          )}
        </Fragment>
      ))}
    </div>
  );
}
