// AUTHORED-BY Codex (GPT-6.1 Sol)
"use client";
import { EmptyState, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { Fragment, type ReactNode, useState } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { leavingNeedsWarning } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/offline-provider";
import { FormsProvider } from "../state/forms-context";

function SessionGate({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  const connection = useConnectionState();
  const onList = useRoutePathname() === "/forms";
  // The designer and the responses open over the list at the same address, so the link has to
  // start the list again rather than navigate.
  const [visit, setVisit] = useState(0);
  if (state.status === "loading") return <LoadingSkeleton label="Opening your pod…" />;
  if (state.status === "error") return <ErrorState error="unknown" />;
  if (state.status === "signed-out")
    return (
      <EmptyState title="Sign in to open Forms" body="Your forms and answers stay in your pod." />
    );
  return (
    <AppFrame
      app="forms"
      sidebar={
        <div className="fm-sidebar">
          <nav aria-label="Forms">
            <Link
              href="/forms"
              aria-current={onList ? "page" : undefined}
              onNavigate={(event) => {
                if (leavingNeedsWarning() && !window.confirm("Leave without saving your changes?"))
                  event.preventDefault();
                else if (onList) setVisit((value) => value + 1);
              }}
            >
              All forms
            </Link>
          </nav>
        </div>
      }
    >
      <div className="fm-page">
        {connection !== "online" && (
          <p role="status" className="fm-notice">
            You're offline. Keep this page open to preserve your draft; saving needs a connection.
          </p>
        )}
        {state.session.mode === "demo" && (
          <p className="fm-notice">Demo · Fictional forms and responses.</p>
        )}
        <FormsProvider
          key={`${state.session.mode}:${state.session.webId}:${state.session.storageUrl}`}
          session={state.session}
          unavailable={
            <EmptyState
              title="Forms is getting ready for your pod"
              body="The SHACL runtime connection is still being built. Explore Forms with a demo account for now."
            />
          }
        >
          <Fragment key={visit}>{children}</Fragment>
        </FormsProvider>
      </div>
    </AppFrame>
  );
}
export function FormsApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionGate>{children}</SessionGate>
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
