// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account, ActionProposal, ConversationTurn } from "@jeswr/agent-model";
import { Button } from "@jeswr/suite-ui";
import { ArrowDown } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { proposalSentence } from "../lib/approval-details";
import { formatDay, formatTime, formatWhen } from "../lib/format";
import type { StoredMemory } from "../lib/memory";
import { resourceSlug } from "../lib/paths";
import type { ProposalCardState } from "../lib/proposal-state";
import { ProposalCard } from "./chat-proposal";
import { MessageText } from "./chat-text";
import { type InlineMemoryState, MemoryInlineCard } from "./memories";

/** A message on its way to the pod. */
export interface PendingTurn {
  key: string;
  text: string;
  at: string;
  failed: boolean;
}
export interface ThreadRequests {
  /** Undefined while the records behind the cards are still loading. */
  find(id: string): { proposal: ActionProposal; state: ProposalCardState } | undefined;
  replaced(id: string): boolean;
  loaded: boolean;
  /** What the owner asked the agent to remember in this message. */
  memories(turn: string): {
    stored: StoredMemory;
    state: InlineMemoryState;
    decide(decision: "approve" | "deny"): void;
  }[];
  accounts: Account[];
  busy: boolean;
  decide(proposal: ActionProposal, decision: "approve" | "deny"): void;
  change(proposal: ActionProposal): void;
}

/** How close to the end still counts as reading the newest message, in pixels. */
const NEAR_END = 96;

export function Thread({
  turns,
  pending,
  requests,
  storage,
  now,
  waiting,
  notice,
  retry,
  discard,
}: {
  /** Oldest first. */
  turns: ConversationTurn[];
  pending: PendingTurn[];
  requests: ThreadRequests;
  storage: string;
  now: number;
  /** The agent is running and owes an answer. */
  waiting: boolean;
  /** Why no answer is coming for now, if that is so. */
  notice: ReactNode;
  retry(turn: PendingTurn): void;
  discard(turn: PendingTurn): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  /** Whether to stay at the end as messages arrive. Scrolling back to read turns it off. */
  const follow = useRef(true);
  const [behind, setBehind] = useState(false);
  const newest = turns.at(-1);
  const toEnd = () => {
    follow.current = true;
    setBehind(false);
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  };
  const sent = pending.length;
  // The owner's own message always comes into view, wherever they were reading.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each message sent
  useLayoutEffect(() => {
    if (sent) toEnd();
  }, [sent]);
  const opened = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each message that arrives
  useLayoutEffect(() => {
    const arrived = opened.current;
    opened.current = turns.length > 0;
    if (follow.current) {
      toEnd();
      const rows = box.current?.querySelectorAll<HTMLElement>(".agent-turns [data-role]");
      const row = rows?.[rows.length - 1];
      // An answer longer than the screen is read from its start.
      if (arrived && newest?.role === "agent" && box.current && row) {
        if (row.offsetHeight > box.current.clientHeight - NEAR_END) {
          follow.current = false;
          box.current.scrollTop = row.offsetTop - 12;
        }
      }
    } else if (newest?.role === "agent") setBehind(true);
  }, [newest?.id]);
  // Request cards fill in after their message, and the phone's keyboard shrinks the box.
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !box.current || !content.current) return;
    const observer = new ResizeObserver(() => {
      if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight;
    });
    observer.observe(box.current);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);
  const introduced = new Set<string>();
  let day = "";
  const separator = (at: string) => {
    const label = formatDay(at, now);
    if (label === day) return null;
    day = label;
    return (
      <li className="agent-chat-day">
        <span>{label}</span>
      </li>
    );
  };
  return (
    <div className="agent-chat-scroller">
      <section
        ref={box}
        className="agent-chat-scroll"
        aria-label="Messages"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: lets the keyboard scroll the conversation
        tabIndex={0}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          follow.current = scrollHeight - scrollTop - clientHeight < NEAR_END;
          if (follow.current) setBehind(false);
        }}
      >
        <div ref={content} className="agent-chat-content" role="log" aria-label="Conversation">
          <ol className="agent-turns">
            {turns.map((turn, index) => (
              <Fragment key={turn.id}>
                {separator(turn.createdAt)}
                <li data-role={turn.role}>
                  <span className="sr-only">{turn.role === "owner" ? "You" : "Agent"}</span>
                  <MessageText text={turn.text} storage={storage} />
                  {[...new Set(turn.refersToProposal)].map((ref) => {
                    // The card stands where the request was made. Later messages only mention it.
                    const first = turn.role === "agent" && !introduced.has(ref);
                    if (turn.role === "agent") introduced.add(ref);
                    return (
                      <Reference key={ref} id={ref} card={first} turn={turn} requests={requests} />
                    );
                  })}
                  {/* The card stands under the answer to the message that asked for it. */}
                  {turn.role === "agent" &&
                    index > 0 &&
                    requests
                      .memories((turns[index - 1] as ConversationTurn).id)
                      .map(({ stored, state, decide }) => (
                        <MemoryInlineCard
                          key={stored.terms.target}
                          stored={stored}
                          state={state}
                          busy={requests.busy}
                          decide={decide}
                        />
                      ))}
                  <time dateTime={turn.createdAt} title={formatWhen(turn.createdAt, now)}>
                    {formatTime(turn.createdAt)}
                  </time>
                </li>
              </Fragment>
            ))}
            {pending.map((turn) => (
              <Fragment key={turn.key}>
                {separator(turn.at)}
                <li data-role="owner" data-pending={turn.failed ? "failed" : "saving"}>
                  <span className="sr-only">You</span>
                  <MessageText text={turn.text} storage={storage} />
                  {turn.failed ? (
                    <div role="alert" className="agent-chat-failed">
                      <p>Not sent. Check your connection and try again.</p>
                      <Button size="sm" variant="outline" onClick={() => retry(turn)}>
                        Try again
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => discard(turn)}>
                        Edit
                      </Button>
                    </div>
                  ) : (
                    <time>Sending…</time>
                  )}
                </li>
              </Fragment>
            ))}
          </ol>
          {waiting && !notice && (
            <p role="status" aria-label="Your agent is thinking" className="agent-typing">
              <span aria-hidden="true" />
              <span aria-hidden="true" />
              <span aria-hidden="true" />
            </p>
          )}
          {notice}
        </div>
      </section>
      {behind && (
        <Button size="sm" className="agent-chat-newest" onClick={toEnd}>
          <ArrowDown size={16} aria-hidden="true" />
          New message
        </Button>
      )}
    </div>
  );
}

/** What a message says about a request: the card itself, or a short link back to it. */
function Reference({
  id,
  card,
  turn,
  requests,
}: {
  id: string;
  card: boolean;
  turn: ConversationTurn;
  requests: ThreadRequests;
}) {
  const slug = resourceSlug(id);
  const found = requests.find(id);
  if (card) {
    if (!slug) return <small>{id}</small>;
    if (!found)
      return requests.loaded ? (
        <p className="agent-chat-missing">This request can't be shown. It may have been removed.</p>
      ) : (
        <div className="agent-card-loading" aria-hidden="true" />
      );
    return (
      <ProposalCard
        proposal={found.proposal}
        accounts={requests.accounts}
        state={found.state}
        replaced={requests.replaced(id)}
        busy={requests.busy}
        decide={(decision) => requests.decide(found.proposal, decision)}
        change={() => requests.change(found.proposal)}
      />
    );
  }
  if (turn.role !== "owner" || !slug) return null;
  return (
    <Link className="agent-chat-about" href={`/agent/approvals/${encodeURIComponent(slug)}`}>
      About: {found ? proposalSentence(found.proposal, requests.accounts).title : "a request"}
    </Link>
  );
}
