// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Brain, Check, Clock, X } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import type { Unsaved } from "../../../shell/lib/unsaved";
import { useLeftUnsaved } from "../../../shell/unsaved/use-left-unsaved";
import { type Outlook, rememberSentence } from "../lib/approval-details";
import { formatWhen } from "../lib/format";
import { useAgentQuery, useAgentWorkspace } from "../lib/hooks";
import { memoryCategoryLabel } from "../lib/mandate-rules";
import { loadVerifiedMandate, PendingRevocation } from "../lib/mandates";
import {
  allowMemories,
  decideMemory,
  type KeptMemory,
  type MemoryRequest,
  memoryConversation,
  missingMemoryScope,
  type StagedMemory,
  type StoredMemory,
} from "../lib/memory";
import { createAgentSigner } from "../lib/sign";
import { whileSaving } from "../lib/while-saving";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { ApprovedNote, useKeptPlace } from "./approved-note";
import { useAgentClock } from "./use-agent-clock";

/** For the shell's message, when the screen that made the change is gone. A signature is made again there, never from a message. */
export const lostPermissions = (failure: unknown): Unsaved => ({
  app: "Agent",
  // An unfinished change is not a lost one: the new permissions may already apply.
  what:
    failure instanceof PendingRevocation
      ? "latest permissions change in full"
      : "agent's permissions",
  detail:
    failure instanceof PendingRevocation
      ? `${failure.message} Open Permissions in Agent.`
      : "The previous ones still apply. Open Permissions in Agent to change them again.",
});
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
  const leftUnsaved = useLeftUnsaved(session);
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
      void whileSaving(
        decideMemory(client, request, decision, createAgentSigner(session, client).signMemory),
      )
        .then(
          () =>
            setDecided((current) =>
              new Map(current).set(request.id, {
                ...request,
                state: decision === "approve" ? "approved" : "denied",
              }),
            ),
          () => {
            setFailed(true);
            leftUnsaved({
              app: "Agent",
              what: "answer about what your agent may remember",
              detail: "Open Approvals in Agent to see it, and answer again.",
            });
          },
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

/**
 * Where the owner said it, and when. Only an approved memory's own account of that is repeated as
 * a fact: anything that can write to the pod can write a request that says the same.
 */
export function MemoryOrigin({ stored, approved }: { stored: StoredMemory; approved: boolean }) {
  const { client } = useAgentWorkspace();
  const now = useAgentClock();
  const { memory } = stored;
  if (!memory) return null;
  const conversation = memoryConversation(client, memory);
  return (
    <>
      {conversation ? (
        <>
          {approved ? "You said this in" : "Your agent says you said this in"}{" "}
          <Link href={`/agent/chat/c/${encodeURIComponent(conversation)}`}>a conversation</Link>
        </>
      ) : memory.source === client.paths.memory ? (
        approved ? (
          "You added this here"
        ) : (
          "Your agent says you added this in Memory"
        )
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
        <p className="agent-muted">For your agent's memory</p>
      </div>
    </div>
  );
}

/** Declining ends what is kept at the same address too, so say what that is before it is pressed. */
function MemoryReplaces({ replaces, state }: Pick<MemoryRequest, "replaces"> & { state: string }) {
  if (state !== "pending" || !replaces) return null;
  return (
    <p className="agent-notice" data-tone="warn">
      {replaces === "unknown" ? (
        <>
          Something is already kept in the place where this would go, and it couldn't be checked. If
          your agent remembers it, declining this makes it forget that too.
        </>
      ) : (
        <>
          Another app may have put this here, in the place of something your agent already
          remembers: {replaces.memory ? <q>{replaces.memory.fact}</q> : UNREADABLE_MEMORY}. If you
          decline this, your agent forgets that too. Your agent can't save this in the same place,
          so approving it changes nothing.
        </>
      )}{" "}
      See <Link href="/agent/memory">what it remembers</Link>.
    </p>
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
        <MemoryOrigin stored={stored} approved={false} />
      </p>
    </div>
  );
}

function MemoryDecided({ request, outlook }: { request: MemoryRequest; outlook: Outlook }) {
  if (request.state === "pending") return null;
  return (
    <div className="agent-decided" data-state={request.state}>
      <p>
        {request.state === "approved" ? (
          <ApprovedNote subject="memory" outlook={outlook} control />
        ) : (
          "Declined. Your agent won't remember this."
        )}
      </p>
      {request.state === "approved" && <Link href="/agent/memory">See what it remembers</Link>}
    </div>
  );
}

type Decide = (request: MemoryRequest, decision: "approve" | "deny") => void;

/** One thing to remember, in the list of approvals. */
export function MemoryRequestCard({
  request,
  outlook,
  busy,
  decide,
  onOpen,
  onStep,
}: {
  request: MemoryRequest;
  outlook: Outlook;
  busy: boolean;
  decide: Decide;
  onOpen(): void;
  onStep(event: KeyboardEvent<HTMLAnchorElement>): void;
}) {
  const title = memoryTitle(request);
  const kept = useKeptPlace<HTMLDivElement>(request.state === "pending");
  const act = (decision: "approve" | "deny") => {
    kept.act();
    decide(request, decision);
  };
  return (
    <li className="agent-card agent-request">
      <MemoryHeading stored={request} />
      <MemoryWords stored={request} />
      <MemoryReplaces replaces={request.replaces} state={request.state} />
      <div ref={kept.place} tabIndex={-1} className="agent-focus-target">
        <MemoryDecided request={request} outlook={outlook} />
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
  outlook,
  busy,
  decide,
}: {
  request: MemoryRequest;
  outlook: Outlook;
  busy: boolean;
  decide: Decide;
}) {
  return (
    <article className="agent-card agent-request">
      <MemoryHeading stored={request} heading="h2" />
      <MemoryWords stored={request} />
      <MemoryReplaces replaces={request.replaces} state={request.state} />
      <p className="agent-muted">
        Your approval lasts until you make your agent forget this. It covers these exact words and
        nothing else.
      </p>
      <div role="status">
        <MemoryDecided request={request} outlook={outlook} />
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
  approved: { label: undefined, icon: Check },
  denied: { label: "Declined", icon: X },
  remembered: { label: "Remembered", icon: Check },
  ignored: { label: "Not approved. Your agent ignores this.", icon: X },
} as const;
/** The same request in the conversation where the owner made it. */
export function MemoryInlineCard({
  stored,
  state,
  outlook,
  busy,
  decide,
}: {
  stored: StagedMemory & { approved?: boolean };
  state: InlineMemoryState;
  outlook: Outlook;
  busy: boolean;
  decide(decision: "approve" | "deny"): void;
}) {
  const title = memoryTitle(stored);
  // What is in the pod counts as remembered only with the owner's signature.
  const kept = state === "remembered";
  const ignored = kept && !stored.approved;
  const { label, icon: Icon } = INLINE[ignored ? "ignored" : state];
  const place = useKeptPlace<HTMLParagraphElement>(state === "pending");
  const act = (decision: "approve" | "deny") => {
    place.act();
    decide(decision);
  };
  return (
    <article
      className="agent-inline-proposal"
      data-state={ignored ? "denied" : kept ? "sent" : state}
    >
      <header>
        <Brain size={18} aria-hidden="true" />
        <div>
          <h3>{title}</h3>
          <p>For your agent's memory</p>
        </div>
      </header>
      {stored.memory ? (
        <blockquote className="agent-plaintext">{stored.memory.fact}</blockquote>
      ) : (
        <p>This app can't show it in full, so you can't approve it here.</p>
      )}
      <MemoryReplaces replaces={stored.replaces} state={state} />
      {state === "pending" && (
        <div className="agent-proposal-actions">
          {stored.memory && (
            <Button size="sm" disabled={busy} onClick={() => act("approve")}>
              Approve
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("deny")}>
            Decline
          </Button>
        </div>
      )}
      <footer>
        <p ref={place.place} role="status" tabIndex={-1} className="agent-focus-target">
          <Icon size={14} aria-hidden="true" />
          {label ?? <ApprovedNote subject="memory" outlook={outlook} />}
        </p>
        {kept ? (
          <Link className="agent-proposal-link" href="/agent/memory">
            {ignored ? "Open Memory" : "See what it remembers"}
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
 * Only what the owner has approved counts: a file that something else put in the pod must not
 * lead to wider permissions. The button names every kind of memory that it adds.
 */
export function MemoryPermission({
  memories,
}: {
  memories: readonly (KeptMemory | MemoryRequest)[];
}) {
  const { client, session } = useAgentWorkspace();
  const device = useApprovalDevice();
  const mandate = useAgentQuery(client.paths.mandates, (c) => loadVerifiedMandate(c, session));
  const leftUnsaved = useLeftUnsaved(session);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unfinished, setUnfinished] = useState<PendingRevocation>();
  const shown = memories.filter(
    (row) => row.memory && ("state" in row ? row.state === "approved" : row.approved),
  );
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    void work()
      .then(
        () => setUnfinished(undefined),
        (failure) => {
          if (failure instanceof PendingRevocation) setUnfinished(failure);
          else setError("Couldn't change your permissions. Try again.");
          leftUnsaved(lostPermissions(failure));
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
  if (!mandate.data)
    return problem(
      "Your agent can keep this, but it can't use it yet, because you haven't given it any permissions.",
      <Button asChild>
        <Link href="/agent/permissions">Choose its permissions</Link>
      </Button>,
    );
  const missing = missingMemoryScope(mandate.data, shown);
  if (!missing.length) return null;
  const kinds = new Intl.ListFormat("en-GB", { type: "conjunction" }).format(
    missing.map(memoryCategoryLabel),
  );
  return problem(
    `Your agent can keep what you approved under ${kinds}, but your permissions don't let it use that.`,
    <Button
      disabled={busy}
      onClick={() =>
        void device.requireKey(() => run(() => allowMemories(client, session, missing)))
      }
    >
      Also let it use {kinds}
    </Button>,
  );
}
