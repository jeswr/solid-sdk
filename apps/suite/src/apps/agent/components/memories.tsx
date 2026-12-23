// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Brain, Check, Clock, X } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { rememberSentence } from "../lib/approval-details";
import { formatWhen } from "../lib/format";
import { useAgentQuery, useAgentWorkspace } from "../lib/hooks";
import { memoryCategoryLabel } from "../lib/mandate-rules";
import { loadVerifiedMandate, PendingRevocation } from "../lib/mandates";
import {
  allowMemories,
  decideMemory,
  type MemoryRequest,
  memoryConversation,
  memoryUse,
  type StoredMemory,
} from "../lib/memory";
import { createAgentSigner } from "../lib/sign";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { useAgentClock } from "./use-agent-clock";

export const UNREADABLE_MEMORY = "Something this app can't show you";
export const memoryTitle = (stored: StoredMemory) =>
  stored.memory
    ? rememberSentence(stored.memory.fact).title
    : "Remember something this app can't show you";

/**
 * Sign the owner's answers. An answered request leaves the pod soon afterwards, so it is kept
 * here for as long as the screen is open and the card stays where it was pressed.
 */
export function useMemoryDecisions(requests: readonly MemoryRequest[]) {
  const { client, session } = useAgentWorkspace();
  const device = useApprovalDevice();
  const [decided, setDecided] = useState<ReadonlyMap<string, MemoryRequest>>(new Map());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const working = useRef(false);
  const decide = (request: MemoryRequest, decision: "approve" | "deny") => {
    if (working.current) return;
    void device.requireKey(() => {
      if (working.current) return;
      working.current = true;
      setBusy(true);
      setFailed(false);
      void decideMemory(client, request, decision, createAgentSigner(session, client).signMemory)
        .then(
          () =>
            setDecided((current) =>
              new Map(current).set(request.id, {
                ...request,
                state: decision === "approve" ? "approved" : "denied",
              }),
            ),
          () => setFailed(true),
        )
        .finally(() => {
          working.current = false;
          setBusy(false);
        });
    });
  };
  const current = requests.map((request) => {
    const local = decided.get(request.id);
    // A request that changed after the answer is a new question.
    return request.state === "pending" && local?.termsDigest === request.termsDigest
      ? local
      : request;
  });
  const gone = [...decided.values()].filter(({ id }) => !requests.some((row) => row.id === id));
  return { requests: [...current, ...gone], here: decided, busy, failed, decide };
}

/** Where the owner said it, and when. */
export function MemoryOrigin({ stored }: { stored: StoredMemory }) {
  const { client } = useAgentWorkspace();
  const now = useAgentClock();
  const { memory } = stored;
  if (!memory) return null;
  const conversation = memoryConversation(client, memory);
  return (
    <>
      {conversation ? (
        <>
          You said this in{" "}
          <Link href={`/agent/chat/c/${encodeURIComponent(conversation)}`}>a conversation</Link>
        </>
      ) : memory.source === client.paths.memory ? (
        "You added this here"
      ) : (
        <>
          From <span className="agent-source">{memory.source}</span>
        </>
      )}{" "}
      on <time dateTime={memory.at}>{formatWhen(memory.at, now)}</time>. Kept with:{" "}
      {memory.categories.map(memoryCategoryLabel).join(", ")}.
    </>
  );
}

function MemoryHeading({
  stored,
  heading: Heading = "h3",
}: {
  stored: StoredMemory;
  heading?: "h2" | "h3";
}) {
  return (
    <div className="agent-request-head">
      <span className="agent-request-icon" aria-hidden="true">
        <Brain size={18} />
      </span>
      <div>
        <Heading>{memoryTitle(stored)}</Heading>
        <p className="agent-muted">Saved to your agent's memory</p>
      </div>
    </div>
  );
}

function MemoryWords({ stored }: { stored: StoredMemory }) {
  if (!stored.memory)
    return (
      <p className="agent-notice" data-tone="warn">
        This holds something this app can't show you in full, so you can't approve it here. You can
        decline it. If you didn't ask your agent to remember anything, decline it.
      </p>
    );
  return (
    <div className="agent-request-preview">
      <section aria-label="What your agent will remember">
        <p className="agent-plaintext">{stored.memory.fact}</p>
      </section>
      <p className="agent-muted">
        <MemoryOrigin stored={stored} />
      </p>
    </div>
  );
}

const DECIDED = {
  approved: "Approved. Your agent will save it within a minute.",
  denied: "Declined. Your agent won't remember this.",
} as const;
function MemoryDecided({ request }: { request: MemoryRequest }) {
  if (request.state === "pending") return null;
  return (
    <div className="agent-decided" data-state={request.state}>
      <p>{DECIDED[request.state]}</p>
      {request.state === "approved" && <Link href="/agent/memory">See what it remembers</Link>}
    </div>
  );
}

type Decide = (request: MemoryRequest, decision: "approve" | "deny") => void;

/** One thing to remember, in the list of approvals. */
export function MemoryRequestCard({
  request,
  busy,
  decide,
  onOpen,
  onStep,
}: {
  request: MemoryRequest;
  busy: boolean;
  decide: Decide;
  onOpen(): void;
  onStep(event: KeyboardEvent<HTMLAnchorElement>): void;
}) {
  const title = memoryTitle(request);
  const decided = useRef<HTMLDivElement>(null);
  const acting = useRef(false);
  // The buttons go once a decision is made, so keep the reader's place on this card.
  useEffect(() => {
    if (request.state === "pending" || !acting.current) return;
    acting.current = false;
    decided.current?.focus();
  }, [request.state]);
  const act = (decision: "approve" | "deny") => {
    acting.current = true;
    decide(request, decision);
  };
  return (
    <li className="agent-card agent-request">
      <MemoryHeading stored={request} />
      <MemoryWords stored={request} />
      <div ref={decided} tabIndex={-1} className="agent-focus-target">
        <MemoryDecided request={request} />
      </div>
      <div className="agent-request-actions">
        {request.state === "pending" && (
          <>
            {request.memory && (
              <Button
                disabled={busy}
                aria-label={`Approve: ${title}`}
                onClick={() => act("approve")}
              >
                Approve
              </Button>
            )}
            <Button
              variant="outline"
              disabled={busy}
              aria-label={`Decline: ${title}`}
              onClick={() => act("deny")}
            >
              Decline
            </Button>
          </>
        )}
        {request.slug && (
          <Link
            data-agent-approval-link
            data-agent-approval-id={request.id}
            aria-label={`Details: ${title}`}
            onClick={onOpen}
            href={`/agent/approvals/${encodeURIComponent(request.slug)}`}
            onKeyDown={onStep}
          >
            Details
          </Link>
        )}
      </div>
    </li>
  );
}

/** The same request on its own page, with what the signature covers. */
export function MemoryRequestDetail({
  request,
  busy,
  decide,
}: {
  request: MemoryRequest;
  busy: boolean;
  decide: Decide;
}) {
  return (
    <article className="agent-card agent-request">
      <MemoryHeading stored={request} heading="h2" />
      <MemoryWords stored={request} />
      <p className="agent-muted">
        Your approval lasts until you make your agent forget this. It covers these exact words and
        nothing else.
      </p>
      <div role="status">
        <MemoryDecided request={request} />
      </div>
      {request.state === "pending" && (
        <div className="agent-request-actions" data-sticky>
          {request.memory && (
            <Button disabled={busy} onClick={() => decide(request, "approve")}>
              Approve
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={() => decide(request, "deny")}>
            Decline
          </Button>
        </div>
      )}
      <MemoryFile stored={request} />
    </article>
  );
}

/** The stored file and what an approval signs, for whoever wants to check them. */
export function MemoryFile({ stored }: { stored: StoredMemory }) {
  return (
    <details>
      <summary>Technical details</summary>
      <dl className="agent-facts">
        <dt>Kept at</dt>
        <dd>
          <code>{stored.terms.target}</code>
        </dd>
        <dt>Fingerprint of these exact terms</dt>
        <dd>
          <code>{stored.termsDigest}</code>
        </dd>
      </dl>
      <pre>{stored.terms.trig}</pre>
    </details>
  );
}

export type InlineMemoryState = MemoryRequest["state"] | "remembered";
const INLINE = {
  pending: { label: "Awaiting your approval", icon: Clock },
  approved: { label: DECIDED.approved, icon: Check },
  denied: { label: "Declined", icon: X },
  remembered: { label: "Remembered", icon: Check },
} as const;
/** The same request in the conversation where the owner made it. */
export function MemoryInlineCard({
  stored,
  state,
  busy,
  decide,
}: {
  stored: StoredMemory;
  state: InlineMemoryState;
  busy: boolean;
  decide(decision: "approve" | "deny"): void;
}) {
  const title = memoryTitle(stored);
  const { label, icon: Icon } = INLINE[state];
  return (
    <article className="agent-inline-proposal" data-state={state === "remembered" ? "sent" : state}>
      <header>
        <Brain size={18} aria-hidden="true" />
        <div>
          <h3>{title}</h3>
          <p>Saved to your agent's memory</p>
        </div>
      </header>
      {stored.memory ? (
        <blockquote className="agent-plaintext">{stored.memory.fact}</blockquote>
      ) : (
        <p>This app can't show it in full, so you can't approve it here.</p>
      )}
      {state === "pending" && (
        <div className="agent-proposal-actions">
          {stored.memory && (
            <Button size="sm" disabled={busy} onClick={() => decide("approve")}>
              Approve
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => decide("deny")}>
            Decline
          </Button>
        </div>
      )}
      <footer>
        <p role="status">
          <Icon size={14} aria-hidden="true" />
          {label}
        </p>
        {state === "remembered" ? (
          <Link
            className="agent-proposal-link"
            href="/agent/memory"
            aria-label="See everything your agent remembers"
          >
            Memory
          </Link>
        ) : (
          state === "pending" &&
          stored.slug && (
            <Link
              className="agent-proposal-link"
              href={`/agent/approvals/${encodeURIComponent(stored.slug)}`}
              aria-label={`Details: ${title}`}
            >
              Details
            </Link>
          )
        )}
      </footer>
    </article>
  );
}

/**
 * Approving a memory lets the agent keep it, and the permissions let it use one. Say so when the
 * second is missing, with the one step that changes it. Nothing is allowed until it is pressed.
 */
export function MemoryPermission({ memories }: { memories: readonly StoredMemory[] }) {
  const { client, session } = useAgentWorkspace();
  const device = useApprovalDevice();
  const mandate = useAgentQuery(client.paths.mandates, (c) => loadVerifiedMandate(c, session));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unfinished, setUnfinished] = useState<PendingRevocation>();
  const shown = memories.filter((row) => row.memory);
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    void work()
      .then(
        () => setUnfinished(undefined),
        (failure) => {
          if (failure instanceof PendingRevocation) setUnfinished(failure);
          else setError("Couldn't change your permissions. Try again.");
        },
      )
      .finally(() => {
        setBusy(false);
        mandate.reload();
      });
  };
  const problem = (text: string, action: ReactNode) => (
    <div className="agent-notice" data-tone="warn">
      <p>{text}</p>
      {action}
      {error && <p role="alert">{error}</p>}
    </div>
  );
  if (unfinished)
    return (
      <div className="agent-notice" data-tone="bad" role="alert">
        <p>{unfinished.message}</p>
        <Button disabled={busy} onClick={() => run(unfinished.retry)}>
          Try again
        </Button>
      </div>
    );
  if (!shown.length || mandate.status !== "ready") return null;
  const use = memoryUse(mandate.data, shown);
  if (use === "allowed") return null;
  if (use === "no-permissions")
    return problem(
      "Your agent can keep this, but it can't use it yet, because you haven't given it any permissions.",
      <Button asChild>
        <Link href="/agent/permissions">Choose its permissions</Link>
      </Button>,
    );
  return problem(
    "Your agent can keep this, but your permissions don't let it use what it remembers about you.",
    <Button
      disabled={busy}
      onClick={() => void device.requireKey(() => run(() => allowMemories(client, session, shown)))}
    >
      Let it use what it remembers
    </Button>,
  );
}
