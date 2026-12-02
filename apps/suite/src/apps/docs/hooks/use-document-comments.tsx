// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";
import { docContainerUrls } from "@jeswr/solid-docs/layout";
import { toast } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CommentsControls, CommentsSidebar } from "../components/comments-sidebar";
import { documentScopedFetch } from "../editor/document-fetch";
import type { DocumentPersistence } from "../editor/persistence";
import { captureCommentAnchor, resolveCommentAnchor } from "../lib/editor/comment-anchors";
import { commentKey } from "../lib/editor/comment-decorations";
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
  commentDisabledReason,
  commentError,
  type DocumentComment,
  DocumentCommentStore,
} from "../lib/model/comments";
import { useCommentAuthors } from "./use-comment-authors";

export function useDocumentComments(runtime: DocumentPersistence, editor: Editor | null) {
  const resource = runtime.stored?.url;
  const store = useMemo(
    () =>
      resource
        ? new DocumentCommentStore(
            docContainerUrls(resource).comments,
            resource,
            documentScopedFetch(runtime.session, () => resource),
          )
        : undefined,
    [resource, runtime.session],
  );
  const [open, setOpen] = useState(false);
  const [threads, setThreads] = useState<CommentThread[]>([]);
  const authorName = useCommentAuthors(runtime.session, threads);
  const [active, setActive] = useState<string>();
  // A new object per highlight click, so re-clicking the active thread refocuses it.
  const [focusRequest, setFocusRequest] = useState<{ url: string; focus?: boolean }>();
  // The `#comment=<uuid>` deep link still waiting for its thread to load.
  const [linked, setLinked] = useState<{ id: string }>();
  const [composer, setComposer] = useState<CommentAnchor>();
  const [error, setError] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  const [filter, setFilter] = useState<CommentFilter>("open");
  const [, redraw] = useState(0);
  const origin = useRef<HTMLElement | null>(null);
  const pending = useRef(false);
  const request = useRef(0);
  const reason = commentDisabledReason(!!resource, runtime.online);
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
      const rows = await store.list((comment) =>
        comment.anchor ? resolveCommentAnchor(editor.state, comment.anchor)?.from : undefined,
      );
      if (sequence === request.current) {
        setThreads(rows);
        setLoadError(undefined);
      }
    } catch (cause) {
      if (sequence === request.current) setLoadError(commentError(cause));
    }
  }, [store, editor]);
  useEffect(() => {
    setThreads([]);
    setComposer(undefined);
    setActive(undefined);
    void refresh();
    return () => {
      request.current++;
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
      request.current++;
    };
  }, [open, refresh]);
  const activate = useCallback((url: string) => {
    setActive(url);
    setFocusRequest({ url });
    setOpen(true);
  }, []);
  const reveal = useCallback(
    (comment: DocumentComment) => {
      const range = editor && comment.anchor && resolveCommentAnchor(editor.state, comment.anchor);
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
      const range = root.anchor && resolveCommentAnchor(editor.state, root.anchor);
      if (range) anchors.set(root, range.from);
    }
  const position = (comment: DocumentComment) => anchors.get(comment) ?? Number.MAX_SAFE_INTEGER;
  const visible = filterThreads(threads, filter).sort(
    (a, b) => position(a.root) - position(b.root),
  );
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
    const update = () => {
      decorate();
      redraw((value) => value + 1);
    };
    decorate();
    editor.on("update", update);
    editor.on("selectionUpdate", update);
    return () => {
      editor.off("update", update);
      editor.off("selectionUpdate", update);
    };
  }, [editor, threads, active, activate, filter]);
  const close = () => {
    setOpen(false);
    setComposer(undefined);
    origin.current?.focus();
  };
  const cancel = () => {
    setComposer(undefined);
    editor?.view.focus();
  };
  const add = () => {
    if (selectionReason || !editor) return;
    try {
      const anchor = captureCommentAnchor(editor.state);
      origin.current = document.activeElement as HTMLElement;
      setComposer(anchor);
      setOpen(true);
      setError(undefined);
    } catch (cause) {
      setError(commentError(cause));
      setOpen(true);
    }
  };
  const act = async (task: (store: DocumentCommentStore) => Promise<unknown>) => {
    if (reason || !store || pending.current) return false;
    pending.current = true;
    setError(undefined);
    try {
      await task(store);
      await refresh();
      return true;
    } catch (cause) {
      setError(commentError(cause));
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
    controls: (
      <CommentsControls
        count={threads.filter(({ root }) => !root.resolved).length}
        open={open}
        toggle={toggle}
        add={add}
        reason={selectionReason}
      />
    ),
    sidebar: open ? (
      <CommentsSidebar
        threads={visible}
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
        create={(text) =>
          act(async (current) => {
            if (!composer || !editor) return;
            // Retain the captured Yjs positions while typing in the sidebar.
            const root = await current.create(text, runtime.session.webId, composer);
            setActive(root.url);
          })
        }
        actions={{
          reply: (root, text) => act((current) => current.reply(root, text, runtime.session.webId)),
          edit: (comment, text) =>
            act((current) => current.edit(comment, text, runtime.session.webId)),
          delete: (comment) => act((current) => current.delete(comment, runtime.session.webId)),
          resolve: (root, resolved) =>
            act((current) => current.setResolved(root, resolved, runtime.session.webId)),
          copyLink: (root) => void copyLink(root),
        }}
        orphan={(comment) => !anchors.has(comment)}
      />
    ) : null,
  };
}
