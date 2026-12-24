// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  StatusDot,
} from "@jeswr/suite-ui";
import { ChevronsUpDown } from "lucide-react";
import { useState } from "react";
import { isDemoAgentSession } from "../lib/demo-agent";
import { formatRelativeTime, formatWhen } from "../lib/format";
import { useAgentClock, useAgentQuery, useAgentWorkspace, useSteady } from "../lib/hooks";
import { loadedRecords, readControl, readHeartbeat } from "../lib/readers";
import { RESTART_STEPS } from "../lib/setup-steps";
import { type AgentStatus, agentStatus } from "../lib/status";
import { createAgentVerifier } from "../lib/verify";
import { AgentControl } from "./agent-control";
import { SetupSteps } from "./setup-steps";

export function useDaemonStatus() {
  const { session, client } = useAgentWorkspace();
  const now = useAgentClock();
  // Keyed on the control container: the workspace poller refreshes exactly this key.
  // Reading it again never takes away what is known: every screen depends on it.
  const query = useSteady(
    useAgentQuery(client.paths.control, async (c) => ({
      heartbeat: await readHeartbeat(c),
      controls: await readControl(c, createAgentVerifier(session)),
    })),
    client.paths.control,
  );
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
  return {
    ...status,
    demo: isDemoAgentSession(session),
    /** Read successfully, and no agent has ever left a check-in here. */
    neverSeen: query.status === "ready" && query.data.heartbeat.length === 0,
    query,
  };
}
const STATUS_WORDS: Record<AgentStatus["state"], string> = {
  running: "Running",
  paused: "Paused",
  stopped: "Stopped",
  offline: "Offline",
  unknown: "Checking…",
};
/** What the state means for the person, for the places with room to say it. */
export function statusSentence(status: AgentStatus, now: number): string {
  const seen = status.lastSeen && formatRelativeTime(status.lastSeen, now);
  const checked = seen ? ` It last checked in ${seen}.` : "";
  switch (status.state) {
    case "running":
      return `Your agent is running.${checked}`;
    case "paused":
      return `Your agent is having a break and will carry on by itself.${checked}`;
    case "stopped":
      return status.ownerHalted
        ? "You stopped your agent. It won't send or do anything until you resume it."
        : "Your agent was stopped on its computer. It won't send or do anything until it is resumed.";
    case "offline":
      return seen ? `Your agent isn't running.${checked}` : "Your agent hasn't checked in yet.";
    default:
      return status.controlLimit
        ? "There are too many instructions to check here, so look on your agent's computer."
        : "Checking on your agent…";
  }
}
/** The one status line in the sidebar: the state, when it was last heard from, and a menu. */
export function StatusPill({ status }: { status: AgentStatus }) {
  const now = useAgentClock();
  const word = status.controlLimit ? "Status unknown" : STATUS_WORDS[status.state];
  const seen =
    status.lastSeen && status.state === "offline"
      ? `seen ${formatRelativeTime(status.lastSeen, now)}`
      : "";
  return (
    <div className="agent-status">
      <AgentControl
        stopped={status.ownerHalted === true}
        localStop={status.state === "stopped" && status.ownerHalted !== true}
        unknown={status.controlLimit === true}
        triggerLabel={`Agent status: ${word}${seen && ` ${seen}`}`}
        trigger={
          <>
            <span aria-live="polite">
              <StatusDot
                status={
                  status.state === "running"
                    ? "success"
                    : status.state === "stopped"
                      ? "warning"
                      : "neutral"
                }
                label={word}
              />
            </span>
            {seen && <small> {seen}</small>}
            <ChevronsUpDown size={14} aria-hidden="true" />
          </>
        }
      />
      {status.controlLimit && (
        <p role="status" className="agent-muted">
          {statusSentence(status, now)}
        </p>
      )}
    </div>
  );
}
export function StartHelp({ label = "How to start it" }: { label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="agent-app agent-detail-sheet">
          <SheetTitle>How to start your agent</SheetTitle>
          <SheetDescription>
            Your agent runs on your own computer, so starting it happens there.
          </SheetDescription>
          <SetupSteps steps={RESTART_STEPS} />
        </SheetContent>
      </Sheet>
    </>
  );
}
export function OfflineBanner({ status }: { status: AgentStatus }) {
  if (status.state !== "offline") return null;
  return (
    <div className="agent-notice agent-offline" role="status">
      <p>
        <strong>Your agent isn't running.</strong>{" "}
        {status.lastSeen
          ? `It last checked in on ${formatWhen(status.lastSeen)}. `
          : "It hasn't checked in yet. "}
        Nothing new happens until it starts.
      </p>
      <StartHelp />
    </div>
  );
}
