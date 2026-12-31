// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { CheckSquare, Clock, Grid2X2, LayoutTemplate, List, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { TemplatePicker } from "@/components/templates/template-picker";
import { useNotesContext } from "../state/notes-context";
import { SolidOsNotepads } from "./solid-os-notepads";

/** The list's own controls, beside its heading: the layout, and rarer actions in a menu. */
export function NotesListMenu({
  onSelect,
  onNewestFirst,
}: {
  onSelect?: () => void;
  onNewestFirst?: () => void;
}) {
  const { prefs, updatePrefs, session, refresh } = useNotesContext();
  const [choosing, setChoosing] = useState(false);
  const [notepads, setNotepads] = useState(false);
  const grid = prefs.view === "grid";
  return (
    <>
      <IconButton
        label={grid ? "List view" : "Grid view"}
        variant="ghost"
        aria-pressed={!grid}
        onClick={() =>
          updatePrefs((value) => ({ ...value, view: value.view === "grid" ? "list" : "grid" }))
        }
      >
        {grid ? <List size={20} aria-hidden="true" /> : <Grid2X2 size={20} aria-hidden="true" />}
      </IconButton>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton label="More list options" variant="ghost">
            <MoreHorizontal size={20} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setChoosing(true)}>
            <LayoutTemplate aria-hidden="true" />
            New from template…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setNotepads(true)}>SolidOS notepads…</DropdownMenuItem>
          {onSelect && (
            <DropdownMenuItem onSelect={onSelect}>
              <CheckSquare aria-hidden="true" />
              Select notes
            </DropdownMenuItem>
          )}
          {onNewestFirst && (
            <DropdownMenuItem onSelect={onNewestFirst}>
              <Clock aria-hidden="true" />
              Sort newest first
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {notepads && (
        <SolidOsNotepads
          key={`pad:${session.webId}:${session.storageUrl}`}
          session={session}
          close={() => setNotepads(false)}
        />
      )}
      <TemplatePicker
        key={`${session.webId}:${session.storageUrl}`}
        session={session}
        app="notes"
        beforeOpen={refresh}
        open={choosing}
        onOpenChange={setChoosing}
      />
    </>
  );
}
