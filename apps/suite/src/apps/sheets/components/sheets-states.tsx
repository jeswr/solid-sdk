// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, EmptyState, ErrorState } from "@jeswr/suite-ui";
import { Table2 } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { PrivateWorkbookError, WorkbookLinkError, WorkbookNotFoundError } from "../lib/contract";

/**
 * Choose the error-state category for a workbook that failed to open, so the heading says
 * what went wrong: a refused read is an access problem and an unusable link a link problem,
 * not "Can't reach your storage". Only a refused read keeps Retry (access can be granted, or
 * a sign-in renewed, while pending edits wait); an unusable link has none.
 */
export function workbookLoadCategory(error: unknown, offline: boolean): SheetsLoadCategory {
  if (error instanceof WorkbookNotFoundError && error.reason === "forbidden") return "forbidden";
  if (error instanceof PrivateWorkbookError) return "forbidden";
  if (error instanceof WorkbookLinkError) return "unsupported";
  return offline ? "offline" : "unreachable";
}

export type SheetsLoadCategory = "offline" | "unreachable" | "forbidden" | "unsupported";

/**
 * @param hasRows whether the pod holds any spreadsheet at all; with none, the first-use
 * state (and its New spreadsheet action) wins over a search miss.
 */
export function SheetsEmpty({
  query,
  onClear,
  hasRows = true,
}: {
  query: string;
  onClear: () => void;
  hasRows?: boolean;
}) {
  return query && hasRows ? (
    <EmptyState variant="filtered-empty" query={query} onClearFilters={onClear} />
  ) : (
    <EmptyState
      title="No spreadsheets yet"
      body="Start with a blank spreadsheet, then add your data or import a CSV."
      icon={<Table2 size={24} aria-hidden="true" />}
      primaryAction={
        <Button asChild>
          <Link href="/sheets/new">New spreadsheet</Link>
        </Button>
      }
    />
  );
}

export function SheetsLoadError({
  onRetry,
  offline,
  category,
  message,
  backLink = true,
  children,
}: {
  onRetry: () => void;
  offline: boolean;
  /** Overrides the transport category, e.g. from `workbookLoadCategory`. */
  category?: SheetsLoadCategory;
  message: string;
  /** False on the list itself, where a link back to `/sheets` goes nowhere. */
  backLink?: boolean;
  /** Extra recovery, such as consent to open a shared workbook with the account. */
  children?: ReactNode;
}) {
  return (
    <ErrorState
      error={category ?? (offline ? "offline" : "unreachable")}
      actions={{ retry: onRetry }}
    >
      <p>{message}</p>
      {children}
      {category === "forbidden" && (
        <Button variant="outline" onClick={onRetry}>
          Retry
        </Button>
      )}
      {backLink && <Link href="/sheets">Back to spreadsheets</Link>}
    </ErrorState>
  );
}

export function SheetNotFound() {
  return (
    <ErrorState error="not-found">
      <p>This spreadsheet may have been moved or deleted. Check the link or open another one.</p>
      <Button asChild>
        <Link href="/sheets">Back to spreadsheets</Link>
      </Button>
    </ErrorState>
  );
}

export function SheetsAccessNotice({
  offline,
  readOnly,
  offlineCopy,
}: {
  offline: boolean;
  readOnly: boolean;
  /** When this device stored the copy on screen; set only while showing that copy. */
  offlineCopy?: Date | undefined;
}) {
  if (!offline && !readOnly && !offlineCopy) return null;
  return (
    <div className="sht-access-notice" role="status">
      {offlineCopy ? (
        <p>
          Offline copy. You're viewing the version saved on this device on{" "}
          <time dateTime={offlineCopy.toISOString()}>
            {offlineCopy.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
          </time>
          . Reconnect to edit or to see newer changes.
        </p>
      ) : (
        <>
          {offline && <p>You're offline. Reconnect to load or share spreadsheets.</p>}
          {readOnly && <p>View only. Download a copy or ask the owner for Write access to edit.</p>}
        </>
      )}
    </div>
  );
}
