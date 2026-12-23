// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ActionProposal, ConversationTurn } from "@jeswr/agent-model";
import {
  Button,
  ErrorState,
  LoadingSkeleton,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@jeswr/suite-ui";
import { ArrowLeft, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { proposalSentence } from "../lib/approval-details";
import { isLoaded } from "../lib/client";
import { collection } from "../lib/collections";
import {
  appendOwnerTurn,
  conversationTitle,
  knownThread,
  newConversation,
  readConversationList,
  readThread,
  replyPollDelay,
  TURN_TEXT_LIMIT,
} from "../lib/conversation";
import { deviceState, readMarkerKey, saveDeviceState } from "../lib/device-state";
import { formatWhen } from "../lib/format";
import { useAgentClock, useAgentQuery, useAgentWorkspace, useSteady } from "../lib/hooks";
import { type KeptMemory, memoryRequests, readMemories, readMemoryRequests } from "../lib/memory";
import { guardSlug } from "../lib/paths";
import { proposalCardState } from "../lib/proposal-state";
import {
  loadedRecords,
  readAccounts,
  readApprovals,
  readOutbox,
  readProposals,
} from "../lib/readers";
import { RESTART_STEPS, SETUP_STEPS } from "../lib/setup-steps";
import { createAgentSigner } from "../lib/sign";
import { createAgentVerifier } from "../lib/verify";
import { AgentControl } from "./agent-control";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { Composer } from "./chat-composer";
import { ConversationList } from "./chat-list";
import { type PendingTurn, Thread, type ThreadRequests } from "./chat-thread";
import { useMemoryDecisions } from "./memories";
import { SetupSteps } from "./setup-steps";
import { useDaemonStatus } from "./status-pill";
import "./chat.css";

const STARTERS = [
  "What's on this week?",
  "What needs my attention?",
  "Sum up my inbox",
  "What can you do?",
];
/** Set when a first message opens its conversation, so typing can go on in the new screen. */
let keepTyping = false;

function Offline({ lastSeen, address }: { lastSeen: string | undefined; address: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="agent-chat-notice" role="status">
      <p>
        <strong>{lastSeen ? "Your agent isn't running" : "Your agent isn't set up yet"}</strong>
        {lastSeen
          ? `It last checked in ${formatWhen(lastSeen)}. Your messages are saved, and it will answer them when it is back.`
          : "It runs on a computer of yours. Your messages are saved, and it will answer them once it has started."}
      </p>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {lastSeen ? "How to start it" : "How to set it up"}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="agent-app agent-detail-sheet">
          <SheetTitle>{lastSeen ? "Start your agent" : "Set up your agent"}</SheetTitle>
          <SheetDescription>Do this at the computer it runs on.</SheetDescription>
          <SetupSteps steps={lastSeen ? RESTART_STEPS : SETUP_STEPS} address={address} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Chat({ id }: { id?: string | undefined }) {
  const { client, session } = useAgentWorkspace();
  const now = useAgentClock();
  const router = useRouter();
  const params = useSearchParams();
  const device = useApprovalDevice();
  const status = useDaemonStatus();
  const [text, setText] = useState("");
  const [about, setAbout] = useState<ActionProposal>();
  const [pending, setPending] = useState<PendingTurn[]>([]);
  /** Messages this screen has saved, shown until the pod's own listing holds them. */
  const [saved, setSaved] = useState<ConversationTurn[]>([]);
  const [stopRequest, setStopRequest] = useState(0);
  const [markers, setMarkers] = useState<Record<string, number>>({});
  const [deciding, setDeciding] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const conversationsKey = client.paths.conversations;
  const conversations = useSteady(
    useAgentQuery(conversationsKey, readConversationList, 300),
    conversationsKey,
  );
  const threadKey = id
    ? client.paths.resolveSlug("conversations", id)
    : `${client.paths.conversations}#none`;
  const threadQuery = useAgentQuery(
    threadKey,
    (c) => (id ? readThread(c, id) : Promise.resolve(collection<ConversationTurn>([]))),
    300,
  );
  const thread = useSteady(threadQuery, threadKey);
  const proposals = useSteady(
    useAgentQuery(client.paths.proposals, readProposals, 300),
    client.paths.proposals,
  );
  const approvals = useSteady(
    useAgentQuery(
      client.paths.approvals,
      (c) => readApprovals(c, createAgentVerifier(session)),
      300,
    ),
    client.paths.approvals,
  );
  const outbox = useSteady(
    useAgentQuery(client.paths.outbox, readOutbox, 300),
    client.paths.outbox,
  );
  const accounts = useAgentQuery(client.paths.accounts, readAccounts, 300);
  const staged = useSteady(
    useAgentQuery(client.paths.memoryPending, (c) => readMemoryRequests(c, session.webId), 300),
    client.paths.memoryPending,
  );

  // A link can start a message, but only the owner sends it.
  const question = params.get("q");
  const message = params.get("about");
  useEffect(() => {
    if (message) {
      try {
        setText(`Please help me reply to message ${guardSlug(message)}. `);
      } catch {
        toast.error("That link doesn't point to a message.");
        return;
      }
    } else if (question) setText(question.slice(0, TURN_TEXT_LIMIT));
    else return;
    composer.current?.focus();
  }, [question, message]);
  useEffect(() => {
    if (!keepTyping) return;
    keepTyping = false;
    composer.current?.focus();
  }, []);

  const loaded = thread.status === "ready" ? thread.data : undefined;
  const turns = useMemo(() => {
    const rows = loaded ? loadedRecords(loaded) : id ? knownThread(client, id) : [];
    const known = new Set(rows.map((turn) => turn.id));
    return [...rows, ...saved.filter((turn) => !known.has(turn.id))];
  }, [loaded, id, client, saved]);
  const unreadable = loaded ? loaded.filter((row) => !isLoaded(row)).length : 0;
  const latest = turns.at(-1);
  // Every memory is checked when it is read, so read them only for a conversation that made one.
  const remembers = turns.some((turn) => turn.role === "owner" && /\bremember\b/i.test(turn.text));
  const memoryKey = remembers ? client.paths.memory : `${client.paths.memory}#none`;
  const kept = useSteady(
    useAgentQuery(
      memoryKey,
      (c) =>
        remembers
          ? readMemories(c, session.webId, createAgentVerifier(session))
          : Promise.resolve(collection<KeptMemory>([])),
      300,
    ),
    memoryKey,
  );

  // What has been read on this device.
  useEffect(() => {
    if (conversations.status !== "ready") return;
    const next: Record<string, number> = {};
    for (const row of loadedRecords(conversations.data))
      next[row.id] = Number(deviceState(readMarkerKey(session.webId, row.id))) || 0;
    setMarkers(next);
  }, [conversations, session.webId]);
  useEffect(() => {
    if (!id || !latest) return;
    const mark = () => {
      if (document.visibilityState !== "visible") return;
      const key = readMarkerKey(session.webId, threadKey);
      const value = Math.max(Number(deviceState(key)) || 0, Date.parse(latest.createdAt));
      saveDeviceState(key, String(value));
      setMarkers((current) => ({ ...current, [threadKey]: value }));
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [latest, id, threadKey, session.webId]);

  // Many pods never announce a change made elsewhere, so ask while an answer is due.
  const owed = latest?.role === "owner" ? latest.id : undefined;
  const reload = threadQuery.reload;
  useEffect(() => {
    if (!owed || session.mode === "demo") return;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      const delay = replyPollDelay(attempt++);
      if (delay === undefined) return;
      timer = setTimeout(() => {
        if (document.visibilityState === "visible") reload();
        next();
      }, delay);
    };
    next();
    return () => clearTimeout(timer);
  }, [owed, session.mode, reload]);

  /** Messages are saved in the order they were written, one at a time. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const target = useRef(id);
  target.current = id ?? target.current;
  const save = (turn: PendingTurn, refs: string[]) => {
    queue.current = queue.current.then(async () => {
      try {
        const opening = target.current === undefined;
        const slug = target.current ?? (await newConversation(client));
        target.current = slug;
        const record = await appendOwnerTurn(
          client,
          slug,
          session.webId,
          turn.text,
          undefined,
          refs,
        );
        setSaved((current) => [...current, record]);
        setPending((current) => current.filter(({ key }) => key !== turn.key));
        if (opening) {
          keepTyping = document.activeElement === composer.current;
          router.push(`/agent/chat/c/${slug}`);
        }
      } catch {
        setPending((current) =>
          current.map((row) => (row.key === turn.key ? { ...row, failed: true } : row)),
        );
      }
    });
  };
  const references = useRef(new Map<string, string[]>());
  const send = (words = text) => {
    if (!words.trim() || words.length > TURN_TEXT_LIMIT) return;
    if (words.trim().toLowerCase() === "/stop") {
      setText("");
      setStopRequest((count) => count + 1);
      return;
    }
    const turn = {
      key: crypto.randomUUID(),
      text: words,
      at: new Date().toISOString(),
      failed: false,
    };
    const refs = about ? [about.id] : [];
    references.current.set(turn.key, refs);
    setPending((current) => [...current, turn]);
    setText("");
    setAbout(undefined);
    composer.current?.focus();
    save(turn, refs);
  };

  const decide = useCallback(
    (proposal: ActionProposal, decision: "approve" | "deny") =>
      void device.requireKey(() => {
        setDeciding(true);
        void createAgentSigner(session, client)
          .signApproval(proposal, decision)
          .then(
            () => approvals.reload(),
            () => toast.error("Your decision wasn't saved. Try again."),
          )
          .finally(() => setDeciding(false));
      }),
    [device, session, client, approvals.reload],
  );
  const remember = useMemoryDecisions(
    staged.status === "ready" && approvals.status === "ready"
      ? memoryRequests(
          loadedRecords(staged.data),
          loadedRecords(approvals.data),
          now,
          approvals.data.complete,
        )
      : [],
  );
  const remembered = kept.status === "ready" ? loadedRecords(kept.data) : [];
  /** Read again on every render: a decision changes it, and there are never many. */
  const memories: ThreadRequests["memories"] = (turn) => [
    ...remembered
      .filter(({ memory }) => memory?.source === turn)
      .map((stored) => ({ stored, state: "remembered" as const, decide: () => {} })),
    ...remember.requests
      .filter(
        ({ memory, terms }) =>
          memory?.source === turn &&
          !remembered.some((stored) => stored.terms.target === terms.target),
      )
      .map((stored) => ({
        stored,
        state: stored.state,
        decide: (decision: "approve" | "deny") => remember.decide(stored, decision),
      })),
  ];
  useEffect(() => {
    if (remember.failed) toast.error("Your decision wasn't saved. Try again.");
  }, [remember.failed]);
  const requests = useMemo((): Omit<ThreadRequests, "memories"> => {
    const ready =
      proposals.status === "ready" && approvals.status === "ready" && outbox.status === "ready";
    const all = ready ? loadedRecords(proposals.data) : [];
    const decisions = ready ? loadedRecords(approvals.data) : [];
    const transmissions = ready ? loadedRecords(outbox.data) : [];
    const newer = new Set(all.map(({ intent }) => intent.parameters.replaces));
    return {
      find: (ref) => {
        const proposal = all.find((row) => row.id === ref);
        return (
          proposal && {
            proposal,
            state: proposalCardState(proposal, decisions, transmissions, now),
          }
        );
      },
      replaced: (ref) => newer.has(ref) && all.find((row) => row.id === ref)?.state === "expired",
      loaded:
        ready ||
        [proposals.status, approvals.status, outbox.status].some((state) => state === "error"),
      accounts: accounts.status === "ready" ? loadedRecords(accounts.data) : [],
      busy: deciding,
      decide,
      change: (proposal) => {
        setAbout(proposal);
        setText("Change: ");
        composer.current?.focus();
      },
    };
  }, [proposals, approvals, outbox, accounts, now, deciding, decide]);

  const waiting = latest?.role === "owner" && pending.length === 0;
  const stopped = status.state === "stopped";
  const quiet = stopped || status.state === "paused";
  let notice: ReactNode = null;
  if (status.state === "offline" && status.query.status === "ready")
    notice = <Offline lastSeen={status.lastSeen} address={session.webId} />;
  else if (quiet)
    notice = (
      <div className="agent-chat-notice" role="status">
        <p>
          <strong>{stopped ? "Your agent is stopped" : "Your agent is paused"}</strong>
          Your messages are saved. It will answer them when you resume it.
        </p>
        <AgentControl
          stopped={status.ownerHalted === true}
          localStop={status.ownerHalted !== true}
        />
      </div>
    );
  const started = turns.length > 0 || pending.length > 0;
  const composing = id !== undefined || ["new", "q", "about"].some((name) => params.has(name));
  const title = id ? conversationTitle(turns[0]?.text ?? pending[0]?.text) : "New conversation";
  const subtitle = {
    running: status.demo ? "Demo agent: fixed rules, not AI" : "Running",
    paused: "Paused",
    stopped: "Stopped",
    offline: "Offline",
    unknown: "Checking your agent",
  }[status.state];
  return (
    <section className="agent-chat" data-view={composing ? "thread" : "list"}>
      <h1 className="sr-only">Chat</h1>
      <ConversationList query={conversations} current={id} markers={markers} now={now} />
      <div className="agent-chat-main">
        <header className="agent-chat-header">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  asChild
                  size="icon"
                  variant="ghost"
                  className="agent-chat-back"
                  aria-label="All conversations"
                >
                  <Link href="/agent/chat">
                    <ArrowLeft size={20} aria-hidden="true" />
                  </Link>
                </Button>
              </TooltipTrigger>
              <TooltipContent>All conversations</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <div>
            <h2>{title}</h2>
            <p>{subtitle}</p>
          </div>
          <AgentControl
            stopped={status.ownerHalted === true}
            localStop={stopped && status.ownerHalted !== true}
            unknown={status.controlLimit === true}
            request={stopRequest}
            triggerLabel="Agent options"
            trigger={<MoreHorizontal size={20} aria-hidden="true" />}
          />
        </header>
        {threadQuery.status === "error" && thread.status === "ready" && (
          <p className="agent-chat-strip" role="status">
            Your pod can't be reached, so newer messages may be missing.{" "}
            <Button size="sm" variant="link" onClick={reload}>
              Try again
            </Button>
          </p>
        )}
        {unreadable > 0 && (
          <p className="agent-chat-strip" role="alert">
            {unreadable === 1
              ? "One message couldn't be read."
              : `${unreadable} messages couldn't be read.`}{" "}
            <Button size="sm" variant="link" onClick={reload}>
              Try again
            </Button>
          </p>
        )}
        {thread.status === "error" ? (
          <div className="agent-chat-scroller">
            <ErrorState error="unreachable" actions={{ retry: thread.reload }} />
          </div>
        ) : id && thread.status === "loading" && !started ? (
          <div className="agent-chat-scroller">
            <LoadingSkeleton label="Opening the conversation" />
          </div>
        ) : started ? (
          <Thread
            key={threadKey}
            turns={turns}
            pending={pending}
            requests={{ ...requests, memories, busy: deciding || remember.busy }}
            storage={session.storageUrl}
            now={now}
            waiting={waiting && status.state === "running"}
            notice={notice}
            retry={(turn) => {
              setPending((current) =>
                current.map((row) => (row.key === turn.key ? { ...row, failed: false } : row)),
              );
              save(turn, references.current.get(turn.key) ?? []);
            }}
            discard={(turn) => {
              setPending((current) => current.filter(({ key }) => key !== turn.key));
              setText((current) => current || turn.text);
              composer.current?.focus();
            }}
          />
        ) : (
          <div className="agent-chat-scroller agent-chat-welcome">
            <h3>What can I help with?</h3>
            <p>
              Your agent can look things up in your pod, plan your days and draft messages. It asks
              you before it sends anything.
            </p>
            <ul aria-label="Suggestions">
              {STARTERS.map((starter) => (
                <li key={starter}>
                  <Button variant="outline" onClick={() => send(starter)}>
                    {starter}
                  </Button>
                </li>
              ))}
            </ul>
            {notice}
          </div>
        )}
        <Composer
          text={text}
          setText={setText}
          input={composer}
          about={about && proposalSentence(about, requests.accounts).title}
          clearAbout={() => {
            setAbout(undefined);
            setText((current) => current.replace(/^Change:\s*/, ""));
            composer.current?.focus();
          }}
          send={() => send()}
          stop={() => setStopRequest((count) => count + 1)}
        />
      </div>
    </section>
  );
}
/** The address decides what a new conversation starts with, so it is read under a boundary. */
export function ChatScreen({ id }: { id?: string }) {
  return (
    <Suspense>
      <Chat key={id ?? "new"} id={id} />
    </Suspense>
  );
}
