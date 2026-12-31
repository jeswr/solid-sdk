// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { MoreHorizontal, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

/** Which photos are chosen. A new collection starts afresh, and Escape clears the choice. */
export function useSelection(collection: string) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // biome-ignore lint/correctness/useExhaustiveDependencies: another collection is the event
  useEffect(() => {
    setSelected(new Set());
    setSelecting(false);
  }, [collection]);
  useEffect(() => {
    const clear = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        (event.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="menu"]')
      )
        return;
      setSelected(new Set());
      setSelecting(false);
    };
    window.addEventListener("keydown", clear);
    return () => window.removeEventListener("keydown", clear);
  }, []);
  return {
    selecting: selecting || selected.size > 0,
    selected,
    setSelected,
    start: () => setSelecting(true),
    clear: () => {
      setSelected(new Set());
      setSelecting(false);
    },
  };
}

export interface SelectionAction {
  id: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** Phones have no room for it beside the others: it goes in the menu there. */
  extra?: boolean;
  onSelect: () => void;
}
/** Large labels can put the actions on a second line above the sticky month. */
function measureSelection(bar: HTMLDivElement | null) {
  const page = bar?.closest<HTMLElement>(".pho-page");
  if (!bar || !page || typeof ResizeObserver === "undefined") return;
  const measure = () => page.style.setProperty("--pho-selection-height", `${bar.offsetHeight}px`);
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(bar);
  return () => {
    observer.disconnect();
    page.style.removeProperty("--pho-selection-height");
  };
}

export function SelectionBar({
  count,
  actions,
  onClear,
}: {
  count: number;
  actions: SelectionAction[];
  onClear: () => void;
}) {
  const extra = actions.filter((action) => action.extra);
  return (
    <div
      ref={measureSelection}
      className="pho-selection"
      role="toolbar"
      aria-label="Selected photos"
    >
      <IconButton label="Clear selection" variant="ghost" onClick={onClear}>
        <X size={20} />
      </IconButton>
      <p role="status">{count ? `${count} selected` : "Select photos"}</p>
      <div>
        {actions.map((action) => (
          <Button
            key={action.id}
            variant="ghost"
            className={action.extra ? "pho-selection-extra" : undefined}
            disabled={action.disabled || (!count && action.id !== "all")}
            aria-label={action.label}
            onClick={action.onSelect}
          >
            {action.icon}
            <span>{action.label}</span>
          </Button>
        ))}
        {extra.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                label="More actions for the selection"
                variant="ghost"
                className="pho-selection-more"
              >
                <MoreHorizontal size={20} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {extra.map((action) => (
                <DropdownMenuItem
                  key={action.id}
                  disabled={action.disabled || (!count && action.id !== "all")}
                  onSelect={action.onSelect}
                >
                  {action.icon} {action.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}
