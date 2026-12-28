// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { CircleCheck, Laptop, ShieldCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import type { AgentClient } from "../lib/client";
import { saveTabState, tabState } from "../lib/device-state";
import { useAgentInvalidate, useAgentQuery, useAgentWorkspace, useSteady } from "../lib/hooks";
import { SETUP_STEPS } from "../lib/setup-steps";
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
        <p>
          To find something in your storage now, use <Link href="/ask">Ask</Link>. It needs no
          setting up.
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
        <div>
          <h2 id="agent-start-setup">Set it up</h2>
          <p className="agent-muted">Do this at the computer it will run on.</p>
        </div>
        <SetupSteps steps={SETUP_STEPS} address={session.webId} />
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

/** Requests from an agent, or permissions given to one, show that it has been here before. */
const hasHistory = async (client: AgentClient) =>
  (await Promise.all([client.list(client.paths.proposals), client.list(client.paths.mandates)]))
    .flat()
    .some((member) => !member.container);

/** Every screen but Settings waits for a first check-in; Settings works without an agent. */
export function StartGate({ children }: { children: ReactNode }) {
  const { client } = useAgentWorkspace();
  const status = useDaemonStatus();
  const pathname = usePathname();
  const [skipped, setSkipped] = useState(false);
  const [waited, setWaited] = useState(false);
  const [seen, setSeen] = useState(false);
  const { neverSeen, lastSeen } = status;
  const historyKey = neverSeen ? client.paths.proposals : `${client.paths.proposals}#none`;
  const history = useSteady(
    useAgentQuery(historyKey, (c) => (neverSeen ? hasHistory(c) : Promise.resolve(false))),
    historyKey,
  );
  useEffect(() => {
    if (tabState(SKIP) === "true") setSkipped(true);
  }, []);
  const settings = pathname.startsWith("/agent/settings");
  const looking =
    (status.query.status === "loading" && !lastSeen) || (neverSeen && history.status === "loading");
  const start = neverSeen && history.status === "ready" && !history.data;
  useEffect(() => {
    if (start && !seen) setWaited(true);
  }, [start, seen]);
  // Once a screen is in use, losing the check-in or reading it again must not take it away.
  useEffect(() => {
    if (!looking && !start) setSeen(true);
  }, [looking, start]);
  if (!skipped && !settings && !seen) {
    if (start)
      return (
        <StartPage
          onSkip={() => {
            saveTabState(SKIP, "true");
            setSkipped(true);
          }}
        />
      );
    if (looking) return <LoadingSkeleton label="Finding your agent" />;
  }
  return (
    <>
      {waited && lastSeen && !skipped && !settings && (
        <p role="status" className="agent-notice agent-arrived" data-tone="good">
          <CircleCheck size={18} aria-hidden="true" />
          Your agent is here. Next, choose what it may do in Permissions.
        </p>
      )}
      {children}
    </>
  );
}
