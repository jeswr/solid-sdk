// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Scene } from "@jeswr/excalidraw-scene";
import { Button, IconButton } from "@jeswr/suite-ui";
import { Check, Pencil, RotateCcw, Trash2, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatAge, formatDateTime } from "@/lib/dates";
import { plainTextLinks } from "@/lib/plain-text-links";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { registerOpenCopy } from "@/lib/session/open-copies";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import {
  type BoardMessage,
  type BoardThread,
  editMessage,
  MAX_COMMENT,
  pinOf,
  removeMessage,
  reply,
  resolveThread,
  startThread,
  threadsOf,
} from "../lib/comments";
import type { ResumeReplies } from "../lib/drafts";
import type { Viewport } from "../lib/viewport";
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
const editKey = (id: string) => `edit ${id}`;
// A thread id comes from someone else's drawing. It can even be "new".
const replyKey = (id: string) => `reply ${id}`;

/** Several lines, sent with Ctrl or Cmd and Enter, or with the button. */
function Composer({
  label,
  action,
  value,
  autoFocus = false,
  onChange,
  onSend,
  onCancel,
}: {
  label: string;
  action: string;
  value: string;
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
    // Words already there are gone on with, not written in front of.
    area.setSelectionRange(area.value.length, area.value.length);
  }, [autoFocus]);
  const ready = value.trim() !== "";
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
      {(ready || onCancel) && (
        <div>
          {onCancel && (
            <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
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
  draft,
  onDraft,
  onEdit,
  onRemove,
}: {
  message: BoardMessage;
  name: string;
  mine: boolean;
  removable: boolean;
  /** The message being corrected, when it is. */
  draft: string | undefined;
  onDraft: (text: string | undefined) => void;
  onEdit: (text: string) => boolean;
  onRemove: () => void;
}) {
  return (
    <li>
      <div className="wb-comment-by">
        <strong>{name}</strong>
        <time dateTime={message.at} title={formatDateTime(message.at)}>
          {formatAge(message.at)}
        </time>
        <span className="wb-space" />
        {mine && draft === undefined && (
          <IconButton label="Edit comment" variant="ghost" onClick={() => onDraft(message.text)}>
            <Pencil size={14} aria-hidden="true" />
          </IconButton>
        )}
        {removable && draft === undefined && (
          <IconButton label="Delete comment" variant="ghost" onClick={onRemove}>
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
          autoFocus
          value={draft}
          onChange={onDraft}
          onCancel={() => onDraft(undefined)}
          onSend={() => {
            if (onEdit(draft)) onDraft(undefined);
          }}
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
  /** Whether the pins show. The open conversation's always does. */
  pins: boolean;
  open: OpenComment | null;
  listing: boolean;
  onOpen: (open: OpenComment | null) => void;
  onListing: (listing: boolean) => void;
  /** Says whether the change was made. */
  onChange: (make: (scene: Scene) => Scene) => boolean;
  /** The conversation or message being edited disappeared while this person was writing. */
  onStranded?: ((text: string) => void) | undefined;
  /** Before a page can be discarded. Returns a receipt for just this copy. */
  keepDraft?: ((text: string, field: string) => () => void) | undefined;
  resumeReplies?: ResumeReplies | undefined;
  /** Says that a comment has gone, and how to have it back. */
  onRemoved: (before: BoardThread) => void;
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
      if (mayChange)
        for (const message of thread.messages)
          if (message.by === me) missing.delete(editKey(message.id));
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
  }, [drafts, threads, onStranded, mayChange, me]);
  const [resolvedToo, setResolvedToo] = useState(false);
  const card = useRef<HTMLElement>(null);
  const phone = usePhone();
  const place = open && "place" in open ? open.place : null;
  const thread = open && "id" in open ? threads.find(({ id }) => id === open.id) : undefined;
  const key = place?.id ?? thread?.id;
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
              {thread.messages.map((m) => (
                <Message
                  key={m.id}
                  message={m}
                  name={nameOf(m.by)}
                  mine={mayChange && me === m.by}
                  removable={mayChange && me !== undefined && (owner || me === m.by)}
                  draft={drafts[editKey(m.id)]}
                  onDraft={(text) => draftOf(editKey(m.id), text)}
                  onEdit={(text) => onChange((now) => editMessage(now, thread.id, m.id, text))}
                  onRemove={() => {
                    onChange((now) => removeMessage(now, thread.id, m.id));
                    onRemoved(thread);
                    if (m === thread.messages[0]) close(true);
                    else card.current?.focus({ preventScroll: true });
                  }}
                />
              ))}
            </ol>
          )}
          {me && (
            <Composer
              key={anchor.id}
              label={place ? "Write a comment" : "Reply"}
              action={place ? "Comment" : "Reply"}
              autoFocus={place !== null}
              value={draft}
              onChange={write}
              onSend={() => {
                const sent = onChange((now) =>
                  place ? startThread(now, place, me, draft) : reply(now, anchor.id, me, draft),
                );
                // Refused, as on a full board: the words stay to be sent another way.
                if (!sent) return;
                write("");
                if (place) onOpen({ id: place.id });
              }}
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
