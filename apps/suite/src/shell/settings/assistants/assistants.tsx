// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type AuditSource,
  monthlyAuditSource,
  type PersonalDataRead,
  personalDataCategoryLabel,
} from "@jeswr/mcp-connections";
import {
  EmptyState,
  ErrorState,
  Input,
  LoadingSkeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import { boundedRead } from "@/lib/session/bounded-read";
import { PodSessionProvider } from "@/lib/session/pod-session";
import { usePodSessionState } from "@/lib/session/shell-pod-session";
import type { PodSession } from "@/lib/session/types";
import { useDateFormat } from "@/lib/use-date-format";
import { CopyButton } from "@/shell/account/account-card";
import { useSuiteEnvironment } from "@/shell/environment";
import { dpvPurposeLabel } from "@/shell/lib/dpv-labels";
import { readFailure } from "@/shell/lib/read-failure";
import { useOnline } from "@/shell/lib/use-online";
import { ConnectedAssistants } from "./connected";
import { assistantSetup, CHANGES, hardToReach, LOOK_UPS } from "./copy";
import { auditRead } from "./read";
import "./assistants.css";

const decisionLabels: Record<NonNullable<PersonalDataRead["decision"]>, string> = {
  permit: "Allowed",
  "confirm-required": "Confirmation required",
  prohibited: "Blocked",
  "refuse-all": "All access refused",
};
function clientLabel(client: string | undefined, serverUrl: string | undefined) {
  if (!client) return "Unrecognised assistant";
  const url = new URL(client);
  return url.host === (serverUrl ? new URL(serverUrl).host : undefined) &&
    url.pathname.startsWith("/clients/")
    ? `An assistant registered with ${url.host}`
    : `${url.host}${url.pathname.length > 32 ? `${url.pathname.slice(0, 31)}…` : url.pathname}`;
}

function OutsideLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  return (
    <div className="assistant-field">
      <label htmlFor={id}>{label}</label>
      <div className="assistant-address">
        <Input id={id} readOnly value={value} />
        <CopyButton value={value} label={`Copy ${label.toLowerCase().replace(" id", " ID")}`} />
      </div>
    </div>
  );
}

function Abilities() {
  return (
    <div className="assistant-abilities">
      <h3>What you can ask</h3>
      <p>Ask in your own words. The assistant looks these up in your pod:</p>
      <ul>
        {LOOK_UPS.map((example) => (
          <li key={example}>“{example}”</li>
        ))}
      </ul>
      <p>
        If your assistant server allows changes, it can also save things where your apps show them:
      </p>
      <ul>
        {CHANGES.map((example) => (
          <li key={example}>“{example}”</li>
        ))}
      </ul>
      <h3>What it can and can't do</h3>
      <ul>
        <li>
          It can read your calendar, tasks, contacts, notes and saved links, and files kept by your
          other apps, including Money. What it reads is sent to the company that runs the assistant.
        </li>
        <li>
          It can read your profile, and facts assistants have saved about you, only where your pod's
          rules allow it. Health facts also need an assistant server that allows changes, so each
          read can be recorded.
        </li>
        <li>
          It can add or change things only if your assistant server allows changes. The page where
          you choose Allow says whether it does. What it saves goes where other people can see it,
          if you share that place.
        </li>
        <li>
          It can't open the files your Health app keeps, or health readings and workouts imported
          from services such as Fitbit, Garmin or Apple Health. It can read rides and journeys
          imported from Strava, and anything about your health in notes, events or other files.
        </li>
        <li>
          If you allow changes, it can remove events, tasks, contacts, notes and saved links. Notes
          and contacts go to the Trash, where you can get them back. Events, tasks and links are
          deleted for good. Assistants can make mistakes, so check before you approve a removal. It
          can't delete any other files, change who can see your files, or invite anyone.
        </li>
      </ul>
    </div>
  );
}

export function ConnectAssistant({
  url,
  account,
}: {
  url: string | undefined;
  /** The signed-in account; a demo pod lives in this browser, where no assistant can reach it. */
  account?: Pick<PodSession, "webId" | "mode"> | undefined;
}) {
  if (!url)
    return (
      <section aria-labelledby="connect-assistant">
        <h2 id="connect-assistant">Connect your assistant</h2>
        <p>
          You can't connect an assistant yet. Claude, ChatGPT and Codex reach your pod through an
          assistant server, and this suite doesn't have one.
        </p>
        <p>
          If someone else runs your suite, ask them to set one up. If you run it yourself, follow
          the guide.
        </p>
        <OutsideLink href="https://github.com/jeswr/solid-sdk/tree/main/apps/mcp-server#readme">
          How to run an assistant server
        </OutsideLink>
      </section>
    );
  return (
    <section aria-labelledby="connect-assistant">
      <h2 id="connect-assistant">Connect your assistant</h2>
      <p>
        Let Claude, ChatGPT or Codex answer questions from your pod, such as what's on tomorrow or
        what's left to do.
      </p>
      {account?.mode === "demo" && (
        <p role="note" className="assistant-warning">
          You're in the demo, which exists only in this browser, so an assistant can't reach it.
          Sign in to your own pod first.
        </p>
      )}
      {hardToReach(url) && (
        <p role="note" className="assistant-warning">
          Claude and ChatGPT may not reach this server address. They need one that is open to the
          internet with no port number in it. Codex on this computer can still use it.
        </p>
      )}
      <CopyField id="assistant-server" label="Assistant server address" value={url} />
      {account && account.mode !== "demo" && (
        <CopyField id="assistant-account" label="Your account ID" value={account.webId} />
      )}
      <Tabs defaultValue="claude">
        <TabsList aria-label="Assistant setup" variant="line">
          {Object.entries(assistantSetup(url)).map(([id, setup]) => (
            <TabsTrigger key={id} value={id}>
              {setup.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {Object.entries(assistantSetup(url)).map(([id, setup]) => (
          <TabsContent key={id} value={id}>
            <ol className="assistant-steps">
              {setup.steps.map((step) => (
                <li key={step.text}>
                  {step.text}
                  {step.link && (
                    <>
                      {" "}
                      <OutsideLink href={step.link.href}>{step.link.label}</OutsideLink>
                    </>
                  )}
                </li>
              ))}
            </ol>
            {setup.terminal && (
              <>
                <p>Or run these in a terminal, then sign in the same way:</p>
                {setup.terminal.map(({ label, value }) => (
                  <div key={value} className="assistant-command">
                    <code>{value}</code>
                    <CopyButton value={value} label={label} />
                  </div>
                ))}
              </>
            )}
            <p>{setup.use}</p>
            <p className="assistant-note">
              Menus change. If a step doesn't match, see{" "}
              <OutsideLink href={setup.help.href}>{setup.help.label}</OutsideLink>.
            </p>
          </TabsContent>
        ))}
      </Tabs>
      <p>
        Another assistant that supports MCP servers can use the same address; choose OAuth to sign
        in.
      </p>
      <Abilities />
      <p className="assistant-note">
        To disconnect an assistant, choose Disconnect under Connected assistants. Its access ends
        the next time it tries to use your pod. If one you connected isn't listed there, ask whoever
        runs your assistant server to disconnect it.
      </p>
    </section>
  );
}

type AuditState =
  | { session: PodSession; attempt: number; status: "ready"; rows: PersonalDataRead[] }
  | {
      session: PodSession;
      attempt: number;
      status: "error";
      error: ReturnType<typeof readFailure>;
    };
export function PersonalDataReads({
  session,
  serverUrl,
  source = monthlyAuditSource,
  names = {},
}: {
  session: PodSession;
  serverUrl?: string | undefined;
  source?: AuditSource;
  names?: Record<string, string>;
}) {
  const online = useOnline();
  const { formatDateTime } = useDateFormat();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<AuditState>();
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    let live = true;
    setState(undefined);
    void boundedRead(
      () => source.list(auditRead(session, signal), session.storageUrl, 100),
      10000,
      signal,
    ).then(
      (rows) => {
        if (live) setState({ session, attempt, status: "ready", rows });
      },
      (error: unknown) => {
        if (live) setState({ session, attempt, status: "error", error: readFailure(error) });
      },
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [session, source, online, attempt]);
  const current = state?.session === session && state.attempt === attempt ? state : undefined;
  return (
    <section aria-labelledby="personal-data-reads">
      <h2 id="personal-data-reads">Sensitive data reads</h2>
      <p>
        When a connected assistant reads a sensitive fact that assistants have saved about you, such
        as a health or financial detail, your pod records it and it's listed here. Files it reads,
        such as your calendar, notes and Money, aren't recorded, and neither are your name or
        address. The data itself is never shown.
      </p>
      {!online ? (
        <EmptyState
          variant="not-available-offline"
          body="Reconnect to load sensitive data reads."
        />
      ) : !current ? (
        <LoadingSkeleton preset="list" count={3} label="Loading sensitive data reads" />
      ) : current.status === "error" ? (
        <ErrorState
          error={current.error}
          actions={{ retry: () => setAttempt((value) => value + 1) }}
        />
      ) : current.rows.length === 0 ? (
        <EmptyState
          title="No sensitive data reads yet"
          body="Recorded sensitive data reads will appear here."
        />
      ) : (
        <ol className="assistant-audit" aria-label="Sensitive data reads, newest first">
          {current.rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: The read-only projection omits activity IDs and may contain identical metadata rows; items have no local state.
            <li key={`${row.at}-${index}`}>
              <time dateTime={row.at}>{formatDateTime(row.at)}</time>
              <strong>
                {(row.client && names[row.client]) || clientLabel(row.client, serverUrl)}
              </strong>
              {row.tool && <span>Tool: {row.tool}</span>}
              {row.purpose && (
                <span>Purpose: {dpvPurposeLabel(row.purpose) ?? "Other purpose"}</span>
              )}
              <span>
                {row.categories.map(personalDataCategoryLabel).join(", ") || "Personal data"}
              </span>
              {row.decision && <span>Decision: {decisionLabels[row.decision]}</span>}
              {row.resourceCount !== undefined && <span>{row.resourceCount} resources</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function AssistantSettings() {
  const [attempt, setAttempt] = useState(0);
  return (
    <PodSessionProvider key={attempt}>
      <AssistantSettingsContent retrySession={() => setAttempt((value) => value + 1)} />
    </PodSessionProvider>
  );
}

function AssistantSettingsContent({ retrySession }: { retrySession: () => void }) {
  const env = useSuiteEnvironment();
  const state = usePodSessionState();
  const [named, setNamed] = useState<{ session: PodSession; names: Record<string, string> }>();
  return (
    <>
      <ConnectAssistant
        url={env.NEXT_PUBLIC_SUITE_MCP_URL}
        account={state.status === "ready" ? state.session : undefined}
      />
      {state.status === "ready" ? (
        <>
          <ConnectedAssistants
            key={state.session.webId}
            session={state.session}
            onNames={setNamed}
          />
          <PersonalDataReads
            session={state.session}
            serverUrl={env.NEXT_PUBLIC_SUITE_MCP_URL}
            names={named?.session === state.session ? named.names : {}}
          />
        </>
      ) : state.status === "loading" ? (
        <LoadingSkeleton preset="list" label="Opening your pod" />
      ) : state.status === "signed-out" ? (
        <p role="status">Sign in to see sensitive data reads.</p>
      ) : (
        <ErrorState error="unreachable" actions={{ retry: retrySession }} />
      )}
    </>
  );
}
