// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { EmptyState, ErrorState, LoadingSkeleton, Toaster } from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { leavingNeedsWarning } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/offline-provider";
import { FormsProvider, useForms } from "./forms-context";

function Sidebar() {
  const { entries, library } = useForms();
  const params = useSearchParams();
  const open = params.get("form");
  const name = (url: string) => (library ? url.slice(library.store.formsFolder.length) : url);
  return (
    <nav className="fm-sidebar" aria-label="Forms">
      <Link href="/forms" aria-current={open ? undefined : "page"}>
        All forms
      </Link>
      {entries.length > 0 && (
        <ul>
          {entries.slice(0, 12).map(({ url, model }) => (
            <li key={url}>
              <Link
                href={`/forms?form=${encodeURIComponent(name(url))}`}
                aria-current={open === name(url) ? "page" : undefined}
              >
                {model.label ?? "Untitled form"}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

function OwnForms({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  const connection = useConnectionState();
  if (state.status === "loading") return <LoadingSkeleton label="Opening your forms…" />;
  if (state.status === "error") return <ErrorState error="unknown" />;
  if (state.status === "signed-out")
    return (
      <EmptyState title="Sign in to open Forms" body="Your forms are kept in your own storage." />
    );
  const { session } = state;
  return (
    <FormsProvider key={`${session.mode}:${session.webId}:${session.storageUrl}`} session={session}>
      <AppFrame app="forms" sidebar={<Sidebar />}>
        <div className="fm-page">
          {connection !== "online" && (
            <p role="status" className="fm-notice">
              You're offline. Keep this page open: changes are saved when you're back.
            </p>
          )}
          {children}
        </div>
      </AppFrame>
      <Toaster fallback position="bottom-center" />
    </FormsProvider>
  );
}

/**
 * Answering someone's form needs no account, so that one page stands outside the sign-in guard and
 * the app's own navigation. Everything else is the person's own forms.
 */
export function FormsApp({ children }: { children: ReactNode }) {
  const answering = useRoutePathname() === "/forms/f";
  if (answering)
    return (
      <PodSessionProvider>
        <main id="main-content" className="fm-page fm-fill">
          <Suspense fallback={<LoadingSkeleton label="Opening form…" />}>{children}</Suspense>
        </main>
      </PodSessionProvider>
    );
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <Suspense fallback={<LoadingSkeleton label="Opening your forms…" />}>
          <OwnForms>{children}</OwnForms>
        </Suspense>
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
