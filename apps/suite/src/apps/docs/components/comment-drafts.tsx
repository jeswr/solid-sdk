// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, type SharingPerson } from "@jeswr/suite-ui";
import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { CommentBackups, type SavedDraft } from "../editor/comment-backups";
import type { PendingDocument } from "../editor/pending-items";
import type { CommentThread, DocumentComment } from "../lib/model/comments";

export type Target = { kind: "new" } | { kind: "reply" | "edit"; comment: DocumentComment };
interface Words {
  text: string;
  mentions: SharingPerson[];
}
type Draft = Words & { target: Target };

// A URL can be reused after deletion. Keep a reply with the original conversation.
export function key(target: Target) {
  if (target.kind === "new") return "new";
  const { url, creator, created, kind, target: source } = target.comment;
  return JSON.stringify([target.kind, url, creator, created, kind, source]);
}
const targets = ({ root, replies }: CommentThread): Target[] => [
  { kind: "reply", comment: root },
  { kind: "edit", comment: root },
  ...replies.map((comment) => ({ kind: "edit" as const, comment })),
];

/** Held by one open editor. Only starting and finishing a draft redraws the document. */
export class Drafts {
  readonly items = new Map<string, Draft>();
  readonly posting = new Set<string>();
  constructor(
    private readonly redraw: () => void,
    readonly backups?: CommentBackups,
  ) {}
  get(target: Target) {
    return this.items.get(key(target));
  }
  has(thread: CommentThread) {
    return this.items.size > 0 && targets(thread).some((target) => this.get(target));
  }
  keep(target: Target, words: Words) {
    const id = key(target);
    const start = !this.items.has(id);
    this.items.set(id, { ...words, target });
    this.backups?.keep(id, target.kind, words.text);
    if (start) this.redraw();
  }
  discard(target: Target) {
    if (this.items.delete(key(target))) {
      this.backups?.discard(key(target));
      this.redraw();
    }
  }
  async post(target: Target, send: () => Promise<boolean>) {
    const id = key(target);
    if (this.posting.has(id)) return false;
    this.posting.add(id);
    try {
      const sent = await send();
      if (sent) this.discard(target);
      return sent;
    } finally {
      this.posting.delete(id);
      this.redraw();
    }
  }
}

export function useCommentDrafts(scope: object | undefined, owner?: PendingDocument) {
  const [, redraw] = useReducer((state: number) => state + 1, 0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: never carry a draft over to another store
  const drafts = useMemo(
    () => new Drafts(redraw, owner && new CommentBackups(owner)),
    [scope, owner?.webId, owner?.storageUrl, owner?.url, owner?.instanceId],
  );
  useEffect(() => drafts.backups?.watch(), [drafts]);
  const dirty = drafts.items.size > 0;
  useEffect(
    () =>
      dirty
        ? warnBeforeLeaving(() =>
            Array.from(drafts.items).some(
              ([id, item]) => item.mentions.length > 0 || !drafts.backups?.kept(id),
            ),
          )
        : undefined,
    [drafts, dirty],
  );
  return drafts;
}

export const CommentDraftContext = createContext<{ drafts: Drafts; close: () => void } | undefined>(
  undefined,
);

export function useCommentField(initial: string, target: Target, cancel: () => void) {
  const context = useContext(CommentDraftContext);
  const drafts = context?.drafts;
  const [words, setWords] = useState<Words>(
    () => drafts?.get(target) ?? { text: initial, mentions: [] },
  );
  const change = (text: string, mentions = words.mentions) => {
    if (drafts?.posting.has(key(target))) return;
    const next = { text, mentions };
    setWords(next);
    if (text === initial && !mentions.length) drafts?.discard(target);
    else drafts?.keep(target, next);
  };
  const discard = () => {
    drafts?.discard(target);
    cancel();
  };
  return {
    ...words,
    change,
    discard,
    dismiss: context?.drafts.get(target) ? context.close : cancel,
    posting: drafts?.posting.has(key(target)),
    post: (send: () => Promise<boolean>) => (drafts ? drafts.post(target, send) : send()),
  };
}

export function useOpenEdit(comment: DocumentComment) {
  const drafts = useContext(CommentDraftContext)?.drafts;
  const [editing, setEditing] = useState(() => {
    const target = drafts?.get({ kind: "edit", comment })?.target;
    return target?.kind === "edit" ? target.comment : undefined;
  });
  const review = () => {
    const target: Target = { kind: "edit", comment };
    const prior = drafts?.get(target);
    if (prior) drafts?.keep(target, prior);
    setEditing(comment);
  };
  return { editing, review, stop: () => setEditing(undefined) };
}

export function MissingConversations({ threads }: { threads: CommentThread[] }) {
  const drafts = useContext(CommentDraftContext)?.drafts;
  if (!drafts?.items.size) return null;
  const shown = new Set(threads.flatMap(targets).map(key));
  return Array.from(drafts.items, ([id, { target, text }]) => {
    if (target.kind === "new" || shown.has(id)) return null;
    const kind = target.kind === "reply" ? "reply" : "edit";
    return (
      <div key={id} className="docs-comment-thread">
        <p role="status">This conversation is unavailable. You can copy your {kind}.</p>
        <textarea
          aria-label={`Unsent ${kind}`}
          readOnly
          value={text}
          onFocus={(e) => e.currentTarget.select()}
        />
        <Button
          variant="ghost"
          type="button"
          disabled={drafts.posting.has(id)}
          onClick={() => drafts.discard(target)}
        >
          Discard {kind}
        </Button>
      </div>
    );
  });
}

function SavedWords({ draft, remove }: { draft: SavedDraft; remove: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const discardButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const changed = useRef(false);
  useEffect(() => {
    if (!changed.current) return;
    (confirm ? keepButton : discardButton).current?.focus();
  }, [confirm]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.text);
      setStatus("Text copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      setStatus("Copy the selected text.");
    }
  };
  const discard = async () => {
    setBusy(true);
    try {
      await remove();
    } catch {
      setStatus("Couldn’t discard this draft. Try again.");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  const label = draft.kind === "new" ? "comment" : draft.kind;
  return (
    <div className="docs-comment-thread">
      <label>
        Saved {label}
        <textarea
          ref={field}
          readOnly
          value={draft.text}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      {status && <p role="status">{status}</p>}
      {confirm && <p>Discard this draft?</p>}
      <div className="docs-comment-actions">
        {confirm ? (
          <>
            <Button
              type="button"
              ref={keepButton}
              disabled={busy}
              variant="outline"
              onClick={() => setConfirm(false)}
            >
              Keep draft
            </Button>
            <Button type="button" disabled={busy} variant="ghost" onClick={() => void discard()}>
              Discard permanently
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={() => void copy()}>
              Copy text
            </Button>
            <Button
              type="button"
              ref={discardButton}
              variant="ghost"
              onClick={() => {
                changed.current = true;
                setConfirm(true);
              }}
            >
              Discard draft
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** Never attach earlier words to a different conversation or retry an uncertain post. */
export function SavedComments({ afterDiscard }: { afterDiscard: () => void }) {
  const backups = useContext(CommentDraftContext)?.drafts.backups;
  const [saved, setSaved] = useState<{ source: CommentBackups; drafts: SavedDraft[] }>();
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    if (backups)
      void backups
        .earlier()
        .then((drafts) => {
          if (active) setSaved({ source: backups, drafts });
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [backups]);
  if (!backups || backups !== saved?.source || !saved.drafts.length) return null;
  return (
    <section className="docs-comment-local">
      <h3>Drafts on this device</h3>
      <p>Check other tabs and comments before posting again. Only the text is kept.</p>
      {message && <p role="status">{message}</p>}
      {saved.drafts.map((draft) => (
        <SavedWords
          key={draft.version}
          draft={draft}
          remove={async () => {
            const removed = await backups.remove(draft);
            setMessage(removed ? "" : "This draft changed in another tab. Review the latest text.");
            setSaved({ source: backups, drafts: await backups.earlier() });
            afterDiscard();
          }}
        />
      ))}
    </section>
  );
}
