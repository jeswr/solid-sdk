// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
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
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { TemplateLauncher } from "@/components/templates/template-picker";
import { AppFrame, AppHeading } from "@/shell/app-frame";
import { setDocumentTitle } from "../../../shell/lib/document-title";
import { useConnectionState } from "../../../shell/sync/connection-state";
import { useNeedsConnection } from "../../../shell/sync/requires-online";
import { formatAge } from "../lib/age";
import type { WorkbookSummary } from "../lib/contract";
import { loadEngine } from "../lib/engine";
import { shownList } from "../lib/shown-list";
import { hasStatus } from "../lib/workbook/resources";
import { useWorkbookService } from "../state/service";
import { OpenedFromOthers } from "./opened-shared";
import { copyRow, downloadRow } from "./row-actions";
import { ShareWorkbook } from "./share-workbook";
import { SheetsSidebar, workbookHref } from "./sheets-sidebar";
import { SheetsAccessNotice, SheetsEmpty, SheetsLoadError } from "./sheets-states";
import { StartSheet } from "./start-sheet";
import { trashWithUndo } from "./trash-actions";
import { UploadSpreadsheet } from "./upload-spreadsheet";

type Sort = { by: "title" | "modified"; ascending: boolean };
const compare: Record<Sort["by"], (a: WorkbookSummary, b: WorkbookSummary) => number> = {
  title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }),
  modified: (a, b) => a.modified.getTime() - b.modified.getTime(),
};

/** Fetch the grid when somebody is about to open a spreadsheet, so that it is there sooner. */
const warm = () => void loadEngine().catch(() => {});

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

export function SheetsList() {
  const service = useWorkbookService();
  const account = `${service.webId} ${service.root}`;
  return <AccountSheets key={account} account={account} />;
}

function AccountSheets({ account }: { account: string }) {
  const offline = useConnectionState() === "offline";
  const sharingConnection = useNeedsConnection();
  const service = useWorkbookService();
  const router = useRouter();
  const [rows, setRows] = useState(() => shownList.get(account));
  const [failed, setFailed] = useState<{ refused: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<{
    kind: "rename" | "share";
    row: WorkbookSummary;
  }>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState<Sort>({ by: "modified", ascending: false });
  const visibleRows =
    rows && [...rows].sort((a, b) => (sort.ascending ? 1 : -1) * compare[sort.by](a, b));
  useEffect(() => {
    setDocumentTitle("Spreadsheets · Sheets · Solid Suite");
  }, []);
  const trigger = useRef<HTMLElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt refreshes after mutations or retries
  useEffect(() => {
    let live = true;
    setFailed(undefined);
    void service.list().then(
      (items) => {
        if (!live) return;
        shownList.set(account, items);
        setRows(items);
      },
      (error: unknown) => {
        if (!live) return;
        const refused = hasStatus(error, 403) || hasStatus(error, 401);
        if (refused) {
          shownList.forget(account);
          setRows(undefined);
          setDialog(undefined);
        }
        setFailed({ refused });
      },
    );
    return () => {
      live = false;
    };
  }, [service, account, attempt]);
  const refresh = () => setAttempt((value) => value + 1);
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    (trigger.current?.isConnected
      ? trigger.current
      : document.getElementById("main-content")
    )?.focus();
  };
  /** Change what is listed at once; reading the list again confirms it. */
  const update = (change: (rows: readonly WorkbookSummary[]) => WorkbookSummary[]) => {
    if (!rows) return;
    shownList.set(account, change(rows));
    setRows((current) => change(current ?? rows));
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
  const discard = async (row: WorkbookSummary) => {
    setBusy(true);
    try {
      if (!(await trashWithUndo(service, row, refresh))) return refresh();
      update((current) => current.filter(({ container }) => container !== row.container));
      // The menu's button went with its row.
      document.getElementById("main-content")?.focus();
    } finally {
      setBusy(false);
    }
  };
  return (
    <AppFrame app="sheets" flush sidebar={<SheetsSidebar />}>
      <section className="sht-list" aria-labelledby="sht-list-title">
        <div className="sht-list-heading">
          <AppHeading id="sht-list-title">Spreadsheets</AppHeading>
          <div className="sht-list-create">
            <TemplateLauncher app="sheets" />
            <UploadSpreadsheet />
          </div>
        </div>
        <SheetsAccessNotice offline={offline} readOnly={false} />
        <StartSheet onApproach={warm} />
        {failed && !rows ? (
          <SheetsLoadError
            onRetry={refresh}
            offline={offline}
            backLink={false}
            {...(failed.refused
              ? {
                  category: "forbidden" as const,
                  message:
                    "Your storage says that this account can't read its spreadsheets. If you just changed who has access, try again.",
                }
              : {
                  message: "Couldn't load your spreadsheets. Try again when your pod is available.",
                })}
          />
        ) : !rows ? (
          <div className="sht-skeleton" role="status" aria-label="Loading spreadsheets">
            <span />
            <span />
            <span />
          </div>
        ) : visibleRows?.length === 0 ? (
          <SheetsEmpty />
        ) : (
          <table className="sht-table" onPointerEnter={warm} onFocus={warm}>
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
                          {formatAge(row.modified)}
                        </time>
                      </span>
                    </Link>
                  </td>
                  <td className="sht-owner">You</td>
                  <td className="sht-modified">
                    <time dateTime={row.modified.toISOString()}>{formatAge(row.modified)}</time>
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
                          onSelect={() =>
                            void copyRow(service, row, ({ container }) =>
                              router.push(workbookHref(container)),
                            ).then((copy) => copy && refresh())
                          }
                        >
                          Make a copy
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            void downloadRow(service, row, (container) =>
                              router.push(workbookHref(container)),
                            )
                          }
                        >
                          Download as Excel (.xlsx)
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={busy} onSelect={() => void discard(row)}>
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
        {service.webId && <OpenedFromOthers account={service.webId} own={rows} when={formatAge} />}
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
                  update((current) =>
                    current.map((row) =>
                      row.container === dialog.row.container ? { ...row, title: name.trim() } : row,
                    ),
                  );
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
      <div className="sht-fab-slot">
        <IconButton
          className="sht-fab"
          size="icon"
          label="New spreadsheet"
          onClick={() => router.push("/sheets/new")}
        >
          <Plus aria-hidden="true" />
        </IconButton>
      </div>
    </AppFrame>
  );
}
