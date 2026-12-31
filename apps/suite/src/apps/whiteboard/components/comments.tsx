// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { newId, type Scene } from "@jeswr/excalidraw-scene";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Check, Pencil, RotateCcw, Trash2, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatAge, formatDateTime } from "@/lib/dates";
import { mapConcurrent } from "@/lib/parallel";
import { plainTextLinks } from "@/lib/plain-text-links";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { registerOpenCopy } from "@/lib/session/open-copies";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import type { CommentAuthor } from "../lib/comment-edits";
import {
  type BoardMessage,
  type BoardThread,
  bringBack,
  MAX_COMMENT,
  pinOf,
  reply,
  resolveThread,
  revise,
  startThread,
  threadsOf,
} from "../lib/comments";
import type { ResumeReplies } from "../lib/drafts";
import type { Viewport } from "../lib/viewport";
import type { LocalRevision } from "../state/outbox";
import { usePhone } from "./use-phone";

/** Where a comment not sent yet will go. */
export type CommentPlace = Omit<BoardThread, "messages">;
/** The conversation that is open: one on the board, or one about to start. */
export type OpenComment = { id: string } | { place: CommentPlace };

const CARD = { width: 320, height: 380 };
const EDGE = 8;
/** Room for a pin that is partly off the screen. */
const PIN = 40;
/** Names are looked up from other sites, so a board can't ask for any number of them. */
const MOST_NAMES = 100;
// A correction belongs to one version of one message. A replacement arriving
// from another tab strands the draft safely instead of retargeting it.
const editKey = (id: string, m: BoardMessage) =>
  JSON.stringify(["edit", id, m.id, m.by, m.at, m.text]);
// A thread id comes from someone else's drawing. It can even be "new".
const replyKey = (id: string) => `reply ${id}`;

/** Several lines, sent with Ctrl or Cmd and Enter, or with the button. */
function Composer({
  label,
  action,
  value,
  busy,
  autoFocus = false,
  onChange,
  onSend,
  onCancel,
}: {
  label: string;
  action: string;
  value: string;
  busy: boolean;
  autoFocus?: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
  onCancel?: () => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as tall as what is written in it.
  useLayoutEffect(() => {
    const area = box.current;
    if (!area) return;
    area.style.height = "0";
    area.style.height = `${Math.min(160, area.scrollHeight + 2)}px`;
  }, [value]);
  useEffect(() => {
    const area = box.current;
    if (!autoFocus || !area) return;
    area.focus({ preventScroll: true });
    // A correction may open below a long first comment.
    area.closest("li")?.scrollIntoView?.({ block: "nearest" });
    // Words already there are gone on with, not written in front of.
    area.setSelectionRange(area.value.length, area.value.length);
  }, [autoFocus]);
  const ready = value.trim() !== "" && !busy;
  return (
    <form
      className="wb-comment-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSend();
      }}
    >
      <textarea
        ref={box}
        aria-label={label}
        placeholder={label}
        maxLength={MAX_COMMENT}
        readOnly={busy}
        rows={1}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.key !== "Enter") return;
          if (!event.metaKey && !event.ctrlKey) return;
          event.preventDefault();
          if (ready) onSend();
        }}
      />
      {(ready || onCancel || busy) && (
        <div>
          {onCancel && (
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" size="sm" disabled={!ready}>
            {action}
          </Button>
        </div>
      )}
    </form>
  );
}
function Message({
  message,
  name,
  mine,
  removable,
  busy,
  pending,
  draft,
  onDraft,
  onEdit,
  onRemove,
}: {
  message: BoardMessage;
  name: string;
  mine: boolean;
  removable: boolean;
  busy: boolean;
  pending: boolean;
  /** The message being corrected, when it is. */
  draft: string | undefined;
  onDraft: (text: string | undefined) => void;
  onEdit: (text: string) => void;
  onRemove: () => void;
}) {
  return (
    <li>
      <div className="wb-comment-by">
        <strong title={name}>{name}</strong>
        <time dateTime={message.at} title={formatDateTime(message.at)}>
          {pending ? "Sending…" : formatAge(message.at)}
        </time>
        <span className="wb-space" />
        {mine && draft === undefined && (
          <IconButton
            label="Edit comment"
            variant="ghost"
            disabled={pending || busy}
            onClick={() => onDraft(message.text)}
          >
            <Pencil size={14} aria-hidden="true" />
          </IconButton>
        )}
        {removable && draft === undefined && (
          <IconButton
            label="Delete comment"
            variant="ghost"
            disabled={pending || busy}
            onClick={onRemove}
          >
            <Trash2 size={14} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {draft === undefined ? (
        <p>{plainTextLinks(message.text)}</p>
      ) : (
        <Composer
          label="Edit your comment"
          action="Save"
          busy={busy}
          autoFocus
          value={draft}
          onChange={onDraft}
          onCancel={() => onDraft(undefined)}
          onSend={() => onEdit(draft)}
        />
      )}
    </li>
  );
}
/** The pins on a board, the conversation that is open, and the list of every one. */
export function BoardComments({
  board,
  scene,
  view,
  size,
  me,
  owner,
  mayChange,
  author,
  sending,
  pins,
  open,
  listing,
  onOpen,
  onListing,
  onChange,
  onStranded,
  keepDraft,
  resumeReplies,
  onRemoved,
  onResolved,
  onGoTo,
}: {
  /** The board's id, to keep words not sent yet. */
  board: string;
  scene: Scene;
  view: Viewport;
  size: { width: number; height: number };
  /** Who is writing. Absent for someone who may only read the board. */
  me: string | undefined;
  /** The board is this person's own, so they may delete anyone's comment on it. */
  owner: boolean;
  /** Whether what has been said can be changed, and not only added to. */
  mayChange: boolean;
  author: CommentAuthor | null | undefined;
  sending: ReadonlySet<string>;
  /** Whether the pins show. The open conversation's always does. */
  pins: boolean;
  open: OpenComment | null;
  listing: boolean;
  onOpen: (open: OpenComment | null) => void;
  onListing: (listing: boolean) => void;
  /** Says whether the change was made. */
  onChange: (make: (scene: Scene) => Scene, revision?: LocalRevision) => boolean;
  /** The conversation or message being edited disappeared while this person was writing. */
  onStranded?: ((text: string) => void) | undefined;
  /** Before a page can be discarded. Returns a receipt for just this copy. */
  keepDraft?: ((text: string, field: string) => () => void) | undefined;
  resumeReplies?: ResumeReplies | undefined;
  /** Says that a comment has gone, and how to have it back. */
  onRemoved: (undo: () => void) => void;
  onResolved: (id: string) => void;
  onGoTo: (thread: BoardThread) => void;
}) {
  const threads = threadsOf(scene);
  const protection = useRef<ReturnType<ResumeReplies> | null>(null);
  protection.current ??= me && resumeReplies ? resumeReplies(board) : new Map();
  const saved = protection.current;
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries([...saved].map(([key, copy]) => [key, copy.text])),
  );
  const draftOf = (key: string, text: string | undefined) =>
    setDrafts(({ [key]: _, ...rest }) => (text === undefined ? rest : { ...rest, [key]: text }));
  const waiting = useRef(false);
  waiting.current = Object.values(drafts).some((words) => words.trim());
  useEffect(() => warnBeforeLeaving(() => waiting.current), []);
  // A phone can discard a background page without ever asking whether to leave.
  // Store only the words, never an instruction to post them on the next visit.
  const writing = useRef({ drafts, keepDraft });
  writing.current = { drafts, keepDraft };
  useEffect(() => {
    for (const [key, copy] of saved)
      if (drafts[key] !== copy.text) {
        copy.release();
        saved.delete(key);
      }
  }, [drafts, saved]);
  useEffect(() => {
    if (!me) return;
    const protect = () => {
      const { drafts, keepDraft } = writing.current;
      if (!keepDraft) return;
      for (const [key, text] of Object.entries(drafts)) {
        if (text.trim() && !saved.has(key)) saved.set(key, { text, release: keepDraft(text, key) });
      }
    };
    const resume = () => {
      for (const copy of saved.values()) copy.release();
      saved.clear();
    };
    const changed = () => (document.visibilityState === "hidden" ? protect() : resume());
    resume();
    const close = registerOpenCopy(me, async () => protect());
    window.addEventListener("pagehide", protect);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", changed);
    return () => {
      // All boards can unmount the editor long before the page is discarded.
      protect();
      close();
      window.removeEventListener("pagehide", protect);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", changed);
    };
  }, [me, saved]);
  const checked = useRef<typeof threads | null>(null);
  useEffect(() => {
    if (!onStranded || checked.current === threads) return;
    checked.current = threads;
    const missing = new Set(Object.keys(drafts));
    missing.delete("new");
    if (!missing.size) return;
    for (const thread of threads) {
      missing.delete(replyKey(thread.id));
      for (const message of thread.messages)
        if (message.by === me) missing.delete(editKey(thread.id, message));
      if (!missing.size) return;
    }
    for (const key of missing) {
      const text = drafts[key];
      if (text?.trim()) onStranded(text);
    }
    setDrafts((current) => {
      const next = { ...current };
      for (const key of missing) if (current[key] === drafts[key]) delete next[key];
      return next;
    });
  }, [drafts, threads, onStranded, me]);
  const [resolvedToo, setResolvedToo] = useState(false);
  const card = useRef<HTMLElement>(null);
  const phone = usePhone();
  const place = open && "place" in open ? open.place : null;
  const thread = open && "id" in open ? threads.find(({ id }) => id === open.id) : undefined;
  const key = place?.id ?? thread?.id;
  const openId = useRef(key);
  openId.current = key;
  const showAnswer = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!thread || thread.id !== showAnswer.current) return;
    showAnswer.current = undefined;
    const messages = card.current?.querySelector("ol");
    if (messages) messages.scrollTop = messages.scrollHeight;
  }, [thread]);
  const [checkedAuthor, setCheckedAuthor] = useState<{
    thread: BoardThread;
    author: CommentAuthor;
    mine: Set<string>;
  }>();
  const mine =
    checkedAuthor && checkedAuthor.thread.id === thread?.id && checkedAuthor.author === author
      ? checkedAuthor.mine
      : undefined;
  useEffect(() => {
    if (!thread || !author) return;
    let current = true;
    const verified = new Set<string>();
    void mapConcurrent(
      thread.messages,
      async (m) => {
        if (await author.owns(thread.id, m)) verified.add(editKey(thread.id, m));
      },
      4,
    ).then(() => {
      if (current) setCheckedAuthor({ thread, author, mine: verified });
    });
    return () => {
      current = false;
    };
  }, [author, thread]);
  const [busy, setBusy] = useState(false);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  // Signing can finish after the user leaves the board. Until then the
  // composer still owns the words, including its normal pagehide protection.
  const prepare = (work: () => Promise<BoardMessage>, send: (m: BoardMessage) => void) => {
    if (job.current) return;
    const pending = new AbortController();
    job.current = pending;
    setBusy(true);
    void work()
      .then((message) => {
        if (!pending.signal.aborted) send(message);
      })
      .catch(() => {
        if (!pending.signal.aborted) toast.error("Couldn’t confirm this comment. Try again.");
      })
      .finally(() => {
        job.current = null;
        setBusy(false);
      });
  };
  // Someone else deleted the conversation that was open.
  const gone = open !== null && !place && !thread;
  useEffect(() => {
    if (gone) {
      onOpen(null);
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>(".wb-canvas")?.focus({ preventScroll: true });
    }
  }, [gone, onOpen]);
  // A thread opened from its pin or the list takes the focus, so it is read and can be answered.
  useEffect(() => {
    if (key && !place) card.current?.focus({ preventScroll: true });
  }, [key, place]);
  const at = (where: CommentPlace) => {
    const [x, y] = pinOf(scene, where);
    return { left: x * view.zoom + view.x, top: y * view.zoom + view.y };
  };
  // Pins off the screen are left out: the list has them all.
  const inView = (where: CommentPlace) => {
    const { left, top } = at(where);
    return left > -PIN && top > -PIN && left < size.width + PIN && top < size.height + PIN;
  };
  const shown = threads.filter(
    (t) => t.id === thread?.id || (pins && (!t.resolved || (listing && resolvedToo)) && inView(t)),
  );
  const listed = threads.filter(({ resolved }) => resolvedToo || !resolved);
  const people = [
    ...new Set([
      ...(thread?.messages ?? []).map(({ by }) => by),
      ...[...shown, ...(listing ? listed : [])].map(({ messages }) => messages[0]?.by as string),
    ]),
  ]
    .slice(0, MOST_NAMES)
    .sort()
    .join("\n");
  const nameOf = useDisplayNames(useMemo(() => people.split("\n").filter(Boolean), [people]));
  const close = (removed = false) => {
    onOpen(null);
    const pin = !removed && thread && document.getElementById(`wb-pin-${thread.id}`);
    // The pin, else the board: never nowhere.
    (pin || document.querySelector<HTMLElement>(".wb-canvas"))?.focus({ preventScroll: true });
  };
  const own = (event: { stopPropagation: () => void }) => event.stopPropagation();
  const keys = (leave: () => void) => (event: KeyboardEvent) => {
    // The board's one-letter tools and its Delete key have no place in a conversation.
    event.stopPropagation();
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    leave();
  };
  const anchor = place ?? thread;
  const spot = anchor && at(anchor);
  // Words for a comment not sent yet go with it, wherever it is put instead.
  const kept = place ? "new" : thread && replyKey(thread.id);
  const draft = (kept && drafts[kept]) || "";
  const write = (text: string) => kept && draftOf(kept, text || undefined);
  const add = (position: CommentPlace, begins: boolean, text: string, sent: () => void) => {
    if (!me) return;
    const submit = (m?: BoardMessage) => {
      const at = m && new Date(m.at);
      const posted = onChange((now) => {
        if (threadsOf(now).some((t) => t.id === position.id) === begins)
          throw new Error("This conversation has changed. Check it before posting.");
        return begins
          ? startThread(now, position, me, text, at, m?.id)
          : reply(now, position.id, me, text, at, m?.id);
      });
      if (posted) {
        showAnswer.current = position.id;
        sent();
      }
    };
    if (author) prepare(() => author.write(position.id, text), submit);
    else submit();
  };
  const amend = (before: BoardThread, original: BoardMessage, words: string | null) => {
    const { messages, ...place } = before;
    const remove = words === null;
    const apply = (message: BoardMessage) => {
      const updated = onChange(
        (now) => revise(now, before.id, original, remove ? null : message),
        author
          ? {
              original,
              thread: before,
              remark: { name: message.id, message, place, begins: false, replaces: original.id },
            }
          : undefined,
      );
      if (!updated) return;
      draftOf(editKey(before.id, original), undefined);
      if (remove) {
        onRemoved(() => {
          if (!author) {
            if (onChange((now) => bringBack(now, before, original))) {
              if (openId.current === before.id) card.current?.focus({ preventScroll: true });
              else onOpen({ id: before.id });
            }
            return;
          }
          // The deletion itself may already be in another tab. Undo as a
          // fresh post, never by putting back an older conversation.
          const alone = messages.length === 1;
          const position = alone ? { ...place, id: newId(), resolved: false } : place;
          add(position, alone, original.text, () => onOpen({ id: position.id }));
        });
        if (messages.length === 1) return close(true);
      }
      card.current?.focus({ preventScroll: true });
    };
    if (words?.trim() === original.text) {
      draftOf(editKey(before.id, original), undefined);
      card.current?.focus({ preventScroll: true });
    } else if (author) prepare(() => author.write(before.id, words, original), apply);
    // An independent id keeps both new texts if two writers change the
    // same comment between reading the board and saving it.
    else apply(words === null ? original : { ...original, id: newId(), text: words.trim() });
  };
  const settled = threads.filter(({ resolved }) => resolved).length;
  return (
    <>
      <div className="wb-pins">
        {shown.map((t) => {
          const first = t.messages[0] as BoardMessage;
          const more = t.messages.length - 1;
          return (
            <button
              key={t.id}
              id={`wb-pin-${t.id}`}
              type="button"
              className="wb-pin"
              style={at(t)}
              data-resolved={t.resolved ? "" : undefined}
              aria-expanded={t.id === thread?.id}
              aria-label={`Comment by ${nameOf(first.by)}: ${first.text.slice(0, 80)}${
                more ? `, ${more} ${more === 1 ? "reply" : "replies"}` : ""
              }`}
              data-mark={more ? t.messages.length : nameOf(first.by).slice(0, 1).toUpperCase()}
              onClick={() => onOpen(t.id === thread?.id ? null : { id: t.id })}
            />
          );
        })}
        {place && <span className="wb-pin" data-new="" style={at(place)} aria-hidden="true" />}
      </div>
      {anchor && spot && (
        <section
          ref={card}
          tabIndex={-1}
          className="wb-comment-card"
          aria-label={place ? "New comment" : "Comment"}
          // A phone shows it at the foot of the screen.
          style={
            phone
              ? undefined
              : {
                  left: Math.max(EDGE, Math.min(spot.left + 28, size.width - CARD.width - EDGE)),
                  top: Math.max(EDGE, Math.min(spot.top - 20, size.height - CARD.height - EDGE)),
                }
          }
          onKeyDown={keys(() => close())}
          onCopy={own}
          onCut={own}
          onPaste={own}
        >
          <header>
            <h2>{place ? "New comment" : thread?.resolved ? "Resolved" : "Comment"}</h2>
            <span className="wb-space" />
            {thread && me && mayChange && (
              <IconButton
                label={thread.resolved ? "Open again" : "Resolve"}
                variant="ghost"
                onClick={() => {
                  onChange((now) => resolveThread(now, thread.id, !thread.resolved));
                  if (thread.resolved) return;
                  onResolved(thread.id);
                  close(true);
                }}
              >
                {thread.resolved ? (
                  <RotateCcw size={16} aria-hidden="true" />
                ) : (
                  <Check size={18} aria-hidden="true" />
                )}
              </IconButton>
            )}
            <IconButton label="Close comment" variant="ghost" onClick={() => close()}>
              <X size={17} aria-hidden="true" />
            </IconButton>
          </header>
          {thread && (
            <ol>
              {thread.messages.map((m) => {
                const field = editKey(thread.id, m);
                const editable = me === m.by && (mayChange || !!mine?.has(field));
                return (
                  <Message
                    key={m.id}
                    message={m}
                    name={nameOf(m.by)}
                    mine={editable}
                    removable={editable || (mayChange && !!me && owner)}
                    pending={sending.has(m.id)}
                    busy={busy}
                    draft={editable ? drafts[field] : undefined}
                    onDraft={(text) => {
                      draftOf(field, text);
                      if (text === undefined) card.current?.focus({ preventScroll: true });
                    }}
                    onEdit={(text) => amend(thread, m, text)}
                    onRemove={() => amend(thread, m, null)}
                  />
                );
              })}
            </ol>
          )}
          {me && !mayChange && !author?.persistent && (
            <p className="wb-comment-storage">
              {author
                ? "You can edit new comments until you leave this board."
                : "You can post here, but this browser can’t edit posted comments."}
            </p>
          )}
          {thread &&
            me &&
            !mayChange &&
            author?.persistent &&
            mine &&
            checkedAuthor?.thread === thread &&
            thread.messages.some((m) => m.by === me && !mine.has(editKey(thread.id, m))) && (
              <p className="wb-comment-storage">
                You can edit new comments in this browser. Some earlier comments can’t be changed
                here.
              </p>
            )}
          {me && (
            <Composer
              key={anchor.id}
              busy={busy}
              label={place ? "Write a comment" : "Reply"}
              action={place ? "Comment" : "Reply"}
              autoFocus={place !== null}
              value={draft}
              onChange={write}
              onSend={() =>
                add(anchor, !!place, draft, () => {
                  write("");
                  if (openId.current !== anchor.id) return;
                  if (place) onOpen({ id: place.id });
                  else
                    card.current
                      ?.querySelector<HTMLTextAreaElement>(":scope > form textarea")
                      ?.focus({ preventScroll: true });
                })
              }
            />
          )}
        </section>
      )}
      {listing && (
        <section
          className="wb-comment-list"
          aria-label="Comments on this board"
          onKeyDown={keys(() => onListing(false))}
        >
          <header>
            <h2>Comments</h2>
            <span className="wb-space" />
            <IconButton label="Close comments" variant="ghost" onClick={() => onListing(false)}>
              <X size={17} aria-hidden="true" />
            </IconButton>
          </header>
          {settled > 0 && (
            <label>
              <input
                type="checkbox"
                checked={resolvedToo}
                onChange={(event) => setResolvedToo(event.target.checked)}
              />
              Show resolved ({settled})
            </label>
          )}
          {listed.length ? (
            <ul>
              {listed.map((t) => {
                const last = t.messages.at(-1) as BoardMessage;
                const more = t.messages.length - 1;
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      aria-current={t.id === thread?.id ? "true" : undefined}
                      onClick={() => onGoTo(t)}
                    >
                      <span className="wb-comment-by">
                        <strong>{nameOf(t.messages[0]?.by)}</strong>
                        <time dateTime={last.at}>{formatAge(last.at)}</time>
                      </span>
                      <span className="wb-comment-words">{t.messages[0]?.text}</span>
                      {(more > 0 || t.resolved) && (
                        <small>
                          {[
                            ...(more > 0 ? [`${more} ${more === 1 ? "reply" : "replies"}`] : []),
                            ...(t.resolved ? ["Resolved"] : []),
                          ].join(" · ")}
                        </small>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>
              {settled ? "Every comment is resolved." : "No comments yet."}
              {me &&
                (phone
                  ? " Hold a finger on the place you want to talk about, then choose Comment."
                  : " Press C, then the place you want to talk about.")}
            </p>
          )}
        </section>
      )}
    </>
  );
}
