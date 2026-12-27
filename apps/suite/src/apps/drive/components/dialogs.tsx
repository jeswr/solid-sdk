// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
"use client";

/**
 * Drive dialogs (04-drive §2.9): New folder, Rename (with the extension
 * prompt), Move to… (lazy folder tree), Delete for ever, Empty trash and the
 * upload conflict prompt. One `DriveDialogs` instance renders whichever the
 * UI state asks for.
 */

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  toast,
} from "@jeswr/suite-ui";
import { ChevronRight, Folder, FolderPlus, HardDrive } from "lucide-react";
import {
  type FormEvent,
  Fragment,
  type KeyboardEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { type DriveItem, nameOf, parentOf } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { isWorkbookLike } from "../lib/client/workbook";
import { managedBy } from "../lib/documents/rules";
import { wholeOf } from "../lib/documents/trashed";
import { formatFileSize } from "../lib/files";
import { getMoveValidity } from "../lib/list";
import { extensionChange, isHidden, validateName } from "../lib/operations/operations";
import type { TrashEntry } from "../lib/operations/trash-index";
import { formatModified, formatSize, friendlyType } from "../lib/view/view";
import { useAccessLabel } from "../state/access";
import { isUnplaced } from "../state/documents";
import { useDrive } from "../state/drive-context";
import { finishFolderDraft, folderDraft, saveFolderDraft } from "../state/folder-draft";
import { useFolderFinder } from "../state/folder-finder";
import { useDriveRules } from "../state/rules";
import { captureDriveFocusRemoval, hrefFor, useDriveActions, useDriveUi } from "../state/ui";

import { DriveShareDialog } from "./drive-share";
import { FolderResults, folderOptionId } from "./folder-results";
import { ShareFolder } from "./share-folder";

const ShareManaged = lazy(() => import("./share-managed"));

export function DriveDialogs() {
  const { dialog, closeDialog, restoreDialogFocus } = useDriveUi();
  const { session, invalidate, client } = useDrive();
  const rules = useDriveRules();
  // However Share was asked for, an app's own files are not shared from here.
  const refused =
    dialog?.kind === "share" && !rules.canShare(dialog.item)
      ? rules.whyNotShare(dialog.item)
      : undefined;
  // A document is shared with its comments and pictures, which its app knows about.
  const keeper = dialog?.kind === "share" ? managedBy(dialog.item, session.storageUrl) : undefined;
  const managed = keeper === "sheets" ? undefined : keeper;
  const ShareItem =
    dialog?.kind === "share" &&
    dialog.item.kind === "folder" &&
    !isWorkbookLike(dialog.item) &&
    isOwnStorage(dialog.item.url, session.storageUrl)
      ? ShareFolder
      : DriveShareDialog;
  useEffect(() => {
    if (!refused) return;
    toast(refused);
    closeDialog();
  }, [refused, closeDialog]);
  const onOpenChange = (open: boolean) => {
    if (!open) closeDialog();
  };
  return (
    <>
      <NameDialog
        key={`name-${dialog?.id}`}
        open={dialog?.kind === "new-folder" || dialog?.kind === "rename"}
        onOpenChange={onOpenChange}
      />
      <MoveDialog
        key={`move-${dialog?.id}`}
        open={dialog?.kind === "move" || dialog?.kind === "place"}
        onOpenChange={onOpenChange}
      />
      <TrashConfirmDialog
        key={`trash-${dialog?.id}`}
        open={
          dialog?.kind === "delete-forever" ||
          dialog?.kind === "empty-trash" ||
          dialog?.kind === "delete-source"
        }
        onOpenChange={onOpenChange}
      />
      {dialog?.kind === "share" && !refused && managed && (
        <Suspense>
          <ShareManaged
            key={dialog.id}
            app={managed}
            url={dialog.item.url}
            title={dialog.item.name}
            session={session}
            onClose={() => {
              closeDialog();
              invalidate(dialog.item.url);
            }}
            onCloseAutoFocus={restoreDialogFocus}
          />
        </Suspense>
      )}
      {dialog?.kind === "share" && !refused && !managed && (
        <ShareItem
          key={dialog.id}
          client={client}
          item={dialog.item}
          session={session}
          link={hrefFor(dialog.item)}
          onClose={closeDialog}
          onSaved={() => invalidate(dialog.item.url)}
          onCloseAutoFocus={restoreDialogFocus}
          // Sheets coordinates a workbook's folder and contents sharing as one.
          scopedEditor={!isWorkbookLike(dialog.item)}
        />
      )}
      <UploadConflictDialog />
    </>
  );
}

function NameDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { dialog, closeDialog, restoreDialogFocus } = useDriveUi();
  const { session } = useDrive();
  const actions = useDriveActions();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const rename = dialog?.kind === "rename" ? dialog.item : undefined;
  const parent = dialog?.kind === "new-folder" ? dialog.parent : undefined;
  // A document's title isn't a file's name, also before it is known which document this is.
  const titled = Boolean(rename && (rename.app || isUnplaced(rename, session.storageUrl)));
  const typed = dialog?.kind === "rename" ? dialog.name : undefined;
  // The dialog is keyed by opening. Reading the draft on every render would
  // turn each keystroke into a fresh selection of the name.
  const [draft] = useState(() => (parent ? folderDraft(session, parent) : undefined));
  const initial = typed ?? rename?.name ?? draft ?? "Untitled folder";
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmExt, setConfirmExt] = useState<{ from: string; to: string }>();

  useEffect(() => {
    if (!open) return;
    setValue(initial);
    setError(undefined);
    // A name typed in the listing only needs the question about its type.
    const change = typed && rename && !titled ? extensionChange(rename.name, typed) : undefined;
    setConfirmExt(change);
    if (change) return;
    // Select the stem so typing replaces the name but keeps the extension (§2.9).
    requestAnimationFrame(() => {
      const element = input.current;
      if (!element) return;
      element.focus();
      const dot = rename?.kind === "file" && !titled ? initial.lastIndexOf(".") : -1;
      element.setSelectionRange(draft ? initial.length : 0, dot > 0 ? dot : initial.length);
    });
  }, [open, initial, typed, rename, titled, draft]);

  const commit = async (name: string) => {
    if (busy) return;
    setBusy(true);
    let taken = "";
    const onTaken = (message: string) => {
      taken = message;
    };
    const saved = rename
      ? await actions.rename(rename, name, onTaken)
      : parent && (await actions.newFolder(parent, name, onTaken));
    if (!saved) {
      // The name stays, ready to be changed.
      setBusy(false);
      setConfirmExt(undefined);
      setError(taken || (rename ? "Couldn't save the new name." : "Couldn't create the folder."));
      requestAnimationFrame(() => input.current?.focus());
      return;
    }
    if (parent) finishFolderDraft(session, parent, value);
    setBusy(false);
    closeDialog();
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = titled && value.trim() ? undefined : validateName(value);
    if (problem) {
      setError(problem);
      return;
    }
    const name = value.trim();
    if (rename && name === rename.name) return closeDialog();
    const change =
      rename?.kind === "file" && !titled ? extensionChange(rename.name, name) : undefined;
    if (change?.from) {
      setConfirmExt(change);
      return;
    }
    await commit(name);
  };

  if (confirmExt && rename) {
    return (
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent onCloseAutoFocus={restoreDialogFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmExt.to
                ? `Change the file type to .${confirmExt.to}?`
                : "Remove the file type?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Apps may open the file differently after the change.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                const stem = value.trim().replace(/\.[^.]*$/, "");
                void commit(`${stem}.${confirmExt.from}`);
              }}
            >
              Keep .{confirmExt.from}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                void commit(value.trim());
              }}
            >
              Change
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="drv-dialog-sm" onCloseAutoFocus={restoreDialogFocus}>
        <form onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>{rename ? "Rename" : "New folder"}</DialogTitle>
            <DialogDescription className="sr-only">
              {rename ? `Enter a new name for ${rename.name}` : "Enter a name for the new folder"}
            </DialogDescription>
          </DialogHeader>
          <div className="drv-field">
            <Label htmlFor={inputId}>{rename ? "Name" : "Folder name"}</Label>
            <Input
              id={inputId}
              ref={input}
              value={value}
              readOnly={busy}
              onChange={(event) => {
                if (parent) saveFolderDraft(session, parent, event.target.value);
                setValue(event.target.value);
                setError(undefined);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${inputId}-error` : undefined}
              autoComplete="off"
            />
            {error ? (
              <p id={`${inputId}-error`} className="drv-field-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (parent) saveFolderDraft(session, parent, undefined);
                closeDialog();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {rename ? "Rename" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `url` and the folders above it, up to `root`, which must hold it. */
function foldersDownTo(root: string, url: string): string[] {
  const folders = [url];
  for (let at = url; at !== root; folders.unshift(at)) at = parentOf(at) ?? root;
  return folders;
}

interface TreeNode {
  url: string;
  name: string;
  children?: TreeNode[];
}

function MoveDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { dialog, closeDialog, restoreDialogFocus } = useDriveUi();
  const { client, driveRoot, session } = useDrive();
  const actions = useDriveActions();
  const items = dialog?.kind === "move" || dialog?.kind === "place" ? dialog.items : [];
  /** Documents stay where they are, and the folder shows them too. */
  const placing = dialog?.kind === "place";
  // Where they are now, which is where looking for another place starts.
  const parents = new Set(items.map((item) => parentOf(item.url)));
  const [parent] = parents;
  const start =
    driveRoot && parent?.startsWith(driveRoot) && parents.size === 1 ? parent : driveRoot;
  const startAt = useRef(start);
  startAt.current = start;
  const [query, setQuery] = useState("");
  const finder = useFolderFinder(client, open ? driveRoot : undefined, query);
  const finding = query.trim() !== "";
  const [nodes, setNodes] = useState<Record<string, TreeNode[] | "loading" | "error">>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState(driveRoot);
  const [busy, setBusy] = useState(false);
  /** The name of a folder being made in the chosen one, while its field is open. */
  const [newName, setNewName] = useState<string>();
  const [nameError, setNameError] = useState<string>();
  const nameId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const treeId = useId();
  const generation = useRef(0);

  const readNodes = useCallback(
    async (url: string, request: number) => {
      setNodes((current) => ({ ...current, [url]: "loading" }));
      try {
        const children = await client.list(url);
        if (request !== generation.current) return;
        setNodes((current) => ({
          ...current,
          [url]: children
            .filter(
              (child) => child.kind === "folder" && !isWorkbookLike(child) && !isHidden(child),
            )
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((child) => ({ url: child.url, name: child.name })),
        }));
      } catch {
        if (request === generation.current) setNodes((current) => ({ ...current, [url]: "error" }));
      }
    },
    [client],
  );
  const load = (url: string) => {
    if (nodes[url] && nodes[url] !== "error") return;
    void readNodes(url, generation.current);
  };

  useEffect(() => {
    if (!open || !driveRoot) return;
    const request = ++generation.current;
    const first = startAt.current ?? driveRoot;
    const above = foldersDownTo(driveRoot, first);
    setNodes({});
    setExpanded(new Set(above));
    setTarget(first);
    setQuery("");
    setNewName(undefined);
    setNameError(undefined);
    for (const url of above) void readNodes(url, request);
    return () => {
      ++generation.current;
    };
  }, [open, driveRoot, readNodes]);

  const validity = (url: string): { valid: true } | { valid: false; reason: string } => {
    if (items.length === 0) return { valid: false, reason: "none" };
    if (placing) return { valid: true };
    if (items.every((item) => parentOf(item.url) === url))
      return { valid: false, reason: "same-parent" };
    try {
      return getMoveValidity(
        items.map((item) => ({
          url: item.url,
          kind: item.kind === "folder" ? "container" : "resource",
        })),
        { url, kind: "container" },
      );
    } catch {
      return { valid: false, reason: "unsupported" };
    }
  };
  // A folder chosen for other words, and no longer in sight, isn't where to move to.
  const inSight = !finding || finder.found.some((folder) => folder.url === target);
  const targetValidity = target && inSight ? validity(target) : undefined;
  const canMove = targetValidity?.valid === true;

  const focusTarget = (url: string) => {
    setTarget(url);
    requestAnimationFrame(() =>
      tree.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(url)}"]`)?.focus(),
    );
  };
  const toggle = (url: string) => {
    if (expanded.has(url) && target?.startsWith(url)) focusTarget(url);
    if (!expanded.has(url)) void load(url);
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  /** Back to the tree, opened at the folder that was found. */
  const showInTree = (url: string | undefined) => {
    setQuery("");
    if (!driveRoot || !url) return;
    const above = foldersDownTo(driveRoot, url).slice(0, -1);
    for (const folder of above) load(folder);
    setExpanded((current) => new Set([...current, ...above]));
  };
  const onFindKey = (event: KeyboardEvent) => {
    if (!finding) return;
    const at = finder.found.findIndex((folder) => folder.url === target);
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      event.preventDefault();
      const next = finder.found[Math.min(Math.max(at + step, 0), finder.found.length - 1)];
      if (next) setTarget(next.url);
    } else if (event.key === "Enter") {
      event.preventDefault();
      // The first press chooses what was found; the next one moves there.
      if (at < 0)
        setTarget(finder.found.find((folder) => validity(folder.url).valid)?.url ?? target);
      else if (canMove && !busy) submit();
    }
  };

  // The folder to start from shows once those above it are read; the arrow keys go on from there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each folder that is read can bring it
  useEffect(() => {
    const row = document.activeElement;
    if (!target || !tree.current?.contains(row) || !row?.hasAttribute("data-node")) return;
    tree.current.querySelector<HTMLElement>(`[data-node="${CSS.escape(target)}"]`)?.focus();
  }, [nodes]);

  const visibleOrder = (): string[] => {
    if (!driveRoot) return [];
    const out: string[] = [];
    const walk = (url: string) => {
      out.push(url);
      const children = nodes[url];
      if (expanded.has(url) && Array.isArray(children))
        for (const child of children) walk(child.url);
    };
    walk(driveRoot);
    return out;
  };

  const onTreeKey = (event: KeyboardEvent) => {
    if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey) {
      // Typing in the tree looks for a folder: the letter goes to the field.
      findInput.current?.focus();
      return;
    }
    const order = visibleOrder();
    if (!target) return;
    const index = order.indexOf(target);
    const go = (url: string | undefined) => {
      if (!url) return;
      event.preventDefault();
      focusTarget(url);
    };
    if (event.key === "ArrowDown") go(order[index + 1]);
    else if (event.key === "ArrowUp") go(order[index - 1]);
    else if (event.key === "ArrowRight") {
      event.preventDefault();
      if (!expanded.has(target)) toggle(target);
      else {
        const children = nodes[target];
        if (Array.isArray(children)) go(children[0]?.url);
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (expanded.has(target) && target !== driveRoot) toggle(target);
      else if (target !== driveRoot) go(parentOf(target));
    } else if (event.key === "Home") go(order[0]);
    else if (event.key === "End") go(order[order.length - 1]);
  };

  const renderNode = (url: string, name: string, level: number) => {
    const children = nodes[url];
    const isOpen = expanded.has(url);
    const valid = validity(url).valid;
    const groupId = `${treeId}-${encodeURIComponent(url)}`;
    return (
      <Fragment key={url}>
        <div
          role="treeitem"
          aria-label={name}
          aria-level={level}
          aria-expanded={isOpen}
          aria-owns={isOpen ? groupId : undefined}
          aria-selected={target === url}
          aria-disabled={!valid || undefined}
          data-node={url}
          tabIndex={target === url ? 0 : -1}
          className="drv-tree-item"
          onClick={(event) => {
            event.stopPropagation();
            setTarget(url);
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === "Enter" && canMove) {
              event.preventDefault();
              submit();
            }
          }}
        >
          <span
            className="drv-tree-row"
            style={{ paddingInlineStart: `${(level - 1) * 16 + 4}px` }}
          >
            <button
              type="button"
              tabIndex={-1}
              className="drv-tree-twisty"
              aria-label={isOpen ? `Collapse ${name}` : `Expand ${name}`}
              data-open={isOpen || undefined}
              onClick={(event) => {
                event.stopPropagation();
                toggle(url);
              }}
            >
              <ChevronRight className="suite-rtl-mirror" aria-hidden="true" size={16} />
            </button>
            {level === 1 ? (
              <HardDrive aria-hidden="true" size={16} />
            ) : (
              <Folder aria-hidden="true" size={16} />
            )}
            <span>{name}</span>
          </span>
        </div>
        {/* Own the child group without including its visible labels in this row. */}
        {isOpen ? (
          // biome-ignore lint/a11y/useSemanticElements: ARIA tree group, not a form fieldset
          <div role="group" id={groupId}>
            {children === "loading" || children === undefined ? (
              <div className="drv-tree-loading">Loading…</div>
            ) : children === "error" ? (
              <div role="alert">
                <p>Couldn't read this folder.</p>
                <Button variant="outline" onClick={() => load(url)}>
                  Retry
                </Button>
              </div>
            ) : (
              children.map((child) => renderNode(child.url, child.name, level + 1))
            )}
          </div>
        ) : null}
      </Fragment>
    );
  };

  const startNaming = () => {
    if (finding) showInTree(target);
    setNewName((target && folderDraft(session, target)) ?? "");
    setNameError(undefined);
    requestAnimationFrame(() => nameInput.current?.focus());
  };
  const stopNaming = () => {
    setNewName(undefined);
    if (target) focusTarget(target);
  };
  const createHere = async (event: FormEvent) => {
    event.preventDefault();
    if (!target || newName === undefined || busy) return;
    const problem = validateName(newName);
    if (problem) return setNameError(problem);
    setBusy(true);
    let taken: string | undefined;
    const url = await actions.newFolder(target, newName, (message) => {
      taken = message;
    });
    setBusy(false);
    if (!url) return setNameError(taken || "Couldn't create the folder.");
    finishFolderDraft(session, target, newName);
    setNewName(undefined);
    setExpanded((current) => new Set(current).add(target));
    await readNodes(target, generation.current);
    focusTarget(url);
  };

  const submit = () => {
    if (!target || !canMove) return;
    // A message counts the files and can stop the move, so nobody has to wait in here for it.
    if (placing) void actions.place(items, target);
    else void actions.move(items, target);
    closeDialog();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="drv-dialog-md"
        onOpenAutoFocus={(event) => {
          // Not the field: on a phone that would cover the folders with a keyboard.
          const row = tree.current?.querySelector<HTMLElement>("[data-node]");
          if (!row) return;
          event.preventDefault();
          row.focus();
        }}
        onCloseAutoFocus={restoreDialogFocus}
        onEscapeKeyDown={(event) => {
          if (newName === undefined && !finding) return;
          // Closes the name's field or the search, not the whole dialog.
          event.preventDefault();
          if (newName === undefined) showInTree(target);
          else stopNaming();
        }}
      >
        <DialogHeader className="drv-dialog-head">
          <DialogTitle>
            {placing ? "Add" : "Move"}{" "}
            {items.length === 1
              ? `"${items[0]?.name}"`
              : `${items.length} ${placing ? "documents" : "items"}`}
            {placing ? " to a folder" : ""}
          </DialogTitle>
          <DialogDescription>
            {target && inSight
              ? `To ${target === driveRoot ? "My Drive" : nameOf(target)}`
              : "Choose a folder"}
          </DialogDescription>
        </DialogHeader>
        {driveRoot && newName === undefined ? (
          <Input
            ref={findInput}
            type="search"
            role="combobox"
            value={query}
            placeholder="Find a folder"
            aria-label="Find a folder"
            autoComplete="off"
            aria-expanded={finding}
            aria-controls={finding ? `${treeId}-found` : undefined}
            aria-activedescendant={
              finding && finder.found.some((folder) => folder.url === target)
                ? folderOptionId(
                    `${treeId}-found`,
                    finder.found.findIndex((folder) => folder.url === target),
                  )
                : undefined
            }
            onChange={(event) => {
              if (event.target.value.trim()) setQuery(event.target.value);
              else showInTree(target);
            }}
            onKeyDown={onFindKey}
          />
        ) : null}
        {driveRoot && finding ? (
          <FolderResults
            id={`${treeId}-found`}
            query={query}
            finder={finder}
            target={target}
            isValid={(url) => validity(url).valid}
            onChoose={setTarget}
          />
        ) : driveRoot ? (
          <div
            ref={tree}
            role="tree"
            aria-label="Folders"
            className="drv-tree"
            inert={newName !== undefined}
            onKeyDown={onTreeKey}
          >
            {renderNode(driveRoot, "My Drive", 1)}
          </div>
        ) : null}
        {newName !== undefined ? (
          <form className="drv-tree-new" onSubmit={createHere}>
            <Label htmlFor={nameId}>
              New folder in {target === driveRoot || !target ? "My Drive" : nameOf(target)}
            </Label>
            <div>
              <Input
                id={nameId}
                ref={nameInput}
                value={newName}
                readOnly={busy}
                autoComplete="off"
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? `${nameId}-error` : undefined}
                onChange={(event) => {
                  if (target) saveFolderDraft(session, target, event.target.value);
                  setNewName(event.target.value);
                  setNameError(undefined);
                }}
              />
              <Button type="submit" variant="outline" disabled={busy}>
                Create
              </Button>
            </div>
            {nameError ? (
              <p id={`${nameId}-error`} className="drv-field-error" role="alert">
                {nameError}
              </p>
            ) : null}
          </form>
        ) : targetValidity && !targetValidity.valid ? (
          // Where they are is where the choice starts: a hint, not a mistake.
          <p
            className={targetValidity.reason === "same-parent" ? "drv-hint" : "drv-field-error"}
            role="status"
          >
            {targetValidity.reason === "same-parent"
              ? items.length === 1
                ? "It's in this folder now. Choose another."
                : "They're in this folder now. Choose another."
              : targetValidity.reason === "unsupported"
                ? "These items can't be moved here"
                : "A folder can't be moved into itself"}
          </p>
        ) : null}
        <DialogFooter>
          {newName === undefined && target ? (
            <Button
              type="button"
              variant="ghost"
              className="drv-tree-add"
              disabled={busy}
              onClick={startNaming}
            >
              <FolderPlus aria-hidden="true" size={16} /> New folder
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={newName === undefined ? closeDialog : stopNaming}
          >
            {newName === undefined ? "Cancel" : "Back to folders"}
          </Button>
          <Button
            type="button"
            disabled={!canMove || busy || newName !== undefined}
            onClick={submit}
          >
            {placing ? "Add" : "Move"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface RemovalFocus {
  closed: boolean;
  urls?: readonly string[];
  onRemoved: ((urls: readonly string[]) => void) | undefined;
}

/** Fire `onRemoved` once both the dialog has closed and the removal has settled. */
function settleRemovalFocus(removal: RemovalFocus) {
  if (!removal.closed || !removal.urls) return;
  const { onRemoved, urls } = removal;
  removal.onRemoved = undefined;
  onRemoved?.(urls);
}

function TrashConfirmDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { dialog, closeDialog, restoreDialogFocus } = useDriveUi();
  const actions = useDriveActions();
  const entries =
    dialog?.kind === "delete-forever" || dialog?.kind === "empty-trash"
      ? dialog.entries
      : dialog?.kind === "delete-source"
        ? dialog.items
        : [];
  const total = entries.reduce((sum, entry) => sum + (entry.size ?? 0), 0);
  const empty = dialog?.kind === "empty-trash";
  const onRemoved =
    dialog?.kind === "delete-forever" || dialog?.kind === "empty-trash"
      ? dialog.onRemoved
      : undefined;
  // Removal and Radix close autofocus can finish in either order. Refocus only
  // once the dialog has returned focus and the successful URLs are known.
  const removalFocus = useRef<RemovalFocus | undefined>(undefined);
  const first = entries[0];
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          restoreDialogFocus(event);
          const removal = removalFocus.current;
          if (!removal) return;
          removal.closed = true;
          settleRemovalFocus(removal);
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {empty
              ? "Empty trash?"
              : entries.length === 1 && first
                ? `Delete ${first.name} for ever?`
                : `Delete ${entries.length} items for ever?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {empty
              ? `${entries.length} ${entries.length === 1 ? "item" : "items"} (${formatFileSize(total)}) will be deleted for ever.`
              : "This can't be undone."}
            {entries.some(
              (entry) =>
                "boardIssue" in entry &&
                (entry.boardIssue === "changed" || entry.boardIssue === "missing"),
            )
              ? " For boards with a missing or changed drawing, only the Trash entry will be deleted. Any drawing, versions and comments stay in your pod."
              : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              // One record per confirmed removal, so a later cancelled dialog
              // never replays an earlier removal's focus move.
              const removal: RemovalFocus = { closed: false, onRemoved };
              removalFocus.current = removal;
              closeDialog();
              const deleted =
                dialog?.kind === "delete-source"
                  ? actions.removeSourcesForever(dialog.items)
                  : actions.removeForever(wholeOf(entries as readonly TrashEntry[]));
              void deleted.then((result) => {
                removal.urls = result?.done.map((entry) => entry.url) ?? [];
                settleRemovalFocus(removal);
              });
            }}
          >
            {empty ? "Empty trash" : "Delete for ever"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function UploadConflictDetails({ item }: { item: DriveItem }) {
  const access = useAccessLabel(item.url);
  return (
    <dl className="drv-facts">
      <div>
        <dt>Existing file</dt>
        <dd>{item.name}</dd>
      </div>
      <div>
        <dt>Type</dt>
        <dd>{friendlyType(item)}</dd>
      </div>
      <div>
        <dt>Size</dt>
        <dd>{formatSize(item)}</dd>
      </div>
      <div>
        <dt>Modified</dt>
        <dd>{formatModified(item.modified)}</dd>
      </div>
      <div>
        <dt>Who has access</dt>
        <dd>{access}</dd>
      </div>
    </dl>
  );
}

function UploadDestinationAccess({ folder }: { folder: string }) {
  const access = useAccessLabel(folder);
  return <p>Who can access the destination folder: {access}</p>;
}

function UploadConflictDialog() {
  const { uploads } = useDrive();
  const conflicts = uploads.tasks.filter((task) => task.status === "conflict");
  const [current] = conflicts;
  const [applyAll, setApplyAll] = useState(false);
  const checkboxId = useId();
  const restoreFocus = useRef<(() => void) | undefined>(undefined);
  const cancel = useRef<HTMLButtonElement>(null);
  if (!current) return null;
  const choose = (choice: "keep-both" | "replace" | "skip" | "upload") => {
    uploads.resolve(current.id, choice, applyAll);
    setApplyAll(false);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && choose("skip")}>
      <DialogContent
        key={current.id}
        className="drv-dialog-sm"
        onOpenAutoFocus={(event) => {
          const previousFocus =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          const restore = captureDriveFocusRemoval();
          restoreFocus.current = () => restore(undefined, previousFocus);
          if (current.missingReplacement) {
            event.preventDefault();
            cancel.current?.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus.current?.();
        }}
      >
        <DialogHeader>
          <DialogTitle>Upload options</DialogTitle>
          <DialogDescription>
            {current.missingReplacement
              ? "The file you were replacing is no longer here. Upload as a new file?"
              : `A file named "${current.name}" already exists`}
          </DialogDescription>
        </DialogHeader>
        {current.missingReplacement ? (
          <>
            <p>{current.name}</p>
            <UploadDestinationAccess folder={current.folder} />
          </>
        ) : null}
        {current.conflictTarget ? <UploadConflictDetails item={current.conflictTarget} /> : null}
        {conflicts.length > 1 ? (
          <div className="drv-checkbox-row">
            <Checkbox
              id={checkboxId}
              checked={applyAll}
              onCheckedChange={(checked) => setApplyAll(checked === true)}
            />
            <Label htmlFor={checkboxId}>Apply to all</Label>
          </div>
        ) : null}
        <DialogFooter>
          <Button ref={cancel} variant="ghost" onClick={() => choose("skip")}>
            {current.missingReplacement ? "Cancel" : "Skip"}
          </Button>
          {current.missingReplacement ? (
            <Button onClick={() => choose("upload")}>Upload</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => choose("replace")}>
                Replace
              </Button>
              <Button onClick={() => choose("keep-both")}>Keep both</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type { DriveItem };
