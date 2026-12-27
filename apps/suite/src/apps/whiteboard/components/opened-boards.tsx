// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Presentation } from "lucide-react";
import { useId, useMemo } from "react";
import { updatedLabel } from "../lib/boards";
import type { OpenedBoard, OpenedBoards } from "../lib/opened-boards";
import { BoardLink } from "./board-link";

/** Boards in other people's pods, listed under one's own. */
export function OpenedBoardList({
  boards,
  store,
  onOpen,
  onForget,
}: {
  boards: readonly OpenedBoard[];
  store: OpenedBoards;
  onOpen: (url: string | null) => void;
  onForget: (url: string) => void;
}) {
  const id = useId();
  const unsent = useMemo(
    () => new Set(boards.filter(({ url }) => store.unsent(url)).map(({ url }) => url)),
    [boards, store],
  );
  return (
    <section className="wb-opened" aria-labelledby={id}>
      <h2 id={id}>Shared with you</h2>
      <p className="wb-muted">Other people’s boards that you have opened on this device.</p>
      <ul>
        {boards.map(({ url, title, opened }) => (
          <li key={url}>
            <Presentation size={20} aria-hidden="true" />
            <div>
              <BoardLink id={url} onOpen={onOpen}>
                {title}
              </BoardLink>
              <span className="wb-muted">
                {unsent.has(url) ? "Unsaved changes · " : ""}
                {new URL(url).host}
                {opened !== null && ` · Opened ${updatedLabel(opened)}`}
              </span>
            </div>
            {/* The changes are only in this browser, and the list is how they are found again. */}
            {!unsent.has(url) && (
              <Button
                aria-label={`Remove ${title} from this list`}
                variant="ghost"
                size="sm"
                onClick={() => onForget(url)}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
