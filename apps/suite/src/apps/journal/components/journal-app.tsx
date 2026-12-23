// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { type ReactNode, Suspense, useEffect } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { onBeforeSignOut } from "@/shell/session/sign-out-cleanup";
import { purgeDrafts } from "../lib/drafts";
import { JournalProvider } from "../state/journal-context";
import { PrivacyRepair } from "./privacy-repair";

function Boot({
  error,
  retry,
  makePrivate,
  message,
}: {
  error: boolean;
  retry?: () => void;
  makePrivate?: () => void;
  message?: string;
}) {
  return (
    <AppFrame app="journal" sidebar={<div />}>
      <div className="jn-page">
        <AppHeading>Journal</AppHeading>
        {error ? (
          <ErrorState error="unreachable" actions={retry ? { retry } : {}}>
            <p>
              We couldn't open your private journal. Check your connection and that Journal storage
              is private.
            </p>
            {message && <p>{message}</p>}
            {makePrivate && <PrivacyRepair makePrivate={makePrivate} />}
          </ErrorState>
        ) : (
          <LoadingSkeleton preset="list" label="Opening your journal" />
        )}
      </div>
    </AppFrame>
  );
}
function SessionGate({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  if (state.status === "loading") return <Boot error={false} />;
  if (state.status === "error") return <Boot error />;
  if (state.status === "signed-out")
    return (
      <div className="jn-page">
        <p>Sign in to open your journal.</p>
      </div>
    );
  return (
    <JournalProvider
      key={`${state.session.webId}:${state.session.storageUrl}`}
      session={state.session}
      fallback={(error, retry, makePrivate, message) => (
        <Boot
          error={error}
          retry={retry}
          {...(makePrivate ? { makePrivate } : {})}
          {...(message ? { message } : {})}
        />
      )}
    >
      <Suspense>{children}</Suspense>
    </JournalProvider>
  );
}
// Once Journal has been open, signing out from any app on this page removes its drafts first.
if (typeof window !== "undefined")
  onBeforeSignOut(async ({ webId, storageUrl }) =>
    purgeDrafts(
      () => localStorage,
      (draft) => draft.webId !== webId || draft.storageUrl !== storageUrl,
    ),
  );

export function JournalApp({ children }: { children: ReactNode }) {
  const accounts = useOptionalAccounts();
  // This sits outside the session guard, which hides its children on sign-out. It also removes
  // the drafts of accounts that signed out while Journal was closed or in another tab.
  useEffect(() => {
    if (!accounts || accounts.status === "loading") return;
    purgeDrafts(
      () => localStorage,
      (draft) =>
        accounts.accounts.some(
          (account) => account.webId === draft.webId && account.storageUrl === draft.storageUrl,
        ),
    );
  }, [accounts]);
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionGate>{children}</SessionGate>
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
