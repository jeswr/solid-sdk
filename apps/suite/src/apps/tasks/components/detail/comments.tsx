// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, Textarea, toast } from "@jeswr/suite-ui";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { plainTextLinks } from "@/lib/plain-text-links";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import type { Unsaved } from "@/shell/lib/unsaved";
import { keepKeyboard } from "@/shell/phone/keyboard";
import { useLeftUnsaved } from "@/shell/unsaved/use-left-unsaved";
import { ModifiedTime } from "../../../docs/components/modified-time";
import {
  DELETED_COMMENT,
  type TaskComment,
  type TaskCommentStore,
  type TaskCommentThread,
} from "../../lib/model/comments";
import { classifyError } from "../../lib/model/errors";
import type { StoredProject, StoredTask } from "../../lib/model/store";
import { useMemberNames } from "../../lib/views/use-member-names";
import { UNDO_WINDOW } from "../../state/delayed-delete";
import { failureMessage } from "../../state/offline";
import {
  draftKey,
  dropSentDraft,
  readDraft,
  temporaryDraft,
  useSentDraft,
  writeDraft,
} from "../../state/session-draft";
import { useTasks } from "../../state/tasks-context";
import { showPhoneForm } from "../../state/use-phone";
import "./comments.css";

/** A save or Undo can finish after its task was closed and opened again. */
const panes = new Map<() => void, string>();
function reloadComments(key: string) {
  for (const [reload, task] of panes) if (task === key) reload();
}

/** Reopening a thread in this account must not duplicate an outstanding send. */
const inFlight = new WeakMap<object, Map<string, Promise<boolean>>>();
const changedComment = "This comment changed. Reload to see the latest version.";

/** Include the words in case the comment has gone since the task closed. */
const wrote = (what: string, text: string) => ({ what, detail: `You wrote: ${text.trim()}` });

function CommentForm({
  label,
  draft,
  initial = "",
  submit,
  cancel,
}: {
  label: string;
  /** Where unsent text is kept for a reload. */
  draft: string;
  initial?: string;
  submit: (text: string) => Promise<boolean>;
  cancel?: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const { cache } = useTasks();
  const [sending] = useState(() => {
    const current = inFlight.get(cache) ?? new Map<string, Promise<boolean>>();
    inFlight.set(cache, current);
    return current;
  });
  const [opened] = useState(() => readDraft(draft, cache).text);
  // Show the current comment after a reload or an access change. Only its author can
  // choose to put an earlier draft over the top of a more recent edit.
  const [offer, setOffer] = useState(initial && opened !== initial ? opened : undefined);
  const [text, setValue] = useState(initial || opened || "");
  const setText = (next: string) => {
    setValue(next);
    const unsent = next === initial ? "" : next;
    writeDraft(draft, { text: unsent }, cache);
  };
  const unkept = temporaryDraft(draft, cache);
  useEffect(() => (unkept ? warnBeforeLeaving() : undefined), [unkept]);
  const [busy, setBusy] = useState(false);
  // Allow new typing straight away, but don't post an outstanding reply twice.
  const [earlier, setEarlier] = useState(() => sending.get(draft));
  useEffect(() => {
    if (earlier) {
      const done = () => setEarlier(undefined);
      void earlier.then(done, done);
    }
  }, [earlier]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useSentDraft(draft, () => {
    if (initial) return cancel?.();
    setOffer(undefined);
    setValue(initial);
  });
  useEffect(() => {
    if (cancel) input.current?.focus();
  }, [cancel]);
  // The box is disabled while saving, and a disabled box cannot take focus.
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    if (busy || !returning) return;
    setReturning(false);
    input.current?.focus();
  }, [busy, returning]);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (sending.has(draft) || earlier || offer || !text.trim()) return;
    setBusy(true);
    try {
      const operation = submit(text);
      sending.set(draft, operation);
      if (await operation) {
        // A form opened here meanwhile holds the same words: it must not send them again.
        if (!mounted.current) return dropSentDraft(draft, { text }, cache);
        setText("");
        if (cancel) cancel();
        else setReturning(true);
      }
    } finally {
      sending.delete(draft);
      setBusy(false);
    }
  };
  return (
    <form
      ref={showPhoneForm}
      data-tsk-comment-form=""
      className="tsk-detail-stack"
      onSubmit={(event) => void save(event)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) {
            if (cancel) cancel();
            else input.current?.blur();
          }
        } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          event.currentTarget.requestSubmit();
        }
      }}
    >
      <label htmlFor={id} className={cancel ? undefined : "tsk-sr-only"}>
        {label}
      </label>
      <Textarea
        dir="auto"
        id={id}
        ref={input}
        rows={cancel ? 3 : 2}
        placeholder={cancel ? undefined : "Write a comment"}
        value={text}
        disabled={busy}
        readOnly={Boolean(offer)}
        onChange={(event) => setText(event.target.value)}
      />
      {offer && (
        <div className="tsk-detail-stack">
          <strong>Your unsaved edit</strong>
          <p dir="auto">{offer}</p>
          <div className="tsk-detail-inline">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setText(offer);
                setOffer(undefined);
                setReturning(true);
              }}
            >
              Use my draft
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setText(initial);
                setOffer(undefined);
                setReturning(true);
              }}
            >
              Discard draft
            </Button>
          </div>
        </div>
      )}
      {unkept && (
        <p role="status">This tab can’t keep your draft. Save or copy it before leaving.</p>
      )}
      {earlier && <p role="status">Saving…</p>}
      <div className="tsk-detail-inline">
        <Button
          type="submit"
          size="sm"
          onMouseDown={keepKeyboard}
          disabled={busy || Boolean(earlier) || Boolean(offer) || !text.trim()}
        >
          {label === "Edit comment" ? "Save" : label === "Reply" ? "Reply" : "Comment"}
        </Button>
        {cancel && (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={cancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
/** The store throws on a non-canonical stateStore: render the pane without comments then. */
export function TaskComments({ stored, project }: { stored: StoredTask; project: StoredProject }) {
  const tasks = useTasks();
  const [store] = useState<TaskCommentStore | undefined>(() => {
    try {
      return tasks.cache.store.comments(project, stored);
    } catch {
      return undefined;
    }
  });
  if (!store)
    return (
      <section className="tsk-comments">
        <h3>Comments</h3>
        <p role="status">Comments aren't available for this task.</p>
      </section>
    );
  return <TaskCommentsPane store={store} taskUrl={stored.url} />;
}
function TaskCommentsPane({ store, taskUrl }: { store: TaskCommentStore; taskUrl: string }) {
  const tasks = useTasks();
  const leftUnsaved = useLeftUnsaved(tasks.groupSession);
  const id = useId();
  const [threads, setThreads] = useState<TaskCommentThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [writable, setWritable] = useState<boolean>();
  const [editing, setEditing] = useState<TaskComment>();
  const [replying, setReplying] = useState<TaskComment>();
  const origin = useRef<HTMLButtonElement | null>(null);
  const editingUrl = useRef<string | undefined>(undefined);
  const pending = useRef(false);
  const generation = useRef(0);
  const live = useRef(true);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const [rows, access] = await Promise.all([store.list(), store.canWrite()]);
      if (live.current && request === generation.current) {
        // Keep showing the comment being edited when only its load failed: the draft stays.
        setThreads((previous) =>
          editingUrl.current && store.failed.has(editingUrl.current) ? previous : rows,
        );
        setWritable(access);
        setEditing((current) =>
          current &&
          access !== false &&
          // A comment that failed to load must not discard the draft being edited.
          (store.failed.has(current.url) ||
            rows.some(
              ({ root, replies, orphaned }) =>
                // A reply whose root is gone can only be deleted.
                !orphaned &&
                [root, ...replies].some(
                  (comment) => comment.url === current.url && !comment.deleted,
                ),
            ))
            ? current
            : undefined,
        );
        setError(undefined);
      }
    } catch (cause) {
      if (live.current && request === generation.current)
        setError(
          classifyError(cause) === "forbidden" ? "You don't have access" : "Couldn't load comments",
        );
    } finally {
      if (live.current && request === generation.current) setLoading(false);
    }
  }, [store]);
  const newComment = draftKey(tasks.webId, `${taskUrl} comment`);
  useEffect(() => {
    live.current = true;
    void refresh();
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    panes.set(focus, newComment);
    return () => {
      live.current = false;
      ++generation.current;
      window.removeEventListener("focus", focus);
      panes.delete(focus);
    };
  }, [newComment, refresh]);
  /**
   * `left` is what to say if this fails once the task has closed. Changes to a stored comment are
   * conditional on the version shown, so those can be done `again`. A new one can't: it may have
   * arrived although its answer didn't, and would then be there twice.
   */
  const act = async (
    operation: () => Promise<unknown>,
    left: Pick<Unsaved, "what" | "act" | "detail">,
    again = false,
  ) => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    try {
      await operation();
      if (live.current) await refresh();
      else reloadComments(newComment);
      return true;
    } catch (cause) {
      const lost = (failure: unknown): Unsaved => ({
        app: "Tasks",
        ...left,
        ...(classifyError(failure) === "conflict"
          ? { changed: true }
          : again && {
              retry: () =>
                operation().then(
                  () => undefined,
                  // The first try may have deleted it although its answer was lost.
                  (cause) =>
                    left.act === "delete" && classifyError(cause) === "not-found"
                      ? undefined
                      : lost(cause),
                ),
            }),
      });
      leftUnsaved(lost(cause));
      const message = classifyError(cause) === "conflict" ? changedComment : failureMessage(cause);
      if (live.current) {
        await refresh();
        setError(message);
        toast.error(message);
      }
      return false;
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  };
  const offerUndo = (undo: () => Promise<void>) => {
    const restore = () =>
      void undo().then(
        () => {
          reloadComments(newComment);
        },
        (cause) =>
          toast.error(
            classifyError(cause) === "conflict"
              ? "This comment changed since, so it was not brought back"
              : classifyError(cause) === "forbidden"
                ? "You don't have access"
                : "Couldn't bring the comment back",
            classifyError(cause) === "conflict"
              ? undefined
              : { action: { label: "Try again", onClick: restore } },
          ),
      );
    toast.success("Deleted comment", {
      description: "Once this message closes you can’t undo this. Comments don’t go to Trash.",
      duration: UNDO_WINDOW,
      action: { label: "Undo", onClick: restore },
    });
  };
  editingUrl.current = editing?.url;
  const cancel = useCallback(() => {
    setEditing(undefined);
    setReplying(undefined);
    setReturning(true);
  }, []);
  // The button that opened the form is disabled while saving, so wait for it to be usable.
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    if (busy || !returning) return;
    setReturning(false);
    origin.current?.focus();
  }, [busy, returning]);
  const nameOf = useMemberNames(
    threads.flatMap(({ root, replies }) => [root, ...replies].map((comment) => comment.creator)),
  );
  const visibleThreads = threads
    .map((thread) => ({ ...thread, replies: thread.replies.filter((reply) => !reply.deleted) }))
    .filter(({ root, replies }) => !root.deleted || replies.length > 0);
  const conflict = error === changedComment;
  const message = (comment: TaskComment, orphaned = false) => (
    <div key={comment.url} className="tsk-comment-message">
      <header>
        <span title={comment.creator}>
          {comment.creator === tasks.webId ? "You" : nameOf(comment.creator)}
        </span>
        <ModifiedTime value={comment.created} />
      </header>
      {writable !== false && editing?.url === comment.url ? (
        <CommentForm
          label="Edit comment"
          draft={draftKey(tasks.webId, `${taskUrl} edit ${comment.url}`)}
          initial={editing.text}
          submit={(text) =>
            act(() => store.edit(editing, text), wrote("edited comment", text), true)
          }
          cancel={cancel}
        />
      ) : (
        <p dir="auto">{plainTextLinks(comment.text)}</p>
      )}
      {writable !== false && comment.creator === tasks.webId && !comment.deleted && (
        <div className="tsk-detail-inline">
          {!orphaned && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || editing !== undefined}
              onClick={(event) => {
                origin.current = event.currentTarget;
                setReplying(undefined);
                setEditing(comment);
              }}
            >
              Edit
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() =>
              void act(
                async () => {
                  const undo = await store.delete(comment);
                  offerUndo(undo);
                  if (live.current)
                    setEditing((current) => (current?.url === comment.url ? undefined : current));
                },
                { act: "delete", what: "comment" },
                true,
              ).then((saved) => {
                if (saved) document.getElementById(`${id}-heading`)?.focus();
              })
            }
          >
            Delete
          </Button>
        </div>
      )}
    </div>
  );
  return (
    <section className="tsk-comments" aria-labelledby={`${id}-heading`} aria-busy={busy || loading}>
      <h3 id={`${id}-heading`} tabIndex={-1}>
        Comments
      </h3>
      {loading && <p role="status">Loading comments…</p>}
      {error && (
        <div role="alert">
          <p>{error}</p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              if (conflict) cancel();
              setLoading(true);
              void refresh();
            }}
          >
            {conflict ? "Reload" : "Retry"}
          </Button>
        </div>
      )}
      {!loading && !error && visibleThreads.length === 0 && (
        <p className="tsk-detail-muted">No comments yet</p>
      )}
      <ol>
        {visibleThreads.map(({ root, replies, orphaned }) => (
          <li key={root.url}>
            {orphaned ? (
              <div className="tsk-comment-message">
                <p>{DELETED_COMMENT}</p>
              </div>
            ) : (
              message(root)
            )}
            <ol>
              {replies.map((reply) => (
                <li key={reply.url}>{message(reply, orphaned)}</li>
              ))}
            </ol>
            {writable !== false && !orphaned && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={(event) => {
                  origin.current = event.currentTarget;
                  setEditing(undefined);
                  setReplying(root);
                }}
              >
                Reply
              </Button>
            )}
            {writable !== false && replying?.url === root.url && (
              <CommentForm
                label="Reply"
                draft={draftKey(tasks.webId, `${taskUrl} reply ${root.url}`)}
                submit={(text) => act(() => store.reply(root, text), wrote("reply", text))}
                cancel={cancel}
              />
            )}
          </li>
        ))}
      </ol>
      {!loading && writable !== false && (
        <CommentForm
          label="Comment"
          draft={newComment}
          submit={(text) =>
            act(() => store.create(text), {
              what: "comment",
              detail: "What you wrote is still there. Open the task to send it again.",
            })
          }
        />
      )}
    </section>
  );
}
