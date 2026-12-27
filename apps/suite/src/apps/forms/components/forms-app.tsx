// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, EmptyState, ErrorState, LoadingSkeleton, Toaster } from "@jeswr/suite-ui";
import { ClipboardList, FileText, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/offline-provider";
import { formHref, formParam, TRASH } from "../lib/form-url";
import { FormsProvider, useForms } from "./forms-context";
import { useMakeForm } from "./use-make-form";

function Sidebar() {
  const { entries, library } = useForms();
  const params = useSearchParams();
  const open = params.get("form");
  const inTrash = !open && params.get("view") === "trash";
  const { make, making } = useMakeForm();
  const folder = library?.store.formsFolder ?? "";
  return (
    <div className="fm-sidebar">
      <Button disabled={!library || !!making} onClick={() => void make()}>
        <Plus size={16} aria-hidden="true" /> New form
      </Button>
      <nav aria-label="Forms">
        <Link href="/forms" aria-current={open || inTrash ? undefined : "page"}>
          <ClipboardList size={18} aria-hidden="true" />
          All forms
        </Link>
        {entries.length > 0 && (
          <ul>
            {entries.slice(0, 12).map(({ url, model }) => (
              <li key={url}>
                <Link
                  href={formHref(url, folder)}
                  aria-current={open === formParam(url, folder) ? "page" : undefined}
                >
                  <FileText size={18} aria-hidden="true" />
                  <span dir="auto">{model.label ?? "Untitled form"}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link href={TRASH} aria-current={inTrash ? "page" : undefined}>
          <Trash2 size={18} aria-hidden="true" />
          Trash
        </Link>
      </nav>
    </div>
  );
}

function OpeningForms() {
  return (
    <AppFrame app="forms" sidebar={null}>
      <LoadingSkeleton label="Opening your forms…" />
    </AppFrame>
  );
}
function OwnForms({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  const connection = useConnectionState();
  if (state.status === "loading") return <OpeningForms />;
  if (state.status === "error")
    return (
      <AppFrame app="forms" sidebar={null}>
        <ErrorState error="unknown" actions={{ retry: () => location.reload() }} />
      </AppFrame>
    );
  if (state.status === "signed-out")
    return (
      <AppFrame app="forms" sidebar={null}>
        <EmptyState title="Sign in to open Forms" body="Your forms are kept in your own storage." />
      </AppFrame>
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
      <Toaster fallback />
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
        <Suspense fallback={<OpeningForms />}>
          <OwnForms>{children}</OwnForms>
        </Suspense>
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
