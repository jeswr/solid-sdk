// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { docContainerUrls } from "@jeswr/solid-docs/layout";
import { toast } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChipSearch } from "@/components/chips";
import { oneAtATime } from "@/lib/one-at-a-time";
import { watchLive } from "@/lib/session/watch-live";
import { useSuiteEnvironment } from "@/shell/environment";
import type { Unsaved } from "@/shell/lib/unsaved";
import { useLeftUnsaved } from "@/shell/unsaved/use-left-unsaved";
import { useCommentDrafts } from "../components/comment-drafts";
import {
  CommentsSidebar,
  CommentsToggle,
  type MentionSearch,
} from "../components/comments-sidebar";
import { documentScopedFetch } from "../editor/document-fetch";
import { pendingDocument } from "../editor/pending-items";
import type { DocumentPersistence } from "../editor/persistence";
import { captureCommentAnchor, resolveCommentAnchor } from "../lib/editor/comment-anchors";
import {
  commentKey,
  removeCommentMark,
  restoreCommentMarks,
} from "../lib/editor/comment-decorations";
import {
  adjacentComment,
  type CommentFilter,
  commentFromHash,
  commentId,
  commentLink,
  filterThreads,
} from "../lib/editor/comment-navigation";
import {
  type CommentAnchor,
  type CommentThread,
  commentChanged,
  commentDisabledReason,
  commentError,
  commentGone,
  commentsLoadError,
  type DocumentComment,
  DocumentCommentStore,
} from "../lib/model/comments";
import { afterCommentPosted, controlsDocument } from "../lib/sharing/comment-access";
import { useCommentAuthors } from "./use-comment-authors";

/** The device copy can fail, so include the words in the message. */
const wrote = (what: string, text: string) => ({ what, detail: `You wrote: ${text.trim()}` });

export function useDocumentComments(runtime: DocumentPersistence, editor: Editor | null) {
  const resource = runtime.stored?.url;
  const { SUITE_TEST_CAPS } = useSuiteEnvironment();
  const leftUnsaved = useLeftUnsaved(runtime.session);
  const searchPeople = useChipSearch(runtime.session, true);
  const canManage = useCallback(
    async (actor: string) =>
      !!resource &&
      actor === runtime.session.webId &&
      controlsDocument(resource, {
        ...runtime.session,
        fetch: documentScopedFetch(runtime.session, () => resource),
      }).catch(() => false),
    [resource, runtime.session],
  );
  const store = useMemo(
    () =>
      resource
        ? new DocumentCommentStore(
            docContainerUrls(resource).comments,
            resource,
            documentScopedFetch(runtime.session, () => resource),
            canManage,
          )
        : undefined,
    [resource, runtime.session, canManage],
  );
  const drafts = useCommentDrafts(store, pendingDocument(runtime.session, runtime.stored));
  /** What the last listing said, for the document it was of. Without an answer, trying is allowed. */
  const [posting, setPosting] = useState<{
    store: DocumentCommentStore;
    allowed: boolean | undefined;
  }>();
  const [open, setOpen] = useState(false);
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    let current = true;
    setOwner(false);
    if (open && runtime.online && runtime.session.mode !== "demo")
      void canManage(runtime.session.webId).then((result) => {
        if (current) setOwner(result);
      });
    return () => {
      current = false;
    };
  }, [canManage, open, runtime.session, runtime.online]);
  const [threads, setThreads] = useState<CommentThread[]>([]);
  const authorName = useCommentAuthors(runtime.session, threads);
  const [active, setActive] = useState<string>();
  // A new object per highlight click, so re-clicking the active thread refocuses it.
  const [focusRequest, setFocusRequest] = useState<{ url: string; focus?: boolean }>();
  // The `#comment=<uuid>` deep link still waiting for its thread to load.
  const [linked, setLinked] = useState<{ id: string }>();
  const [composer, setComposer] = useState<CommentAnchor>();
  const [replying, setReplying] = useState<string>();
  const [error, setError] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  const [filter, setFilter] = useState<CommentFilter>("open");
  const [said, setSaid] = useState("");
  /** The same words twice are only read twice if they differ. */
  const say = (words: string) => setSaid((last) => (last === words ? `${words}\u00a0` : words));
  const [, redraw] = useState(0);
  const origin = useRef<HTMLElement | null>(null);
  const pending = useRef(false);
  const request = useRef(0);
  /** The newest request that has been shown, or given up. An older answer never replaces it. */
  const settled = useRef(0);
  const access = store && posting?.store === store ? posting : undefined;
  const reason =
    runtime.trashed ||
    (runtime.readOnly && runtime.store && resource?.startsWith(runtime.store.legacyContainer))
      ? "This document is read-only."
      : (commentDisabledReason(!!resource, runtime.online) ??
        (runtime.readOnly && access?.allowed === false
          ? "Ask the owner for permission to comment."
          : undefined));
  const search = useCallback<MentionSearch>(
    async (query, signal) => {
      const matches = await searchPeople(query, signal).catch(() => []);
      const people = new Map(
        threads
          .flatMap(({ root, replies }) => [root, ...replies])
          .map(({ creator }) => [creator, authorName(creator)]),
      );
      for (const ref of matches) if (ref.kind === "person") people.set(ref.iri, ref.label);
      people.delete(runtime.session.webId);
      return Array.from(people, ([webId, displayName]) => ({ webId, displayName }));
    },
    [threads, searchPeople, authorName, runtime.session],
  );
  const posted = async (documentUrl: string, comment: DocumentComment) => {
    const warning = await afterCommentPosted(
      { ...runtime.session, fetch: documentScopedFetch(runtime.session, () => documentUrl) },
      documentUrl,
      comment,
      SUITE_TEST_CAPS.notifyAgents !== false && runtime.notifyAgents,
    );
    if (warning && runtime.session.active?.() !== false) setError(warning);
  };
  const selectionReason =
    reason ??
    (!editor ||
    editor.state.selection.empty ||
    !editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to).trim()
      ? "Select text to comment on."
      : undefined);
  const refresh = useCallback(async () => {
    const sequence = ++request.current;
    if (!store || !editor) return;
    try {
      // Use the permissions returned with this listing. An older answer must
      // never restore the button after a refusal or a change of document.
      let permission: typeof posting;
      const rows = await store.list(
        (comment) =>
          comment.anchor
            ? resolveCommentAnchor(editor.state, comment.anchor, comment.url)?.from
            : undefined,
        (allowed) => {
          permission = { store, allowed };
        },
      );
      if (sequence > settled.current) {
        settled.current = sequence;
        setPosting(permission);
        setThreads(rows);
        setLoadError(undefined);
      }
    } catch (cause) {
      if (sequence > settled.current) {
        settled.current = sequence;
        setPosting(undefined);
        setLoadError(commentsLoadError(cause));
      }
    }
  }, [store, editor]);
  useEffect(() => {
    setThreads([]);
    setPosting(undefined);
    setComposer(undefined);
    setActive(undefined);
    void refresh();
    return () => {
      settled.current = ++request.current;
    };
  }, [refresh]);
  useEffect(() => {
    if (open) void refresh();
    const focus = () => void refresh();
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", focus);
    const timer = open ? window.setInterval(tick, 30_000) : undefined;
    return () => {
      window.removeEventListener("focus", focus);
      window.clearInterval(timer);
    };
  }, [open, refresh]);
  // Others' comments, as they are posted, whether or not the list is open.
  useEffect(() => {
    if (!resource || runtime.session.mode === "demo") return;
    let ended = false;
    // Reading many comments can take longer than the time between two changes.
    const look = oneAtATime(() => (ended ? undefined : refresh()));
    const stop = watchLive(runtime.session, docContainerUrls(resource).comments, () => void look());
    return () => {
      ended = true;
      stop();
    };
  }, [resource, runtime.session, refresh]);
  const writable =
    !!editor && !editor.isDestroyed && editor.isEditable && !runtime.readOnly && !reason;

  // Refresh only the author's changed selectors, against the ETags that
  // produced the current highlights. A concurrent annotation edit wins.
  const saved = useRef(runtime.lastSaved);
  useEffect(() => {
    if (runtime.state !== "saved" || saved.current === runtime.lastSaved || pending.current) return;
    saved.current = runtime.lastSaved;
    if (!writable || !store || !editor || editor.isDestroyed) return;
    const actor = runtime.session.webId;
    const state = editor.state;
    const changes = threads.flatMap(({ root }) => {
      if (!root.anchor || root.creator !== actor || root.resolved) return [];
      const range = resolveCommentAnchor(state, root.anchor, root.url, false);
      if (
        !range ||
        state.doc.textBetween(range.from, range.to, "\n", "\ufffc") === root.anchor.exact
      )
        return [];
      try {
        return [{ root, anchor: captureCommentAnchor(state, range) }];
      } catch {
        // A binding being replaced on navigation can no longer map this selection.
        return [];
      }
    });
    if (!changes.length) return;
    const current = request.current;
    void (async () => {
      for (const { root, anchor } of changes) {
        if (editor.isDestroyed || runtime.session.active?.() === false) return;
        try {
          await store.refreshAnchor(root, anchor, actor);
        } catch {
          if (current === request.current)
            setError("Document saved. A comment quote could not be updated.");
        }
      }
      if (current === request.current) await refresh();
    })();
  }, [runtime, runtime.lastSaved, runtime.state, writable, store, threads, editor, refresh]);

  const activate = useCallback((url: string) => {
    setActive(url);
    setFocusRequest({ url });
    setOpen(true);
  }, []);
  const reveal = useCallback(
    (comment: DocumentComment) => {
      const range =
        editor && comment.anchor && resolveCommentAnchor(editor.state, comment.anchor, comment.url);
      if (!range) return false;
      editor.commands.setTextSelection(range);
      editor.commands.scrollIntoView();
      editor.view.focus();
      return true;
    },
    [editor],
  );
  useEffect(() => {
    const read = () => {
      const id = commentFromHash(window.location.hash);
      setLinked(id ? { id } : undefined);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => {
    if (!linked) return;
    const thread = threads.find(({ root }) => commentId(root.url) === linked.id);
    if (!thread) return;
    setLinked(undefined);
    // A link to a thread the current filter hides shows every thread.
    setFilter((current) => (filterThreads([thread], current).length ? current : "all"));
    reveal(thread.root);
    activate(thread.root.url);
  }, [linked, threads, reveal, activate]);
  // Each root resolves once per render: the sort, navigation and orphan checks share it.
  const anchors = new Map<DocumentComment, number>();
  if (editor)
    for (const { root } of threads) {
      const range = root.anchor && resolveCommentAnchor(editor.state, root.anchor, root.url);
      if (range) anchors.set(root, range.from);
    }
  const position = (comment: DocumentComment) => anchors.get(comment) ?? Number.MAX_SAFE_INTEGER;
  // A newly resolved conversation stays on screen until the writer finishes the reply.
  const visible = threads
    .filter(
      (thread) =>
        thread.root.url === replying ||
        drafts.has(thread) ||
        filterThreads([thread], filter).length,
    )
    .sort((a, b) => position(a.root) - position(b.root));
  useEffect(() => {
    if (!editor) return;
    const decorate = () => {
      if (!editor.isDestroyed)
        editor.view.dispatch(
          editor.state.tr
            .setMeta(commentKey, {
              comments: filterThreads(threads, filter).map(({ root }) => root),
              active,
              activate,
            })
            .setMeta("addToHistory", false),
        );
    };
    decorate();
    // The highlights follow edits by themselves. Comments that have no highlight of their own
    // are looked up again once typing pauses, along with the order of the list.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      if (!threads.length) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        decorate();
        redraw((value) => value + 1);
      }, 200);
    };
    editor.on("update", update);
    return () => {
      clearTimeout(timer);
      editor.off("update", update);
    };
  }, [editor, threads, active, activate, filter]);
  // Whether there is text to comment on, which most selection changes leave as it was.
  useEffect(() => {
    if (!editor) return;
    let empty = editor.state.selection.empty;
    const update = () => {
      if (editor.state.selection.empty === empty && empty) return;
      empty = editor.state.selection.empty;
      redraw((value) => value + 1);
    };
    // Not "transaction": the menus dispatch one when they are redrawn, which would never end.
    editor.on("selectionUpdate", update);
    return () => {
      editor.off("selectionUpdate", update);
    };
  }, [editor]);
  const close = () => {
    setOpen(false);
    setReplying(undefined);
    if (!drafts.get({ kind: "new" })) setComposer(undefined);
    origin.current?.focus();
  };
  const cancel = () => {
    drafts.discard({ kind: "new" });
    setComposer(undefined);
    editor?.view.focus();
  };
  const add = () => {
    if (selectionReason || !editor) return;
    try {
      const anchor = captureCommentAnchor(editor.state);
      origin.current = document.activeElement as HTMLElement;
      if (!drafts.get({ kind: "new" })) setComposer(anchor);
      setOpen(true);
      setError(undefined);
    } catch (cause) {
      setError(commentError(cause));
      setOpen(true);
    }
  };
  /**
   * `left` is what to say if this fails once the document has closed. Changes to a stored comment
   * are conditional on the version shown, so those can be done `again`. A new one can't: it may
   * have arrived although its answer didn't, and would then be there twice.
   */
  const act = async (
    task: (store: DocumentCommentStore) => Promise<unknown>,
    left: Pick<Unsaved, "what" | "act" | "detail">,
    again = false,
  ) => {
    if (reason || !store || pending.current) return false;
    pending.current = true;
    setError(undefined);
    try {
      await task(store);
      await refresh();
      return true;
    } catch (cause) {
      setError(commentError(cause));
      const lost = (failure: unknown): Unsaved => ({
        app: "Docs",
        ...left,
        ...(commentChanged(failure)
          ? { changed: true }
          : again && {
              retry: () =>
                task(store).then(
                  () => undefined,
                  // The first try may have deleted it although its answer was lost.
                  (cause) =>
                    left.act === "delete" && commentGone(cause) ? undefined : lost(cause),
                ),
            }),
      });
      leftUnsaved(lost(cause));
      // Pick up fresh ETags, so "try again" after a concurrent change can succeed.
      await refresh();
      return false;
    } finally {
      pending.current = false;
    }
  };
  const select = (comment: DocumentComment) => {
    setActive(comment.url);
    reveal(comment);
  };
  const toggle = () => {
    if (open) close();
    else {
      origin.current = document.activeElement as HTMLElement;
      setOpen(true);
    }
  };
  /** Mod+Alt+N / P: move through the anchored threads in document order. */
  const step = (direction: 1 | -1) => {
    const anchored = visible.filter(({ root }) => anchors.has(root));
    const url = adjacentComment(
      anchored.map(({ root }) => root.url),
      active,
      direction,
    );
    const thread = anchored.find(({ root }) => root.url === url);
    if (!thread) return false;
    // Focus stays in the document so the shortcut can be repeated.
    setActive(thread.root.url);
    setFocusRequest({ url: thread.root.url, focus: false });
    setOpen(true);
    reveal(thread.root);
    say(
      `Comment ${anchored.indexOf(thread) + 1} of ${anchored.length}, ${authorName(thread.root.creator)}: ${thread.root.text}`,
    );
    return true;
  };
  const copyLink = async (root: DocumentComment) => {
    try {
      await navigator.clipboard.writeText(commentLink(window.location.href, root.url));
      toast.success("Link copied");
    } catch {
      toast.error("We couldn't copy the link. Copy it from the address bar instead.");
    }
  };
  return {
    add,
    toggle,
    step,
    reason: selectionReason,
    offerPost: !!access && access.allowed !== false && !reason,
    canPost: !!access?.allowed && !reason,
    controls: (
      <CommentsToggle
        count={threads.filter(({ root }) => !root.resolved).length}
        open={open}
        toggle={toggle}
        said={said}
      />
    ),
    sidebar: open ? (
      <CommentsSidebar
        drafts={drafts}
        threads={visible}
        onReplying={setReplying}
        authorName={authorName}
        active={active}
        focusRequest={focusRequest}
        composer={composer}
        reason={reason}
        error={error ?? loadError}
        webId={runtime.session.webId}
        filter={filter}
        setFilter={setFilter}
        select={select}
        close={close}
        cancel={cancel}
        search={search}
        create={(text, mentions) =>
          act(
            async (current) => {
              if (!composer || !editor) return;
              // Retain the captured Yjs positions while typing in the sidebar.
              const root = await current.create(
                text,
                runtime.session.webId,
                composer,
                undefined,
                mentions,
              );
              // Only this client's successful selection-based post may add a
              // shared mark. Opening the sidebar must never edit the document.
              if (writable && !runtime.readOnly && !editor.isDestroyed && editor.isEditable)
                restoreCommentMarks(editor, [root]);
              await posted(current.document, root);
              setActive(root.url);
              // It won't appear in a list this account can't read.
              if (loadError) toast.success("Comment added");
            },
            wrote("comment", text),
          )
        }
        actions={{
          owner,
          reply: (root, text, mentions) =>
            act(
              async (current) =>
                posted(
                  current.document,
                  await current.reply(root, text, runtime.session.webId, undefined, mentions),
                ),
              wrote("reply", text),
            ),
          edit: (comment, text) =>
            act(
              (current) => current.edit(comment, text, runtime.session.webId),
              wrote("edited comment", text),
              true,
            ),
          delete: async (comment) => {
            const done = await act(
              async (current) => {
                const result = await current.delete(comment, runtime.session.webId);
                if (
                  result === "removed" &&
                  comment.kind === "root" &&
                  writable &&
                  editor &&
                  !editor.isDestroyed
                )
                  removeCommentMark(editor, comment.url);
              },
              { act: "delete", what: "comment" },
              true,
            );
            if (done) say(comment.kind === "root" ? "Comment deleted" : "Reply deleted");
            return done;
          },
          resolve: async (root, resolved) => {
            // Not done again later: someone may have answered or resolved it since.
            const done = await act(
              (current) => current.setResolved(root, resolved, runtime.session.webId),
              {
                what: resolved ? "resolved comment" : "reopened comment",
              },
            );
            if (done) say(resolved ? "Comment resolved" : "Comment reopened");
            return done;
          },
          copyLink: (root) => void copyLink(root),
        }}
        orphan={(comment) => !anchors.has(comment)}
      />
    ) : null,
  };
}
