// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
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
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  toast,
} from "@jeswr/suite-ui";
import { ArrowDown, ArrowUp, MoreHorizontal, Plus, Table2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { TemplateLauncher } from "@/components/templates/template-picker";
import { AppFrame } from "@/shell/app-frame";
import { setDocumentTitle } from "../../../shell/lib/document-title";
import { useConnectionState } from "../../../shell/sync/connection-state";
import { useNeedsConnection } from "../../../shell/sync/requires-online";
import type { WorkbookSummary } from "../lib/contract";
import { pendingSaves } from "../lib/pending-saves";
import { useWorkbookService } from "../state/service";
import { OpenedFromOthers } from "./opened-shared";
import { ShareWorkbook } from "./share-workbook";
import { SheetsSidebar, workbookHref } from "./sheets-sidebar";
import { SheetsAccessNotice, SheetsEmpty, SheetsLoadError } from "./sheets-states";
import { UploadSpreadsheet } from "./upload-spreadsheet";

function relativeTime(date: Date) {
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (Math.abs(seconds) < 60) return "Just now";
  if (Math.abs(seconds) < 3600) return formatter.format(Math.round(seconds / 60), "minute");
  if (Math.abs(seconds) < 86400) return formatter.format(Math.round(seconds / 3600), "hour");
  if (Math.abs(seconds) < 30 * 86400) return formatter.format(Math.round(seconds / 86400), "day");
  return date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

type Sort = { by: "title" | "modified"; ascending: boolean };
const compare: Record<Sort["by"], (a: WorkbookSummary, b: WorkbookSummary) => number> = {
  title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }),
  modified: (a, b) => a.modified.getTime() - b.modified.getTime(),
};

/** A column heading that sorts by its column, and turns the order round when it already does. */
function SortHeading({
  by,
  sort,
  onSort,
  className,
  children,
}: {
  by: Sort["by"];
  sort: Sort;
  onSort: (sort: Sort) => void;
  className?: string;
  children: string;
}) {
  const active = sort.by === by;
  const Arrow = sort.ascending ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      className={className}
      aria-sort={active ? (sort.ascending ? "ascending" : "descending") : undefined}
    >
      <button
        type="button"
        className="sht-sort"
        // Names start from A, dates from the newest.
        onClick={() => onSort({ by, ascending: active ? !sort.ascending : by === "title" })}
      >
        {children}
        {active && <Arrow aria-hidden="true" size={14} />}
      </button>
    </th>
  );
}

/** The search comes from the address, so the page can be exported statically. */
export function SheetsList() {
  return (
    <Suspense>
      <SpreadsheetList />
    </Suspense>
  );
}

function SpreadsheetList() {
  const offline = useConnectionState() === "offline";
  const sharingConnection = useNeedsConnection();
  const service = useWorkbookService();
  const router = useRouter();
  const [rows, setRows] = useState<WorkbookSummary[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<{
    kind: "rename" | "delete" | "share";
    row: WorkbookSummary;
  }>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const search = (useSearchParams().get("q") ?? "").trim();
  const [sort, setSort] = useState<Sort>({ by: "modified", ascending: false });
  const visibleRows = rows
    ?.filter((row) => row.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
    .sort((a, b) => (sort.ascending ? 1 : -1) * compare[sort.by](a, b));
  useEffect(() => {
    setDocumentTitle("Spreadsheets · Sheets · Solid Suite");
  }, []);
  const trigger = useRef<HTMLElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt refreshes after mutations or retries
  useEffect(() => {
    let live = true;
    setFailed(false);
    void service.list().then(
      (items) => live && setRows(items),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [service, attempt]);
  const refresh = () => setAttempt((value) => value + 1);
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    (trigger.current?.isConnected
      ? trigger.current
      : document.getElementById("main-content")
    )?.focus();
  };
  const mutate = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      setDialog(undefined);
      refresh();
    } catch {
      toast.error("Couldn't update this spreadsheet. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AppFrame
      app="sheets"
      flush
      sidebar={<SheetsSidebar />}
      search={{
        placeholder: "Search spreadsheets",
        action: "/sheets",
        scopeLabel: "Sheets",
        query: search,
      }}
    >
      <section className="sht-list" aria-labelledby="sht-list-title">
        <div className="sht-list-heading">
          <h1 id="sht-list-title">All spreadsheets</h1>
          <div className="sht-list-create">
            <TemplateLauncher app="sheets" />
            <UploadSpreadsheet />
            <Button className="sht-list-new" onClick={() => router.push("/sheets/new")}>
              <Plus aria-hidden="true" />
              New spreadsheet
            </Button>
          </div>
        </div>
        <SheetsAccessNotice offline={offline} readOnly={false} />
        {failed ? (
          <SheetsLoadError
            onRetry={refresh}
            offline={offline}
            backLink={false}
            message="Couldn't load your spreadsheets. Try again when your pod is available."
          />
        ) : !rows ? (
          <div className="sht-skeleton" role="status" aria-label="Loading spreadsheets">
            <span />
            <span />
            <span />
          </div>
        ) : visibleRows?.length === 0 ? (
          <SheetsEmpty
            query={search}
            hasRows={rows.length > 0}
            onClear={() => router.push("/sheets")}
          />
        ) : (
          <table className="sht-table">
            <caption className="sr-only">Your spreadsheets</caption>
            <thead>
              <tr>
                <SortHeading by="title" sort={sort} onSort={setSort}>
                  Name
                </SortHeading>
                <th scope="col" className="sht-owner">
                  Owner
                </th>
                <SortHeading by="modified" sort={sort} onSort={setSort} className="sht-modified">
                  Last modified
                </SortHeading>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleRows?.map((row) => (
                <tr key={row.container}>
                  <td>
                    <Link className="sht-name" href={workbookHref(row.container)}>
                      <Table2 className="sht-icon" size={22} aria-hidden="true" />
                      <span>
                        {row.title}
                        <time className="sht-mobile-time" dateTime={row.modified.toISOString()}>
                          {relativeTime(row.modified)}
                        </time>
                      </span>
                    </Link>
                  </td>
                  <td className="sht-owner">You</td>
                  <td className="sht-modified">
                    <time dateTime={row.modified.toISOString()}>{relativeTime(row.modified)}</time>
                  </td>
                  <td>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton
                          label={`Actions for ${row.title}`}
                          variant="ghost"
                          onPointerDown={(event) => {
                            trigger.current = event.currentTarget;
                          }}
                          onKeyDown={(event) => {
                            trigger.current = event.currentTarget;
                          }}
                        >
                          <MoreHorizontal aria-hidden="true" size={18} />
                        </IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild>
                          <Link href={workbookHref(row.container)}>Open</Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={sharingConnection.disabled}
                          onSelect={() => setDialog({ kind: "share", row })}
                        >
                          Share
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            setName(row.title);
                            setDialog({ kind: "rename", row });
                          }}
                        >
                          Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            void mutate(async () => {
                              const copy = await service.copy(row.container, `${row.title} (copy)`);
                              router.push(workbookHref(copy.container));
                            });
                          }}
                        >
                          Make a copy
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setDialog({ kind: "delete", row })}>
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {service.webId && (
          <OpenedFromOthers account={service.webId} search={search} when={relativeTime} />
        )}
      </section>
      {dialog?.kind === "share" && (
        <ShareWorkbook
          container={dialog.row.container}
          title={dialog.row.title}
          onClose={() => {
            setDialog(undefined);
            trigger.current?.focus();
          }}
        />
      )}
      <Dialog
        open={dialog?.kind === "rename"}
        onOpenChange={(open) => {
          if (!open && !busy) setDialog(undefined);
        }}
      >
        <DialogContent onCloseAutoFocus={restoreFocus}>
          <DialogHeader>
            <DialogTitle>Rename spreadsheet</DialogTitle>
            <DialogDescription>Choose a name for your spreadsheet.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (dialog && name.trim())
                void mutate(async () => {
                  const opened = await service.open(dialog.row.container);
                  await service.rename(dialog.row.container, name.trim(), opened.version);
                });
            }}
          >
            <label htmlFor="sht-rename">Name</label>
            <Input
              id="sht-rename"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDialog(undefined)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !name.trim()}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={dialog?.kind === "delete"}
        onOpenChange={(open) => {
          if (!open && !busy) setDialog(undefined);
        }}
      >
        <AlertDialogContent onCloseAutoFocus={restoreFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete spreadsheet?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes “{dialog?.row.title}” from your pod.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                if (dialog)
                  void mutate(async () => {
                    await service.remove(dialog.row.container);
                    pendingSaves.drop(dialog.row.container, service.webId);
                  });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="sht-fab-slot">
        <button
          type="button"
          className="sht-fab"
          aria-label="New spreadsheet"
          onClick={() => router.push("/sheets/new")}
        >
          <Plus aria-hidden="true" size={24} />
        </button>
      </div>
    </AppFrame>
  );
}
