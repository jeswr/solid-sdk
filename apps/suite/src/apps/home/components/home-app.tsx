// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
"use client";

/**
 * The frame for Home, Permissions and Connect services (03-home-permissions).
 * Like Drive, it uses the shell account's injected fetch and shared frame;
 * standalone previews retain the interim frame and session adapter.
 */

import { Toaster } from "@jeswr/suite-ui";
import { usePathname } from "next/navigation";
import { createContext, type ReactNode, useContext } from "react";
import { type PodSession, PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { shownCounts } from "../lib/model/app-summaries";
import { DOMAINS, UNCATEGORISED } from "../lib/model/domains";
import { useDomainItems } from "../state/use-domain-items";
import { domainFromPath, HomeSidebar } from "./home-sidebar";
import { useDomainShortcuts } from "./use-domain-shortcuts";
import { useHomeLabels } from "./use-home-labels";

export const HomeSessionContext = createContext<PodSession | undefined>(undefined);

/** The signed-in session inside the Home frame; throws outside it. */
export function useHomeSession(): PodSession {
  useDateRefresh();
  const session = useContext(HomeSessionContext);
  if (!session) throw new Error("useHomeSession must be used inside <HomeApp>");
  return session;
}

function SessionGate({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  if (state.status === "loading") {
    return (
      <div className="hm-boot" role="status">
        Opening your pod…
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="hm-boot" role="alert">
        <AppHeading>Can't open your pod</AppHeading>
        <p>This browser couldn't open the demo pod's storage.</p>
      </div>
    );
  }
  // Native builds start signed out until native sign-in lands.
  if (state.status === "signed-out") {
    return (
      <div className="hm-boot">
        <AppHeading>Home</AppHeading>
        <p role="status">Sign in to open your pod</p>
      </div>
    );
  }
  const { webId, storageUrl } = state.session;
  return (
    // What is open belongs to one account: a file chosen in Connect never moves to another.
    <HomeFrame key={JSON.stringify([webId, storageUrl])} session={state.session}>
      {children}
    </HomeFrame>
  );
}

/** The page's own name, for the tab, history and Recent; undefined for Home itself. */
export function pageName(
  pathname: string,
  domainName: ReturnType<typeof useHomeLabels>["domain"],
): string | undefined {
  if (pathname === "/shared") return "Shared with me";
  if (pathname.startsWith("/connect")) return "Connect services";
  if (pathname.startsWith("/permissions/requests")) return "Requests";
  if (pathname.startsWith("/permissions/history")) return "History";
  if (pathname.startsWith("/permissions")) return "Permissions";
  const id = domainFromPath(pathname);
  const domain = [...DOMAINS, UNCATEGORISED].find((entry) => entry.id === id);
  return domain && domainName(domain);
}

function HomeFrame({ session, children }: { session: PodSession; children: ReactNode }) {
  const { counts, apps } = useDomainItems(session);
  const pathname = usePathname();
  useDomainShortcuts(pathname);
  const labels = useHomeLabels();
  return (
    <HomeSessionContext value={session}>
      <AppFrame
        app={pathname.startsWith("/permissions") ? "permissions" : "home"}
        pageTitle={pageName(pathname, labels.domain)}
        sidebar={<HomeSidebar counts={shownCounts(counts, apps)} />}
      >
        {children}
      </AppFrame>
    </HomeSessionContext>
  );
}

export function HomeApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionGate>{children}</SessionGate>
        <Toaster position="bottom-center" />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
