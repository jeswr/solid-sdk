// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@jeswr/suite-ui";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { isLoaded, type Row } from "../lib/client";
import { type CollectionMetadata, isComplete, isTruncated, MEMBER_LIMIT } from "../lib/collections";
import type { Query } from "../lib/hooks";

/** Nothing to show yet: what will appear here, and what to do next. */
export interface Empty {
  title: string;
  body: string;
  action?: ReactNode;
}
export function QueryRows<T>({
  query,
  empty,
  children,
}: {
  query: Query<Row<T>[]>;
  empty: string | Empty;
  children: (rows: T[]) => ReactNode;
}) {
  if (query.status === "loading") return <LoadingSkeleton preset="list" label="Loading" />;
  if (query.status === "error")
    return <ErrorState error="unreachable" actions={{ retry: query.reload }} />;
  const failed = query.data.filter((row) => !isLoaded(row));
  const nothing =
    typeof empty === "string"
      ? { title: empty, body: "What your agent adds will appear here." }
      : empty;
  return (
    <>
      <StaleNotice query={query} />
      <CollectionNotice rows={query.data} />
      {failed.length > 0 && (
        <div role="alert" className="agent-notice" data-tone="bad">
          <p>
            {failed.length === 1 ? "1 item" : `${failed.length} items`} couldn't be read, so this
            list isn't complete.
          </p>
          <Button variant="outline" onClick={query.reload}>
            Try again
          </Button>
        </div>
      )}
      {query.data.length === 0 ? (
        <EmptyState title={nothing.title} body={nothing.body} primaryAction={nothing.action} />
      ) : (
        children(query.data.filter(isLoaded<T>).map((row) => row.record))
      )}
    </>
  );
}
/** What is on screen stays there when it can't be read again, and says so. */
export function StaleNotice({ query }: { query: Query<unknown> }) {
  if (query.status !== "ready" || !query.failed) return null;
  return (
    <div role="status" className="agent-notice">
      <p>Couldn't check for anything newer.</p>
      <Button variant="outline" onClick={query.reload}>
        Try again
      </Button>
    </div>
  );
}
export function CollectionNotice({ rows }: { rows: readonly unknown[] }) {
  const metadata = rows as unknown as CollectionMetadata;
  if (!isComplete(rows)) return <p role="alert">{metadata.incompleteMessage}</p>;
  if (!isTruncated(rows)) return null;
  const shown = Math.min(rows.filter((row) => isLoaded(row as Row<unknown>)).length, MEMBER_LIMIT);
  return (
    <p role="status" className="agent-muted">
      {metadata.newest
        ? `Showing the newest ${shown}`
        : metadata.totalIsLowerBound
          ? `Showing ${shown}. Some accounts weren't checked, so there may be more.`
          : `Showing ${shown} of ${metadata.total}`}
    </p>
  );
}
export function DisabledAction({
  children,
  tip = "Set up approvals on this device first",
}: {
  children: ReactNode;
  tip?: string;
}) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus exposes the disabled action reason to keyboard users */}
          <span className="agent-disabled" tabIndex={0} title={tip}>
            <Button disabled>{children}</Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{tip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
export interface Back {
  href: string;
  label: string;
}
export function Screen({
  title,
  lead,
  back,
  actions,
  wide = false,
  children,
}: {
  title: string;
  lead?: ReactNode;
  back?: Back;
  /** Secondary controls that sit beside the title. */
  actions?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="agent-page" data-wide={wide || undefined}>
      <header className="agent-page-head">
        <div>
          {back && (
            <Link href={back.href} className="agent-back">
              <ChevronLeft className="suite-rtl-mirror" size={16} aria-hidden="true" />
              {back.label}
            </Link>
          )}
          <h1>{title}</h1>
          {lead && <p className="agent-muted">{lead}</p>}
        </div>
        {actions && <div className="agent-page-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}
export function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const media = matchMedia("(max-width: 767px)");
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return narrow;
}
/** One item: a page with a way back on wide screens, a sheet over its list on phones. */
export function DetailScreen({
  title,
  lead,
  back,
  className = "",
  children,
}: {
  title: string;
  lead?: ReactNode;
  back: Back;
  className?: string;
  children: ReactNode;
}) {
  const narrow = useNarrow();
  const router = useRouter();
  if (!narrow)
    return (
      <Screen title={title} lead={lead} back={back}>
        {children}
      </Screen>
    );
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) router.push(back.href);
      }}
    >
      <SheetContent side="bottom" className={`agent-app agent-detail-sheet ${className}`}>
        <SheetTitle asChild>
          <h1>{title}</h1>
        </SheetTitle>
        <SheetDescription asChild={lead !== undefined} className={lead ? undefined : "sr-only"}>
          {lead === undefined ? `Opened from ${back.label}` : <div>{lead}</div>}
        </SheetDescription>
        {children}
      </SheetContent>
    </Sheet>
  );
}
