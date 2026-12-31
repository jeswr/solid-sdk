// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Scene, serializeScene } from "@jeswr/excalidraw-scene";
import { StorageError } from "@jeswr/storage-client";
import { Button, ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { ArrowLeft, LockKeyhole } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { OpenWithAccount } from "@/components/open-with-account";
import { registerOpenCopy } from "@/lib/session/open-copies";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import type { SessionResourceGrant } from "@/shell/session/types";
import { BoardDrafts, type KeepReply, type ResumeReplies } from "../lib/drafts";
import { downloadBoard } from "../lib/export";
import { lookOften } from "../lib/look";
import { remarksOf } from "../lib/remarks";
import type { Board } from "../lib/repository";
import {
  isTakenAway,
  openSharedBoard,
  PrivateBoardError,
  type SharedBoard,
} from "../lib/shared-board";
import { SharedDraft } from "../lib/shared-draft";
import { versionsOf } from "../lib/versions";
import type { BoardAutosave } from "../state/autosave";
import { BoardEditor } from "./editor";

type Opened =
  | { board: Board; access: SharedBoard; waiting: boolean }
  | { error: Error; seen: boolean };
/** What was drawn stays with the person when the board is left before the pod has taken it. */
function tellUnsent(draft: SharedDraft, ended: boolean) {
  const board = draft.unsent;
  if (!board) return;
  const { title, scene } = board;
  const id = `whiteboard-unsent ${board.id}`;
  if (!draft.atRisk)
    toast.warning(
      `Your last changes to “${title}” aren't saved yet. They are kept in this browser: open the board again to ${ended ? "keep them as your own board" : "send them"}.`,
      { id, duration: 15_000 },
    );
  else
    toast.error(`Your last changes to “${title}” couldn't be saved.`, {
      id,
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: "Download the board",
        onClick: () =>
          void downloadBoard(
            new Blob([serializeScene(scene)], { type: "application/json" }),
            title,
            "excalidraw",
          ),
      },
    });
}
/** A board in someone else's pod, opened from its link: to look at, or to draw on together. */
export function SharedBoardView({
  files,
  keepReply,
  resumeReplies,
  session,
  headerSlot,
  onBack,
  onOpened,
  onSettled,
  onCopy,
}: {
  files: readonly [string, string];
  keepReply?: KeepReply;
  resumeReplies?: ResumeReplies;
  session: PodSession;
  headerSlot: HTMLElement | null;
  onBack: () => void;
  /** Told the board's address and name once it has been read. */
  onOpened: (url: string, title: string) => void;
  /** Refresh the list's unsaved indicator after the last save settles. */
  onSettled?: () => void;
  /** Keeps a drawing as a board of the reader's own. */
  onCopy: (title: string, scene: Scene) => void;
}) {
  const [account, setAccount] = useState<typeof fetch>();
  const [opened, setOpened] = useState<Opened | null>(null);
  const grants = useRef<SessionResourceGrant[]>([]);
  const [descriptor, canvas] = files;
  const [draft] = useState(() => {
    try {
      // Under the board's own address, so it is never taken for one of the reader's boards.
      const drafts = new BoardDrafts(localStorage, session.webId, descriptor);
      return new SharedDraft(drafts, descriptor);
    } catch {
      return new SharedDraft(null, descriptor);
    }
  });
  useEffect(() => warnBeforeLeaving(() => draft.atRisk), [draft]);
  useEffect(() => {
    const write = () => draft.write();
    addEventListener("pagehide", write);
    return () => removeEventListener("pagehide", write);
  }, [draft]);
  /** What is on screen, and how often it has been opened anew because the pod refused something. */
  const showing = useRef<Opened | null>(null);
  showing.current = opened;
  const [again, setAgain] = useState(0);
  const [, setRescued] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` asks once more.
  useEffect(() => {
    let active = true;
    const access = openSharedBoard([descriptor, canvas], account, () =>
      toast.warning("Drawing saved. The pod couldn’t confirm the earlier version.", {
        id: "whiteboard-version-missed",
      }),
    );
    access.read(descriptor).then(
      async (board) => {
        if (active && !access.canEdit) await access.remarks?.prepareAuthor(session.webId);
        if (!active) return;
        onOpened(descriptor, board.title);
        const shown = showing.current;
        // Refused once, but nothing about this reader's access has changed.
        if (shown && "board" in shown && shown.access.canEdit === access.canEdit) return;
        const kept = access.canEdit ? draft.resume() : undefined;
        // With the version it was drawn on, so that saving notices anything newer.
        setOpened({
          board: kept ? { ...board, scene: kept.scene, etag: kept.etag } : board,
          access,
          waiting: !!kept,
        });
      },
      (error: Error) => {
        if (!active) return;
        const shown = showing.current;
        if (!shown || !("board" in shown)) setOpened({ error, seen: false });
        else if (isTakenAway(error)) setOpened({ error, seen: true });
      },
    );
    return () => {
      active = false;
    };
  }, [descriptor, canvas, account, draft, onOpened, again, session.webId]);
  // Leaving the board ends the use of the account on the other pod, once the last edit is sent.
  const writers = useRef(new Set<BoardAutosave>());
  const left = useRef(false);
  const release = useCallback(() => {
    if (!left.current || writers.current.size) return;
    draft.write();
    const shown = showing.current;
    tellUnsent(draft, !!shown && !("board" in shown && shown.access.canEdit));
    for (const grant of grants.current.splice(0)) grant.revoke();
    onSettled?.();
  }, [draft, onSettled]);
  // Signing out waits for the last edit.
  useEffect(
    () =>
      registerOpenCopy(session.webId, () =>
        Promise.all([...writers.current].map((writer) => writer.flush())),
      ),
    [session.webId],
  );
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      release();
    };
  }, [release]);
  const onWriter = useCallback(
    (_id: string, writer: BoardAutosave) => {
      writers.current.add(writer);
      return () => {
        writers.current.delete(writer);
        release();
      };
    },
    [release],
  );
  if (!opened)
    return (
      <div className="wb-page">
        <LoadingSkeleton preset="grid" label="Opening board" />
      </div>
    );
  const grant = session.mode === "solid" ? session.grantResource : undefined;
  const addresses = [...files, remarksOf(descriptor), versionsOf(descriptor)];
  const withAccount = grant && !account && (
    <OpenWithAccount
      url={addresses}
      kind="board"
      lasts="page"
      open={async () => {
        const opened: SessionResourceGrant[] = [];
        try {
          for (const url of addresses) opened.push(await grant(url));
          if (left.current) return;
          grants.current.push(...opened.splice(0));
        } finally {
          for (const part of opened) part.revoke();
        }
        setOpened(null);
        // A function in state would be called, so it goes in one.
        setAccount(() => session.fetch);
      }}
    />
  );
  // Changes from before the reader lost the right to make them.
  const failure = "error" in opened ? opened.error : undefined;
  const gone = failure instanceof StorageError && failure.code === "not-found";
  const refused =
    !withAccount &&
    ("error" in opened ? failure instanceof PrivateBoardError : !opened.access.canEdit);
  const stranded = gone || refused ? draft.read() : undefined;
  const rescue = stranded && (
    <p className="wb-shared-note" role="status">
      You can no longer change this board, and your last changes to it were not saved.{" "}
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          draft.write();
          const { title, scene } = draft.read() ?? stranded;
          onCopy(`Copy of ${title}`, scene);
          draft.drop();
        }}
      >
        Keep them as my own board
      </Button>
    </p>
  );
  if ("error" in opened) {
    const { error, seen } = opened;
    const invited = error instanceof PrivateBoardError && error.reason === "private" && withAccount;
    return (
      <div className="wb-page wb-access">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft size={18} aria-hidden="true" />
          All boards
        </Button>
        <div className="wb-access-panel">
          <h1>
            {invited && <LockKeyhole size={22} aria-hidden="true" />}
            {invited ? "Open a shared board" : "Board unavailable"}
          </h1>
          {rescue}
          {error instanceof PrivateBoardError ? (
            <>
              <p role="alert">
                {seen
                  ? "This board isn’t shared with you any more. Ask its owner if you still need it."
                  : error.message}
              </p>
              {invited}
            </>
          ) : gone ? (
            <p role="alert">This board isn’t there any more. Its owner may have deleted it.</p>
          ) : (
            <ErrorState error="unreachable" actions={{ retry: () => location.reload() }}>
              <p>This board couldn’t be opened. Check the link, or ask who sent it.</p>
            </ErrorState>
          )}
        </div>
      </div>
    );
  }
  const { board, access, waiting } = opened;
  const kept = !access.canEdit && !!withAccount && !!draft.read();
  return (
    <>
      {rescue}
      {!access.canEdit && withAccount && (
        <details className="wb-shared-note">
          <summary>
            {kept
              ? "Your last changes to this board aren’t saved yet. Open it with your account to send them."
              : "You are looking at someone else’s board. Were you invited to draw or comment on it?"}
          </summary>
          {withAccount}
        </details>
      )}
      <BoardEditor
        key={`${board.id} ${account ? "account" : "anyone"} ${access.canEdit}`}
        board={board}
        repository={access}
        readOnly={!access.canEdit}
        headerSlot={headerSlot}
        watch={lookOften}
        liveSession={account ? session : undefined}
        me={access.canEdit || access.remarks ? session.webId : undefined}
        remarks={access.remarks}
        keepReply={keepReply}
        resumeReplies={resumeReplies}
        owner={false}
        onBack={onBack}
        onWriter={onWriter}
        onChange={(next) =>
          // An editor that is closing still reports its last edit, and must not come back for it.
          setOpened((now) =>
            now && "board" in now && now.access === access ? { board: next, access, waiting } : now,
          )
        }
        retain={(next, pending) => draft.keep(next, pending)}
        onCopy={(scene) => onCopy(`Copy of ${board.title}`, scene)}
        onFailed={(error) => {
          // The last edit is still tried once the board has gone from the screen, or can't be changed.
          if (!isTakenAway(error)) return;
          draft.write();
          const shown = showing.current;
          if (shown && !("board" in shown && shown.access.canEdit)) {
            // The note that offers it reads it again: it was the last of what was drawn.
            setRescued((count) => count + 1);
            return;
          }
          setAgain((count) => count + 1);
        }}
        hasDraft={waiting}
      />
    </>
  );
}
