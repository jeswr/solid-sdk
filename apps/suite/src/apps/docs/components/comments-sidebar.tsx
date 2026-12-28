// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, DropdownMenuItem, PeoplePicker, type SharingPerson } from "@jeswr/suite-ui";
import { Check, MessageSquareText, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { COMMENT_FILTERS, type CommentFilter } from "../lib/editor/comment-navigation";
import { SIGN } from "../lib/editor/footnote-signs";
import type { CommentAnchor, CommentThread, DocumentComment } from "../lib/model/comments";
import { ActionsMenu } from "./actions-menu";
import {
  CommentDraftContext,
  type Drafts,
  key as draftKey,
  MissingConversations,
  SavedComments,
  type Target,
  useCommentField,
  useOpenEdit,
} from "./comment-drafts";
import { ModifiedTime } from "./modified-time";
import { VersionAction } from "./version-action";

export type MentionSearch = (query: string, signal: AbortSignal) => Promise<SharingPerson[]>;
function useMentionProfile() {
  return { loading: false };
}

function MentionPicker({
  search,
  focus,
  value,
  onChange,
}: {
  search: MentionSearch;
  focus: boolean;
  value: SharingPerson[];
  onChange: (people: SharingPerson[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<SharingPerson[]>([]);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) host.current?.querySelector("input")?.focus();
  }, [focus]);
  useEffect(() => {
    const controller = new AbortController();
    void search(query, controller.signal).then(
      (rows) => {
        if (!controller.signal.aborted) setPeople(rows);
      },
      () => {
        if (!controller.signal.aborted) setPeople([]);
      },
    );
    return () => controller.abort();
  }, [search, query]);
  return (
    <div ref={host}>
      <PeoplePicker
        label="Mention people"
        contacts={{ people, state: { kind: "ready" } }}
        query={query}
        onQueryChange={setQuery}
        value={value}
        useProfile={useMentionProfile}
        onChange={onChange}
      />
      <small>
        A mention sends the document address to the person’s inbox, even if they can’t open it.
        Mentions do not grant document access.
      </small>
    </div>
  );
}

export function CommentComposer({
  label,
  target = { kind: "new" },
  initial = "",
  search,
  quote,
  reason,
  submit,
  cancel,
}: {
  label: string;
  target?: Target;
  initial?: string;
  search?: MentionSearch | undefined;
  quote?: string | undefined;
  reason: string | undefined;
  submit: (text: string, mentions?: string[]) => Promise<boolean>;
  cancel: () => void;
}) {
  const { text, mentions, change, dismiss, discard, posting, post } = useCommentField(
    initial,
    target,
    cancel,
  );
  const [picking, setPicking] = useState<"typed" | "button" | undefined>(() =>
    mentions.length ? "button" : undefined,
  );
  const typedTrigger = picking === "typed" && /(?:^|\s)@$/.test(text);
  const [saving, setBusy] = useState(false);
  const busy = !!posting || saving;
  const pending = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => {
    input.current?.focus();
  }, []);
  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!text.trim() || reason || pending.current || posting) return;
    pending.current = true;
    setBusy(true);
    try {
      if (
        await post(() =>
          mentions.length
            ? submit(
                text.trim(),
                mentions.map((p) => p.webId),
              )
            : submit(text.trim()),
        )
      )
        cancel();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <form
      onSubmit={(event) => void save(event)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) dismiss();
        }
        // As in other editors; Enter alone starts a new line.
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void save();
        }
      }}
    >
      {quote && <blockquote dir="auto">{quote.replaceAll(SIGN, "")}</blockquote>}
      <label htmlFor={id}>{label}</label>
      <textarea
        dir="auto"
        id={id}
        ref={input}
        value={text}
        onChange={(event) => {
          const value = event.target.value;
          change(value);
          if (search && /(?:^|\s)@$/.test(value)) setPicking("typed");
        }}
        disabled={busy}
      />
      {search && (
        <span className="su-sr-only" role="status" aria-live="polite">
          {typedTrigger && "Mention picker opened. Press Tab to choose someone."}
        </span>
      )}
      {search && picking && (
        <fieldset disabled={busy} className="docs-comment-mentions">
          <MentionPicker
            focus={picking === "button"}
            search={search}
            value={mentions}
            onChange={(people) => {
              change(
                typedTrigger && people.length > mentions.length ? text.slice(0, -1) : text,
                people,
              );
              input.current?.focus();
            }}
          />
        </fieldset>
      )}
      {search && !picking && (
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setPicking("button")}>
          @ Mention
        </Button>
      )}
      <div className="docs-comment-actions">
        <VersionAction reason={reason} busy={busy || !text.trim()} run={() => void save()}>
          {label === "Edit comment" ? "Save" : label === "Reply" ? "Reply" : "Comment"}
        </VersionAction>
        <Button type="button" variant="ghost" disabled={busy} onClick={discard}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
export interface CommentActions {
  owner?: boolean;
  /** False for someone who may add comments but not change what is there. */
  change?: boolean;
  /** Let a host that refreshes conversations keep an active composer mounted.
   * Returning false leaves the current draft and its mentions in place. */
  draft?: {
    start: (comment: DocumentComment, kind: "edit" | "reply") => boolean;
    end: () => void;
  };
  reply: (root: DocumentComment, text: string, mentions?: string[]) => Promise<boolean>;
  edit: (comment: DocumentComment, text: string) => Promise<boolean>;
  delete: (comment: DocumentComment) => Promise<boolean>;
  resolve: (root: DocumentComment, resolved: boolean) => Promise<boolean>;
  /** Copies the thread's `#comment=<uuid>` link. */
  copyLink: (root: DocumentComment) => void;
}
function CommentMessage({
  comment,
  authorName,
  root,
  own,
  reason,
  actions,
}: {
  comment: DocumentComment;
  authorName: (webId: string) => string;
  root: boolean;
  own: boolean;
  reason: string | undefined;
  actions: CommentActions;
}) {
  const changes = (own || actions.owner) && actions.change !== false;
  // Keep the validator the writer saw. A refreshed thread may have a newer one.
  const { editing, review, stop } = useOpenEdit(comment);
  const message = useRef<HTMLDivElement>(null);
  const reasonId = useId();
  const closeEdit = () => {
    stop();
    actions.draft?.end();
    message.current?.querySelector<HTMLElement>("header button")?.focus();
  };
  const item = (label: ReactNode, onSelect: () => void) => (
    <DropdownMenuItem
      disabled={!!reason}
      title={reason}
      aria-describedby={reason ? reasonId : undefined}
      onSelect={onSelect}
    >
      {label}
    </DropdownMenuItem>
  );
  return (
    <div ref={message} className="docs-comment-message">
      <header>
        <span title={comment.creator} aria-description={comment.creator}>
          {authorName(comment.creator)}
        </span>
        <ModifiedTime value={comment.created} />
        {(changes || root) && (
          <ActionsMenu label="Comment options">
            {(choose) => (
              <>
                {root && (
                  <DropdownMenuItem onSelect={choose(() => actions.copyLink(comment))}>
                    Copy link
                  </DropdownMenuItem>
                )}
                {changes && own && !editing && (
                  <DropdownMenuItem
                    onSelect={choose(() => {
                      if (actions.draft?.start(comment, "edit") !== false) review();
                    })}
                  >
                    Edit
                  </DropdownMenuItem>
                )}
                {changes &&
                  item(
                    "Delete",
                    choose(() => void actions.delete(comment)),
                  )}
                {root &&
                  comment.resolved &&
                  actions.change !== false &&
                  item(
                    "Reopen",
                    choose(() => void actions.resolve(comment, false)),
                  )}
                {reason && (
                  <span id={reasonId} className="su-sr-only">
                    {reason}
                  </span>
                )}
              </>
            )}
          </ActionsMenu>
        )}
      </header>
      {editing ? (
        <>
          {editing.etag !== comment.etag && (
            <div role="status">
              <p>This comment has changed. Here is the latest version.</p>
              <p>{comment.text}</p>
              <Button type="button" variant="outline" size="sm" onClick={review}>
                I have checked this version
              </Button>
            </div>
          )}
          <CommentComposer
            label="Edit comment"
            target={{ kind: "edit", comment: editing }}
            initial={editing.text}
            reason={reason}
            submit={(text) => actions.edit(editing, text)}
            cancel={closeEdit}
          />
        </>
      ) : (
        <p dir="auto">{comment.text}</p>
      )}
      {comment.mentions?.map((webId) => (
        <span className="docs-mention" key={webId} title={webId} aria-description={webId}>
          @{authorName(webId)}
        </span>
      ))}
    </div>
  );
}
export function CommentsSidebar({
  threads,
  authorName,
  active,
  focusRequest,
  composer,
  reason,
  error,
  webId,
  filter,
  setFilter,
  select,
  close,
  cancel,
  create,
  search,
  actions,
  orphan,
  drafts,
  onReplying,
  orphanNote = "The text these comments were about has changed or been removed.",
}: {
  threads: CommentThread[];
  authorName: (webId: string) => string;
  active: string | undefined;
  /** `focus: false` only scrolls the thread into view (keyboard navigation from the editor). */
  focusRequest?: { url: string; focus?: boolean } | undefined;
  composer: CommentAnchor | undefined;
  reason: string | undefined;
  error: string | undefined;
  webId: string;
  filter: CommentFilter;
  setFilter: (value: CommentFilter) => void;
  select: (comment: DocumentComment) => void;
  close: () => void;
  cancel: () => void;
  search?: MentionSearch | undefined;
  create: (text: string, mentions?: string[]) => Promise<boolean>;
  actions: CommentActions;
  orphan: (comment: DocumentComment) => boolean;
  /** Told which conversation a reply is being written in. */
  drafts?: Drafts;
  onReplying?: ((root: string | undefined) => void) | undefined;
  orphanNote?: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [replying, setReplying] = useState<string>();
  useEffect(() => onReplying?.(replying), [onReplying, replying]);
  useEffect(() => {
    if (!panel.current?.querySelector("textarea")) heading.current?.focus();
  }, []);
  useEffect(() => {
    const thread = [
      ...(panel.current as HTMLElement).querySelectorAll<HTMLElement>("article"),
    ].find((item) => item.dataset.thread === focusRequest?.url);
    thread?.scrollIntoView({ block: "nearest" });
    if (focusRequest?.focus !== false) thread?.focus({ preventScroll: true });
  }, [focusRequest]);
  const unanchoredId = useId();
  /** Threads in the order shown, from the one that was acted on. */
  const [settled, setSettled] = useState<readonly string[]>();
  useEffect(() => {
    if (!settled) return;
    setSettled(undefined);
    // What was pressed has gone with its thread. Anyone who moved on meanwhile stays there.
    if (document.activeElement !== document.body) return;
    const shown = [...(panel.current as HTMLElement).querySelectorAll<HTMLElement>("article")];
    const next = settled
      .map((url) => shown.find((item) => item.dataset.thread === url))
      .find(Boolean);
    (next ?? heading.current)?.focus();
  }, [settled]);
  const settle = async (url: string, task: Promise<boolean>) => {
    const order = [...anchored, ...unanchored].map(({ root }) => root.url);
    const done = await task;
    if (done) setSettled(order.slice(order.indexOf(url)));
    return done;
  };
  const anchored = threads.filter(({ root }) => !orphan(root));
  const unanchored = threads.filter(({ root }) => orphan(root));
  const renderThread = ({ root, replies }: CommentThread) => {
    const threadActions: CommentActions = {
      ...actions,
      delete: (comment) => settle(root.url, actions.delete(comment)),
      resolve: (comment, resolved) => settle(root.url, actions.resolve(comment, resolved)),
    };
    return (
      <article
        key={draftKey({ kind: "reply", comment: root })}
        data-thread={root.url}
        onClickCapture={(event) => {
          // The quote button provides the keyboard action; clicking a message
          // also selects its text without intercepting the thread's controls.
          if (!(event.target as HTMLElement).closest("button,input,textarea,label,form"))
            select(root);
        }}
        tabIndex={-1}
        className={
          active === root.url
            ? "docs-comment-thread docs-comment-thread-active"
            : "docs-comment-thread"
        }
        aria-label={`${authorName(root.creator)}: ${root.anchor?.exact.replaceAll(SIGN, "")}`}
      >
        <Button variant="ghost" className="docs-comment-quote" onClick={() => select(root)}>
          {root.anchor?.exact.replaceAll(SIGN, "")}
        </Button>
        {root.resolved && <p>Resolved</p>}
        <CommentMessage
          comment={root}
          authorName={authorName}
          root
          own={root.creator === webId}
          reason={reason}
          actions={threadActions}
        />
        {replies.map((reply) => (
          <CommentMessage
            key={draftKey({ kind: "edit", comment: reply })}
            comment={reply}
            authorName={authorName}
            root={false}
            own={reply.creator === webId}
            reason={reason}
            actions={threadActions}
          />
        ))}
        {!root.resolved && (
          <div className="docs-comment-actions">
            {actions.change !== false && (
              <VersionAction
                variant="outline"
                reason={reason}
                run={() => void threadActions.resolve(root, true)}
              >
                <Check aria-hidden="true" size={16} /> Resolve
              </VersionAction>
            )}
            <VersionAction
              variant="ghost"
              reason={reason}
              run={() => {
                if (actions.draft?.start(root, "reply") !== false) setReplying(root.url);
              }}
            >
              Reply to thread
            </VersionAction>
          </div>
        )}
        {(replying === root.url || drafts?.get({ kind: "reply", comment: root })) && (
          <CommentComposer
            label="Reply"
            target={{ kind: "reply", comment: root }}
            reason={reason}
            search={search}
            submit={(text, mentions) => actions.reply(root, text, mentions)}
            cancel={() => {
              setReplying(undefined);
              actions.draft?.end();
              panel.current?.querySelector<HTMLElement>("h2")?.focus();
            }}
          />
        )}
      </article>
    );
  };
  return (
    <CommentDraftContext.Provider value={drafts ? { drafts, close } : undefined}>
      <aside
        ref={panel}
        className="docs-comments-sidebar"
        aria-label="Comments"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.defaultPrevented) {
            event.preventDefault();
            if (composer && !drafts?.get({ kind: "new" })) cancel();
            else close();
          }
        }}
      >
        <header>
          <h2 ref={heading} tabIndex={-1}>
            Comments
          </h2>
          <Button variant="ghost" aria-label="Close comments" onClick={close}>
            <X aria-hidden="true" />
          </Button>
        </header>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would add form semantics to toggle chips */}
        <div className="docs-comment-filters" role="group" aria-label="Filter comments">
          {COMMENT_FILTERS.map(([value, label]) => (
            <Button
              key={value}
              variant={filter === value ? "secondary" : "ghost"}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        <SavedComments afterDiscard={() => heading.current?.focus()} />
        <MissingConversations threads={threads} />
        {composer && (
          <CommentComposer
            label="Add comment"
            quote={composer.exact}
            reason={reason}
            search={search}
            submit={create}
            cancel={cancel}
          />
        )}
        {threads.length === 0 && (
          <p>
            {filter === "resolved"
              ? "No resolved comments"
              : filter === "open"
                ? "No open comments"
                : "No comments yet"}
          </p>
        )}
        {anchored.map(renderThread)}
        {unanchored.length > 0 && (
          <section className="docs-comment-unanchored" aria-labelledby={unanchoredId}>
            <h3 id={unanchoredId}>Unanchored</h3>
            <p>{orphanNote}</p>
            {unanchored.map(renderThread)}
          </section>
        )}
      </aside>
    </CommentDraftContext.Provider>
  );
}
/** Opens and closes the comments panel, with the number still open. */
export function CommentsToggle({
  count,
  open,
  toggle,
  said,
}: {
  count: number;
  open: boolean;
  toggle: () => void;
  /** What has just happened to a comment, for people who can't see it. */
  said: string;
}) {
  return (
    <>
      <Button
        variant="ghost"
        className="docs-comments-toggle"
        // A comma, not parentheses, so the name still contains the visible count (WCAG 2.5.3).
        aria-label={`Comments, ${count} open`}
        title="Comments"
        aria-expanded={open}
        onClick={toggle}
      >
        <MessageSquareText aria-hidden="true" size={18} />
        {count > 0 && <span>{count}</span>}
      </Button>
      <span className="su-sr-only" role="status">
        {said}
      </span>
    </>
  );
}
