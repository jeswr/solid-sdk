// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { Archive, Inbox, ShieldAlert, Tag, Trash2 } from "lucide-react";
import type { FolderView } from "../lib/client";
import type { Place } from "../lib/model";

const ICONS = { archive: Archive, inbox: Inbox, spam: ShieldAlert, trash: Trash2 };
const LABELS: Record<Place, string> = {
  inbox: "Move to Inbox",
  archive: "Archive",
  spam: "Report spam",
  trash: "Delete",
};
/** The moves offered from a folder; mail in Trash and Spam is deleted for good instead. */
const MOVES: Record<string, Place[]> = {
  trash: ["inbox"],
  spam: ["inbox"],
  archive: ["inbox", "spam", "trash"],
};

/** Archive, spam and delete buttons for the open conversation or the selected ones. */
export function FilingButtons({
  from,
  onMove,
  onDeleteForever,
}: {
  from: string;
  onMove: (place: Place) => void;
  onDeleteForever: () => void;
}) {
  return (
    <>
      {(MOVES[from] ?? (["archive", "spam", "trash"] as const)).map((place) => {
        const Icon = ICONS[place];
        return (
          <IconButton
            key={place}
            label={place === "inbox" && from === "spam" ? "Not spam" : LABELS[place]}
            variant="ghost"
            onClick={() => onMove(place)}
          >
            <Icon size={18} aria-hidden="true" />
          </IconButton>
        );
      })}
      {(from === "trash" || from === "spam") && (
        <IconButton label="Delete for good" variant="ghost" onClick={onDeleteForever}>
          <Trash2 size={18} aria-hidden="true" />
        </IconButton>
      )}
    </>
  );
}

/** Adds one of the account's labels to the selected conversations. */
export function LabelMenu({
  folders,
  onLabel,
}: {
  folders: readonly FolderView[];
  onLabel: (iri: string) => void;
}) {
  const labels = folders.filter((folder) => !folder.system);
  if (!labels.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="Add label" variant="ghost">
          <Tag size={18} aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {labels.map((folder) => (
          <DropdownMenuItem key={folder.iri} onSelect={() => onLabel(folder.iri)}>
            {folder.title}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Asked only for what has no Undo. */
export function ConfirmDelete({
  title,
  body,
  action,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
export function ConfirmDeleteForever({
  count,
  onConfirm,
  onClose,
}: {
  count: number;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ConfirmDelete
      title={
        count === 1
          ? "Delete this conversation for good?"
          : `Delete ${count} conversations for good?`
      }
      body="The messages and their files are removed from your pod. This can't be undone."
      action="Delete for good"
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
