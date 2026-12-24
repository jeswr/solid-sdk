// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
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

/** Why a spreadsheet can't be edited here, when the plain "view only" would not say enough. */
export type ViewOnlyReason = "own" | "viewer" | "maybe-editor" | "unsent" | "lost";
const VIEW_ONLY: Record<ViewOnlyReason, string> = {
  own: "View only. Your account can read this spreadsheet but not change it.",
  viewer: "View only. You can read, copy and download it. Ask its owner if you need to edit.",
  "maybe-editor": "View only. If its owner made you an editor, open it with your account to edit.",
  unsent:
    "This device has changes of yours that its owner's storage never received. They're shown here: open it with your account to send them, or keep them in a copy of your own.",
  lost: "You can't edit this spreadsheet any more, so your latest changes aren't saved. They're still here: keep them in a copy of your own, or download them.",
};

export function SheetsAccessNotice({
  offline,
  readOnly,
  reason = "own",
  offlineCopy,
  from,
  children,
}: {
  offline: boolean;
  readOnly: boolean;
  reason?: ViewOnlyReason;
  /** When this device stored the copy on screen; set only while showing that copy. */
  offlineCopy?: Date | undefined;
  /** Whose spreadsheet this is, when it is someone else's: the pod chose the name, not the host. */
  from?: { host: string; owner?: string | undefined } | undefined;
  /** What the person can do about it. */
  children?: ReactNode;
}) {
  if (!offline && !readOnly && !offlineCopy && !from) return null;
  return (
    <div
      className="sht-access-notice"
      role={reason === "lost" || reason === "unsent" ? "alert" : "status"}
    >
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
          {from && (
            <p>
              From{" "}
              <strong>
                <bdi>{from.owner ?? from.host}</bdi>
              </strong>
              {from.owner && ` (${from.host})`}.{!readOnly && " Your changes go to their copy."}
            </p>
          )}
          {readOnly && <p>{VIEW_ONLY[reason]}</p>}
          {readOnly && children}
        </>
      )}
    </div>
  );
}
