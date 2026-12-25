// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account, ActionProposal, ConversationTurn } from "@jeswr/agent-model";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { ArrowDown, Copy, Pencil } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PodSession } from "../../../lib/session/pod-session";
import { additionFor } from "../lib/additions";
import { canAnswerAgain } from "../lib/another-answer";
import { type Outlook, proposalSentence } from "../lib/approval-details";
import { messageFiles } from "../lib/attachments";
import type { PendingTurn } from "../lib/chat-work";
import { plainText } from "../lib/chips";
import type { AgentClient } from "../lib/client";
import { formatDay, formatTime, formatWhen } from "../lib/format";
import type { StagedMemory } from "../lib/memory";
import { resourceSlug } from "../lib/paths";
import type { ProposalProgress } from "../lib/proposal-state";
import type { AnswerProgress } from "../lib/readers";
import type { Repeat } from "../lib/repeats";
import type { Lookup } from "../lib/use-requests";
import { AnotherAnswer, ReadAloud } from "./answer-actions";
import { MessageFiles } from "./chat-files";
import { ProposalCard } from "./chat-proposal";
import { MessageText } from "./chat-text";
import { type InlineMemoryState, MemoryInlineCard } from "./memories";
import { RepeatQuestion } from "./repeat-question";

/** Loaded when it is needed: it brings what writes to Tasks and Calendar. */
const AdditionCard = dynamic(() => import("./chat-addition").then((module) => module.AdditionCard));

export interface ThreadRequests {
  find(id: string): { proposal: ActionProposal; progress: ProposalProgress } | undefined;
  /** What is known about a request that `find` doesn't have. */
  lookup(id: string): Lookup;
  /** Look for the requests again after they couldn't be read. */
  reload(): void;
  replaced(id: string): boolean;
  /** What decides when the agent can act on an approval. */
  outlook: Outlook;
  /** What the owner asked the agent to remember in this message. */
  memories(turn: string): {
    stored: StagedMemory;
    state: InlineMemoryState;
    decide(decision: "approve" | "deny"): void;
  }[];
  accounts: Account[];
  busy: boolean;
  decide(proposal: ActionProposal, decision: "approve" | "deny"): void;
  change(proposal: ActionProposal): void;
}

/** The messages an answer is for: everything the owner wrote since the agent last spoke. */
function answered(turns: readonly ConversationTurn[], index: number): ConversationTurn[] {
  const before = turns.slice(0, index);
  return before.slice(before.findLastIndex((turn) => turn.role === "agent") + 1);
}

const REFUSED = {
  full: "Your pod is full, so this wasn't sent. Make some room in it, then try again.",
  large: "Your pod doesn't take files this large. Edit the message to leave one out.",
};
const DOING = {
  looking: "Looking through your pod",
  remembering: "Checking what it remembers",
  proposing: "Preparing something for you to approve",
  writing: "Writing",
};
/** How close to the end still counts as reading the newest message, in pixels. */
const NEAR_END = 96;

export function Thread({
  turns,
  pending,
  requests,
  session,
  client,
  now,
  at,
  waiting,
  progress,
  notice,
  retry,
  discard,
  again,
  ask,
  repeats,
}: {
  /** Oldest first. */
  turns: ConversationTurn[];
  pending: readonly PendingTurn[];
  requests: ThreadRequests;
  session: PodSession;
  client: AgentClient;
  now: number;
  /** The number of the message to open at, when it was looked for. */
  at?: string | undefined;
  /** The agent is running and owes an answer. */
  waiting: boolean;
  /** What it is doing meanwhile, when it says so. */
  progress?: AnswerProgress | undefined;
  /** Why no answer is coming for now, if that is so. */
  notice: ReactNode;
  retry(turn: PendingTurn): void;
  discard(turn: PendingTurn): void;
  /** Put a sent message back in the box, to change it and ask again. */
  again(turn: ConversationTurn): void;
  /** Send words that the owner chose from a menu. */
  ask(words: string): void;
  /** The questions that the agent answers again at a set time. */
  repeats: readonly Repeat[];
}) {
  const storage = session.storageUrl;
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  /** Whether to stay at the end as messages arrive. Scrolling back to read turns it off. */
  const follow = useRef(true);
  const [behind, setBehind] = useState(false);
  const newest = turns.at(-1);
  const writing = waiting && !notice && progress?.text;
  const readAlong = useRef(false);
  useEffect(() => {
    if (writing) readAlong.current = true;
  }, [writing]);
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
  const target = at && turns.find(({ id }) => resourceSlug(id) === at)?.id;
  useLayoutEffect(() => {
    const row = target && box.current?.querySelector<HTMLElement>("[data-found]");
    if (!row || !box.current) return;
    follow.current = false;
    box.current.scrollTop = row.offsetTop - box.current.clientHeight / 3;
  }, [target]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each message that arrives
  useLayoutEffect(() => {
    const arrived = opened.current;
    opened.current = turns.length > 0;
    if (follow.current) {
      toEnd();
      const rows = box.current?.querySelectorAll<HTMLElement>(".agent-turns [data-role]");
      const row = rows?.[rows.length - 1];
      // An answer longer than the screen is read from its start, unless it was read on the way.
      const read = readAlong.current;
      readAlong.current = false;
      if (arrived && !read && newest?.role === "agent" && box.current && row) {
        if (row.offsetHeight > box.current.clientHeight - NEAR_END) {
          follow.current = false;
          box.current.scrollTop = row.offsetTop - 12;
        }
      }
    } else if (arrived && newest?.role === "agent") setBehind(true);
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
            {turns.map((turn, index) => {
              const files = turn.role === "owner" ? messageFiles(turn) : [];
              return (
                <Fragment key={turn.id}>
                  {separator(turn.createdAt)}
                  <li data-role={turn.role} data-found={turn.id === target || undefined}>
                    <span className="sr-only">{turn.role === "owner" ? "You" : "Agent"}</span>
                    {files.length > 0 && <MessageFiles client={client} files={files} />}
                    {turn.text.trim() && <MessageText text={turn.text} storage={storage} />}
                    {[...new Set(turn.refersToProposal)].map((ref) => {
                      // The card stands where the request was made. Later messages only mention it.
                      const first = turn.role === "agent" && !introduced.has(ref);
                      if (turn.role === "agent") introduced.add(ref);
                      return (
                        <Reference
                          key={ref}
                          id={ref}
                          card={first}
                          turn={turn}
                          requests={requests}
                        />
                      );
                    })}
                    {/* The card stands under the answer to the message that asked for it. */}
                    {turn.role === "agent" &&
                      answered(turns, index)
                        .flatMap(({ id }) => requests.memories(id))
                        .map(({ stored, state, decide }) => (
                          <MemoryInlineCard
                            key={stored.terms.target}
                            stored={stored}
                            state={state}
                            outlook={requests.outlook}
                            busy={requests.busy}
                            decide={decide}
                          />
                        ))}
                    {/* The demo agent can't write to Tasks or Calendar, so the owner adds these. */}
                    {session.mode === "demo" &&
                      turn.role === "agent" &&
                      answered(turns, index).map((asked) => {
                        const addition = !asked.attachments?.length && additionFor(asked);
                        return (
                          addition && (
                            <AdditionCard
                              key={asked.id}
                              turn={asked}
                              addition={addition}
                              session={session}
                            />
                          )
                        );
                      })}
                    <div className="agent-turn-foot">
                      <time dateTime={turn.createdAt} title={formatWhen(turn.createdAt, now)}>
                        {formatTime(turn.createdAt)}
                      </time>
                      {turn.role === "owner" && (
                        <IconButton
                          variant="ghost"
                          size="icon-sm"
                          label="Edit and send again"
                          onClick={() => again(turn)}
                        >
                          <Pencil size={14} aria-hidden="true" />
                        </IconButton>
                      )}
                      {turn.role === "owner" && <RepeatQuestion turn={turn} repeats={repeats} />}
                      {turn.text.trim() && (
                        <IconButton
                          variant="ghost"
                          size="icon-sm"
                          label="Copy message"
                          onClick={() =>
                            void navigator.clipboard.writeText(plainText(turn.text)).then(
                              () => toast.success("Message copied"),
                              () =>
                                toast.error("The message couldn't be copied. Select it instead."),
                            )
                          }
                        >
                          <Copy size={14} aria-hidden="true" />
                        </IconButton>
                      )}
                      {turn.role === "agent" && turn.text.trim() && (
                        <ReadAloud message={turn.id} text={turn.text} />
                      )}
                      {turn === newest && !pending.length && canAnswerAgain(turns) && (
                        <AnotherAnswer ask={ask} />
                      )}
                    </div>
                  </li>
                </Fragment>
              );
            })}
            {pending.map((turn) => (
              <Fragment key={turn.key}>
                {separator(turn.at)}
                <li data-role="owner" data-pending={turn.failed ? "failed" : "saving"}>
                  <span className="sr-only">You</span>
                  {turn.files && <MessageFiles client={client} files={turn.files} />}
                  {turn.text.trim() && <MessageText text={turn.text} storage={storage} />}
                  {turn.failed ? (
                    <div role="alert" className="agent-chat-failed">
                      <p>
                        {turn.refused
                          ? REFUSED[turn.refused]
                          : "This may not have been sent. Check your connection and try again. Trying again won't send it twice."}
                      </p>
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
            {writing && (
              // The log reads out the whole answer once it is there, and not each new word of it.
              <li data-role="agent" data-writing aria-live="off">
                <span className="sr-only">Agent</span>
                <MessageText text={writing} storage={storage} />
              </li>
            )}
          </ol>
          {waiting && !notice && (
            <p
              role="status"
              aria-label={progress ? DOING[progress.step] : "Your agent is thinking"}
              className="agent-typing"
              data-writing={writing ? true : undefined}
            >
              <span aria-hidden="true" />
              <span aria-hidden="true" />
              <span aria-hidden="true" />
              {progress && !writing && <small aria-hidden="true">{DOING[progress.step]}</small>}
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
    if (!found) {
      const looked = slug ? requests.lookup(id) : "missing";
      if (looked === "missing")
        return (
          <p className="agent-chat-missing">
            This request can't be shown. It may have been removed.
          </p>
        );
      if (looked === "unreadable")
        return (
          <p role="alert" className="agent-chat-missing">
            This request couldn't be read.{" "}
            <Button size="sm" variant="link" onClick={requests.reload}>
              Try again
            </Button>
          </p>
        );
      return (
        <div role="status" className="agent-card-loading">
          <span className="sr-only">Getting the request</span>
        </div>
      );
    }
    return (
      <ProposalCard
        proposal={found.proposal}
        accounts={requests.accounts}
        progress={found.progress}
        outlook={requests.outlook}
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
