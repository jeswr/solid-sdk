// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { SquarePen } from "lucide-react";
import Link from "next/link";
import { type ConversationSummary, isConversationUnread } from "../lib/conversation";
import { formatStamp } from "../lib/format";
import type { Query } from "../lib/hooks";
import { resourceSlug } from "../lib/paths";
import type { Row } from "../lib/client";
import { QueryRows } from "./states";

export function ConversationList({
  query,
  current,
  markers,
  now,
}: {
  query: Query<Row<ConversationSummary>[]>;
  current: string | undefined;
  /** When each conversation was last read on this device, by its address. */
  markers: Record<string, number>;
  now: number;
}) {
  return (
    <aside className="agent-chat-list" aria-label="Conversations">
      <header>
        <h2>Conversations</h2>
        <Button asChild size="sm" variant="outline">
          <Link href="/agent/chat?new=1">
            <SquarePen size={16} aria-hidden="true" />
            New
            <span className="sr-only"> conversation</span>
          </Link>
        </Button>
      </header>
      <QueryRows query={query} empty="No conversations yet">
        {(rows) => (
          <ul>
            {rows.map((row) => {
              const slug = resourceSlug(row.id);
              if (!slug) return null;
              const unread =
                slug !== current && isConversationUnread(row.last, markers[row.id] ?? 0);
              return (
                <li key={row.id}>
                  <Link
                    href={`/agent/chat/c/${encodeURIComponent(slug)}`}
                    aria-current={slug === current ? "page" : undefined}
                    data-unread={unread || undefined}
                  >
                    <span className="agent-chat-title">{row.title}</span>
                    {row.updatedAt && (
                      <time dateTime={row.updatedAt}>{formatStamp(row.updatedAt, now)}</time>
                    )}
                    <span className="agent-chat-preview">
                      {row.last?.role === "owner" && "You: "}
                      {row.preview}
                    </span>
                    {unread && (
                      <span className="agent-unread" role="img" aria-label="Unread conversation" />
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </QueryRows>
    </aside>
  );
}
