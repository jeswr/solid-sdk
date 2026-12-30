// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import {
  Button,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@jeswr/suite-ui";
import { MessageSquarePlus, MessageSquareText, RefreshCw, X } from "lucide-react";
import {
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { usePodSessionState } from "@/lib/session/pod-session";
import { formatAge } from "../lib/age";
import { watchAttention } from "../lib/attention";
import { currentCommentAnchor, type DraftAnchor } from "../lib/comments/anchors";
import type { CellAnchor } from "../lib/comments/selector";
import {
  type CellComment,
  CellCommentStore,
  type CellThread,
  type CommentPermissions,
  MAX_COMMENT_LENGTH,
  MAX_COMMENTS,
} from "../lib/comments/store";
import type { SheetEngine } from "../lib/contract";
import { COMMENT_KEYS, onMac, pressed } from "../lib/shortcuts";

/** How long the grid waits for its comments before it opens for editing without them. */
export const COMMENTS_WAIT_MS = 15_000;
/** How often an open spreadsheet asks whether someone else has commented. */
export const COMMENTS_GLANCE_MS = 5_000;

function CommentHint({ reason, children }: { reason: string; children: ReactNode }) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: exposes the disabled button's reason to keyboard users */}
          <span tabIndex={0} title={reason}>
            {children}
          </span>
        </TooltipTrigger>
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** What the editor around the panel can ask of it. */
export interface CommentActions {
  /** Start a comment on the selected cell. */
  start(): void;
}

/** Where the editor shows the two comment buttons, and which side panel it has open. */
export interface CommentPanelProps {
  /** The header's place for the buttons; they sit above the panel without one. */
  toolbar?: HTMLElement | null | undefined;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  actions?: Ref<CommentActions> | undefined;
  /** Told why a comment can't be started now, and undefined when one can. */
  onBlocked?: ((reason: string | undefined) => void) | undefined;
}

export function WorkbookComments({
  container,
  account = false,
  engine,
  onLoadingChange,
  ...panel
}: CommentPanelProps & {
  container: string;
  /** Someone else's workbook, opened with this account: the store's rules decide who comments. */
  account?: boolean;
  engine: SheetEngine | null;
  onLoadingChange?: (loading: boolean) => void;
}) {
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  const store = useMemo(() => {
    if (!session) return undefined;
    let local = true;
    try {
      assertWithinPodScope(session.storageUrl, container);
    } catch {
      local = false;
    }
    // The store itself keeps every request inside this workbook and follows no redirect.
    local ||= account;
    const transport: typeof fetch = local
      ? session.fetch
      : (input, init) => {
          if (init?.method && !["GET", "HEAD"].includes(init.method))
            throw new Error("This shared spreadsheet is view only.");
          // The demo's other people live in this browser too.
          const read =
            session.mode === "demo"
              ? session.fetch
              : ("publicFetch" in session && session.publicFetch) || globalThis.fetch;
          return read(input, {
            ...init,
            credentials: "omit",
          });
        };
    return { comments: new CellCommentStore(container, transport), local };
  }, [session, container, account]);
  if (!store || !session) return null;
  return (
    <CellComments
      key={`${container} ${session.webId} ${account}`}
      store={store.comments}
      engine={engine}
      webId={session.webId}
      local={store.local}
      onLoadingChange={onLoadingChange}
      {...panel}
    />
  );
}

export function CellComments({
  store,
  engine,
  webId,
  local,
  onLoadingChange,
  toolbar,
  open: controlledOpen,
  onOpenChange,
  actions,
  onBlocked,
}: CommentPanelProps & {
  store: CellCommentStore;
  engine: SheetEngine | null;
  webId: string;
  local: boolean;
  onLoadingChange?: ((loading: boolean) => void) | undefined;
}) {
  const [threads, setThreads] = useState<CellThread[]>([]);
  const [permissions, setPermissions] = useState<CommentPermissions>({
    append: false,
    write: false,
  });
  const [selection, setSelection] = useState<CellAnchor>();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const nameOf = useDisplayNames(
    threads.flatMap(({ root, replies }) => [root.creator, ...replies.map((r) => r.creator)]),
  );
  const [composer, setComposer] = useState<{
    kind: "add" | "reply" | "edit";
    grid?: SheetEngine | null;
    anchor?: CellAnchor;
    draft?: DraftAnchor | undefined;
    entry?: CellComment;
  }>();
  const [text, setText] = useState("");
  /** What was typed in the forms that another one took the place of. */
  const unsent = useRef(new Map<string, string>());
  const [error, setError] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each identity change starts a new asynchronous lifetime
  const lifetime = useMemo(
    () => ({ active: false, locked: false, revision: 0, initialLoadSettled: false, loaded: false }),
    [store, webId, local],
  );
  const grid = useRef(engine);
  grid.current = engine;
  const currentLifetime = useRef(lifetime);
  currentLifetime.current = lifetime;
  const isCurrent = () => lifetime.active && currentLifetime.current === lifetime;
  const [, redraw] = useState(0);
  const [sent, setSent] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const unload = () => {
    lifetime.loaded = false;
    setLoaded(false);
    setPermissions({ append: false, write: false });
  };
  /**
   * `keep` leaves the comments that are here usable until the new ones arrive. In the
   * `background` they stay usable if that fails, too: nobody asked for it.
   */
  const refresh = async (how: "reset" | "keep" | "background" = "reset") => {
    const revision = ++lifetime.revision;
    if (how === "reset") unload();
    if (!lifetime.initialLoadSettled) {
      engine?.setCommentsLoading?.(true);
      onLoadingChange?.(true);
    }
    try {
      // Discover anchors independently: a rejected permission request must not
      // discard a good listing, even if it completes after the failure.
      const listing = store.list().then((rows) => {
        if (isCurrent() && revision === lifetime.revision) {
          engine?.registerCommentAnchors?.(
            Object.fromEntries(rows.map(({ root }) => [root.url, root.anchor as CellAnchor])),
            "snapshot",
            Object.fromEntries(rows.map(({ root }) => [root.url, root.workbookRevision])),
          );
          engine?.markComments?.(
            rows.filter(({ root }) => !root.resolved).map(({ root }) => root.url),
          );
          setThreads(rows);
        }
      });
      const access = store.permissions().then((value) => {
        if (isCurrent() && revision === lifetime.revision)
          setPermissions(local ? value : { append: false, write: false });
      });
      // The grid waits for this, so a request that never answers must not hold it for ever.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Couldn't load comments.")), COMMENTS_WAIT_MS);
      });
      await Promise.race([Promise.all([listing, access]), late]).finally(() => clearTimeout(timer));
      if (isCurrent() && revision === lifetime.revision) {
        lifetime.loaded = true;
        setLoaded(true);
        if (how !== "background") setError(undefined);
      }
    } catch (cause) {
      if (how !== "background" && isCurrent() && revision === lifetime.revision) {
        unload();
        setError(cause instanceof Error ? cause.message : "Couldn't load comments.");
      }
    } finally {
      if (isCurrent() && revision === lifetime.revision && !lifetime.initialLoadSettled) {
        lifetime.initialLoadSettled = true;
        engine?.setCommentsLoading?.(false);
        // Without an engine this was only a head start: it loads again to place the comments, and
        // the grid refuses edits until then.
        if (engine) onLoadingChange?.(false);
      }
    }
  };
  const refreshNow = useRef(refresh);
  refreshNow.current = refresh;
  // Drafts and in-flight submissions belong to the workbook and the account.
  // A new grid for the same workbook only needs fresh permissions and anchors.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new store lifetime clears private text
  useEffect(() => {
    setComposer(undefined);
    setText("");
    unsent.current.clear();
    setError(undefined);
    setSent(false);
    setBusy(false);
  }, [lifetime]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each grid fetches and places its own anchors
  useEffect(() => {
    lifetime.active = true;
    lifetime.initialLoadSettled = false;
    lifetime.loaded = false;
    setThreads([]);
    setPermissions({ append: false, write: false });
    const load = () => {
      void refresh(lifetime.loaded ? "keep" : "reset");
    };
    load();
    window.addEventListener("focus", load);
    const attention = watchAttention();
    let asking = false;
    const glance = async () => {
      if (asking || lifetime.locked || !lifetime.loaded || !attention.present()) return;
      asking = true;
      const { revision } = lifetime;
      try {
        // Not if they were read again, here, while this asked.
        if ((await store.changed()) && isCurrent() && revision === lifetime.revision)
          await refresh("background");
      } catch {
        // The next one asks again.
      } finally {
        asking = false;
      }
    };
    const timer = setInterval(() => void glance(), COMMENTS_GLANCE_MS);
    return () => {
      lifetime.active = false;
      attention.stop();
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [lifetime, engine]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: event handlers belong to this engine/store lifetime
  useEffect(() => {
    setSelection(engine?.selectedCell?.());
    const unselect = engine?.onSelection?.(setSelection);
    const unchange = engine?.onChange(() => redraw((value) => value + 1));
    return () => {
      unselect?.();
      unchange?.();
    };
  }, [engine, lifetime]);
  useEffect(() => () => composer?.draft?.dispose(), [composer]);
  useEffect(() => {
    if (composer) input.current?.focus();
  }, [composer]);
  const loadReason = !loaded ? "Refresh comments before making changes." : undefined;
  const reason = !navigator.onLine
    ? "Reconnect to comment."
    : (loadReason ??
      (!permissions.append
        ? "You can read these comments, but only people the owner lets comment can add one."
        : undefined));
  const draftKey = (kind: string, entry?: CellComment) => `${kind} ${entry?.url ?? ""}`;
  const key = composer && draftKey(composer.kind, composer.entry);
  const keepDraft = () => {
    if (!key) return;
    if (text.trim()) unsent.current.set(key, text);
    else unsent.current.delete(key);
  };
  /** The form is done with, sent or cancelled. */
  const endDraft = () => {
    unsent.current.delete(key as string);
    setComposer(undefined);
    setText("");
  };
  const start = (kind: "add" | "reply" | "edit", entry?: CellComment) => {
    if (lifetime.locked || !loaded) return;
    if (
      (kind === "edit"
        ? !navigator.onLine || !local || !entry?.writable || entry.creator !== webId
        : reason) ||
      (kind === "add" && !selection)
    )
      return;
    setOpen(true);
    setSent(false);
    // One form at a time. Coming back to one finds what was typed in it, and Add comment moves
    // its words to the selected cell.
    keepDraft();
    setText(
      unsent.current.get(draftKey(kind, entry)) ?? (kind === "edit" && entry ? entry.text : ""),
    );
    setComposer({
      kind,
      ...(entry ? { entry } : {}),
      ...(selection
        ? {
            anchor: { ...selection },
            ...(kind === "add"
              ? { grid: engine, draft: engine?.trackCommentDraft?.(selection) }
              : {}),
          }
        : {}),
    });
  };
  // The shortcut must see the same state as the Comment button. Refreshing the
  // handler in a passive effect left a window after the commit that enabled the
  // button in which Ctrl+Alt+M still ran a stale `start` and did nothing, so the
  // latest `start` is published in the layout phase of that same commit.
  const startLatest = useRef(start);
  useLayoutEffect(() => {
    startLatest.current = start;
  });
  useImperativeHandle(actions, () => ({ start: () => startLatest.current("add") }), []);
  useEffect(() => {
    const mac = onMac();
    const key = (event: KeyboardEvent) => {
      if (pressed(COMMENT_KEYS, event, mac)) {
        event.preventDefault();
        startLatest.current("add");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  /** `ends`: whether the open form is done with after this. */
  const run = async (work?: () => Promise<unknown>, markSent = false, ends = true) => {
    if (lifetime.locked) return;
    lifetime.locked = true;
    setBusy(true);
    try {
      if (work) {
        await work();
        if (!isCurrent()) return;
        // Resolving or deleting something else leaves a half-written reply alone.
        if (ends) endDraft();
        setSent(markSent);
      }
      setError(undefined);
      await refreshNow.current();
    } catch (cause) {
      if (isCurrent())
        setError(cause instanceof Error ? cause.message : "Couldn't save this comment.");
    } finally {
      lifetime.locked = false;
      if (isCurrent()) setBusy(false);
    }
  };
  // Drawn again for every edit and move of the selection: never copy the workbook here.
  const snapshot = engine?.peek?.() ?? engine?.snapshot() ?? {};
  const anchoredThreads = threads.map(({ root, replies }) => ({
    root: { ...root, anchor: currentCommentAnchor(snapshot, root.url, root.anchor as CellAnchor) },
    replies,
  }));
  const count = anchoredThreads.filter(
    ({ root }) => root.anchor.sheetId === selection?.sheetId,
  ).length;
  const sheets = snapshot.sheets as Record<string, { name: string }> | undefined;
  const composerAnchor = composer?.draft?.current() ?? composer?.anchor;
  const differentGrid = composer?.kind === "add" && composer.grid !== engine;
  const draftDeleted =
    composer?.kind === "add" &&
    (differentGrid || composerAnchor?.deleted || !sheets?.[composerAnchor?.sheetId as string]);
  const composerReason =
    loadReason ??
    (composer?.kind === "edit"
      ? !navigator.onLine
        ? "Reconnect to comment."
        : undefined
      : reason);
  const blocked = reason ?? (selection ? undefined : "Select a cell first.");
  useEffect(() => onBlocked?.(blocked), [onBlocked, blocked]);
  const add = (
    <IconButton
      label="Comment"
      variant="ghost"
      disabled={busy || !!blocked}
      // While it can't be used, the hint around it takes the pointer and the focus.
      {...(blocked && { tabIndex: -1, style: { pointerEvents: "none" as const } })}
      onClick={() => start("add")}
    >
      <MessageSquarePlus />
    </IconButton>
  );
  const tools = (
    <div className="sht-comment-buttons" role="toolbar" aria-label="Cell comments">
      {blocked ? <CommentHint reason={blocked}>{add}</CommentHint> : add}
      <IconButton
        ref={toggle}
        label={`Comments (${count} on this sheet)`}
        variant="ghost"
        aria-expanded={open}
        data-count={count || undefined}
        onClick={() => setOpen(!open)}
      >
        <MessageSquareText />
      </IconButton>
    </div>
  );
  return (
    <>
      {toolbar ? createPortal(tools, toolbar) : tools}
      {open && (
        <section className="sht-panel sht-comments" aria-label="Comments">
          <div className="sht-panel-heading">
            <h2>Comments</h2>
            <IconButton
              label={error && !loaded ? "Retry" : "Refresh comments"}
              variant="ghost"
              disabled={busy}
              onClick={() => void run()}
            >
              <RefreshCw />
            </IconButton>
            <IconButton
              label="Close comments"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                if (!busy) {
                  keepDraft();
                  setComposer(undefined);
                }
                toggle.current?.focus();
              }}
            >
              <X />
            </IconButton>
          </div>
          {sent && <p role="status">Comment sent.</p>}
          {error && <p role="alert">{error}</p>}
          {composer && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (composerReason || !text.trim() || busy || draftDeleted) return;
                void run(
                  async () =>
                    composer.kind === "add"
                      ? await (async () => {
                          const created = await store.create(
                            text,
                            webId,
                            (composer.draft?.current() ?? composer.anchor) as CellAnchor,
                            new Date(),
                            engine?.commentRevision?.(),
                          );
                          if (isCurrent() && engine === grid.current) {
                            if (composer.draft) composer.draft.commit(created.url);
                            else
                              engine?.registerCommentAnchors?.(
                                { [created.url]: composer.anchor as CellAnchor },
                                "current",
                              );
                          }
                        })()
                      : composer.kind === "reply"
                        ? store.reply(composer.entry as CellComment, text, webId)
                        : store.edit(composer.entry as CellComment, text, webId),
                  composer.kind !== "edit",
                );
              }}
            >
              <label>
                {composer.kind === "add"
                  ? `Comment on ${composerAnchor?.cell}`
                  : composer.kind === "reply"
                    ? "Reply text"
                    : "Edit comment"}
                <textarea
                  ref={input}
                  disabled={busy}
                  value={text}
                  maxLength={MAX_COMMENT_LENGTH}
                  onChange={(event) => setText(event.target.value)}
                />
              </label>
              {draftDeleted && (
                <p role="alert">
                  {differentGrid
                    ? "Choose a cell, then select Comment to move this draft."
                    : "Cell deleted"}
                </p>
              )}
              <Button
                type="submit"
                disabled={busy || !!composerReason || !text.trim() || !!draftDeleted}
                title={composerReason}
              >
                Send
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  endDraft();
                  toggle.current?.focus();
                }}
              >
                Cancel
              </Button>
            </form>
          )}
          {store.partial && (
            <p role="status">
              This spreadsheet has more comments than can be shown. Here are{" "}
              {MAX_COMMENTS.toLocaleString()} of them.
            </p>
          )}
          <ul aria-label="Comment threads">
            {anchoredThreads.map(({ root, replies }) => {
              const anchor = root.anchor as CellAnchor;
              const deleted = anchor.deleted || !sheets?.[anchor.sheetId];
              const active =
                !deleted &&
                anchor.sheetId === selection?.sheetId &&
                anchor.cell === selection?.cell;
              const entry = (comment: CellComment) => (
                <div key={comment.url} className="sht-comment-body">
                  <strong title={comment.creator}>{nameOf(comment.creator)}</strong>
                  <time
                    dateTime={comment.created}
                    title={new Date(comment.created).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  >
                    {formatAge(new Date(comment.created))}
                  </time>
                  <p>{comment.text}</p>
                  {local && comment.creator === webId && comment.writable && (
                    <div className="sht-comment-tools">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || !loaded}
                        onClick={() => start("edit", comment)}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || !loaded}
                        onClick={() =>
                          void run(
                            () => store.delete(comment, webId),
                            false,
                            comment.url === composer?.entry?.url,
                          )
                        }
                      >
                        Delete
                      </Button>
                    </div>
                  )}
                </div>
              );
              return (
                <li
                  key={root.url}
                  className={active ? "sht-thread sht-comment-active" : "sht-thread"}
                  aria-current={active ? "location" : undefined}
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={deleted}
                    onClick={() => engine?.selectCell?.(anchor)}
                  >
                    {sheets?.[anchor.sheetId]?.name ?? anchor.sheetId}!{anchor.cell}
                  </Button>
                  {deleted && <p>Cell deleted</p>}
                  {root.resolved && <p>Resolved</p>}
                  {entry(root)}
                  <ul aria-label={`Replies to ${anchor.cell}`}>
                    {replies.map((reply) => (
                      <li key={reply.url}>{entry(reply)}</li>
                    ))}
                  </ul>
                  <div className="sht-comment-tools">
                    <CommentHint reason={reason ?? "Reply to this thread."}>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || !!reason}
                        title={reason}
                        onClick={() => start("reply", root)}
                      >
                        {unsent.current.has(draftKey("reply", root)) &&
                        !(composer?.kind === "reply" && composer.entry?.url === root.url)
                          ? "Continue reply"
                          : "Reply"}
                      </Button>
                    </CommentHint>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy || !loaded || !local || !root.writable}
                      title={
                        !local || !root.writable
                          ? "Only people who can edit can resolve comments."
                          : undefined
                      }
                      onClick={() =>
                        void run(() => store.resolve(root, !root.resolved), false, false)
                      }
                    >
                      {root.resolved ? "Reopen" : "Resolve"}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {loaded && threads.length === 0 && !composer && (
            <p className="sht-panel-empty">
              No comments yet. To add one, select a cell, then choose Comment in the Insert menu.
            </p>
          )}
        </section>
      )}
    </>
  );
}
