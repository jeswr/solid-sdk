// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import { X } from "lucide-react";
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
  onSelect: () => void;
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
  return (
    <div className="pho-selection" role="toolbar" aria-label="Selected photos">
      <IconButton label="Clear selection" variant="ghost" onClick={onClear}>
        <X size={20} />
      </IconButton>
      <p role="status">{count ? `${count} selected` : "Select photos"}</p>
      <div>
        {actions.map((action) => (
          <Button
            key={action.id}
            variant="ghost"
            disabled={action.disabled || !count}
            aria-label={action.label}
            onClick={action.onSelect}
          >
            {action.icon}
            <span>{action.label}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
