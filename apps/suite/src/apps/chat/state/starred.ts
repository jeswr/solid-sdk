// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo, useSyncExternalStore } from "react";
import { PrivateContainerError } from "@/lib/private-container";
/**
 * The messages somebody has starred. One list per account for the whole of Chat: read when it is
 * first needed, again when the tab is returned to, and changed on screen before the pod answers.
 */
import { sessionToast } from "@/lib/session/session-toast";
import type { ChatClient, Message } from "../lib/client";
import type { NewStar, StarredMessage } from "../lib/model";
import { messageLine } from "../lib/text";
import { useChat } from "./chat-context";

/** How often returning to the tab may read the list again. */
const REREAD_MS = 60_000;

export interface StarredList {
  status: "loading" | "ready" | "error";
  /** The newest message first. Undefined until it has been read. */
  messages: readonly StarredMessage[] | undefined;
  error: unknown;
}
interface Change {
  id: string;
  star: StarredMessage | undefined;
}
const LOADING: StarredList = { status: "loading", messages: undefined, error: undefined };

export class StarredStore {
  private listeners = new Set<() => void>();
  private saved: readonly StarredMessage[] | undefined;
  /** Changes on their way to the pod, in the order they were made. */
  private changes: readonly Change[] = [];
  private failure: unknown;
  private failed = false;
  private readAt = Number.NEGATIVE_INFINITY;
  private reading: Promise<void> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private shown: StarredList = LOADING;
  constructor(private readonly client: Pick<ChatClient, "starredMessages" | "saveStar">) {}
  snapshot = (): StarredList => this.shown;
  subscribe = (notify: () => void): (() => void) => {
    this.listeners.add(notify);
    if (this.listeners.size === 1) {
      addEventListener("focus", this.again);
      this.again();
    }
    return () => {
      this.listeners.delete(notify);
      if (!this.listeners.size) removeEventListener("focus", this.again);
    };
  };
  private again = (): void => {
    if (Date.now() - this.readAt >= REREAD_MS) void this.read();
  };
  /** Reads the list from the pod; one read at a time. */
  read = (): Promise<void> => {
    this.readAt = Date.now();
    this.reading ??= this.client
      .starredMessages()
      .then(
        (messages) => {
          this.saved = messages;
          this.failed = false;
          this.failure = undefined;
        },
        (error: unknown) => {
          this.failed = true;
          this.failure = error;
          // Asked for again the next time it is wanted, not a minute later.
          this.readAt = Number.NEGATIVE_INFINITY;
        },
      )
      .finally(() => {
        this.reading = undefined;
        this.publish();
      });
    this.publish();
    return this.reading;
  };
  /** Shown at once; taken back, and rejected, when it could not be saved. */
  change({ star, unstar }: { star?: NewStar; unstar?: string }): Promise<void> {
    const change: Change = star
      ? { id: star.id, star: { ...star, starred: new Date().toISOString() } }
      : { id: unstar as string, star: undefined };
    this.changes = [...this.changes, change];
    this.publish();
    const saved = this.queue
      .then(() => this.client.saveStar(star ? { star } : { unstar: change.id }))
      .then((messages) => {
        this.saved = messages;
        this.failed = false;
      })
      .finally(() => {
        this.changes = this.changes.filter((one) => one !== change);
        this.publish();
      });
    this.queue = saved.catch(() => undefined);
    return saved;
  }
  private publish(): void {
    let messages = this.saved;
    if (messages || this.changes.length) {
      const list = new Map((messages ?? []).map((message) => [message.id, message]));
      for (const { id, star } of this.changes)
        if (!star) list.delete(id);
        else if (!list.has(id)) list.set(id, star);
      messages = [...list.values()].sort(
        (a, b) => (b.published ?? "").localeCompare(a.published ?? "") || a.id.localeCompare(b.id),
      );
    }
    this.shown = {
      // A list read before stays while it is read again, and when that fails.
      status: this.saved ? "ready" : this.failed && !this.reading ? "error" : "loading",
      messages,
      error: this.failure,
    };
    for (const listener of this.listeners) listener();
  }
}
const stores = new WeakMap<ChatClient, StarredStore>();
export function starredOf(client: ChatClient): StarredStore {
  let store = stores.get(client);
  if (!store) {
    store = new StarredStore(client);
    stores.set(client, store);
  }
  return store;
}

const failure = (notify: ReturnType<typeof sessionToast>) => (error: unknown) =>
  notify.error(
    error instanceof PrivateContainerError
      ? "Couldn't star the message"
      : "Couldn't save that. Try again.",
    error instanceof PrivateContainerError
      ? {
          description:
            "Your pod couldn't confirm a private place for the list, so nothing was saved.",
        }
      : undefined,
  );
/** What a star keeps of a message (see `lib/model/starred.ts`). */
const kept = (room: string, message: Message): NewStar => ({
  id: message.id,
  room,
  author: message.author,
  published: message.published,
  inReplyTo: message.inReplyTo,
  preview: messageLine(message.content, room).text,
});

export interface Starred extends StarredList {
  /** Whether a message has a star; false until the list has been read. */
  isStarred(id: string): boolean;
  /** Stars a message, or takes its star away, and says so, with Undo. */
  toggle(room: string, message: Message): void;
  /** Takes away the star of a message in the list, which may be gone itself. */
  remove(star: StarredMessage): void;
  retry(): void;
}
/** The reader's starred messages. Those by somebody blocked are left out of `messages`. */
export function useStarred(): Starred {
  const { client, blocked, session } = useChat();
  const store = starredOf(client);
  const list = useSyncExternalStore(store.subscribe, store.snapshot, () => LOADING);
  const { ids } = blocked;
  return useMemo(() => {
    const notify = sessionToast(session);
    const failed = failure(notify);
    const starred = new Set(list.messages?.map(({ id }) => id));
    const save = (change: { star?: NewStar; unstar?: string }, done: string, undo: () => void) =>
      void store
        .change(change)
        .then(() => notify(done, { action: { label: "Undo", onClick: undo } }), failed);
    const put = (star: NewStar) => void store.change({ star }).catch(failed);
    const takeAway = (star: NewStar) => save({ unstar: star.id }, "Star removed", () => put(star));
    return {
      ...list,
      messages: list.messages?.filter(({ author }) => !(author && ids.has(author))),
      isStarred: (id) => starred.has(id),
      toggle: (room, message) => {
        const star = kept(room, message);
        if (starred.has(message.id)) takeAway(star);
        else
          save(
            { star },
            "Message starred",
            () => void store.change({ unstar: star.id }).catch(failed),
          );
      },
      remove: ({ starred: _, ...star }) => takeAway(star),
      retry: () => void store.read(),
    };
  }, [store, list, ids, session]);
}
