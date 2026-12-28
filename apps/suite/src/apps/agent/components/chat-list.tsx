// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ConversationTurn } from "@jeswr/agent-model";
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
import { CalendarClock, MoreHorizontal, SquarePen, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { askWhileSaving } from "../../../lib/ask-while-saving";
import { chatWork, keepSearch, searchedFor, takeFocusNew } from "../lib/chat-work";
import type { Row } from "../lib/client";
import { collection, metadataOf } from "../lib/collections";
import { type ConversationSummary, isConversationUnread } from "../lib/conversation";
import {
  deleteConversation,
  type Hit,
  hitIn,
  keptTurns,
  NAME_LIMIT,
  readAllTurns,
  renameConversation,
} from "../lib/conversation-names";
import { formatStamp } from "../lib/format";
import {
  type Query,
  useAgentInvalidate,
  useAgentQuery,
  useAgentWorkspace,
  useSteady,
} from "../lib/hooks";
import { resourceSlug } from "../lib/paths";
import { loadedRecords } from "../lib/readers";
import {
  hiddenConversations,
  keepConversation,
  keepLate,
  restoreConversation,
} from "../lib/restore-conversation";
import { whileSaving } from "../lib/while-saving";
import { useRepeats } from "./repeat-question";
import { QueryRows } from "./states";

/** From this many letters on, a search looks in every message. */
const SEARCH_FROM = 2;
const optionsId = (slug: string) => `agent-chat-options-${slug}`;

/** What can be undone of a deletion on the screen beside the list. */
export interface LeftConversation {
  /** The messages saved from there, of which the last may have come after it was read. */
  saved(): readonly ConversationTurn[];
  /** Once nothing sent from there is still on its way. */
  settled(): Promise<void>;
  /** What was being written there is wanted after all. */
  keep(): void;
  back(): void;
}
/** Long enough to read a name and think again. */
const UNDO_MS = 10_000;

export function ConversationList({
  query: listed,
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
  /** A conversation is going, and may be the one on the screen. */
  deleted(slug: string): LeftConversation;
}) {
  const { client, session } = useAgentWorkspace();
  const hidden = hiddenConversations(session);
  const hiding = useSyncExternalStore(hidden.subscribe, hidden.get, hidden.get);
  const query = useMemo(
    () =>
      listed.status === "ready" && hiding.size
        ? {
            ...listed,
            data: collection(
              listed.data.filter(({ url }) => !hiding.has(url)),
              metadataOf(listed.data),
            ),
          }
        : listed,
    [listed, hiding],
  );
  useEffect(() => {
    if (listed.status === "ready") hidden.listed(listed.data.map(({ url }) => url));
  }, [listed, hidden]);
  const repeating = new Set(useRepeats().map(({ conversation }) => conversation));
  const invalidate = useAgentInvalidate();
  const [typed, setWords] = useState(() => searchedFor(session));
  const setTyped = (words: string) => {
    keepSearch(session, words);
    setWords(words);
  };
  const newButton = useRef<HTMLAnchorElement>(null);
  const [asked, setAsked] = useState<{ row: ConversationSummary; to: "rename" | "delete" }>();
  const search = useRef<HTMLInputElement>(null);
  const words = typed.trim();
  const searching = words.length >= SEARCH_FROM;
  const known = query.status === "ready" ? loadedRecords(query.data) : [];
  // Messages are read for the first search, and again only when there is a newer one. Each is read
  // once, so typing on costs nothing. What was found stays while a newer one is looked for.
  const newest = known[0] && `${known.length} ${known[0].updatedAt}`;
  const [asOf, setAsOf] = useState(() => keptTurns(client)?.asOf);
  const looks = searching && asOf !== undefined;
  useEffect(() => {
    if (!searching || !newest) return;
    const timer = setTimeout(() => setAsOf(newest), 250);
    return () => clearTimeout(timer);
  }, [searching, newest]);
  const messages = useSteady(
    useAgentQuery(`${client.paths.conversations}#${looks ? asOf : "none"}`, async (c) =>
      !looks
        ? undefined
        : readAllTurns(
            c,
            known.map(({ id }) => id),
            asOf,
          ),
    ),
    looks ? "messages" : "none",
  );
  const looking = messages.data?.asOf !== newest;
  const turns = messages.data?.turns;
  const hits = useMemo(() => {
    const found = new Map<string, Hit>();
    if (searching && query.status === "ready")
      for (const row of loadedRecords(query.data)) {
        const hit = hitIn(row, turns?.get(row.id) ?? [], words);
        if (hit) found.set(row.id, hit);
      }
    return found;
  }, [searching, query, turns, words]);
  const opened = useRef("");
  const ask = (row: ConversationSummary, to: "rename") => {
    opened.current = resourceSlug(row.id) as string;
    // The menu gives the focus back first, and then the dialog takes it.
    requestAnimationFrame(() => setAsked({ row, to }));
  };
  /** Closing a dialog goes back to the row it was opened from, or past one that is gone. */
  const removed = useRef(false);
  const focusBack = (event: Event) => {
    event.preventDefault();
    const row = removed.current ? null : document.getElementById(optionsId(opened.current));
    removed.current = false;
    (row ?? newButton.current)?.focus();
  };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** At once, with Undo. Only what couldn't be brought back is asked about first. */
  const remove = async (row: ConversationSummary) => {
    const { id, title } = row;
    opened.current = resourceSlug(id) as string;
    hidden.hide(id);
    newButton.current?.focus();
    const kept = await whileSaving(keepConversation(client, id));
    if (!kept) {
      hidden.show(id);
      if (mounted.current) setAsked({ row, to: "delete" });
      else toast.error(`“${title}” wasn't deleted. Try again.`);
      return;
    }
    const left = deleted(resourceSlug(id) as string);
    const late = new Map<string, ConversationTurn>();
    const going = whileSaving(
      // A message still being saved from here goes first: it would make the folder again.
      left
        .settled()
        .then(() =>
          deleteConversation(client, id, (urls) => keepLate(client, kept, late, urls), kept),
        ),
    );
    const ask = askWhileSaving();
    let undone = false;
    const undo = async () => {
      undone = true;
      ask(true);
      // What is still being deleted would go after it had come back.
      await going.catch(() => {});
      try {
        const limit = await restoreConversation(client, kept, [...left.saved(), ...late.values()]);
        if (limit)
          toast.error(
            `“${title}” is back, but its question no longer repeats. You have as many repeating questions as your agent takes.`,
          );
        ask(false);
        left.back();
      } catch {
        // Until it is whole again, the rest is only in this tab.
        toast.error(`“${title}” wasn't brought back completely.`, {
          duration: Number.POSITIVE_INFINITY,
          action: { label: "Try again", onClick: () => void undo() },
          onDismiss: () => ask(false),
        });
      }
      hidden.show(id);
      invalidate(id, true);
    };
    const action = { label: "Undo", onClick: () => void undo() };
    const said = toast(`Deleted “${title}”`, { duration: UNDO_MS, action });
    going.then(
      () => {
        hidden.deleted(id);
        invalidate(client.paths.conversations, true);
      },
      () => {
        if (undone) return;
        // What was being written there is still the owner's.
        left.keep();
        hidden.show(id);
        invalidate(id, true);
        toast.error(`“${title}” wasn't deleted completely. Delete it again, or undo.`, {
          id: said,
          duration: Number.POSITIVE_INFINITY,
          action,
        });
      },
    );
  };
  useEffect(() => {
    if (takeFocusNew(session)) newButton.current?.focus();
  }, [session]);
  return (
    <aside className="agent-chat-list" aria-label="Conversations">
      <header>
        <h2>Conversations</h2>
        <Button asChild size="sm" variant="outline">
          <Link ref={newButton} href="/agent/chat?new=1">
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
      {searching && newest && (
        <div className="agent-chat-found" role="status">
          {looking
            ? "Looking in your messages"
            : hits.size
              ? `${hits.size} ${hits.size === 1 ? "conversation" : "conversations"} found`
              : `No conversation has “${words}”`}
          {!looking && messages.data?.complete === false && (
            <>
              . Some messages couldn't be read, so there may be more.{" "}
              <Button size="sm" variant="link" onClick={messages.reload}>
                Try again
              </Button>
            </>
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
                    <span className="agent-chat-title">
                      {repeating.has(row.id) && (
                        <CalendarClock size={14} role="img" aria-label="Repeats" />
                      )}
                      {row.title}
                    </span>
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
                      <IconButton
                        id={optionsId(slug)}
                        variant="ghost"
                        size="icon-sm"
                        className="agent-chat-more"
                        label={`Options for ${row.title}`}
                      >
                        <MoreHorizontal size={18} aria-hidden="true" />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => ask(row, "rename")}>
                        Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        // The menu gives the focus back first, to a row that is about to go.
                        onSelect={() => requestAnimationFrame(() => void remove(row))}
                      >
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
          focus={focusBack}
          close={() => setAsked(undefined)}
          save={(name) => renameConversation(client, asked.row.id, name)}
        />
      )}
      {asked?.to === "delete" && (
        <Delete
          title={asked.row.title}
          focus={focusBack}
          close={() => setAsked(undefined)}
          remove={async () => {
            const { id } = asked.row;
            try {
              await chatWork(session, resourceSlug(id) as string).settled();
              await deleteConversation(client, id);
            } catch (error) {
              // Some of its messages may be gone.
              invalidate(id, true);
              throw error;
            }
            removed.current = true;
            deleted(resourceSlug(id) as string);
          }}
        />
      )}
    </aside>
  );
}

function Rename({
  title,
  focus,
  close,
  save,
}: {
  title: string;
  focus(event: Event): void;
  close(): void;
  save(name: string): Promise<void>;
}) {
  const [name, setName] = useState(title);
  const [state, setState] = useState<"" | "saving" | "failed">("");
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent onCloseAutoFocus={focus}>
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
  focus,
  close,
  remove,
}: {
  title: string;
  focus(event: Event): void;
  close(): void;
  remove(): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && close()}>
      <AlertDialogContent onCloseAutoFocus={focus}>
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
