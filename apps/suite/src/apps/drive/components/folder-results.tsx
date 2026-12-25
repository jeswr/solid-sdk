// AUTHORED-BY Claude Opus 5.6
"use client";
/** The folders found by name in Move, in place of the tree while something is typed. */
import { Folder } from "lucide-react";
import { useEffect, useRef } from "react";
import type { FolderFinder } from "../state/folder-finder";

export const folderOptionId = (listId: string, index: number) => `${listId}-${index}`;

export function FolderResults({
  id,
  query,
  finder: { found, searching, partial },
  target,
  isValid,
  onChoose,
}: {
  id: string;
  query: string;
  finder: FolderFinder;
  target: string | undefined;
  isValid: (url: string) => boolean;
  onChoose: (url: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a newly chosen folder is brought into view
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [target]);
  return (
    <div className="drv-tree drv-found">
      <div ref={list} id={id} role="listbox" aria-label="Folders found">
        {found.map((folder, index) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the search field moves through these with the arrow keys
          <div
            key={folder.url}
            id={folderOptionId(id, index)}
            role="option"
            tabIndex={-1}
            aria-selected={target === folder.url}
            aria-disabled={!isValid(folder.url) || undefined}
            className="drv-tree-item"
            onClick={() => onChoose(folder.url)}
          >
            <span className="drv-tree-row">
              <Folder aria-hidden="true" size={16} />
              <span className="drv-found-name">{folder.name}</span>
              <span className="drv-found-path">{folder.path.join(" / ")}</span>
            </span>
          </div>
        ))}
      </div>
      <p className="drv-found-note" role="status">
        {searching
          ? "Looking through your folders…"
          : found.length === 0
            ? `No folder matches "${query.trim()}"`
            : partial
              ? "Some folders couldn't be searched"
              : null}
      </p>
    </div>
  );
}
