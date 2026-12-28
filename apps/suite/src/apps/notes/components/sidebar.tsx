// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  toast,
} from "@jeswr/suite-ui";
import {
  Archive,
  Bell,
  ChevronDown,
  ImageMinus,
  Import,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  StickyNote,
  Tag,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { CREATE_PARAM } from "@/shell/lib/registry";
import { focusCapture } from "../state/focus-capture";
import { useNotesContext } from "../state/notes-context";
import { ConfirmDialog } from "./controls";
import { ImageCleanup } from "./image-cleanup";
import { KeepImportDialog } from "./keep-import";

/** Labels listed before the rest fold away. */
const LABELS_SHOWN = 6;

function LabelRow({ label }: { label: string }) {
  const { store, refresh, labels, persistLabels } = useNotesContext();
  const [name, setName] = useState(label);
  const [busy, setBusy] = useState(false);
  const [merging, setMerging] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const edit = async (remove: boolean) => {
    setBusy(true);
    try {
      const failed = await (remove
        ? store.deleteLabelEverywhere(label)
        : store.renameLabelEverywhere(label, name.trim()));
      if (failed.length)
        toast.error(`Couldn't update the label on ${failed.length} notes. Try again.`);
      else
        persistLabels(
          remove
            ? labels.filter((item) => item !== label)
            : [...new Set(labels.map((item) => (item === label ? name.trim() : item)))],
        );
      await refresh();
    } catch {
      toast.error("Couldn't update this label. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <form
        className="notes-label-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (labels.includes(name.trim())) setMerging(true);
          else void edit(false);
        }}
      >
        <Tag size={16} aria-hidden="true" />
        <Input
          dir="auto"
          disabled={busy || merging}
          aria-label={`Rename ${label}`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button
          type="submit"
          variant="ghost"
          disabled={busy || !name.trim() || name.trim() === label}
        >
          Rename
        </Button>
        <IconButton
          label={`Delete label ${label}`}
          variant="ghost"
          disabled={busy}
          onClick={() => setDeleting(true)}
        >
          <Trash2 size={16} aria-hidden="true" />
        </IconButton>
      </form>
      {merging && (
        <ConfirmDialog
          title={`Merge “${label}” into “${name.trim()}”?`}
          description="Notes with either label will use the destination label."
          confirm={() => edit(false)}
          close={() => setMerging(false)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete label"
          description={`“${label}” is taken off every note that has it. The notes stay. This can't be undone.`}
          confirm={() => edit(true)}
          close={() => setDeleting(false)}
        />
      )}
    </>
  );
}
export function NotesSidebar() {
  const { labels, persistLabels } = useNotesContext();
  const pathname = useRoutePathname();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [importing, setImporting] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const toMore = (event: Event) => {
    event.preventDefault();
    more.current?.focus();
  };
  const [cleaning, setCleaning] = useState(false);
  const [allLabels, setAllLabels] = useState(false);
  const [name, setName] = useState("");
  const labelHref = (label: string) => `/notes/label/${encodeURIComponent(label)}`;
  // One label over the limit takes the row that "Show all" would, so it is simply listed.
  const folded = !allLabels && labels.length > LABELS_SHOWN + 1;
  const shown = folded
    ? labels.filter((label, index) => index < LABELS_SHOWN || pathname === labelHref(label))
    : labels;
  const place = (href: string, label: string, Icon: typeof Tag) => (
    <Link
      key={href}
      href={href}
      aria-current={
        pathname === href || (href === "/notes" && pathname.startsWith("/notes/n/"))
          ? "page"
          : undefined
      }
    >
      <Icon size={19} aria-hidden="true" />
      <span dir="auto">{label}</span>
    </Link>
  );
  return (
    <div className="notes-sidebar">
      <Button
        className="notes-sidebar-new"
        onClick={() => {
          if (document.querySelector(".notes-capture")) requestAnimationFrame(focusCapture);
          else router.push(`/notes?${CREATE_PARAM}=note`);
        }}
      >
        <Plus size={18} aria-hidden="true" />
        New note
      </Button>
      <nav aria-label="Notes folders">
        {place("/notes", "Notes", StickyNote)}
        {place("/notes/reminders", "Reminders", Bell)}
        {place("/notes/search", "Search", Search)}
        {place("/notes/shared", "Shared with me", Users)}
        <div className="notes-sidebar-heading">
          <h2>Labels</h2>
          <IconButton label="Edit labels" variant="ghost" onClick={() => setEditing(true)}>
            <Pencil size={16} aria-hidden="true" />
          </IconButton>
        </div>
        {shown.map((label) => place(labelHref(label), label, Tag))}
        {folded && (
          <Button variant="ghost" onClick={() => setAllLabels(true)}>
            <ChevronDown size={19} aria-hidden="true" />
            Show all {labels.length} labels
          </Button>
        )}
        <hr />
        {place("/notes/archive", "Archive", Archive)}
        {place("/notes/trash", "Trash", Trash2)}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button ref={more} variant="ghost">
              <MoreHorizontal size={19} aria-hidden="true" />
              More
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => setImporting(true)}>
              <Import aria-hidden="true" />
              Import from Keep
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setCleaning(true)}>
              <ImageMinus aria-hidden="true" />
              Clean up unused images
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>
      {cleaning && <ImageCleanup close={() => setCleaning(false)} onCloseAutoFocus={toMore} />}
      {importing && (
        <KeepImportDialog open close={() => setImporting(false)} onCloseAutoFocus={toMore} />
      )}
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="notes-edit-labels">
          <DialogTitle>Edit labels</DialogTitle>
          <DialogDescription>
            Organise your notes. Deleting a label keeps its notes.
          </DialogDescription>
          <div className="notes-label-editor">
            {labels.map((label) => (
              <LabelRow key={label} label={label} />
            ))}
          </div>
          <form
            className="notes-new-label"
            onSubmit={(event) => {
              event.preventDefault();
              const label = name.trim();
              if (label) persistLabels([...new Set([...labels, label])]);
              setName("");
            }}
          >
            <Input
              dir="auto"
              aria-label="Create label"
              placeholder="New label"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Button type="submit" disabled={!name.trim()}>
              Create
            </Button>
          </form>
          <Button variant="ghost" onClick={() => setEditing(false)}>
            Done
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
