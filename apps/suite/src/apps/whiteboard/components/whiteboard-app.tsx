// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { dropDeleted, emptyScene, type Scene } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  Toaster,
  toast,
} from "@jeswr/suite-ui";
import { LayoutGrid, Plus, Presentation } from "lucide-react";
import { useSearchParams } from "next/navigation";
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { lendFirstLoad } from "@/lib/lend-first-load";
import { changeTouches, reloadOnChange } from "@/lib/pod-reloads";
import { warnRegistrationFailed } from "@/lib/registration-notice";
import { registerOpenCopy } from "@/lib/session/open-copies";
import { type PodSession, PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { leaveBy, mayLeave, warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { useConnectionState } from "@/shell/sync/connection-state";
import { seedSamples } from "../demo/sample";
import {
  boardInAddress,
  boardUrlIn,
  searchBoardsInAddress,
  searchInAddress,
  showInAddress,
} from "../lib/address";
import { recentBoards } from "../lib/boards";
import { withoutComments } from "../lib/comments";
import { Deletions } from "../lib/deletions";
import {
  activateDraftOwner,
  BoardDrafts,
  fillPictures,
  isLarge,
  isSameCopy,
  missingPictures,
} from "../lib/drafts";
import { lookOften } from "../lib/look";
import { mergeScenes } from "../lib/merge";
import { OpenedBoards } from "../lib/opened-boards";
import { BoardRemarks, remarksOf } from "../lib/remarks";
import {
  type Board,
  type BoardAccess,
  disconnectedBoards,
  isConflict,
  openWhiteboards,
  type WhiteboardRepository,
} from "../lib/repository";
import { sharedBoardFiles } from "../lib/shared-board";
import { COPY_GAP } from "../lib/shared-draft";
import { canShare } from "../lib/sharing";
import type { StillOpen } from "../lib/trash";
import { UNDO_MS } from "../lib/undo-time";
import type { Arrival, BoardAutosave } from "../state/autosave";
import { mergeBoardFields } from "../state/board-fields";
import { isSameScene } from "../state/history";
import { BoardLink } from "./board-link";
import { BoardList } from "./board-list";
import { BoardEditor } from "./editor";
import { NewBoardDialog } from "./new-board-dialog";
import { OpenedBoardList } from "./opened-boards";
import type { BoardHistory } from "./version-history";

// Fetched when first wanted: most visits open one's own boards and share none.
const ShareBoard = lazy(() =>
  import("./share-board").then(({ ShareBoard }) => ({ default: ShareBoard })),
);
const SharedBoardView = lazy(() =>
  import("./shared-board").then(({ SharedBoardView }) => ({ default: SharedBoardView })),
);
const LOCAL = "local:";
/** Runs one tab at a time for each new board. */
const onlyOnce = <T,>(id: string, run: () => Promise<T>): Promise<T> =>
  typeof navigator !== "undefined" && navigator.locks
    ? (navigator.locks.request(`whiteboard-new:${id}`, run) as Promise<T>)
    : run();
/** Part of a deleted board couldn't be made private; the person can try again. */
const tellStillOpen =
  (name: string): StillOpen =>
  (retry) =>
    void toast.error(`People who could open ${name} may still be able to open its drawing.`, {
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: "Try again",
        onClick: () =>
          void retry().then(
            (now) => {
              if (now === "open") tellStillOpen(name)(retry);
              else if (now === "back")
                toast("The board was restored. Its Share window says who can open it.");
              else toast.success("Only you can open its drawing now");
            },
            () => tellStillOpen(name)(retry),
          ),
      },
    });
const isMissing = (error: unknown) => error instanceof StorageError && error.code === "not-found";
function SessionGate() {
  const state = usePodSessionState();
  useEffect(() => {
    try {
      if (state.status === "ready") activateDraftOwner(localStorage, state.session.webId);
      else if (state.status === "signed-out") activateDraftOwner(localStorage, null);
    } catch {}
  }, [state]);
  if (state.status === "ready")
    return (
      <Boards key={`${state.session.webId}:${state.session.storageUrl}`} session={state.session} />
    );
  return (
    <AppFrame app="whiteboard" flush sidebar={<div />}>
      <div className="wb-page">
        <AppHeading>Whiteboards</AppHeading>
        {state.status === "loading" ? (
          <LoadingSkeleton preset="grid" label="Opening Whiteboard" />
        ) : state.status === "error" ? (
          <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />
        ) : (
          <EmptyState title="Sign in to open your boards" body="They are kept in your pod." />
        )}
      </div>
    </AppFrame>
  );
}
function Boards({ session }: { session: PodSession }) {
  const [boards, setBoards] = useState<Board[]>([]),
    [selected, setSelected] = useState<string | null>(boardInAddress),
    [repository, setRepository] = useState<WhiteboardRepository | null>(null),
    [boot, setBoot] = useState<"loading" | "error" | "ready">("loading"),
    [attempt, setAttempt] = useState(0),
    [query, setQuery] = useState(searchInAddress),
    [naming, setNaming] = useState(false),
    [sharing, setSharing] = useState<string | null>(null);
  // The open board's name and menus go in the shell's top bar, leaving the page to the canvas.
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const show = useCallback((id: string | null, how: "push" | "replace" = "push") => {
    setSelected(id);
    showInAddress(id, how);
    setQuery(searchInAddress());
  }, []);
  // Going somewhere else closes the share dialog.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another board or the list is shown.
  useEffect(() => setSharing(null), [selected]);
  // A link followed on this page, such as a search result, changes only the address.
  const linked = useSearchParams()?.get("board") ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: read the address again when it changes
  useEffect(() => {
    if (typeof location === "undefined") return;
    setSelected(boardInAddress());
    setQuery(searchInAddress());
  }, [linked]);
  useEffect(() => {
    if (typeof addEventListener === "undefined") return;
    const back = () => {
      setSelected(boardInAddress());
      setQuery(searchInAddress());
    };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  const [conflicted, setConflicted] = useState<Board | null>(null);
  const [otherVersion, setOtherVersion] = useState<Board | null>(null);
  const [remoteDeleted, setRemoteDeleted] = useState(false);
  const conflictRequest = useRef(0);
  // Keep disposed editors reachable until their teardown flush settles. Each registration owns a
  // token: Strict Mode re-registers the same writer before the first cleanup's async release runs.
  const writers = useRef(new Map<string, { writer: BoardAutosave; token: symbol }>());
  const registerWriter = useCallback((id: string, writer: BoardAutosave) => {
    const token = Symbol(id);
    writers.current.set(id, { writer, token });
    return () => {
      if (writers.current.get(id)?.token === token) writers.current.delete(id);
    };
  }, []);
  // Signing out saves what it can while the session still lets it.
  useEffect(
    () =>
      registerOpenCopy(session.webId, async () => {
        for (const go of [...removals.current.values()]) go();
        await Promise.all([
          ...[...writers.current.values()].map(({ writer }) => writer.flush()),
          queue.current,
        ]);
      }),
    [session.webId],
  );
  const deleting = useRef(new Set<string>());
  /** Boards an earlier page was deleting, not looked at yet. */
  const unfinished = useRef(new Set<string>());
  /** Boards taken off the list whose files are still there, each with what deletes them now. */
  const removals = useRef(new Map<string, () => void>());
  useEffect(
    () => () => {
      for (const go of [...removals.current.values()]) go();
    },
    [],
  );
  const latest = useRef(boards);
  latest.current = boards;
  const openId = useRef(selected);
  openId.current = selected;
  // The last rename asked for, and the last one the pod took, for each board.
  const renames = useRef(new Map<string, { title: string; saved?: Board }>());
  // A new board changes id when the pod saves it. Its editor stays open under the first one.
  const firstIds = useRef(new Map<string, string>());
  const addresses = useRef(new Map<string, string>());
  /** New boards on their way to the pod, and those that got there since the last listing began. */
  const creating = useRef(new Set<string>());
  const arrived = useRef(new Map<string, Board>());
  /** Which pictures the pod holds for each board, and those a draft left out, read back from it. */
  const podPictures = useRef(new Map<string, Set<string>>());
  const recovered = useRef(new Map<string, Scene["files"]>());
  const [drafts] = useState(() => {
    try {
      return new BoardDrafts(localStorage, session.webId, session.storageUrl);
    } catch {
      return null;
    }
  });
  const [deletions] = useState(() => {
    try {
      return new Deletions(localStorage, session.webId, session.storageUrl);
    } catch {
      return null;
    }
  });
  /** Boards this browser could not keep a copy of, which leaving now would lose. */
  const unkept = useRef(new Set<string>());
  useEffect(() => warnBeforeLeaving(() => unkept.current.size > 0), []);
  const pendingFields = useRef(new Map<string, Set<"scene" | "title">>());
  const dirty = useRef(new Map<string, Board>()),
    queue = useRef(Promise.resolve()),
    live = useRef(true);
  /** Writes this browser's copy of a board, or takes it away once nothing is unsaved. */
  const store = useCallback(
    (id: string) => {
      const board = dirty.current.get(id);
      const kept = board && drafts?.write(board, podPictures.current.get(id));
      if (!board) drafts?.remove(id);
      // The copy from before the board had an address goes once this one is stored or not needed.
      const first = firstIds.current.get(id);
      if (first && (!board || kept === true)) {
        drafts?.remove(first);
        unkept.current.delete(first);
      }
      if (!board || kept) {
        unkept.current.delete(id);
        return;
      }
      unkept.current.add(id);
      toast.error(
        drafts
          ? "Local storage is full. Keep this tab open or export your board."
          : "This browser could not retain your unsaved board. Export a copy before closing.",
        { id: "whiteboard-storage" },
      );
    },
    [drafts],
  );
  /** The copies still to be written, and what was written last for each board. */
  const waiting = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const written = useRef(new Map<string, Board>());
  const leaving = useRef(false);
  /** Keeps this browser's copy in step. A large board's is written once a second at most. */
  const keep = useCallback(
    (id: string) => {
      const board = dirty.current.get(id);
      const last = written.current.get(id);
      if (board && last && isSameCopy(board, last)) return;
      const run = () => {
        clearTimeout(waiting.current.get(id));
        waiting.current.delete(id);
        const now = dirty.current.get(id);
        if (now) written.current.set(id, now);
        else written.current.delete(id);
        store(id);
        // A copy that could not be stored is tried again with the next change.
        if (unkept.current.has(id)) written.current.delete(id);
      };
      if (!board || leaving.current || !isLarge(board.scene)) return run();
      if (!waiting.current.has(id)) waiting.current.set(id, setTimeout(run, COPY_GAP));
      copies.current.set(id, run);
    },
    [store],
  );
  const copies = useRef(new Map<string, () => void>());
  useEffect(() => {
    if (typeof addEventListener === "undefined") return;
    const flush = () => {
      for (const id of [...waiting.current.keys()]) copies.current.get(id)?.();
    };
    const leave = () => {
      leaving.current = true;
      flush();
    };
    const back = () => {
      leaving.current = document.visibilityState === "hidden";
      if (leaving.current) flush();
    };
    addEventListener("pagehide", leave);
    addEventListener("pageshow", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      flush();
      removeEventListener("pagehide", leave);
      removeEventListener("pageshow", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);
  const noteInPod = useCallback((board: Board) => {
    podPictures.current.set(board.id, new Set(Object.keys(board.scene.files)));
    return board;
  }, []);
  /** Puts back the pictures a draft left out, from the pod's copy of its board. */
  const recover = useCallback(
    (id: string, source: Board) => {
      const draft = dirty.current.get(id);
      if (!draft) return;
      recovered.current.set(id, source.scene.files);
      noteInPod(source);
      const { awaiting: _, ...rest } = draft;
      const whole = { ...rest, scene: fillPictures(rest.scene, source.scene.files) };
      dirty.current.set(id, whole);
      if (live.current) setBoards((current) => current.map((b) => (b.id === id ? whole : b)));
    },
    [noteInPod],
  );
  const access = useMemo((): BoardAccess => {
    const pod = repository ?? disconnectedBoards;
    return {
      version: repository ? (board) => repository.version(board) : undefined,
      read: async (url) => noteInPod(await pod.read(url)),
      save: async (board, scene, keepalive, before) => {
        // Without its pictures the board must not be sent, so each try reads them again.
        if (dirty.current.get(board.id)?.awaiting?.length)
          recover(
            board.id,
            await pod.read(board.descriptor).catch((error) => {
              if (!isMissing(error)) throw error;
              // Deleted elsewhere is a conflict, as it is for a board saved without this read.
              throw new StorageError("precondition-failed", {
                url: board.descriptor,
                method: "GET",
                message: "This board was deleted elsewhere",
              });
            }),
          );
        const pictures = recovered.current.get(board.id);
        const whole = pictures ? fillPictures(scene, pictures) : scene;
        const saved = noteInPod(await pod.save(board, whole, keepalive));
        // Nobody waits for this, and a pod that refuses it has still saved the board.
        if (before && !isSameScene(withoutComments(before), withoutComments(whole)))
          void repository?.versions.saved(saved, before, session.webId);
        return saved;
      },
      replaced: (board, before, now) => {
        if (!isSameScene(withoutComments(before), withoutComments(now)))
          void repository?.versions.saved(board, before, session.webId);
      },
    };
  }, [repository, noteInPod, recover, session.webId]);
  /** Gives a new board its address, carrying over what was drawn since it was sent. */
  const settle = useCallback(
    (id: string, saved: Board, sent: Scene) => {
      const drawn = dirty.current.get(id)?.scene ?? sent;
      noteInPod({ ...saved, scene: sent });
      firstIds.current.set(saved.id, id);
      addresses.current.set(id, saved.id);
      made.current.set(saved.id, sent);
      dirty.current.delete(id);
      pendingFields.current.delete(id);
      saved.scene = drawn;
      if (drawn !== sent) {
        dirty.current.set(saved.id, saved);
        pendingFields.current.set(saved.id, new Set(["scene"]));
      }
      keep(saved.id);
      arrived.current.set(saved.id, saved);
      if (!live.current) return;
      // Together, so an open board never goes missing and closes its editor.
      // A listing made meanwhile may hold it already.
      setBoards((current) =>
        current.some((b) => b.id === id)
          ? current.filter((b) => b.id !== saved.id).map((b) => (b.id === id ? saved : b))
          : current,
      );
      setSelected((current) => (current === id ? saved.id : current));
      if (boardInAddress() === id) showInAddress(saved.id, "replace");
    },
    [keep, noteInPod],
  );
  /** The drawing each new board was made with, which is what the pod has until the next save. */
  const made = useRef(new Map<string, Scene>());
  /** What another tab had already saved for a new board, for its editor here to take in. */
  const joined = useRef(new Map<string, Arrival>());
  /** Sends a new board. An open editor sends later strokes itself; without one they go here. */
  const send = useCallback(
    async (id: string, title: string, scene: Scene, pod: WhiteboardRepository) => {
      // The board's own id names its files, so two tabs that both hold it make it once.
      let saved = await onlyOnce(id, () => pod.create(title, scene, id.slice(LOCAL.length)));
      let sent = saved.scene;
      if (sent !== scene) {
        // Another tab made it first, perhaps from an earlier or later drawing: keep both.
        const theirs = sent;
        const mine = dirty.current.get(id);
        joined.current.set(id, { base: emptyScene(), theirs });
        if (mine)
          dirty.current.set(id, { ...mine, scene: mergeScenes(emptyScene(), mine.scene, theirs) });
      }
      try {
        while (!live.current || openId.current !== id) {
          const drawn = dirty.current.get(id)?.scene;
          if (!drawn || drawn === sent) break;
          saved = await pod.save(saved, dropDeleted(drawn), true);
          sent = drawn;
        }
      } finally {
        settle(id, saved, sent);
      }
    },
    [settle],
  );
  const connection = useConnectionState();
  const previousConnection = useRef(connection);
  useEffect(() => {
    if (connection === "online" && previousConnection.current !== "online")
      setAttempt((value) => value + 1);
    previousConnection.current = connection;
  }, [connection]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries pod initialisation.
  useEffect(() => {
    live.current = true;
    let active = true;
    arrived.current.clear();
    // Hidden until the pod says whether they are still what was deleted. One that is open here is
    // left to this tab: it may hold work that the tab that deleted it knew nothing of.
    for (const { id } of deletions?.list() ?? [])
      if (!deleting.current.has(id) && !writers.current.has(id)) {
        deleting.current.add(id);
        unfinished.current.add(id);
      }
    for (const b of drafts?.read({
      // An open editor carries on with its own version, not one another tab left.
      has: (id) => dirty.current.has(id) || writers.current.has(id),
    }) ?? []) {
      dirty.current.set(b.id, b);
      pendingFields.current.set(b.id, new Set(["scene"]));
      if (b.descriptor && b.metadata.title !== b.title)
        pendingFields.current.get(b.id)?.add("title");
    }
    setBoards((current) => [
      ...[...dirty.current.values()].filter((b) => !deleting.current.has(b.id)),
      ...current.filter((b) => !dirty.current.has(b.id)),
    ]);
    void openWhiteboards(session)
      .then(async (opened) => {
        if (!active) return;
        void Promise.resolve(opened.registered).then(() => {
          if (active && opened.registration.state === "failed") warnRegistrationFailed("Boards");
        });
        const { store: repo, take } = lendFirstLoad(opened, "list");
        if (session.mode === "demo") await seedSamples(repo, session.fetch);
        // The board in the address opens at once, without waiting for every other one.
        const asked = boardInAddress();
        const address = asked && boardUrlIn(repo.container, asked);
        if (address && !latest.current.some((b) => b.id === address || b.id === asked)) {
          const wanted = await repo.read(address).catch(() => null);
          if (!active) return;
          if (wanted && !deleting.current.has(address)) {
            noteInPod(wanted);
            setRepository(opened);
            setBoards((current) => [...current.filter((b) => b.id !== wanted.id), wanted]);
            if (address !== asked && boardInAddress() === asked) show(address, "replace");
          }
        }
        const loaded = await take();
        if (active && repo.unreadable.length)
          toast.warning(
            "Some boards could not be opened. They are still in your pod; try reloading or import a saved copy.",
          );
        if (active && repo.truncated)
          toast.warning(
            "Showing the first 100 boards. The remaining boards are still in your pod.",
          );
        // Resume new boards retained during an interrupted create, before merging the listing.
        for (const [id, draft] of dirty.current) {
          if (draft.descriptor || creating.current.has(id)) continue;
          early.current.delete(id);
          creating.current.add(id);
          try {
            await send(id, draft.title, draft.scene, repo);
          } catch {
            /* Keep the local board for another connection attempt. */
          } finally {
            creating.current.delete(id);
          }
        }
        for (const b of loaded) noteInPod(b);
        for (const id of [...unfinished.current]) {
          // It may be past the end of a long list.
          const found =
            loaded.find((b) => b.id === id) ??
            (await repo.read(id).catch((error) => (isMissing(error) ? null : undefined)));
          if (found === undefined) continue;
          unfinished.current.delete(id);
          const due = found && deletions?.due(found);
          if (due) finishDeleting.current(opened, found, due.at);
          else {
            // Gone already, or changed since by someone who wants it. One that went to Trash as the
            // page closed may still be open to the people it was shared with.
            if (!found) void opened.closeTrashed?.(id, tellStillOpen("the board")).catch(() => {});
            deletions?.remove(id);
            deleting.current.delete(id);
          }
        }
        for (const [id, draft] of dirty.current) {
          if (!draft.awaiting?.length) continue;
          const source =
            loaded.find((b) => b.id === id) ??
            (await repo.read(draft.descriptor).catch(() => undefined));
          if (source) recover(id, source);
        }

        if (!active) return;
        setRepository(opened);
        for (const asked of renames.current.values()) delete asked.saved;
        const merged = new Map(loaded.map((b) => [b.id, b]));
        // A board opened meanwhile may have been drawn on and saved since it was listed.
        // One that has just been given its address is in `arrived`, under that.
        for (const b of latest.current)
          if (writers.current.has(b.id) && !addresses.current.has(b.id)) merged.set(b.id, b);
        for (const b of [...arrived.current.values(), ...dirty.current.values()])
          merged.set(b.id, b);
        setBoards([...merged.values()].filter((b) => !deleting.current.has(b.id)));
        setBoot("ready");
      })
      .catch(() => {
        if (active) setBoot("error");
      });
    return () => {
      active = false;
      live.current = false;
    };
  }, [session, attempt]);
  const retain = (changed: Board, pending: boolean, field: "scene" | "title" = "scene") => {
    // The last edit before a new board got its address still carries the first id.
    const address = addresses.current.get(changed.id);
    const settled =
      address &&
      (latest.current.find((known) => known.id === address) ?? arrived.current.get(address));
    const board = settled ? { ...settled, scene: changed.scene } : changed;
    if (deleting.current.has(board.id)) return;
    const fields = pendingFields.current.get(board.id) ?? new Set<"scene" | "title">();
    if (pending) fields.add(field);
    else fields.delete(field);
    pendingFields.current.set(board.id, fields);
    if (fields.size)
      dirty.current.set(
        board.id,
        mergeBoardFields(
          // An editor writes the canvas only: the name comes from here, where it may be newer.
          dirty.current.get(board.id) ??
            latest.current.find((known) => known.id === board.id) ??
            board,
          board,
          field === "scene" ? "canvas" : "metadata",
        ),
      );
    else {
      dirty.current.delete(board.id);
      pendingFields.current.delete(board.id);
    }
    keep(board.id);
  };
  const update = (board: Board, replace = false) => {
    if (replace) {
      renames.current.delete(board.id);
      retain(board, false, "title");
      retain(board, false, "scene");
    }
    setBoards((current) =>
      current.map((b) =>
        b.id === board.id ? mergeBoardFields(b, board, replace ? "all" : "canvas") : b,
      ),
    );
  };
  const updateMetadata = (board: Board) =>
    setBoards((current) =>
      current.map((b) => (b.id === board.id ? mergeBoardFields(b, board, "metadata") : b)),
    );
  const forget = (board: Board) => {
    deleting.current.add(board.id);
    dirty.current.delete(board.id);
    pendingFields.current.delete(board.id);
    writers.current.delete(board.id);
    setBoards((current) => current.filter((b) => b.id !== board.id));
    setSelected((current) => (current === board.id ? null : current));
    if (boardInAddress() === board.id) showInAddress(null, "replace");
    keep(board.id);
  };
  /** Escape and outside clicks only close the dialog; the draft waits for an explicit choice. */
  const closeConflict = () => {
    conflictRequest.current++;
    setConflicted(null);
  };
  /** Dismiss accepts the pod's state: a deleted board is forgotten, a changed one reloaded. */
  const dismissConflict = () => {
    if (conflicted && remoteDeleted) forget(conflicted);
    else if (otherVersion) update(otherVersion, true);
    closeConflict();
  };
  const keepConflictCopy = () => {
    if (conflicted) {
      const latest = dirty.current.get(conflicted.id) ?? conflicted;
      copy(latest, `${latest.title} — copy`, latest.scene);
      if (remoteDeleted) forget(conflicted);
    }
    if (otherVersion) update(otherVersion, true);
    closeConflict();
  };
  /** Only a missing descriptor means the board was deleted; a damaged canvas is not deletion. */
  const readRemote = async (board: Board): Promise<Board | "deleted" | null> => {
    try {
      return await access.read(board.descriptor);
    } catch (error) {
      if (isMissing(error)) return "deleted";
      if (live.current) toast.error("Couldn't load the other version. You can still keep a copy.");
      return null;
    }
  };
  const showConflict = async (board: Board, remote?: Board | "deleted" | null) => {
    const request = ++conflictRequest.current;
    setConflicted(board);
    setOtherVersion(null);
    setRemoteDeleted(false);
    const result = remote === undefined ? await readRemote(board) : remote;
    if (request !== conflictRequest.current || !live.current) return;
    if (result === "deleted") setRemoteDeleted(true);
    else if (result) setOtherVersion(result);
  };
  const task = (work: () => Promise<void>) => {
    const next = queue.current.then(work);
    queue.current = next.catch(() => {
      toast.error("Couldn't save your board. Your local copy is still available.");
    });
    return next;
  };
  const create = (title: string, drawn: Scene, open = false) => {
    const scene = dropDeleted(drawn);
    const id = `${LOCAL}${crypto.randomUUID()}`;
    const optimistic: Board = {
      id,
      title,
      scene,
      descriptor: "",
      blob: "",
      etag: null,
      descriptorEtag: null,
      metadata: { sceneDocument: "" },
    };
    setBoards((current) => [optimistic, ...current]);
    retain(optimistic, true);
    if (open) show(id);
    if (!repository) {
      early.current.add(id);
      if (boot === "error") toast("Board kept in this browser. Reconnect to save it to your pod.");
      return;
    }
    sendNew(id, title, scene, repository);
  };
  const sendNew = (id: string, title: string, scene: Scene, pod: WhiteboardRepository) => {
    creating.current.add(id);
    void task(() => send(id, title, scene, pod))
      .catch(() => {})
      .finally(() => creating.current.delete(id));
  };
  /** Boards made before the pod was open, which nothing has sent yet. */
  const early = useRef(new Set<string>());
  // Opening the pod sends those it finds. One made just after it looked would wait for a reload.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the pod opening matters.
  useEffect(() => {
    if (!repository) return;
    for (const id of early.current) {
      const draft = dirty.current.get(id);
      if (draft && !creating.current.has(id)) sendNew(id, draft.title, draft.scene, repository);
    }
    early.current.clear();
  }, [repository]);
  /** Copies a person's own version, saying so when some of its pictures are lost. */
  const copy = (from: Board, title: string, drawn: Scene) => {
    const scene = fillPictures(drawn, recovered.current.get(from.id) ?? {});
    create(title, scene);
    if (missingPictures(scene).length)
      toast.warning("Some pictures are no longer in your pod, so the copy leaves gaps for them.");
  };
  const remove = (board: Board) => {
    if (!repository) return;
    const { id } = board;
    const writer = writers.current.get(id)?.writer;
    const local = dirty.current.get(id) ?? board;
    // Keep the draft on disk until the pod confirms deletion.
    deleting.current.add(board.id);
    deletions?.add(board);
    setBoards((current) => current.filter((b) => b.id !== board.id));
    if (selected === board.id) show(null, "replace");
    let undone = false;
    const recoverable = repository.goesToTrash(board);
    toast(recoverable ? `“${board.title}” moved to Trash` : `Deleted “${board.title}”`, {
      duration: UNDO_MS,
      action: {
        label: "Undo",
        onClick: () => {
          if (undone) return;
          undone = true;
          // The message stays up for as long as the pointer rests on it.
          if (!removals.current.has(id)) {
            if (!recoverable) create(local.title, local.scene);
            // One that couldn't be moved is back on the list.
            else if (!latest.current.some((b) => b.id === id))
              toast(`“${board.title}” is already in Trash. You can restore it from Drive.`);
            return;
          }
          clearTimeout(timer);
          removals.current.delete(id);
          deleting.current.delete(id);
          deletions?.remove(id);
          // The same board, at its own address and shared with the same people.
          setBoards((current) =>
            current.some((b) => b.id === id)
              ? current
              : [dirty.current.get(id) ?? kept, ...current],
          );
        },
      },
    });
    let kept = local;
    // Its editor has just closed, and may still be sending the last edit.
    void writer?.flush().then(() => {
      if (writer.unsent || !deleting.current.has(id)) return;
      kept = mergeBoardFields(local, writer.saved, "canvas");
      deletions?.add(kept);
      const fields = pendingFields.current.get(id);
      fields?.delete("scene");
      if (fields?.size) return;
      dirty.current.delete(id);
      pendingFields.current.delete(id);
      keep(id);
    });
    const go = () => {
      clearTimeout(timer);
      if (!removals.current.delete(id)) return;
      erase(repository, board, kept, writer);
    };
    const timer = setTimeout(go, UNDO_MS);
    removals.current.set(id, go);
  };
  /** Moves a board to Trash, or deletes its files, and puts it back on the list when that can't be done. */
  const erase = (
    pod: WhiteboardRepository,
    board: Board,
    local: Board,
    writer: BoardAutosave | undefined,
  ) => {
    let remote: Board | null | undefined;
    void task(async () => {
      const saved = writer ? mergeBoardFields(board, await writer.finish(), "canvas") : board;
      try {
        await pod.remove(saved, tellStillOpen(`“${board.title}”`));
      } catch (error) {
        // A board that is already gone is what this deletion asked for: succeed quietly.
        if (!isMissing(error)) {
          if (!isConflict(error)) throw error;
          const found = await readRemote(board);
          if (found !== "deleted") {
            remote = found;
            throw error;
          }
        }
      }
      forget(board);
      deletions?.remove(board.id);
    }).catch(() => {
      deletions?.remove(board.id);
      if (remote !== undefined) void showConflict(local, remote);
      deleting.current.delete(board.id);
      if (live.current)
        setBoards((current) =>
          current.some((b) => b.id === board.id) ? current : [local, ...current],
        );
    });
  };
  /** Carries on with a deletion that an earlier page announced, once its Undo is surely over. */
  const finishDeleting = useRef((_pod: WhiteboardRepository, _board: Board, _at: number) => {});
  finishDeleting.current = (pod, board, at) => {
    const { id } = board;
    if (removals.current.has(id)) return;
    deleting.current.add(id);
    const until = at + UNDO_MS + 2000;
    const go = () => {
      clearTimeout(timer);
      if (!removals.current.delete(id)) return;
      // Leaving early: another tab may still offer Undo, and the next visit takes this up again.
      if (Date.now() < until) return;
      if (deletions?.due(board))
        return erase(pod, board, dirty.current.get(id) ?? board, undefined);
      // The tab that asked for it has undone it, or has deleted the board itself.
      pod.read(id).then(
        (found) => {
          deleting.current.delete(id);
          const back = dirty.current.get(id) ?? found;
          if (live.current) setBoards((now) => [...now.filter((b) => b.id !== id), back]);
        },
        () => {},
      );
    };
    // A millisecond over, because a timer may fire just short of its time.
    const timer = setTimeout(go, Math.max(0, until - Date.now()) + 1);
    removals.current.set(id, go);
  };
  const rename = (board: Board, title: string) => {
    if (!repository) return;
    const optimistic = { ...board, title };
    updateMetadata(optimistic);
    retain(optimistic, true, "title");
    const asked = { ...renames.current.get(board.id), title };
    renames.current.set(board.id, asked);
    void task(async () => {
      // A second rename follows on from the first, whatever was on screen when it was typed.
      const before = renames.current.get(board.id)?.saved;
      const saved = await repository.rename(
        before ? mergeBoardFields(board, before, "metadata") : board,
        title,
      );
      const newest = renames.current.get(board.id);
      if (newest) newest.saved = saved;
      if (newest !== asked) return;
      retain(saved, false, "title");
      if (live.current) updateMetadata(saved);
    }).catch((error) => {
      if (isConflict(error) || isMissing(error)) void showConflict(optimistic);
    });
  };
  const board = boards.find((b) => b.id === selected);
  const open = board !== undefined;
  const latestBoard = useRef(board);
  latestBoard.current = board;
  const keepsVersions = !!board?.descriptor && !!repository?.versions.folderOf(board);
  const versions = useMemo((): BoardHistory | undefined => {
    if (!repository || !keepsVersions) return undefined;
    const now = () => latestBoard.current as Board;
    return {
      list: () => repository.versions.list(now()),
      load: (version) => repository.versions.load(version),
      keep: (scene, name) =>
        repository.versions.keep(now(), scene, {
          creator: session.webId,
          ...(name ? { name } : {}),
        }),
    };
  }, [repository, keepsVersions, session.webId]);
  /** The board's address, when people it is shared with can leave comments beside it. */
  const talkedAbout = repository && board && canShare(board) ? board.descriptor : null;
  const remarks = useMemo(
    () => (talkedAbout ? new BoardRemarks(remarksOf(talkedAbout), session.fetch) : undefined),
    [talkedAbout, session.fetch],
  );
  /** A link to a board in someone else's pod. */
  const shared = useMemo(
    () => (selected ? sharedBoardFiles(selected, session.storageUrl) : null),
    [selected, session.storageUrl],
  );
  /** A board that was looked for and isn't in the pod. Its page stays, with the way back to the rest. */
  const [absent, setAbsent] = useState<string | null>(null);
  const missing = selected !== null && !open && !shared && boot === "ready";
  useEffect(() => {
    if (!missing || !repository) return;
    let active = true;
    const leave = (message: string) => {
      if (!active) return;
      toast.error(message);
      show(null, "replace");
    };
    const gone = () => {
      if (active) setAbsent(selected);
    };
    // Back to the address a board had before the pod gave it one.
    const address = addresses.current.get(selected) ?? boardUrlIn(repository.container, selected);
    if (!address) return gone();
    if (address !== selected) return show(address, "replace");
    // Back to a board that was just deleted. Undo is how to have it again.
    if (deleting.current.has(address)) return leave("You deleted that board.");
    // The list stops at 100 boards and leaves out any it could not read.
    access.read(address).then(
      (found) => {
        if (active) setBoards((current) => [...current.filter((b) => b.id !== found.id), found]);
      },
      (error) => (isMissing(error) ? gone() : leave("This board couldn't be opened. Try again.")),
    );
    return () => {
      active = false;
    };
  }, [missing, selected, show, repository, access]);
  const picturesLost =
    conflicted !== null &&
    missingPictures((dirty.current.get(conflicted.id) ?? conflicted).scene).length > 0;
  const toShare = sharing === null ? undefined : boards.find((b) => b.id === sharing);
  const recent = recentBoards(boards);
  /** Someone else's board may hold a comment that its owner's pod has not taken. */
  const leaveTo = (go: () => void) => {
    if (shared && !open) leaveBy(go, () => mayLeave() && go());
    else go();
  };
  const leave = (id: string | null) => leaveTo(() => show(id));
  const sidebar = (
    <div className="wb-sidebar">
      <Button onClick={() => leaveTo(() => setNaming(true))}>
        <Plus size={18} aria-hidden="true" />
        New board
      </Button>
      <nav aria-label="Boards">
        <BoardLink id={null} current={selected === null && !query} onOpen={leave}>
          <LayoutGrid size={16} aria-hidden="true" />
          <span>All boards</span>
        </BoardLink>
        {recent.length > 0 && <h2>Recent</h2>}
        {recent.slice(0, 30).map((item) => (
          <BoardLink key={item.id} id={item.id} current={item.id === selected} onOpen={leave}>
            <Presentation size={16} aria-hidden="true" />
            <span>{item.title}</span>
          </BoardLink>
        ))}
      </nav>
    </div>
  );
  const search = (words: string) => {
    searchBoardsInAddress(words);
    setQuery(words);
  };
  const watch = useCallback(
    (check: () => unknown) => {
      const stop = reloadOnChange(
        session,
        async () => check(),
        (url) => {
          const blob = latest.current.find((b) => b.id === openId.current)?.blob;
          return !!blob && changeTouches(url, [blob]);
        },
      );
      // The demo says when it changes. A real pod is asked, or people drawing here would not show.
      const stopLooking = session.mode === "demo" ? () => {} : lookOften(check);
      return () => {
        stop();
        stopLooking();
      };
    },
    [session],
  );
  const [opened] = useState(() => new OpenedBoards(session.webId, session.storageUrl));
  const [others, setOthers] = useState(() => opened.list());
  const rememberShared = useCallback(
    (url: string, title: string) => setOthers(opened.remember(url, title)),
    [opened],
  );
  const words = query.trim().toLowerCase();
  const othersShown = others.filter(({ title }) => title.toLowerCase().includes(words));
  let content: ReactNode;
  if (shared && !open)
    content = (
      <Suspense fallback={<LoadingSkeleton preset="grid" label="Opening board" />}>
        <SharedBoardView
          key={selected}
          files={shared}
          session={session}
          headerSlot={headerSlot}
          onBack={() => leave(null)}
          onOpened={rememberShared}
          onCopy={(title, scene) => create(title, scene)}
        />
      </Suspense>
    );
  else if (board)
    content = (
      <BoardEditor
        key={firstIds.current.get(board.id) ?? board.id}
        board={board}
        pictures={recovered.current.get(board.id)}
        onWriter={registerWriter}
        repository={access}
        headerSlot={headerSlot}
        me={session.webId}
        watch={watch}
        made={made.current.get(board.id)}
        joined={joined.current.get(firstIds.current.get(board.id) ?? "")}
        onShare={
          repository && canShare(board) && session.mode !== "extension"
            ? () => setSharing(board.id)
            : undefined
        }
        onRename={
          repository && board.descriptor ? (title: string) => rename(board, title) : undefined
        }
        onBack={() => show(null)}
        onChange={update}
        retain={retain}
        onCopy={(scene) => copy(board, `${board.title} — recovered copy`, scene)}
        onDeleted={() => void showConflict(board, "deleted")}
        hasDraft={dirty.current.has(board.id)}
        versions={versions}
        remarks={remarks}
      />
    );
  else if (missing && absent === selected)
    content = (
      <div className="wb-page">
        <AppHeading>Board not found</AppHeading>
        <EmptyState
          headingLevel={2}
          title="This board isn't here"
          body="It may have been deleted, or it belongs to another account."
          primaryAction={
            <Button asChild>
              <BoardLink id={null} onOpen={leave}>
                See all boards
              </BoardLink>
            </Button>
          }
        />
      </div>
    );
  else if (missing || (selected !== null && boot === "loading"))
    content = (
      <div className="wb-page">
        <LoadingSkeleton preset="grid" label="Opening board" />
      </div>
    );
  else
    content = (
      <div className="wb-page">
        <AppHeading>Whiteboards</AppHeading>
        {boot === "loading" && !boards.length ? (
          <LoadingSkeleton preset="grid" label="Loading whiteboards" />
        ) : boot === "error" && !boards.length ? (
          <ErrorState error="unreachable" actions={{ retry: () => setAttempt((a) => a + 1) }}>
            <p>Couldn't open your boards. Check your connection and try again.</p>
          </ErrorState>
        ) : (
          <>
            <BoardList
              boards={boards}
              ready={!!repository}
              keyOf={({ id }) => firstIds.current.get(id) ?? id}
              query={query}
              onSearch={search}
              onOpen={(b) => show(b.id)}
              onNew={() => setNaming(true)}
              onCreate={create}
              onRename={rename}
              onShare={session.mode === "extension" ? undefined : (b) => setSharing(b.id)}
              onDelete={remove}
            />
            {boot === "error" && (
              <p role="status">
                Showing unsaved local copies.{" "}
                <Button variant="link" onClick={() => setAttempt((a) => a + 1)}>
                  Reconnect
                </Button>
              </p>
            )}
          </>
        )}
        {othersShown.length > 0 && (
          <OpenedBoardList
            boards={othersShown}
            store={opened}
            onOpen={show}
            onForget={(url) => setOthers(opened.forget(url))}
          />
        )}
      </div>
    );
  return (
    <AppFrame
      app="whiteboard"
      sidebar={sidebar}
      {...(board || shared
        ? {
            editor: true,
            pageTitle: board?.title ?? "Shared board",
            context: <div className="wb-head-slot" ref={setHeaderSlot} />,
          }
        : {
            flush: true,
            search: {
              placeholder: "Search boards",
              action: "/whiteboard",
              scopeLabel: "in Whiteboard",
              query,
              onSubmit: search,
            },
          })}
    >
      <div className={board || shared ? "wb-root wb-root-editor" : "wb-root"}>
        {connection !== "online" && (
          <p className="wb-offline" role="status">
            You're offline. Changes stay in this browser until you reconnect.
          </p>
        )}
        {content}
        {toShare && (
          <Suspense>
            <ShareBoard board={toShare} session={session} onClose={() => setSharing(null)} />
          </Suspense>
        )}
        {naming && (
          <NewBoardDialog
            onCreate={(title, scene) => create(title, scene, true)}
            onClose={() => setNaming(false)}
          />
        )}
        <Dialog
          open={conflicted !== null}
          onOpenChange={(open) => {
            if (!open) closeConflict();
          }}
        >
          <DialogContent>
            <DialogTitle>
              {remoteDeleted ? "This board was deleted elsewhere" : "This board changed elsewhere"}
            </DialogTitle>
            <DialogDescription>
              {remoteDeleted
                ? "Keep your local drawing as a new board, or dismiss this message."
                : "Keep your drawing as a separate board, or reload the version from your pod."}
              {picturesLost && " Some of its pictures were only in your pod and can't be copied."}
            </DialogDescription>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={!remoteDeleted && !otherVersion}
                onClick={dismissConflict}
              >
                Dismiss
              </Button>
              <Button
                variant="outline"
                disabled={!otherVersion}
                onClick={() => {
                  if (otherVersion) update(otherVersion, true);
                  closeConflict();
                }}
              >
                Reload board
              </Button>
              <Button onClick={keepConflictCopy}>Keep a copy</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AppFrame>
  );
}
export function WhiteboardApp() {
  const accounts = useOptionalAccounts();
  // This observer sits outside AppSessionGuard, which hides its children on sign-out.
  useLayoutEffect(() => {
    try {
      if (!accounts || accounts.status === "loading") return;
      if (accounts.status === "signed-out") activateDraftOwner(localStorage, null);
      else if (accounts.active) activateDraftOwner(localStorage, accounts.active.webId);
    } catch {}
  }, [accounts]);
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionGate />
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
