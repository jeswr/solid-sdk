// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
"use client";

import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingSkeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroup,
  ToggleGroupItem,
} from "@jeswr/suite-ui";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import {
  failureNotice,
  type PermissionsView,
  uncheckedNotice,
  visibleRows,
} from "../../lib/permissions/view";
import {
  type PermissionsBinding,
  readPermissionsView,
  technicalDetailsEnabled,
  usePermissions,
  writePermissionsView,
} from "../../state/permissions";
import { useRequestCaps, useRequests } from "../../state/requests";
import { useHomeSession } from "../home-app";
import { HomeAgentPermissions } from "./home-agent-permissions";
import { PermissionAccessRow } from "./permission-access";
import { SigningKeys } from "./signing-keys";

export function usePermissionPreferences() {
  const [view, setView] = useState<PermissionsView>("overview");
  const [technical, setTechnical] = useState(false);
  useEffect(() => {
    const sync = () => {
      setView(readPermissionsView());
      setTechnical(technicalDetailsEnabled());
    };
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return {
    view,
    technical,
    changeView: (next: string) => {
      if (next === "overview" || next === "advanced") {
        setView(next);
        writePermissionsView(next);
      }
    },
  };
}

export function PermissionViewToggle({
  view,
  onChange,
}: {
  view: PermissionsView;
  onChange: (view: string) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      value={view}
      onValueChange={onChange}
      aria-label="Permission view"
      variant="outline"
    >
      <ToggleGroupItem value="overview">Overview</ToggleGroupItem>
      <ToggleGroupItem value="advanced">Advanced</ToggleGroupItem>
    </ToggleGroup>
  );
}

export function PermissionNotices({ binding }: { binding: PermissionsBinding }) {
  const { storageUrl } = useHomeSession();
  const waiting = binding.checking || !binding.online;
  return (
    <>
      {!binding.online && (
        <p role="status" className="hm-permission-notice">
          Showing saved copies. Reconnect to change access.
        </p>
      )}
      {binding.failures.length > 0 && (
        <div className="hm-permission-notice">
          <p role="status">{failureNotice(binding.failures, storageUrl)}</p>
          <Button variant="outline" disabled={waiting} onClick={() => void binding.refresh()}>
            Retry
          </Button>
        </div>
      )}
      {binding.truncated && (
        <div className="hm-permission-notice">
          <p role="status">
            {binding.checking
              ? "Checking the rest of your pod…"
              : uncheckedNotice(binding.unchecked, storageUrl)}
          </p>
          <Button variant="outline" disabled={waiting} onClick={() => void binding.checkRest()}>
            Check the rest
          </Button>
        </div>
      )}
      {binding.recordsUntrusted && (
        <p role="status" className="hm-permission-muted">
          Your access records folder (settings/access-records/) couldn't be confirmed as private, so
          purposes and end dates from it aren't shown.
        </p>
      )}
    </>
  );
}

/**
 * Requests is a route, not a tab panel: it sits beside the tablist so arrow keys never
 * land on a tab without a panel. HM-08 supplies the pending count.
 */
export function RequestsLink({ pending = 0 }: { pending?: number }) {
  return (
    <Link className="hm-permission-requests" href="/permissions/requests">
      Requests
      {pending > 0 && (
        <span className="hm-permission-count">
          {pending}
          <span className="sr-only"> pending</span>
        </span>
      )}
    </Link>
  );
}

/** Answered requests and the approvals still in place; a route beside Requests. */
export function HistoryLink() {
  return (
    <Link className="hm-permission-requests" href="/permissions/history">
      History
    </Link>
  );
}

/** The Requests link with the live pending count; mounted only when requests are available. */
function PendingRequestsLink() {
  // Unreadable inbox items can't be answered, so they are never counted as pending.
  const { pending } = useRequests();
  return <RequestsLink pending={pending.length} />;
}

export function PermissionsPage() {
  const binding = usePermissions();
  const caps = useRequestCaps();
  const session = useHomeSession();
  const preferences = usePermissionPreferences();
  const [tab, setTab] = useState("people");
  const [search, setSearch] = useState("");
  const [agentMatches, setAgentMatches] = useState(false);
  return (
    <div className="hm-page hm-permissions-page">
      <header>
        <AppHeading>Permissions</AppHeading>
        <p className="hm-permission-muted">Who can see or change the data in your pod.</p>
      </header>
      <Tabs value={tab} onValueChange={setTab}>
        <div className="hm-permission-toolbar">
          <TabsList aria-label="Permissions" variant="line">
            <TabsTrigger value="people">People</TabsTrigger>
            <TabsTrigger value="apps">Apps</TabsTrigger>
          </TabsList>
          {caps.accessRequests && <PendingRequestsLink />}
          {caps.accessRequests && <HistoryLink />}
          <Input
            className="hm-permission-search"
            aria-label="Search permissions"
            placeholder="Search people, items or data types"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <PermissionViewToggle view={preferences.view} onChange={preferences.changeView} />
        </div>
        <PermissionNotices binding={binding} />
        {(["people", "apps"] as const).map((kind) => {
          const rows = visibleRows(binding.rows, kind, search, session.storageUrl);
          return (
            <TabsContent key={kind} value={kind}>
              {kind === "apps" && (
                <HomeAgentPermissions rules search={search} onMatchChange={setAgentMatches} />
              )}
              {binding.status === "loading" ? (
                <LoadingSkeleton preset="list" count={5} label="Loading permissions" />
              ) : binding.status === "error" ? (
                <ErrorState error="unreachable" actions={{ retry: () => void binding.refresh() }} />
              ) : rows.length ? (
                <div className="hm-permission-list">
                  {rows.map((row) => (
                    <PermissionAccessRow
                      key={row.key}
                      row={row}
                      binding={binding}
                      storage={session.storageUrl}
                      view={preferences.view}
                      technical={preferences.technical}
                    />
                  ))}
                </div>
              ) : kind === "apps" && agentMatches ? null : search.trim() ? (
                <EmptyState
                  variant="filtered-empty"
                  query={search}
                  onClearFilters={() => setSearch("")}
                />
              ) : kind === "apps" ? null : (
                <EmptyState
                  title={
                    kind === "people"
                      ? "You haven't shared anything yet."
                      : "No apps have access to your pod."
                  }
                  body={kind === "people" ? "Share from any item's menu." : ""}
                />
              )}
            </TabsContent>
          );
        })}
      </Tabs>
      <SigningKeys />
    </div>
  );
}
