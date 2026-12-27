// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { CalendarRange, Database, LayoutDashboard, RefreshCw, Scale } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { PodSessionProvider } from "@/lib/session/pod-session";
import { useDateFormat } from "@/lib/use-date-format";
import { AppFrame, AppHeading, AppSessionGuard, PodSessionGate } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { InsightsProvider, useInsights } from "../state/insights-context";

const views = [
  ["/insights", "Overview", LayoutDashboard],
  ["/insights/trends", "Trends", CalendarRange],
  ["/insights/explore", "Compare", Scale],
  ["/insights/sources", "Sources", Database],
] as const;
/** The heading the page will have, so that it doesn't change once the records are in. */
function OpeningHeading() {
  const pathname = useRoutePathname();
  return <AppHeading>{views.find(([href]) => href === pathname)?.[1] ?? "Insights"}</AppHeading>;
}
function Navigation() {
  const pathname = useRoutePathname();
  return (
    <nav className="ins-sidebar" aria-label="Insights">
      <ul>
        {views.map(([href, label, Icon]) => (
          <li key={href}>
            <Link href={href} aria-current={pathname === href ? "page" : undefined}>
              <Icon size={18} aria-hidden="true" />
              {label}
            </Link>
          </li>
        ))}
      </ul>
      <p className="ins-muted">
        Worked out in this browser. Insights reads your records and never changes them.
      </p>
    </nav>
  );
}
function Frame({ children }: { children: ReactNode }) {
  const { status, refresh, refreshing, sources, now, stale } = useInsights();
  const { formatTime, formatDateTime } = useDateFormat();
  const read =
    now.toDateString() === new Date().toDateString() ? formatTime(now) : formatDateTime(now);
  const connection = useConnectionState();
  const canRefresh = connection === "online" && !refreshing;
  const unread = sources.filter((s) => s.status === "error").map((s) => s.label);
  return (
    <AppFrame
      app="insights"
      sidebar={<Navigation />}
      actions={
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            if (canRefresh) refresh();
          }}
          disabled={!canRefresh}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {refreshing ? "Refreshing…" : "Refresh"}
        </Button>
      }
    >
      <div className="ins-page">
        {connection !== "online" && (
          <p role="status" className="ins-notice">
            {status === "ready"
              ? `You're offline. You can explore what is already loaded here, read at ${read}.`
              : "You're offline. Insights can read your apps once you're connected."}
          </p>
        )}
        {connection !== "online" && status !== "ready" ? (
          <OpeningHeading />
        ) : status === "loading" ? (
          <>
            <OpeningHeading />
            <LoadingSkeleton preset="grid" label="Reading your records" />
          </>
        ) : status === "error" && sources.some((s) => s.denied) ? (
          <>
            <OpeningHeading />
            <ErrorState
              error="forbidden"
              body="Check that this account has access, then refresh."
            />
          </>
        ) : status === "error" ? (
          <ErrorState error="unreachable" actions={{ retry: refresh }}>
            <p>We couldn't read any of your apps. Check your connection, then try again.</p>
          </ErrorState>
        ) : (
          <>
            {connection === "online" && unread.length > 0 && (
              <p className="ins-notice" role="status">
                {new Intl.ListFormat().format(unread)} couldn't be read, so{" "}
                {unread.length === 1 ? "it isn't" : "they aren't"} included.{" "}
                <Link href="/insights/sources">See sources</Link>
              </p>
            )}
            {stale && connection === "online" && !refreshing && (
              <p className="ins-notice" role="alert">
                Couldn't refresh. This is what was read at {read}.{" "}
                <button type="button" onClick={refresh}>
                  Try again
                </button>
              </p>
            )}
            {children}
            {connection === "online" && (
              <p className="ins-muted" role="status">
                {refreshing ? "Reading your apps again…" : `Read at ${read}.`}
              </p>
            )}
          </>
        )}
      </div>
    </AppFrame>
  );
}
function SessionGate({ children }: { children: ReactNode }) {
  return (
    <PodSessionGate
      loading={
        <div className="ins-page">
          <OpeningHeading />
          <LoadingSkeleton preset="grid" label="Opening Insights" />
        </div>
      }
      signedOut={
        <div className="ins-page">
          <AppHeading>Insights</AppHeading>
          <p role="status">Sign in to explore your patterns.</p>
        </div>
      }
      error={() => (
        <div className="ins-page">
          <AppHeading>Can't open Insights</AppHeading>
          <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />
        </div>
      )}
    >
      {(session) => (
        <InsightsProvider key={`${session.webId}\u0000${session.storageUrl}`} session={session}>
          <Frame>{children}</Frame>
        </InsightsProvider>
      )}
    </PodSessionGate>
  );
}

export function InsightsApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionGate>{children}</SessionGate>
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
