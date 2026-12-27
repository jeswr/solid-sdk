// AUTHORED-BY Claude Opus 5.6
"use client";
import type { CommentThread } from "@jeswr/solid-docs/comments";
import type { Deck } from "@jeswr/solid-slides";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sharedTransport } from "@/lib/other-pods/transport";
import { reloadOnChange } from "@/lib/pod-reloads";
import { turnedAway } from "../lib/access-error";
import { openComments, threadsBySlide } from "../lib/slide-comments";
import { useSlides } from "../state/slides-context";

/** Keep even a mention-only draft mounted. A read-only backup isn't an active composer. */
export function hasCommentDraft(panel: Element | null) {
  return (
    !!panel &&
    (panel.hasAttribute("data-unsent") ||
      [...panel.querySelectorAll("textarea")].some(
        (input) => !input.readOnly && input.value.trim(),
      ))
  );
}

/** How often an open presentation looks for comments that other people have added. */
const REFRESH_MS = 30_000;
/** When a request is taken as never to be answered. */
const GIVE_UP_MS = 90_000;
/** What this account may do with the comments; undefined where the pod doesn't say. */
export interface CommentPermissions {
  add?: boolean;
  change?: boolean;
}

/** The comments on a presentation: looked for when it opens, and kept up to date after that. */
export function useSlideComments(
  url: string,
  deck: Deck,
  saved: boolean,
  consented: number,
  open: boolean,
) {
  const { session, repository } = useSlides();
  const own = repository.isOwn(url);
  const [threads, setThreads] = useState<CommentThread[]>([]);
  const [may, setMay] = useState<CommentPermissions>({});
  /** The status the pod refused with, or 0 when it couldn't be reached. */
  const [refused, setRefused] = useState<number>();
  const request = useRef(0);
  const store = useMemo(() => {
    if (!saved) return undefined;
    // Comments load after the slides do.
    return Promise.all([
      import("../../docs/lib/model/comments"),
      import("../lib/data/comment-access"),
      import("@jeswr/storage-client"),
    ]).then(([{ DocumentCommentStore }, { CommentAccess, commentsFolder }, { wacAllowOf }]) => {
      const http = own ? session.fetch : sharedTransport(session);
      const folder = commentsFolder(url);
      return {
        comments: new DocumentCommentStore(folder, url, http, async () => own),
        /** Before the first comment: whoever can edit the presentation gets to see it. */
        start: () => (own ? new CommentAccess(session, url).start() : Promise.resolve()),
        async permissions(): Promise<CommentPermissions> {
          if (own) return { add: true, change: true };
          const response = await http(folder, {
            method: "HEAD",
            cache: "no-store",
            redirect: "error",
          });
          if (turnedAway(response)) throw response;
          const allow = wacAllowOf(response.headers);
          return allow ? { add: !!allow.append || !!allow.write, change: !!allow.write } : {};
        },
      };
    });
  }, [session, url, own, saved]);
  // A denied request waits for a deliberate retry or new consent. Keep this out of
  // state so a notification in the same turn as a refusal also observes it.
  const paused = useRef<{ store: typeof store; consented: number }>(undefined);
  const refresh = useCallback(async () => {
    const sequence = ++request.current;
    if (!store) return;
    try {
      const { comments, permissions } = await store;
      const found = await comments.list();
      const allowed = await permissions();
      if (sequence !== request.current) return;
      paused.current = undefined;
      setThreads(found);
      setMay(allowed);
      setRefused(undefined);
    } catch (error) {
      if (sequence !== request.current) return;
      const status = error && typeof error === "object" && "status" in error ? error.status : 0;
      if (turnedAway(error)) {
        paused.current = { store, consented };
        setMay({ add: false, change: false });
        setRefused(status === 401 ? 401 : 403);
      } else {
        paused.current = undefined;
        setRefused(typeof status === "number" ? status : 0);
      }
    }
  }, [store, consented]);
  useEffect(() => {
    let since = 0;
    const load = async () => {
      if (
        paused.current &&
        paused.current.store === store &&
        paused.current.consented === consented
      )
        return;
      const mine = Date.now();
      since = mine;
      await refresh();
      if (since === mine) since = 0;
    };
    void load();
    const look = () => {
      // A long discussion on a slow line may take longer than the wait between two looks, but a
      // request that is never answered must not end them.
      if (document.visibilityState === "visible" && Date.now() - since >= GIVE_UP_MS) void load();
    };
    // With the panel closed only the counts on the slides show them; the pod's own notices and
    // coming back to the tab keep those right.
    const timer = open ? setInterval(look, REFRESH_MS) : undefined;
    addEventListener("focus", look);
    const folder = `${url.slice(0, url.lastIndexOf("/") + 1)}comments/`;
    const stop = reloadOnChange(session, load, (changed) => changed.startsWith(folder));
    return () => {
      request.current++;
      clearInterval(timer);
      removeEventListener("focus", look);
      stop();
    };
  }, [refresh, session, url, consented, open, store]);
  const counts = useMemo(() => openComments(threads), [threads]);
  return {
    store,
    refresh,
    refused,
    may,
    own,
    counts,
    threads: useMemo(() => threadsBySlide(deck, threads), [deck, threads]),
    /** Conversations still open, on any slide. */
    open: threads.filter(({ root }) => !root.resolved).length,
  };
}
export type SlideComments = ReturnType<typeof useSlideComments>;
