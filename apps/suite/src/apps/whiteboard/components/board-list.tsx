// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { emptyScene, LIMITS, parseScene, type Scene, sceneToSvg } from "@jeswr/excalidraw-scene";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  EmptyState,
  IconButton,
  Input,
  toast,
} from "@jeswr/suite-ui";
import { Copy, Pencil, Plus, Search, Trash2, Upload } from "lucide-react";
import { memo, useMemo, useRef, useState } from "react";
import { boardUpdated, recentBoards, searchBoards, shapeCount, updatedLabel } from "../lib/boards";
import type { Board } from "../lib/repository";

const BoardThumbnail = memo(function BoardThumbnail({ scene }: { scene: Scene }) {
  const src = useMemo(
    () =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sceneToSvg(scene, { background: true }))}`,
    [scene],
  );
  // biome-ignore lint/performance/noImgElement: a local generated SVG thumbnail needs no image optimiser or network request.
  return <img alt="" src={src} draggable={false} />;
});
function summary(board: Board): string {
  const count = shapeCount(board.scene);
  const updated = boardUpdated(board);
  return [
    ...(updated === null
      ? []
      : [`Changed ${updatedLabel(updated).replace(/^[TY]/, (c) => c.toLowerCase())}`]),
    count ? `${count} ${count === 1 ? "shape" : "shapes"}` : "Empty",
  ].join(" · ");
}
export function BoardList({
  boards,
  ready,
  onOpen,
  onCreate,
  onRename,
  onDelete,
}: {
  boards: Board[];
  ready: boolean;
  onOpen: (board: Board) => void;
  onCreate: (title: string, scene: Scene, open?: boolean) => void;
  onRename: (board: Board, title: string) => void;
  onDelete: (board: Board) => void;
}) {
  const [naming, setNaming] = useState<Board | "new" | null>(null),
    [name, setName] = useState(""),
    [query, setQuery] = useState("");
  const shown = searchBoards(recentBoards(boards), query);
  const upload = useRef<HTMLInputElement>(null);
  const start = () => {
    setName("");
    setNaming("new");
  };
  return (
    <>
      <div className="wb-list-actions">
        <Button onClick={start}>
          <Plus size={18} aria-hidden="true" />
          New board
        </Button>
        <Button variant="outline" onClick={() => upload.current?.click()} disabled={!ready}>
          <Upload size={18} aria-hidden="true" />
          Import .excalidraw
        </Button>
        {boards.length > 1 && (
          <div className="wb-search">
            <Search size={17} aria-hidden="true" />
            <Input
              type="search"
              aria-label="Search boards"
              placeholder="Search names and text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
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
                    parseScene(json),
                  );
                },
                () => toast.error("Couldn't read this file."),
              )
              .catch(() => toast.error("This isn't a supported Excalidraw scene."));
          }}
        />
      </div>
      {!boards.length ? (
        <EmptyState
          title="No boards yet"
          body="Draw diagrams, sketch plans and add sticky notes. Boards are saved in your pod."
          primaryAction={<Button onClick={start}>Create a board</Button>}
        />
      ) : !shown.length ? (
        <EmptyState
          title="No boards match"
          body={`Nothing here is called, or says, “${query.trim()}”.`}
          primaryAction={
            <Button variant="outline" onClick={() => setQuery("")}>
              Clear search
            </Button>
          }
        />
      ) : (
        <div className="wb-grid">
          {shown.map((board) => (
            <article className="wb-card" aria-label={board.title} key={board.id}>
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
                <div className="wb-card-actions">
                  <IconButton
                    label={`Rename ${board.title}`}
                    variant="ghost"
                    disabled={!ready || !board.descriptor}
                    onClick={() => {
                      setNaming(board);
                      setName(board.title);
                    }}
                  >
                    <Pencil size={16} />
                  </IconButton>
                  <IconButton
                    label={`Duplicate ${board.title}`}
                    variant="ghost"
                    onClick={() => onCreate(`${board.title} — copy`, board.scene)}
                  >
                    <Copy size={16} />
                  </IconButton>
                  <IconButton
                    label={`Delete ${board.title}`}
                    variant="ghost"
                    disabled={!ready || !board.descriptor}
                    onClick={() => onDelete(board)}
                  >
                    <Trash2 size={16} />
                  </IconButton>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      <Dialog open={naming !== null} onOpenChange={(open) => !open && setNaming(null)}>
        <DialogContent>
          <DialogTitle>{naming === "new" ? "New whiteboard" : "Rename whiteboard"}</DialogTitle>
          <DialogDescription>You can change it later.</DialogDescription>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim() || !naming) return;
              if (naming === "new") {
                // Light in either theme, so every line colour can be seen and copies look the same.
                const scene = emptyScene();
                scene.appState.viewBackgroundColor = "#ffffff";
                onCreate(name.trim(), scene, true);
              } else onRename(naming, name.trim());
              setNaming(null);
            }}
          >
            <label htmlFor="wb-name">Board name</label>
            <Input
              id="wb-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
              placeholder="Team plan"
              autoFocus
              required
            />
            <DialogFooter>
              <Button type="submit">{naming === "new" ? "Create board" : "Save name"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
