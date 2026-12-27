// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { LIMITS, parseScene, type Scene, sceneToSvg } from "@jeswr/excalidraw-scene";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import {
  Copy,
  Download,
  Ellipsis,
  Link2,
  Pencil,
  Plus,
  Presentation,
  Share2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { useShortcut } from "@/shell/shortcuts/provider";
import { boardLink } from "../lib/address";
import { boardUpdated, recentBoards, searchBoards, shapeCount, updatedLabel } from "../lib/boards";
import { withoutComments } from "../lib/comments";
import type { Board } from "../lib/repository";
import { canShare } from "../lib/sharing";
import { BOARD_FILES } from "./board-file";
import { NameDialog } from "./name-dialog";

const BoardThumbnail = memo(function BoardThumbnail({ scene }: { scene: Scene }) {
  const src = useMemo(
    () =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sceneToSvg(scene, { background: true }))}`,
    [scene],
  );
  // biome-ignore lint/performance/noImgElement: a local generated SVG thumbnail needs no image optimiser or network request.
  return <img alt="" src={src} draggable={false} />;
});
/** Inside the frame, where the suite's shortcuts are. An open board has none of this: C comments. */
function NewBoardKey({ onNew }: { onNew: () => void }) {
  useShortcut({
    id: "whiteboard.new",
    keys: "c",
    label: "New board",
    group: "Whiteboard",
    run: onNew,
    when: () => !isShortcutLayerTarget(document.activeElement),
  });
  return null;
}
function copyLink(board: Board) {
  void Promise.resolve()
    .then(() => navigator.clipboard.writeText(boardLink(board.descriptor)))
    .then(
      () => toast.success("Link copied"),
      () => toast.error("Couldn't copy the link."),
    );
}
function summary(board: Board): string {
  const count = shapeCount(board.scene);
  const updated = boardUpdated(board);
  return [
    ...(updated === null ? [] : [`Changed ${updatedLabel(updated)}`]),
    count ? `${count} ${count === 1 ? "shape" : "shapes"}` : "Empty",
  ].join(" · ");
}
export type BoardExport = "copy" | (typeof BOARD_FILES)[number];
export function BoardList({
  boards,
  hasShared,
  ready,
  keyOf,
  query,
  onSearch,
  onMore,
  onOpen,
  onNew,
  onCreate,
  onExport,
  onRename,
  onShare,
  onDelete,
}: {
  boards: Board[];
  /** The next section already has a result for this search. */
  hasShared?: boolean;
  ready: boolean;
  /** What a board was called before it had an address, so its open menu stays when it gets one. */
  keyOf: (board: Board) => string;
  /** What the header's search box asked for. */
  query: string;
  onSearch: (query: string) => void;
  onMore?: (() => Promise<void>) | undefined;
  onOpen: (board: Board) => void;
  onNew: () => void;
  onCreate: (title: string, scene: Scene, open?: boolean) => void;
  onExport: (board: Board, destination: BoardExport) => void;
  onRename: (board: Board, title: string) => void;
  /** Absent where nothing can be shared from here. */
  onShare?: ((board: Board) => void) | undefined;
  onDelete: (board: Board, onUndo?: () => void) => void;
}) {
  const [naming, setNaming] = useState<Board | null>(null);
  const shown = searchBoards(recentBoards(boards), query);
  const upload = useRef<HTMLInputElement>(null);
  const importAction = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const clear = useRef<HTMLButtonElement>(null);
  const emptyAction = useRef<HTMLButtonElement>(null);
  const afterDelete = useRef<number | string | undefined>(undefined);
  // The menu trigger disappears along with its card. Wait for the menu's effect
  // cleanup to lift inert before moving focus to the card that took its place.
  // Undo follows the restored board by id even if recent boards have changed order.
  useEffect(() => {
    const next = afterDelete.current;
    if (next === undefined) return;
    afterDelete.current = undefined;
    const index =
      typeof next === "string"
        ? shown.findIndex((board) => board.id === next)
        : Math.min(next, shown.length - 1);
    const card = grid.current?.querySelectorAll<HTMLButtonElement>(".wb-preview")[index];
    // Leaving Undo returns focus to the previous control synchronously. Let that
    // finish before asking the browser to focus the restored card.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("[data-sonner-toast]")) active.blur();
    (card ?? clear.current ?? emptyAction.current ?? importAction.current)?.focus();
  }, [shown]);
  const [page, setPage] = useState<"ready" | "loading" | "error">("ready");
  const from = useRef<{ button: HTMLButtonElement; ids: Set<string> } | null>(null);
  const more = async (button: HTMLButtonElement) => {
    if (!onMore || from.current) return;
    from.current = { button, ids: new Set(boards.map(({ id }) => id)) };
    setPage("loading");
    try {
      await onMore();
      setPage("ready");
    } catch {
      from.current = null;
      setPage("error");
    }
  };
  // Recent boards can arrive anywhere in the grid. Keep keyboard users with the first
  // new match, unless they went somewhere else while the request was in flight.
  useLayoutEffect(() => {
    const start = from.current;
    if (!start || page !== "ready") return;
    from.current = null;
    if (document.activeElement !== start.button && document.activeElement !== document.body) return;
    const index = shown.findIndex(({ id }) => !start.ids.has(id));
    const first = grid.current?.querySelectorAll<HTMLButtonElement>(".wb-preview")[index];
    (first ?? (onMore ? start.button : clear.current))?.focus();
  }, [page, shown, onMore]);
  return (
    <>
      <NewBoardKey onNew={onNew} />
      <div className="wb-list-actions">
        <Button className="wb-desktop-new suite-in-sidebar" onClick={onNew}>
          <Plus size={18} aria-hidden="true" />
          New board
        </Button>
        <Button
          ref={importAction}
          variant="outline"
          onClick={() => upload.current?.click()}
          disabled={!ready}
        >
          <Upload size={18} aria-hidden="true" />
          Import .excalidraw
        </Button>
        {query.trim() && (
          <Button
            ref={clear}
            variant="secondary"
            className="wb-chip"
            aria-label={`Clear search: ${query}`}
            onClick={() => onSearch("")}
          >
            <span>Search: {query}</span>
            <X size={16} aria-hidden="true" />
          </Button>
        )}
        <input
          ref={upload}
          hidden
          type="file"
          accept=".excalidraw,application/json"
          aria-label="Import Excalidraw file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (file.size > LIMITS.bytes) {
              toast.error("This file is too large. Choose a file under 8 MB.");
              return;
            }
            void file
              .text()
              .then(
                (json) => {
                  onCreate(
                    file.name.replace(/\.excalidraw$/i, "") || "Imported board",
                    withoutComments(parseScene(json)),
                  );
                },
                () => toast.error("Couldn't read this file."),
              )
              .catch(() => toast.error("This isn't a supported Excalidraw scene."));
          }}
        />
      </div>
      {!shown.length && hasShared ? null : !shown.length && onMore ? (
        <p className="wb-muted">
          {query.trim() ? "No matches in the boards loaded so far." : "More boards are available."}
        </p>
      ) : !boards.length ? (
        <EmptyState
          title="No boards yet"
          body="Draw diagrams, sketch plans and add sticky notes. Boards are saved in your pod."
          primaryAction={
            <Button ref={emptyAction} onClick={onNew}>
              New board
            </Button>
          }
        />
      ) : !shown.length ? (
        <EmptyState
          title="No boards match"
          body={`Nothing here is called, or says, “${query.trim()}”.`}
          primaryAction={
            <Button variant="outline" onClick={() => onSearch("")}>
              Clear search
            </Button>
          }
        />
      ) : (
        <div className="wb-grid" ref={grid}>
          {shown.map((board, index) => (
            <article className="wb-card" aria-label={board.title} key={keyOf(board)}>
              <button
                type="button"
                className="wb-preview"
                aria-label={`Open ${board.title}`}
                onClick={() => onOpen(board)}
              >
                <BoardThumbnail scene={board.scene} />
              </button>
              <div className="wb-card-foot">
                <div>
                  <h2>{board.title}</h2>
                  <span className="wb-muted">
                    {board.descriptor ? summary(board) : "Saving new board…"}
                  </span>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton label={`Actions for ${board.title}`} variant="ghost">
                      <Ellipsis size={18} aria-hidden="true" />
                    </IconButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => onOpen(board)}>
                      <Presentation size={16} aria-hidden="true" />
                      Open
                    </DropdownMenuItem>
                    {onShare && (
                      <DropdownMenuItem
                        disabled={!ready || !canShare(board)}
                        onSelect={() => onShare(board)}
                      >
                        <Share2 size={16} aria-hidden="true" />
                        Share
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem disabled={!board.descriptor} onSelect={() => copyLink(board)}>
                      <Link2 size={16} aria-hidden="true" />
                      Copy link
                    </DropdownMenuItem>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger disabled={!!board.awaiting?.length}>
                        <Download size={16} aria-hidden="true" />
                        Download
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {BOARD_FILES.map((file) => (
                          <DropdownMenuItem
                            key={file.extension}
                            onSelect={() => onExport(board, file)}
                          >
                            {file.label}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuItem
                      disabled={!ready || !board.descriptor}
                      onSelect={() => setNaming(board)}
                    >
                      <Pencil size={16} aria-hidden="true" />
                      Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      // Its pictures are still in the pod, so a copy made now would lack them.
                      disabled={!!board.awaiting?.length}
                      onSelect={() => onExport(board, "copy")}
                    >
                      <Copy size={16} aria-hidden="true" />
                      Make a copy
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={!ready || !board.descriptor}
                      onSelect={() => {
                        afterDelete.current = index;
                        onDelete(board, () => {
                          afterDelete.current = board.id;
                        });
                      }}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </article>
          ))}
        </div>
      )}
      {onMore && (
        <div className="wb-more">
          <p role="status" className="wb-muted">
            {page === "error"
              ? "Couldn't load more boards. Try again."
              : page === "loading"
                ? "Loading more boards…"
                : `${boards.length} ${boards.length === 1 ? "board" : "boards"} loaded`}
          </p>
          <Button
            ref={emptyAction}
            aria-disabled={page === "loading"}
            variant="outline"
            onClick={(event) => void more(event.currentTarget)}
          >
            {query.trim() ? "Search more boards" : "Show more boards"}
          </Button>
        </div>
      )}
      <button type="button" className="wb-fab" aria-label="New board" onClick={onNew}>
        <Plus size={26} aria-hidden="true" />
      </button>
      {naming && (
        <NameDialog
          heading="Rename board"
          action="Save name"
          initial={naming.title}
          onSave={(name) => onRename(naming, name)}
          onClose={() => setNaming(null)}
        />
      )}
    </>
  );
}
