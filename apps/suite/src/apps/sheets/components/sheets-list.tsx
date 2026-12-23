// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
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
import { MoreHorizontal, Plus, Table2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { TemplateLauncher } from "@/components/templates/template-picker";
import { AppFrame } from "@/shell/app-frame";
import { useConnectionState } from "../../../shell/sync/connection-state";
import { useNeedsConnection } from "../../../shell/sync/requires-online";
import type { WorkbookSummary } from "../lib/contract";
import { pendingSaves } from "../lib/pending-saves";
import { useWorkbookService } from "../state/service";
import { ShareWorkbook } from "./share-workbook";
import { SheetsSidebar, workbookHref } from "./sheets-sidebar";
import { SheetsAccessNotice, SheetsEmpty, SheetsLoadError } from "./sheets-states";

function relativeTime(date: Date) {
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (Math.abs(seconds) < 60) return "Just now";
  if (Math.abs(seconds) < 3600) return formatter.format(Math.round(seconds / 60), "minute");
  if (Math.abs(seconds) < 86400) return formatter.format(Math.round(seconds / 3600), "hour");
  return formatter.format(Math.round(seconds / 86400), "day");
}

export function SheetsList() {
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
  const [query, setQuery] = useState("");
  const search = query.trim();
  const visibleRows = rows?.filter((row) =>
    row.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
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
    <AppFrame app="sheets" flush sidebar={<SheetsSidebar />}>
      <section className="sht-list" aria-labelledby="sht-list-title">
        <div className="sht-list-heading">
          <h1 id="sht-list-title">All spreadsheets</h1>
          <TemplateLauncher app="sheets" />
        </div>
        <div className="sht-list-search">
          <Input
            type="search"
            aria-label="Search spreadsheets"
            placeholder="Search spreadsheets"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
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
          <SheetsEmpty query={search} hasRows={rows.length > 0} onClear={() => setQuery("")} />
        ) : (
          <table className="sht-table">
            <caption className="sr-only">Your spreadsheets</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col" className="sht-owner">
                  Owner
                </th>
                <th scope="col" className="sht-modified">
                  Last modified
                </th>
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
                  <td className="sht-owner">me</td>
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
