// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Scene } from "@jeswr/excalidraw-scene";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { OpenWithAccount } from "@/components/open-with-account";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import type { SessionResourceGrant } from "@/shell/session/types";
import type { Board } from "../lib/repository";
import { openSharedBoard, PrivateBoardError, type SharedBoard } from "../lib/shared-board";
import type { BoardAutosave } from "../state/autosave";
import { BoardEditor } from "./editor";

/** How often another person's board is checked for what others have drawn. */
const LOOK_MS = 5000;
type Opened = { board: Board; access: SharedBoard } | { error: Error };
/** A board in someone else's pod, opened from its link: to look at, or to draw on together. */
export function SharedBoardView({
  files,
  session,
  headerSlot,
  onBack,
  onCopy,
}: {
  files: readonly [string, string];
  session: PodSession;
  headerSlot: HTMLElement | null;
  onBack: () => void;
  /** Keeps a drawing as a board of the reader's own. */
  onCopy: (title: string, scene: Scene) => void;
}) {
  const [account, setAccount] = useState<typeof fetch>();
  const [opened, setOpened] = useState<Opened | null>(null);
  const grants = useRef<SessionResourceGrant[]>([]);
  const unsaved = useRef(false);
  const [descriptor, canvas] = files;
  useEffect(() => warnBeforeLeaving(() => unsaved.current), []);
  useEffect(() => {
    let active = true;
    const access = openSharedBoard([descriptor, canvas], account);
    access.read(descriptor).then(
      (board) => active && setOpened({ board, access }),
      (error: Error) => active && setOpened({ error }),
    );
    return () => {
      active = false;
    };
  }, [descriptor, canvas, account]);
  // Leaving the board ends the use of the account on the other pod, once the last edit is sent.
  const writers = useRef(new Set<BoardAutosave>());
  const left = useRef(false);
  const release = useCallback(() => {
    if (!left.current || writers.current.size) return;
    for (const grant of grants.current.splice(0)) grant.revoke();
  }, []);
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
  const watch = useCallback((check: () => void) => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") check();
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, []);
  if (!opened)
    return (
      <div className="wb-page">
        <LoadingSkeleton preset="grid" label="Opening board" />
      </div>
    );
  const grant = session.mode === "solid" ? session.grantResource : undefined;
  const withAccount = grant && !account && (
    <OpenWithAccount
      url={files}
      kind="board"
      open={async () => {
        for (const url of files) grants.current.push(await grant(url));
        setOpened(null);
        // A function in state would be called, so it goes in one.
        setAccount(() => session.fetch);
      }}
    />
  );
  if ("error" in opened) {
    const { error } = opened;
    return (
      <div className="wb-page">
        {error instanceof PrivateBoardError ? (
          <>
            <p role="alert">{error.message}</p>
            {error.reason === "private" && withAccount}
          </>
        ) : (
          <ErrorState error="unreachable" actions={{ retry: () => location.reload() }}>
            <p>This board couldn’t be opened. Check the link, or ask who sent it.</p>
          </ErrorState>
        )}
      </div>
    );
  }
  const { board, access } = opened;
  return (
    <>
      {!access.canEdit && withAccount && (
        <details className="wb-shared-note">
          <summary>
            You are looking at someone else’s board. Were you invited to draw on it?
          </summary>
          {withAccount}
        </details>
      )}
      <BoardEditor
        key={`${board.id} ${account ? "account" : "anyone"}`}
        board={board}
        repository={access}
        readOnly={!access.canEdit}
        headerSlot={headerSlot}
        watch={watch}
        me={access.canEdit ? session.webId : undefined}
        owner={false}
        onBack={onBack}
        onWriter={onWriter}
        onChange={(next) => setOpened({ board: next, access })}
        retain={(_board, pending) => {
          unsaved.current = pending;
        }}
        onCopy={(scene) => onCopy(`${board.title} — copy`, scene)}
        hasDraft={false}
      />
    </>
  );
}
