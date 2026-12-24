// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
"use client";
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  StatusDot,
} from "@jeswr/suite-ui";
import { useState } from "react";
import { dateLocale } from "../../../lib/dates";
import { isDemoAgentSession } from "../lib/demo-agent";
import { formatRelativeTime } from "../lib/format";
import { useAgentClock, useAgentQuery, useAgentWorkspace } from "../lib/hooks";
import { loadedRecords, readControl, readHeartbeat } from "../lib/readers";
import { type AgentStatus, agentStatus } from "../lib/status";
import { createAgentVerifier } from "../lib/verify";
import { AgentControl } from "./agent-control";

export function useDaemonStatus() {
  const { session, client } = useAgentWorkspace();
  const now = useAgentClock();
  // Keyed on the control container: the workspace poller refreshes exactly this key.
  const query = useAgentQuery(client.paths.control, async (c) => ({
    heartbeat: await readHeartbeat(c),
    controls: await readControl(c, createAgentVerifier(session)),
  }));
  const status = agentStatus({
    heartbeatAt: query.status === "ready" ? loadedRecords(query.data.heartbeat)[0]?.at : undefined,
    heartbeatState:
      query.status === "ready" ? loadedRecords(query.data.heartbeat)[0]?.state : undefined,
    controls: query.status === "ready" ? loadedRecords(query.data.controls) : [],
    now,
    loading: query.status === "loading",
    owner: session.webId,
    controlsComplete: query.status !== "ready" || query.data.controls.complete,
  });
  return { ...status, demo: isDemoAgentSession(session), query };
}
export function StatusPill({ status }: { status: AgentStatus }) {
  const labels = {
    running: "Agent running",
    paused: "Paused",
    stopped: "Stopped",
    offline: "Agent offline",
    unknown: status.controlLimit ? "Status unknown" : "Checking agent status",
  };
  const now = useAgentClock();
  return (
    <div className="agent-status">
      {status.demo && <small>Demo agent</small>}
      <AgentControl
        stopped={status.ownerHalted === true}
        localStop={status.state === "stopped" && status.ownerHalted !== true}
        unknown={status.controlLimit === true}
        triggerLabel={`Agent status: ${labels[status.state]}${status.demo ? " (demo)" : ""}`}
        trigger={
          <span aria-live="polite">
            <StatusDot
              status={
                status.state === "running"
                  ? "success"
                  : status.state === "stopped"
                    ? "warning"
                    : "neutral"
              }
              label={labels[status.state]}
            />
          </span>
        }
      />
      {status.controlLimit && (
        <p role="status">Too many control records to check. Check the agent's computer.</p>
      )}
      {status.lastSeen && <small>last seen {formatRelativeTime(status.lastSeen, now)}</small>}
    </div>
  );
}
export function OfflineBanner({ status }: { status: AgentStatus }) {
  const [open, setOpen] = useState(false);
  if (status.state !== "offline") return null;
  return (
    <div className="agent-banner" role="status">
      <p>
        Your agent hasn't checked in since{" "}
        {status.lastSeen
          ? new Date(status.lastSeen).toLocaleString(dateLocale())
          : "its last recorded check-in"}
      </p>
      <Button variant="outline" onClick={() => setOpen(true)}>
        How to start it
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom">
          <SheetTitle>How to start your agent</SheetTitle>
          <SheetDescription>Run this command on the computer hosting your agent.</SheetDescription>
          <pre>awp run</pre>
        </SheetContent>
      </Sheet>
    </div>
  );
}
