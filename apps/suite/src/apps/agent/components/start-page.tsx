// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { CircleCheck, Laptop, ShieldCheck, Sparkles } from "lucide-react";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { saveTabState, tabState } from "../lib/device-state";
import { useAgentInvalidate, useAgentWorkspace } from "../lib/hooks";
import { SETUP_STEPS } from "../lib/setup-steps";
import { Command } from "./command";
import { SetupSteps } from "./setup-steps";
import { useDaemonStatus } from "./status-pill";

const SKIP = "agent.start.skip";
/** How often this page looks for the first check-in, so it can move on by itself. */
export const FIRST_CHECK_IN_MS = 5000;

const PROMISES = [
  {
    title: "What it can do for you",
    Icon: Sparkles,
    points: [
      "Read your messages and tell you which ones matter",
      "Write replies for you to look over",
      "Book things, and remember what you tell it",
    ],
  },
  {
    title: "What it never does without you",
    Icon: ShieldCheck,
    points: [
      "Anything at all, until you give it permissions",
      "Send something you haven't allowed or approved",
      "Change its own permissions, or carry on after you stop it",
    ],
  },
  {
    title: "Where it runs",
    Icon: Laptop,
    points: [
      "On your own computer, not on ours",
      "Your passwords stay there. This app never sees them",
      "It writes down everything it does, and you can read it here",
    ],
  },
] as const;

/** Shown instead of empty screens until an agent has checked in once. */
export function StartPage({ onSkip }: { onSkip(): void }) {
  const { client, session } = useAgentWorkspace();
  const invalidate = useAgentInvalidate();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") invalidate(client.paths.control, true);
    }, FIRST_CHECK_IN_MS);
    return () => clearInterval(timer);
  }, [invalidate, client]);
  return (
    <section className="agent-page agent-start">
      <header>
        <h1>Meet your agent</h1>
        <p>
          A helper that looks after your messages and small jobs. You decide what it may do, and it
          asks you about the rest.
        </p>
      </header>
      <div className="agent-promises">
        {PROMISES.map(({ title, Icon, points }) => (
          <section key={title} aria-label={title}>
            <h2>
              <Icon size={20} aria-hidden="true" />
              {title}
            </h2>
            <ul>
              {points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <section className="agent-card" aria-labelledby="agent-start-setup">
        <h2 id="agent-start-setup">Set it up</h2>
        <p className="agent-muted">It takes about ten minutes, at the computer it will run on.</p>
        <SetupSteps steps={SETUP_STEPS} />
        <div>
          <p>When it asks for your account address, give it this one:</p>
          <Command command={session.webId} label="Copy your account address" />
        </div>
        <p role="status" className="agent-waiting">
          <span aria-hidden="true" />
          Waiting for your agent. This page moves on by itself when it starts.
        </p>
      </section>
      <Button variant="link" onClick={onSkip}>
        Look around first
      </Button>
    </section>
  );
}

/** Every screen but Settings waits for a first check-in; Settings works without an agent. */
export function StartGate({ children }: { children: ReactNode }) {
  const status = useDaemonStatus();
  const pathname = usePathname();
  const [skipped, setSkipped] = useState(false);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (tabState(SKIP) === "true") setSkipped(true);
  }, []);
  useEffect(() => {
    if (status.neverSeen) setWaited(true);
  }, [status.neverSeen]);
  if (skipped || pathname.startsWith("/agent/settings")) return children;
  if (status.neverSeen)
    return (
      <StartPage
        onSkip={() => {
          saveTabState(SKIP, "true");
          setSkipped(true);
        }}
      />
    );
  if (status.query.status === "loading" && !status.lastSeen)
    return <LoadingSkeleton label="Finding your agent" />;
  return (
    <>
      {waited && (
        <p role="status" className="agent-notice agent-arrived" data-tone="good">
          <CircleCheck size={18} aria-hidden="true" />
          Your agent is here. Next, choose what it may do in Permissions.
        </p>
      )}
      {children}
    </>
  );
}
