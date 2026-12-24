// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Label,
  toast,
} from "@jeswr/suite-ui";
import { MoreHorizontal, SquarePen, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import type { Row } from "../lib/client";
import { type ConversationSummary, isConversationUnread } from "../lib/conversation";
import {
  deleteConversation,
  type Hit,
  hitIn,
  NAME_LIMIT,
  readAllTurns,
  renameConversation,
} from "../lib/conversation-names";
import { formatStamp } from "../lib/format";
import { type Query, useAgentQuery, useAgentWorkspace } from "../lib/hooks";
import { resourceSlug } from "../lib/paths";
import { loadedRecords } from "../lib/readers";
import { QueryRows } from "./states";

/** From this many letters on, a search looks in every message. */
const SEARCH_FROM = 2;

export function ConversationList({
  query,
  current,
  markers,
  now,
  deleted,
}: {
  query: Query<Row<ConversationSummary>[]>;
  current: string | undefined;
  /** When each conversation was last read on this device, by its address. */
  markers: Record<string, number>;
  now: number;
  /** A conversation is gone, and may be the one on the screen. */
  deleted(slug: string): void;
}) {
  const { client } = useAgentWorkspace();
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState<{ row: ConversationSummary; to: "rename" | "delete" }>();
  const search = useRef<HTMLInputElement>(null);
  const words = typed.trim();
  const searching = words.length >= SEARCH_FROM;
  const known = query.status === "ready" ? loadedRecords(query.data) : [];
  // Read once for a whole search. Messages never change, so typing on costs nothing.
  const messages = useAgentQuery(
    searching ? `${client.paths.conversations}#messages` : `${client.paths.conversations}#none`,
    (c) =>
      searching
        ? readAllTurns(
            c,
            known.map(({ id }) => id),
          )
        : Promise.resolve(new Map()),
  );
  const turns = messages.data;
  const hits = useMemo(() => {
    const found = new Map<string, Hit>();
    if (searching && query.status === "ready")
      for (const row of loadedRecords(query.data)) {
        const hit = hitIn(row, turns?.get(row.id) ?? [], words);
        if (hit) found.set(row.id, hit);
      }
    return found;
  }, [searching, query, turns, words]);
  const ask = (row: ConversationSummary, to: "rename" | "delete") =>
    // The menu gives the focus back first, and then the dialog takes it.
    requestAnimationFrame(() => setAsked({ row, to }));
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
        {(known.length > 1 || typed) && (
          <search className="agent-chat-search">
            <Input
              ref={search}
              type="search"
              aria-label="Search conversations"
              placeholder="Search"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !typed) return;
                event.preventDefault();
                setTyped("");
              }}
            />
            {typed && (
              <IconButton
                variant="ghost"
                size="icon-sm"
                label="Clear search"
                onClick={() => {
                  setTyped("");
                  search.current?.focus();
                }}
              >
                <X size={16} aria-hidden="true" />
              </IconButton>
            )}
          </search>
        )}
      </header>
      {searching && (
        <div className="agent-chat-found" role="status">
          {messages.status === "loading" ? (
            "Looking in your messages"
          ) : messages.status === "error" ? (
            <>
              Your messages couldn't be searched, only the titles.{" "}
              <Button size="sm" variant="link" onClick={messages.reload}>
                Try again
              </Button>
            </>
          ) : hits.size ? (
            `${hits.size} ${hits.size === 1 ? "conversation" : "conversations"} found`
          ) : (
            `No conversation has “${words}”`
          )}
        </div>
      )}
      <QueryRows query={query} empty="No conversations yet">
        {(rows) => (
          <ul>
            {rows.map((row) => {
              const slug = resourceSlug(row.id);
              const hit = hits.get(row.id);
              if (!slug || (searching && !hit)) return null;
              const unread =
                slug !== current && isConversationUnread(row.last, markers[row.id] ?? 0);
              const shown = hit?.turn ?? row.last;
              const at = hit?.turn && resourceSlug(hit.turn.id);
              return (
                <li key={row.id}>
                  <Link
                    href={`/agent/chat/c/${encodeURIComponent(slug)}${at ? `?at=${at}` : ""}`}
                    aria-current={slug === current ? "page" : undefined}
                    data-unread={unread || undefined}
                  >
                    <span className="agent-chat-title">{row.title}</span>
                    <time dateTime={hit?.turn?.createdAt ?? row.updatedAt}>
                      {formatStamp(hit?.turn?.createdAt ?? row.updatedAt, now)}
                    </time>
                    <span className="agent-chat-preview">
                      {shown.role === "owner" && "You: "}
                      {hit?.preview ?? row.preview}
                    </span>
                    {unread && (
                      <span className="agent-unread" role="img" aria-label="Unread conversation" />
                    )}
                  </Link>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="agent-chat-more"
                        aria-label={`Options for ${row.title}`}
                      >
                        <MoreHorizontal size={18} aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => ask(row, "rename")}>
                        Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => ask(row, "delete")}>
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              );
            })}
          </ul>
        )}
      </QueryRows>
      {asked?.to === "rename" && (
        <Rename
          title={asked.row.title}
          close={() => setAsked(undefined)}
          save={(name) => renameConversation(client, asked.row.id, name)}
        />
      )}
      {asked?.to === "delete" && (
        <Delete
          title={asked.row.title}
          close={() => setAsked(undefined)}
          remove={async () => {
            await deleteConversation(client, asked.row.id);
            deleted(resourceSlug(asked.row.id) as string);
          }}
        />
      )}
    </aside>
  );
}

function Rename({
  title,
  close,
  save,
}: {
  title: string;
  close(): void;
  save(name: string): Promise<void>;
}) {
  const [name, setName] = useState(title);
  const [state, setState] = useState<"" | "saving" | "failed">("");
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogTitle>Rename conversation</DialogTitle>
        <DialogDescription>
          Only you see this name. Leave it empty to use your first message.
        </DialogDescription>
        <form
          className="agent-chat-rename"
          onSubmit={(event) => {
            event.preventDefault();
            if (state === "saving") return;
            setState("saving");
            save(name).then(close, () => setState("failed"));
          }}
        >
          <Label htmlFor="agent-chat-name">Name</Label>
          <Input
            id="agent-chat-name"
            value={name}
            maxLength={NAME_LIMIT}
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => event.target.select()}
          />
          {state === "failed" && <p role="alert">The name wasn't saved. Try again.</p>}
          <div>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={state === "saving"}>
              {state === "saving" ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Delete({
  title,
  close,
  remove,
}: {
  title: string;
  close(): void;
  remove(): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{title}”?</AlertDialogTitle>
          <AlertDialogDescription>
            Its messages are deleted from your pod and can't be brought back. Requests to approve,
            the activity log and what your agent remembers all stay.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              setBusy(true);
              void remove()
                .then(
                  () => toast.success("Conversation deleted"),
                  () => toast.error("The conversation wasn't deleted completely. Try again."),
                )
                .finally(close);
            }}
          >
            {busy ? "Deleting…" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
