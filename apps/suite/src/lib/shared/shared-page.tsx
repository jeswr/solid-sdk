// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { EmptyState, FilterChips, LoadingSkeleton, toast, toastDurations } from "@jeswr/suite-ui";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useHomeSession } from "@/apps/home/components/home-app";
import { AppHeading } from "@/shell/app-frame";
import { canHaveInbox } from "./inbox-change";
import { InboxOffer } from "./inbox-offer";
import { appLabel, sharedApps } from "./items";
import { rowName, SharedList } from "./shared-list";
import { SharedFailure, SharedTruncated } from "./shared-status";
import { useSharedItems } from "./use-shared-items";

export function SharedPage() {
  const session = useHomeSession();
  const data = useSharedItems(session);
  const initialApp = useSearchParams().get("app");
  const queryApps = initialApp && sharedApps.some((app) => app === initialApp) ? [initialApp] : [];
  const [filter, setFilter] = useState({ query: initialApp, apps: queryApps });
  const apps = filter.query === initialApp ? filter.apps : queryApps;
  const items = data.items.filter((item) => !apps.length || apps.includes(item.app));
  // Removing the last row unmounts the list, so focus goes to what replaces it.
  const [emptied, setEmptied] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (emptied) content.current?.focus();
  }, [emptied]);
  const remove = (url: string) => {
    const name = rowName(items.find((item) => item.url === url) as (typeof items)[number]);
    const undoable = data.remove(url);
    if (items.length === 1) setEmptied((count) => count + 1);
    toast(`Removed ${name} from Shared with me`, {
      ...(undoable
        ? {
            duration: toastDurations.undo,
            action: { label: "Undo", onClick: () => data.restore(url) },
          }
        : {}),
    });
  };
  return (
    <div className="hm-page shared-page">
      <AppHeading>Shared with me</AppHeading>
      <p className="hm-muted">
        Everything people have shared with you, across your apps, newest first.
      </p>
      {data.noInbox && canHaveInbox(session) ? <InboxOffer session={session} /> : null}
      <FilterChips
        label="Filter shared items by app"
        options={sharedApps.map((id) => ({ id, label: appLabel(id) }))}
        value={apps}
        onChange={(apps) => setFilter({ query: initialApp, apps })}
        resultCount={items.length}
      />
      {data.failure ? <SharedFailure failure={data.failure} retry={data.refresh} /> : null}
      {data.truncated ? <SharedTruncated limit={data.truncated.limit} /> : null}
      <div ref={content} tabIndex={-1} className="shared-content">
        {data.loading ? (
          <LoadingSkeleton preset="list" count={4} label="Loading shared items" />
        ) : items.length ? (
          <SharedList items={items} storageUrl={data.storageUrl} remove={remove} />
        ) : data.failure ? null : (
          <EmptyState
            title={apps.length ? "No shared items for these apps" : "Nothing shared with you yet"}
            body="Shared announcements and links you've opened will appear here."
          />
        )}
      </div>
    </div>
  );
}
