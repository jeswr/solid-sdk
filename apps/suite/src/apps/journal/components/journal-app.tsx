// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { type ReactNode, Suspense, useEffect } from "react";
import { NO_ACCESS } from "@/lib/bin";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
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
          <ErrorState
            error={message === NO_ACCESS ? "forbidden" : "unreachable"}
            actions={retry ? { retry } : {}}
          >
            {message === NO_ACCESS ? (
              <Button variant="outline" onClick={retry}>
                Try again
              </Button>
            ) : (
              <p>
                We couldn't open your private journal. Check your connection and that Journal
                storage is private.
              </p>
            )}
            {message && message !== NO_ACCESS && <p>{message}</p>}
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
export function JournalApp({ children }: { children: ReactNode }) {
  const accounts = useOptionalAccounts();
  // Signing out removes the account's drafts from any app (`AppDraftCleanup`). This, outside the
  // session guard that hides its children on sign-out, catches a sign-out cut short.
  useEffect(() => {
    if (!accounts || accounts.status === "loading") return;
    purgeDrafts(
      () => localStorage,
      (webId) => accounts.accounts.some((account) => account.webId === webId),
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
