// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { appFolderFetch } from "@/lib/app-folder";
import type { PodSession } from "@/lib/session/pod-session";
import { watchLive } from "@/lib/session/watch-live";
import { reportUnsaved } from "@/shell/lib/unsaved";
import type { WorkbookService } from "../lib/contract";
import { checkCopyDestination } from "../lib/private-copy";
import { createWorkbookService } from "../lib/workbook";

const ServiceContext = createContext<WorkbookService | null>(null);
export function WorkbookServiceProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const service = useMemo(
    (): WorkbookService => ({
      ...createWorkbookService({
        fetch: appFolderFetch(session, "sheets"),
        checkCopy: () => checkCopyDestination(session),
        publicFetch: session.mode === "demo" ? session.fetch : session.publicFetch,
        podRoot: session.storageUrl,
        webId: session.webId,
        ...(session.mode === "solid" &&
          session.grantResource && { grantResource: session.grantResource }),
        // The log is where everyone's edits arrive, in this pod or the one that holds the workbook.
        subscribe: (listener, log) => watchLive(session, log, listener),
      }),
      onUnsaved: (unsaved) => reportUnsaved(session, unsaved),
    }),
    [session],
  );
  const accountId = (session.mode === "solid" && session.accountId) || session.webId;
  return (
    <ServiceContext key={accountId} value={service}>
      {children}
    </ServiceContext>
  );
}
export function useWorkbookService() {
  const service = useContext(ServiceContext);
  if (!service) throw new Error("Sheets needs a WorkbookServiceProvider");
  return service;
}
