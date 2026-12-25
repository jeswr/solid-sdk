// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, Toaster, TooltipProvider } from "@jeswr/suite-ui";
import Link from "next/link";
import { lazy, Suspense, useEffect } from "react";
import { toastFailure } from "@/lib/load-failure";
import { decodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { usePodSessionState } from "@/lib/session/pod-session";
import { DocsError, DocumentSkeleton } from "./common";
import { DocumentList } from "./document-list";

const opening = (
  <main id="main-content">
    <DocumentSkeleton />
  </main>
);
const DocumentEditor = lazy(async () => {
  try {
    return { default: (await import("./document-editor")).DocumentEditor };
  } catch (cause) {
    const title = "We couldn't open the editor.";
    return {
      default: function MissingEditor() {
        useEffect(() => toastFailure(cause, title), []);
        return (
          <main id="main-content">
            <DocsError title={title}>
              <Button onClick={() => location.reload()}>Reload</Button>
            </DocsError>
          </main>
        );
      },
    };
  }
});

export function DocsWorkspace() {
  const state = usePodSessionState();
  // The native export uses trailing-slash URLs.
  const pathname = useRoutePathname();
  if (state.status === "loading") return opening;
  // Native builds start signed out until native sign-in lands.
  if (state.status === "signed-out")
    return (
      <main id="main-content">
        <p role="status">Sign in to open your Docs</p>
      </main>
    );
  if (state.status === "error")
    return (
      <main id="main-content">
        <DocsError title="We couldn't open your workspace">
          <Link href="/docs">Retry</Link>
        </DocsError>
      </main>
    );
  let resource: string | undefined;
  // `/docs/d/[ref]/history` opens the same document with version history as the page.
  const historyRoute = /^\/docs\/d\/[^/]+\/history$/.test(pathname);
  if (pathname.startsWith("/docs/d/")) {
    try {
      resource = decodeRef(
        pathname.slice("/docs/d/".length, historyRoute ? -"/history".length : undefined),
      );
    } catch {
      return null;
    }
  }
  return (
    <TooltipProvider>
      <Toaster />
      {pathname === "/docs" ? (
        <DocumentList session={state.session} />
      ) : (
        <Suspense fallback={opening}>
          <DocumentEditor session={state.session} resource={resource} historyRoute={historyRoute} />
        </Suspense>
      )}
    </TooltipProvider>
  );
}
