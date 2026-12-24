// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import type { ReactNode } from "react";
import { PodSessionProvider, usePodSessionState } from "../../../lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "../../../shell/app-frame";
import { AgentWorkspaceProvider } from "../lib/hooks";
import { ApprovalDeviceProvider } from "./approval-key-setup-sheet";
import { AgentSidebar } from "./sidebar";
import { StartGate } from "./start-page";

function SessionGate({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  if (state.status === "loading") return <LoadingSkeleton label="Opening your agent" />;
  if (state.status === "error")
    return <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />;
  // Native builds start signed out until native sign-in lands.
  if (state.status === "signed-out") return <p role="status">Sign in to open your agent</p>;
  return (
    <AgentWorkspaceProvider
      session={state.session}
      fallback={(query) =>
        query.status === "error" ? (
          <ErrorState error="unreachable" actions={{ retry: query.reload }} />
        ) : (
          <LoadingSkeleton label="Finding your agent" />
        )
      }
    >
      <ApprovalDeviceProvider>
        <AppFrame app="agent" flush sidebar={<AgentSidebar />}>
          <StartGate>{children}</StartGate>
        </AppFrame>
      </ApprovalDeviceProvider>
    </AgentWorkspaceProvider>
  );
}
export function AgentApp({ children }: { children: ReactNode }) {
  return (
    <div className="agent-app">
      <AppSessionGuard>
        <PodSessionProvider>
          <SessionGate>{children}</SessionGate>
        </PodSessionProvider>
      </AppSessionGuard>
    </div>
  );
}
