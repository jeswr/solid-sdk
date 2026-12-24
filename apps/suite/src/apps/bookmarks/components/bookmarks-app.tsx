// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { Suspense, useEffect } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { holdLink } from "../lib/held-link";
import { BookmarksProvider } from "../state/bookmarks-context";
import { Library } from "./library";

function SessionGate() {
  const state = usePodSessionState();
  if (state.status === "loading")
    return (
      <div className="bkm-page">
        <AppHeading>Opening Bookmarks</AppHeading>
        <LoadingSkeleton preset="list" />
      </div>
    );
  if (state.status === "error")
    return (
      <div className="bkm-page">
        <AppHeading>Bookmarks</AppHeading>
        <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />
      </div>
    );
  if (state.status === "signed-out")
    return (
      <div className="bkm-page">
        <AppHeading>Bookmarks</AppHeading>
        <p role="status">Sign in to open your bookmarks.</p>
      </div>
    );
  return (
    <BookmarksProvider
      key={`${state.session.mode}:${state.session.webId}:${state.session.storageUrl}`}
      session={state.session}
    >
      <Suspense>
        <Library />
      </Suspense>
    </BookmarksProvider>
  );
}
export function BookmarksApp() {
  // Outside the session guard, which sends a signed-out person to the sign-in page.
  useEffect(() => holdLink(location.hash), []);
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionGate />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
