// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useAgentClock } from "../lib/hooks";
import { AgentControl } from "./agent-control";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { Screen } from "./states";
import { StartHelp, statusSentence, useDaemonStatus } from "./status-pill";

const DEVICE = {
  ready: {
    title: "This device can approve",
    body: "Its approval key is kept here and can't be copied to another device.",
    action: "Make a new key",
  },
  none: {
    title: "This device can't approve yet",
    body: "To approve what your agent does from here, this device needs its own approval key.",
    action: "Set up this device",
  },
  checking: { title: "Checking this device…", body: "", action: "Set up this device" },
  unavailable: {
    title: "This device can't approve any more",
    body: "Its approval key is missing from this device or from your account.",
    action: "Set up this device again",
  },
} as const;

export function SettingsScreen() {
  const status = useDaemonStatus();
  const now = useAgentClock();
  const device = useApprovalDevice();
  const about = DEVICE[device.status];
  return (
    <Screen title="Settings">
      <section className="agent-card" aria-labelledby="agent-settings-status">
        <h2 id="agent-settings-status">Your agent</h2>
        {status.query.status === "loading" && <LoadingSkeleton label="Checking on your agent" />}
        {status.query.status === "error" && (
          <ErrorState error="unreachable" actions={{ retry: status.query.reload }} />
        )}
        {status.query.status === "ready" && <p>{statusSentence(status, now)}</p>}
        <div className="agent-card-foot">
          <AgentControl
            stopped={status.ownerHalted === true}
            localStop={status.state === "stopped" && status.ownerHalted !== true}
          />
          {status.state === "offline" && <StartHelp />}
          {status.state !== "stopped" && (
            <p className="agent-muted">
              Stopping takes effect straight away, even if your agent is busy.
            </p>
          )}
        </div>
      </section>
      <section className="agent-card" aria-labelledby="agent-settings-device">
        <h2 id="agent-settings-device">Approving on this device</h2>
        <div>
          <p>
            <strong>{about.title}</strong>
          </p>
          {about.body && <p className="agent-muted">{about.body}</p>}
        </div>
        <div className="agent-card-foot">
          <Button
            variant={device.status === "ready" ? "outline" : "default"}
            onClick={device.setup}
          >
            {about.action}
          </Button>
        </div>
        <p className="agent-muted">
          Lost a device?{" "}
          <Link href="/permissions">See every device that can approve, and remove one</Link>
        </p>
      </section>
    </Screen>
  );
}
