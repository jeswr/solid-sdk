// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DropdownMenuItem,
  DropdownMenuSeparator,
  FileTypeIcon,
  IconButton,
  Input,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  toast,
} from "@jeswr/suite-ui";
import { LayoutGrid, List, Plus, RefreshCw, Star, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { TemplateLauncher } from "@/components/templates/template-picker";
import { toastFailure } from "@/lib/load-failure";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { AppFrame, AppHeading } from "@/shell/app-frame";
import { useOnline } from "@/shell/lib/use-online";
import { useAppSearchItems } from "@/shell/search/search-context";
import { OFFLINE_PAGE } from "@/shell/sync/offline-words";
import { setDocumentTitle } from "../../../shell/lib/document-title";
import { type BrokenDraft, type LocalDraft, listLocalDrafts } from "../editor/drafts";
import { resumeListedPictures } from "../editor/pending-pictures";
import { useDialogFocus } from "../hooks/use-dialog-focus";
import { useDocsStore } from "../hooks/use-docs-store";
import { useListPlace } from "../hooks/use-list-place";
import { useListView } from "../hooks/use-list-view";
import { SHARED_UNKNOWN, sharedWith, useSharedLabel } from "../hooks/use-shared-label";
import { useStarred } from "../hooks/use-starred";
import { listDocuments, SORTS } from "../lib/list";
import { keepListed, readListed } from "../lib/list-cache";
import type { DocumentEntry } from "../lib/model";
import { ActionsMenu } from "./actions-menu";
import { DocsError, DocsSidebar } from "./common";
import { DocsSelect } from "./docs-select";
import { DocumentGrid } from "./document-grid";
import { DownloadMenu } from "./download-menu";
import { ImportDialog } from "./import-dialog";
import { ModifiedTime } from "./modified-time";
import { ShareDocument } from "./share-document";
import { TemplateRow } from "./template-row";
import { trashDocumentsWithUndo } from "./trash-actions";

/** "1 person" or "Link", as Drive says it, read once the row is on screen and the list is done. */
function SharedWith({
  session,
  url,
  settled,
}: {
  session: PodSession;
  url: string;
  settled: boolean;
}) {
  const cell = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    // The row, because a label with nothing to say takes no room on a phone and is never seen.
    const row = cell.current?.closest("tr, li");
    if (typeof IntersectionObserver === "undefined" || !row) return setSeen(true);
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  const label = useSharedLabel(session, url, seen && settled);
  return (
    <span
      ref={cell}
      className="docs-shared-with"
      data-shared={label === SHARED_UNKNOWN ? "unknown" : !!sharedWith(label)}
    >
      {sharedWith(label) && <Users size={14} aria-hidden="true" />}
      {label}
    </span>
  );
}
// Keep a checkbox and an open menu with the selected file across refreshes.
const choiceKey = ({ url, instanceId, etag }: DocumentEntry) =>
  JSON.stringify([url, instanceId, instanceId ? null : etag]);

export function DocumentList({ session }: { session: PodSession }) {
  // Reset the list, dialogs and selection before the first render for another pod.
  // A reset effect would already have offered the previous titles to search.
  return (
    <AccountDocuments
      key={JSON.stringify([session.mode, session.webId, session.storageUrl])}
      session={session}
    />
  );
}

function AccountDocuments({ session }: { session: PodSession }) {
  const listRef = useRef<HTMLDivElement>(null);
  const refreshRef = useRef<HTMLButtonElement>(null);
  const dialogRowIndex = useRef(0);
  const removing = useRef(false);
  const focusFallback = () => {
    const controls = listRef.current?.querySelectorAll<HTMLButtonElement>(
      ".docs-row-actions button[aria-label]",
    );
    return controls?.[Math.min(dialogRowIndex.current, controls.length - 1)] ?? refreshRef.current;
  };
  const renameFocus = useDialogFocus(focusFallback);
  const store = useDocsStore(session);
  useEffect(() => {
    setDocumentTitle("Documents · Docs · Solid Suite");
  }, []);
  const online = useOnline();
  const router = useRouter();
  const params = useSearchParams();
  const filter = params.get("filter") ?? "all";
  const { starred, toggle } = useStarred();
  const { view, choose: chooseView, sort, chooseSort } = useListView();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [entries, setEntries] = useState<DocumentEntry[] | null>(null);
  const [localDrafts, setLocalDrafts] = useState<{
    session: PodSession;
    entries: LocalDraft[];
    broken: BrokenDraft[];
    incomplete: boolean;
  } | null>(null);
  const [draftAttempt, setDraftAttempt] = useState(0);
  // A new session object for the same account can refresh the list in the
  // background. Only an explicit recheck may offer a different copy for discard.
  const offered = useRef(new Map<string, BrokenDraft>());
  const drafts = localDrafts?.session === session ? localDrafts.entries : [];
  const [error, setError] = useState(false);
  /** The pod has answered with the list, so nothing else holds it up. */
  const [settled, setSettled] = useState(false);
  const [renaming, setRenaming] = useState<{ entry: DocumentEntry; title: string } | null>(null);
  const [sharing, setSharing] = useState<DocumentEntry | null>(null);
  /** On their way to Trash: gone from the list at once, back if that fails. */
  const [leaving, setLeaving] = useState<readonly string[]>([]);
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const loadGeneration = useRef(0);
  const reload = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setError(false);
    const listed = readListed(session);
    try {
      const next = await store.list(listed);
      if (session.active?.() === false || generation !== loadGeneration.current) return;
      keepListed(session, next);
      setEntries(next);
      void resumeListedPictures(session, store, next);
      setSettled(true);
    } catch {
      if (generation !== loadGeneration.current) return;
      // Without a connection the last list still leads to the documents kept on this device.
      if (navigator.onLine !== false || !listed) setEntries(null);
      setError(true);
    }
  }, [store, session]);
  useEffect(() => {
    // The documents of the last visit, at once; what changed since follows.
    setEntries(readListed(session) ?? null);
  }, [session]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry checks this device again
  useEffect(() => {
    let active = true;
    const broken: BrokenDraft[] = [];
    let incomplete = false;
    void listLocalDrafts(
      session.webId,
      session.storageUrl,
      (draft) => {
        if (draft) broken.push(draft);
        incomplete = true;
      },
      { session, store },
    ).then(
      (local) => {
        if (!active) return;
        const choices = broken.map((draft) => {
          const before = offered.current.get(draft.id);
          if (before) return before;
          offered.current.set(draft.id, draft);
          return draft;
        });
        setLocalDrafts({ session, entries: local, broken: choices, incomplete });
      },
      () => {
        if (active)
          setLocalDrafts((before) => ({
            session,
            entries: before?.session === session ? before.entries : [],
            incomplete: true,
            broken: [],
          }));
      },
    );
    return () => {
      active = false;
    };
  }, [session, store, draftAttempt]);
  useEffect(() => {
    void reload();
    const online = () => void reload();
    addEventListener("online", online);
    return () => {
      removeEventListener("online", online);
      ++loadGeneration.current;
    };
  }, [reload]);
  const rows =
    entries &&
    listDocuments(
      entries.filter((entry) => !leaving.includes(entry.url)),
      { filter, sort, starred, now: Date.now() },
    );
  useListPlace(listRef, JSON.stringify([session.webId, session.storageUrl, filter]), !!rows);
  // Search reads the documents themselves, but not large ones, nor any before it has been to the
  // storage. Every one listed here is found by name at least.
  useAppSearchItems(
    session.webId,
    "docs",
    entries
      ?.filter((entry) => !leaving.includes(entry.url))
      .map(({ url, title }) => ({
        id: url,
        title: title || "Untitled document",
        type: "document",
        app: "docs",
        href: `/docs/d/${encodeRef(url)}`,
      })),
    true,
  );
  // A document that has left the view is no longer part of the selection.
  const selected = (rows ?? []).filter((entry) => chosen.includes(choiceKey(entry)));
  const choose = (key: string, on: boolean) =>
    setChosen((current) => (on ? [...current, key] : current.filter((item) => item !== key)));
  const act = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (cause) {
      toastFailure(cause, "We couldn't complete that action. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const remove = (gone: readonly DocumentEntry[]) =>
    act(async () => {
      const urls = gone.map((entry) => entry.url);
      const stars = urls.filter((url) => starred.includes(url));
      removing.current = true;
      setLeaving((current) => [...current, ...urls]);
      const keys = new Set(gone.map(choiceKey));
      setChosen((current) => current.filter((key) => !keys.has(key)));
      try {
        const documents = gone.map((entry) => ({ ...entry, etag: entry.etag ?? null }));
        const moved = await trashDocumentsWithUndo(documents, session, async (restored) => {
          for (const url of stars) {
            const back = restored.get(url);
            if (back) toggle(back);
          }
          await reload();
        });
        for (const url of stars) if (moved.includes(url)) toggle(url);
        await reload();
      } finally {
        setLeaving((current) => current.filter((url) => !urls.includes(url)));
      }
    });
  // The row that had focus has gone: land on the one in its place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a document leaves the list
  useEffect(() => {
    if (removing.current && document.activeElement === document.body) focusFallback()?.focus();
    // A quick answer from the pod can take the row away and finish in one step.
    if (!leaving.length) removing.current = false;
  }, [leaving]);
  const rowActions = (entry: DocumentEntry) => (
    <ActionsMenu key={choiceKey(entry)} label={`Actions for ${entry.title || "Untitled document"}`}>
      {(choose) => (
        <>
          <DropdownMenuItem asChild>
            <Link href={`/docs/d/${encodeRef(entry.url)}`}>Open</Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={entry.readOnly}
            onSelect={choose(() => {
              dialogRowIndex.current = (rows ?? []).findIndex((row) => row.url === entry.url);
              setSharing(entry);
            })}
          >
            Share
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={entry.readOnly}
            onSelect={choose(() => {
              dialogRowIndex.current = (rows ?? []).findIndex((row) => row.url === entry.url);
              setRenaming({ entry, title: entry.title });
            })}
          >
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => toggle(entry.url)}>
            {starred.includes(entry.url) ? "Unstar" : "Star"}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={busy}
            onSelect={() =>
              void act(async () => {
                const { copyDocument } = await import("../editor/copy");
                const source = await store.read(entry.url);
                if (!source) throw new Error("Missing document");
                const copy = await copyDocument(store, source, session);
                router.push(`/docs/d/${encodeRef(copy.url)}`);
              })
            }
          >
            Make a copy
          </DropdownMenuItem>
          <DownloadMenu
            download={(format) =>
              void act(async () => {
                const { downloadDocument, rowExport } = await import("../editor/export-document");
                const { json, page } = await rowExport(entry.url, session);
                toast.success(
                  await downloadDocument(
                    json,
                    entry.title,
                    format,
                    session,
                    entry.url,
                    undefined,
                    page,
                  ),
                );
              })
            }
            print={() => router.push(`/docs/d/${encodeRef(entry.url)}?print=1`)}
          />
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={entry.readOnly}
            variant="destructive"
            onSelect={choose(() => {
              dialogRowIndex.current = (rows ?? []).findIndex((row) => row.url === entry.url);
              void remove([entry]);
            })}
          >
            Delete
          </DropdownMenuItem>
        </>
      )}
    </ActionsMenu>
  );
  const shared = (entry: DocumentEntry) => (
    <SharedWith session={session} url={entry.url} settled={settled} />
  );
  return (
    <AppFrame app="docs" flush sidebar={<DocsSidebar filter={filter} />}>
      <div className="docs-list" ref={listRef}>
        <div className="docs-list-heading">
          <div>
            <AppHeading>
              {filter === "starred" ? "Starred" : filter === "recent" ? "Recent" : "Documents"}
            </AppHeading>
          </div>
          <div className="docs-list-create">
            {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would add form semantics to a toggle pair */}
            <div className="docs-view-toggle" role="group" aria-label="View">
              <IconButton
                label="List view"
                variant={view === "list" ? "secondary" : "ghost"}
                aria-pressed={view === "list"}
                onClick={() => chooseView("list")}
              >
                <List aria-hidden="true" />
              </IconButton>
              <IconButton
                label="Grid view"
                variant={view === "grid" ? "secondary" : "ghost"}
                aria-pressed={view === "grid"}
                onClick={() => chooseView("grid")}
              >
                <LayoutGrid aria-hidden="true" />
              </IconButton>
            </div>
            <DocsSelect
              label="Sort by"
              value={sort}
              options={SORTS}
              change={(value) => chooseSort(value as typeof sort)}
            />
            <IconButton
              ref={refreshRef}
              label="Refresh documents"
              variant="ghost"
              onClick={() => void reload()}
            >
              <RefreshCw aria-hidden="true" />
            </IconButton>
            <TemplateLauncher app="docs" session={session} />
            <Button variant="outline" onClick={() => setImporting(true)}>
              Upload
            </Button>
            <Button asChild className="docs-desktop-new suite-in-sidebar">
              <Link href="/docs/new">
                <Plus aria-hidden="true" />
                New document
              </Link>
            </Button>
          </div>
        </div>
        {filter === "all" && <TemplateRow session={session} />}
        {localDrafts?.session === session && localDrafts.incomplete && (
          <div role="alert">
            <p>Couldn't check all drafts on this device.</p>
            {localDrafts.broken.map((draft) => (
              <DiscardDraft
                key={draft.id}
                draft={draft}
                session={session}
                refresh={() => {
                  offered.current.delete(draft.id);
                  refreshRef.current?.focus();
                  setDraftAttempt((attempt) => attempt + 1);
                }}
              />
            ))}
            <Button
              variant="outline"
              onClick={() => {
                offered.current.clear();
                setDraftAttempt((attempt) => attempt + 1);
              }}
            >
              Check drafts again
            </Button>
          </div>
        )}
        {drafts.length > 0 && (
          <aside aria-label="Unsaved documents on this device">
            <h2>Unsaved documents on this device</h2>
            <ul>
              {drafts.map((draft) => (
                <li key={draft.id}>
                  <Link href={`/docs/new?draft=${encodeURIComponent(draft.id)}`}>
                    Resume {draft.title}
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        )}
        {importing && (
          <ImportDialog
            close={() => setImporting(false)}
            run={async (file, progress) => {
              const { importDocument } = await import("../editor/import-document");
              const result = await importDocument(file, session, progress);
              return {
                skipped: result.skipped,
                done: () => router.push(`/docs/d/${encodeRef(result.url)}`),
              };
            }}
          />
        )}
        {selected.length > 0 && (
          <div className="docs-selection" role="toolbar" aria-label="Selected documents">
            <span role="status">{selected.length} selected</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const star = selected.some((entry) => !starred.includes(entry.url));
                for (const entry of selected)
                  if (starred.includes(entry.url) !== star) toggle(entry.url);
              }}
            >
              <Star aria-hidden="true" />
              {selected.every((entry) => starred.includes(entry.url)) ? "Unstar" : "Star"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={selected.some((entry) => entry.readOnly)}
              onClick={() => {
                dialogRowIndex.current = 0;
                void remove(selected);
              }}
            >
              <Trash2 aria-hidden="true" />
              Delete
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setChosen([])}>
              Clear selection
            </Button>
          </div>
        )}
        {error && entries && (
          <p role="status" className="docs-list-note">
            You're offline. These are the documents from your last visit.
          </p>
        )}
        {error && !entries ? (
          <DocsError title={online ? "We couldn't load your documents" : OFFLINE_PAGE}>
            <Button onClick={() => void reload()}>Retry</Button>
          </DocsError>
        ) : entries === null ? (
          <div
            role="status"
            aria-label="Loading documents"
            aria-busy="true"
            className="docs-list-skeleton"
          >
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i.toString()} className="h-11 w-full" />
            ))}
          </div>
        ) : !rows?.length ? (
          <div className="docs-empty">
            <FileTypeIcon
              contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              size={48}
              decorative
            />
            <h2>
              {filter === "starred"
                ? "No starred documents"
                : filter === "recent"
                  ? "Nothing changed in the last 30 days"
                  : "No documents yet"}
            </h2>
            <p>
              {filter === "starred"
                ? "Star a document to keep it within easy reach."
                : filter === "recent"
                  ? "Older documents are under All documents."
                  : "Create a document, or upload a Word, Markdown, HTML or text file."}
            </p>
            <Button asChild>
              <Link href={filter !== "all" ? "/docs" : "/docs/new"}>
                {filter !== "all" ? "All documents" : "New document"}
              </Link>
            </Button>
          </div>
        ) : view === "grid" ? (
          <DocumentGrid
            entries={rows}
            starred={starred}
            store={store}
            actions={rowActions}
            shared={shared}
          />
        ) : (
          <table className="docs-table">
            <caption className="sr-only">Your documents</caption>
            <thead>
              <tr>
                <th scope="col" className="docs-pick">
                  <Checkbox
                    aria-label="Select all documents"
                    checked={
                      selected.length === rows.length || (selected.length ? "indeterminate" : false)
                    }
                    onCheckedChange={(on) => setChosen(on ? rows.map(choiceKey) : [])}
                  />
                </th>
                <th scope="col">Name</th>
                <th scope="col" className="docs-owner">
                  Owner
                </th>
                <th scope="col" className="docs-shared">
                  Shared
                </th>
                <th scope="col" className="docs-modified">
                  Last modified
                </th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((entry) => (
                <tr
                  key={choiceKey(entry)}
                  data-selected={chosen.includes(choiceKey(entry)) || undefined}
                >
                  <td className="docs-pick">
                    <Checkbox
                      aria-label={`Select ${entry.title || "Untitled document"}`}
                      checked={chosen.includes(choiceKey(entry))}
                      onCheckedChange={(on) => choose(choiceKey(entry), on === true)}
                    />
                  </td>
                  <td className="docs-name">
                    <Link href={`/docs/d/${encodeRef(entry.url)}`}>
                      <FileTypeIcon
                        contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        size={24}
                        decorative
                      />
                      <span dir="auto">{entry.title || "Untitled document"}</span>
                      {starred.includes(entry.url) && <Star size={14} aria-label="Starred" />}
                      {entry.legacy && <Badge>Older location</Badge>}
                    </Link>
                  </td>
                  <td className="docs-owner">You</td>
                  <td className="docs-shared">{shared(entry)}</td>
                  <td className="docs-modified">
                    <ModifiedTime value={entry.modified} />
                  </td>
                  <td className="docs-row-actions">{rowActions(entry)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button asChild className="docs-fab" size="icon" aria-label="New document">
              <Link href="/docs/new">
                <Plus aria-hidden="true" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>New document</TooltipContent>
        </Tooltip>
        <Dialog open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
          <DialogContent {...renameFocus}>
            <DialogTitle>Rename document</DialogTitle>
            <DialogDescription>Choose a title for this document.</DialogDescription>
            <form
              className="docs-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!renaming) return;
                void act(async () => {
                  const stored = await store.read(renaming.entry.url);
                  if (stored) await store.save(stored, { title: renaming.title });
                  await reload();
                  setRenaming((current) => (current === renaming ? null : current));
                });
              }}
            >
              <label htmlFor="rename-title">Document title</label>
              <Input
                dir="auto"
                id="rename-title"
                maxLength={200}
                value={renaming?.title ?? ""}
                onChange={(event) => {
                  const title = event.target.value;
                  setRenaming((current) => current && { ...current, title });
                }}
              />
              <DialogFooter>
                <Button type="submit" disabled={busy}>
                  Save title
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        {sharing && (
          <ShareDocument
            url={sharing.url}
            title={sharing.title}
            session={session}
            onClose={() => setSharing(null)}
            onCloseAutoFocus={() => focusFallback()?.focus()}
          />
        )}
      </div>
    </AppFrame>
  );
}

function DiscardDraft({
  draft,
  session,
  refresh,
}: {
  draft: BrokenDraft;
  session: PodSession;
  refresh(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<BrokenDraft>();
  const current = useRef(false);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  async function discard() {
    if (busy) return;
    if (
      !window.confirm(
        `Discard draft “${draft.id}” from this device? Any unsaved changes will be lost. Documents in your pod will stay as they are.`,
      )
    )
      return;
    setBusy(true);
    const removed = await draft.discard(() => current.current && session.active?.() !== false);
    setBusy(false);
    if (removed) refresh();
    else setFailed(draft);
  }
  return (
    <div>
      <p>
        Docs can’t tell which pod draft <bdi className="break-all">{draft.id}</bdi> belongs to.
      </p>
      <Button
        variant="outline"
        aria-disabled={busy}
        aria-busy={busy}
        onClick={discard}
        aria-label={`Discard draft ${draft.id} from this device`}
      >
        Discard draft
      </Button>
      {failed === draft && (
        <p role="alert">
          Couldn’t discard this draft. It may have changed or be open in another tab. Check drafts
          again.
        </p>
      )}
    </div>
  );
}
