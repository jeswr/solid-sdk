// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { Button, EmptyState, ErrorState } from "@jeswr/suite-ui";
import { Table2 } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export function SheetsEmpty({ query, onClear }: { query: string; onClear: () => void }) {
  return query ? (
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
  message,
  children,
}: {
  onRetry: () => void;
  offline: boolean;
  message: string;
  /** Extra recovery, such as consent to open a shared workbook with the account. */
  children?: ReactNode;
}) {
  return (
    <ErrorState error={offline ? "offline" : "unreachable"} actions={{ retry: onRetry }}>
      <p>{message}</p>
      {children}
      <Link href="/sheets">Back to spreadsheets</Link>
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
