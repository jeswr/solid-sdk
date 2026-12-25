// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { type ReactNode, Suspense, useEffect } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { holdLink } from "../lib/held-link";
import { BookmarksProvider } from "../state/bookmarks-context";
import { Library } from "./library";

/** The app's own frame around what opening it comes to, so every way out stays on screen. */
function Boot({ children }: { children: ReactNode }) {
  return (
    <AppFrame app="bookmarks" sidebar={<div />}>
      <div className="bkm-page">
        <AppHeading>Bookmarks</AppHeading>
        {children}
      </div>
    </AppFrame>
  );
}
function SessionGate() {
  const state = usePodSessionState();
  if (state.status === "loading")
    return (
      <Boot>
        <LoadingSkeleton preset="list" label="Opening your bookmarks" />
      </Boot>
    );
  if (state.status === "error")
    return (
      <Boot>
        <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />
      </Boot>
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
      fallback={(retry) => (
        <Boot>
          <ErrorState error="unreachable" actions={{ retry }}>
            <p>Couldn't open your bookmark storage.</p>
          </ErrorState>
        </Boot>
      )}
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
