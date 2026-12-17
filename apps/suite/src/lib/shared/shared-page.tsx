// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, EmptyState, FilterChips, LoadingSkeleton } from "@jeswr/suite-ui";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useHomeSession } from "@/apps/home/components/home-app";
import { AppHeading } from "@/shell/app-frame";
import { appLabel, sharedApps } from "./items";
import { rowName, SharedList } from "./shared-list";
import { SharedFailure, SharedTruncated } from "./shared-status";
import { useSharedItems } from "./use-shared-items";

export function SharedPage() {
  const data = useSharedItems(useHomeSession());
  const initialApp = useSearchParams().get("app");
  const queryApps = initialApp && sharedApps.some((app) => app === initialApp) ? [initialApp] : [];
  const [filter, setFilter] = useState({ query: initialApp, apps: queryApps });
  const apps = filter.query === initialApp ? filter.apps : queryApps;
  const items = data.items.filter((item) => !apps.length || apps.includes(item.app));
  // Each removal is a new keyed message, so a repeated removal is announced again (504-F9).
  const [removed, setRemoved] = useState<{ count: number; text: string; undo?: string }>({
    count: 0,
    text: "",
  });
  const status = useRef<HTMLDivElement>(null);
  // Removing the last row unmounts the list: focus goes to the message and its Undo.
  const emptied = useRef(false);
  useEffect(() => {
    if (removed.count && emptied.current) status.current?.focus();
    emptied.current = false;
  }, [removed]);
  return (
    <div className="hm-page shared-page">
      <AppHeading>Shared with me</AppHeading>
      <p className="hm-muted">Everything people have shared with you, across your apps.</p>
      <FilterChips
        label="Filter shared items by app"
        options={sharedApps.map((id) => ({ id, label: appLabel(id) }))}
        value={apps}
        onChange={(apps) => setFilter({ query: initialApp, apps })}
        resultCount={items.length}
      />
      <p className="hm-muted">
        Newest first. Resource origins are shown first. Announcement senders and roles are
        unverified.
      </p>
      {data.failure ? <SharedFailure failure={data.failure} retry={data.refresh} /> : null}
      {data.truncated ? <SharedTruncated limit={data.truncated.limit} /> : null}
      {data.loading ? (
        <LoadingSkeleton preset="list" count={4} label="Loading shared items" />
      ) : items.length ? (
        <SharedList
          items={items}
          storageUrl={data.storageUrl}
          remove={(url) => {
            const name = rowName(items.find((item) => item.url === url) as (typeof items)[number]);
            const undoable = data.remove(url);
            emptied.current = items.length === 1;
            setRemoved((previous) => ({
              count: previous.count + 1,
              text: `Removed ${name} from Shared with me`,
              ...(undoable ? { undo: url } : {}),
            }));
          }}
        />
      ) : data.failure ? null : (
        <EmptyState
          title={apps.length ? "No shared items for these apps" : "Nothing shared with you yet"}
          body="Shared announcements and links you've opened will appear here."
        />
      )}
      <div ref={status} tabIndex={-1} className="shared-removed">
        <p role="status" aria-live="polite">
          <span key={removed.count}>{removed.text}</span>
        </p>
        {removed.undo ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const url = removed.undo as string;
              data.restore(url);
              setRemoved((previous) => ({
                count: previous.count + 1,
                text: previous.text.replace(/^Removed (.*) from Shared with me$/, "Restored $1"),
              }));
            }}
          >
            Undo
          </Button>
        ) : null}
      </div>
    </div>
  );
}
