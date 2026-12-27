// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
import { type FocusEvent, useEffect, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { OFFLINE_PAGE } from "@/shell/sync/offline-words";
import {
  failureNotice,
  type PermissionsView,
  uncheckedNotice,
  visibleRows,
} from "../../lib/permissions/view";
import {
  type PermissionsBinding,
  readPermissionsView,
  savesData,
  technicalDetailsEnabled,
  usePermissions,
  writePermissionsView,
} from "../../state/permissions";
import { useRequestCaps, useRequests } from "../../state/requests";
import { useHomeSession } from "../home-app";
import { HomeAgentPermissions } from "./home-agent-permissions";
import { PermissionAccessRow } from "./permission-access";
import { ProfileRepair } from "./profile-repair";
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

/** Finish a check that stopped early, without being asked. Leaving the page stops it. */
function useCheckRest({
  truncated,
  thorough,
  checking,
  online,
  busy,
  checkRest,
}: PermissionsBinding) {
  const due = truncated && !thorough && !checking && online && !busy;
  useEffect(() => {
    if (due && !savesData()) void checkRest(true);
  }, [due, checkRest]);
}

export function PermissionNotices({ binding }: { binding: PermissionsBinding }) {
  const { storageUrl } = useHomeSession();
  useCheckRest(binding);
  const waiting = binding.checking || !binding.online;
  return (
    <>
      {!binding.online && (
        <p role="status" className="hm-permission-notice">
          {binding.rows.length
            ? "You're offline. Showing saved copies. Reconnect to change access."
            : "You're offline."}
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
              ? "Still checking the rest of your pod. There may be more to come."
              : uncheckedNotice(binding.unchecked, storageUrl)}
          </p>
          {!binding.checking && (
            <Button
              variant="outline"
              disabled={!binding.online}
              onClick={() => void binding.checkRest()}
            >
              Check the rest
            </Button>
          )}
        </div>
      )}
      {binding.openToAll && (
        <p role="status" className="hm-permission-notice">
          Your storage lets anyone read everything in it, whatever you choose here. Only the people
          who run it can change that.
        </p>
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

/** Nothing could be read: without a connection that is all there is to say. */
export function PermissionsUnread({ binding }: { binding: PermissionsBinding }) {
  const retry = () => void binding.refresh();
  return binding.online ? (
    <ErrorState error="unreachable" actions={{ retry }} />
  ) : (
    <EmptyState variant="not-available-offline" body={OFFLINE_PAGE} onRetry={retry} />
  );
}

/** After the card that held focus is gone, focus the next one, or the page's heading. */
function useFocusAfterRemoval(keys: readonly string[]) {
  const list = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const held = useRef<{ key: string; index: number }>(undefined);
  const present = keys.join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the cards change
  useEffect(() => {
    const last = held.current;
    if (!last || keys.includes(last.key)) return;
    held.current = undefined;
    // Focus that has moved on stays where the person put it.
    if (document.activeElement && document.activeElement !== document.body) return;
    const triggers =
      list.current?.querySelectorAll<HTMLButtonElement>(".su-permission-trigger") ?? [];
    (triggers[Math.min(last.index, triggers.length - 1)] ?? heading.current)?.focus();
  }, [present]);
  const onFocusCapture = (event: FocusEvent<HTMLElement>) => {
    const card = event.target.closest(".hm-permission-card");
    // A question about a card is outside it, and still about that card.
    const index = card && list.current ? [...list.current.children].indexOf(card) : -1;
    if (keys[index] !== undefined) held.current = { key: keys[index], index };
  };
  return { list, heading, onFocusCapture };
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
  const session = useHomeSession();
  return (
    <AccountPermissions
      key={JSON.stringify([session.webId, session.storageUrl])}
      session={session}
    />
  );
}

function AccountPermissions({ session }: { session: ReturnType<typeof useHomeSession> }) {
  const binding = usePermissions();
  const caps = useRequestCaps();
  const preferences = usePermissionPreferences();
  // Reloading replaces the rows. Remember which ones were open, never their old access details.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  function expand(key: string, open: boolean) {
    setExpanded((current) => {
      const next = new Set(current);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  }
  const [tab, setTab] = useState("people");
  const [search, setSearch] = useState("");
  const [agentMatches, setAgentMatches] = useState(false);
  const focus = useFocusAfterRemoval(
    visibleRows(binding.rows, tab === "apps" ? "apps" : "people", search, session.storageUrl).map(
      (row) => row.key,
    ),
  );
  return (
    <div className="hm-page hm-permissions-page">
      <header>
        <AppHeading ref={focus.heading} tabIndex={-1}>
          Permissions
        </AppHeading>
        <p className="hm-permission-muted">Who can see or change the data in your pod.</p>
      </header>
      <ProfileRepair session={session} check={binding.busy} />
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
                <PermissionsUnread binding={binding} />
              ) : rows.length ? (
                <div
                  className="hm-permission-list"
                  ref={focus.list}
                  onFocusCapture={focus.onFocusCapture}
                >
                  {rows.map((row) => (
                    <PermissionAccessRow
                      key={row.key}
                      row={row}
                      expansion={{
                        open: expanded.has(row.key),
                        change: (open) => expand(row.key, open),
                      }}
                      binding={binding}
                      storage={session.storageUrl}
                      webId={session.webId}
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
