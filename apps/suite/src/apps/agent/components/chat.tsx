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
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { proposalSentence } from "../lib/approval-details";
import {
  againFiles,
  type DraftFile,
  draftFile,
  type FileRefused,
  MAX_FILES,
  messageWords,
  names,
  storedAt,
} from "../lib/attachments";
import {
  asChange,
  bringBackChatWork,
  chatWork,
  dropChatWork,
  focusNew,
  openChatWork,
  type PendingTurn,
  refusedFor,
  takenBack,
  turnTime,
  withoutChange,
} from "../lib/chat-work";
import { isLoaded } from "../lib/client";
import { collection } from "../lib/collections";
import {
  appendOwnerTurn,
  conversationTitle,
  isSameMessage,
  knownThread,
  newConversation,
  progressPollDelay,
  readConversationList,
  readThread,
  releaseFile,
  TURN_TEXT_LIMIT,
  tidyConversation,
} from "../lib/conversation";
import { deviceState, readMarkerKey, saveDeviceState } from "../lib/device-state";
import { formatWhen } from "../lib/format";
import {
  useAgentClock,
  useAgentInvalidate,
  useAgentQuery,
  useAgentWorkspace,
  useBackoffPoll,
  useSteady,
} from "../lib/hooks";
import { replyRequest } from "../lib/inbox";
import { type KeptMemory, memoryRequests, readMemories, readMemoryRequests } from "../lib/memory";
import { resourceSlug } from "../lib/paths";
import { loadedRecords, readAccounts, readInboxes, readProgress } from "../lib/readers";
import { RESTART_STEPS, SETUP_STEPS } from "../lib/setup-steps";
import { createAgentSigner } from "../lib/sign";
import { useRequestRecords } from "../lib/use-requests";
import { createAgentVerifier } from "../lib/verify";
import { whileSaving } from "../lib/while-saving";
import { AgentControl } from "./agent-control";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { useOutlook } from "./approved-note";
import { Composer } from "./chat-composer";
import { DraftFiles } from "./chat-files";
import { ConversationList } from "./chat-list";
import { Thread, type ThreadRequests } from "./chat-thread";
import { useMemoryDecisions } from "./memories";
import { redrawPicture } from "./redraw-picture";
import { RepeatStrip, useRepeats } from "./repeat-question";
import { SetupSteps } from "./setup-steps";
import { useDaemonStatus } from "./status-pill";
import { useFileDrop } from "./use-file-drop";
import "./chat.css";

const STARTERS = [
  "What's on this week?",
  "What needs my attention?",
  "Sum up my inbox",
  "What can you do?",
];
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

const onHash = (changed: () => void) => {
  addEventListener("hashchange", changed);
  return () => removeEventListener("hashchange", changed);
};
/** The question that a link brings. After the `#`, it is never a part of a request. */
function questionInHash(): string {
  const [, question = ""] = /^#q=(.+)$/u.exec(location.hash) ?? [];
  try {
    return decodeURIComponent(question);
  } catch {
    return "";
  }
}

/**
 * `move` gives a new conversation its own address once its first message has made one. The screen
 * stays as it is meanwhile, so nothing typed in between is lost.
 */
function Chat({ id, move }: { id?: string | undefined; move(slug: string): void }) {
  const { client, session } = useAgentWorkspace();
  const now = useAgentClock();
  const params = useSearchParams();
  const repeats = useRepeats();
  const router = useRouter();
  const device = useApprovalDevice();
  const status = useDaemonStatus();
  const invalidate = useAgentInvalidate();
  // A link can start a message, but only the owner sends it.
  const question = useSyncExternalStore(onHash, questionInHash, () => "");
  const message = params.get("about");
  const link = message ? `about ${message}` : question ? `q ${question}` : undefined;
  // What is typed or not saved yet outlives this screen, so it is held outside it.
  const [work] = useState(() => chatWork(session, id, link));
  const { text, about, files, pending, saved } = useSyncExternalStore(
    work.subscribe,
    work.get,
    work.get,
  );
  const setText = (words: string) => work.set({ text: words });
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
  const accounts = useSteady(
    useAgentQuery(client.paths.accounts, readAccounts, 300),
    client.paths.accounts,
  );
  const staged = useSteady(
    useAgentQuery(
      client.paths.memoryPending,
      (c) => readMemoryRequests(c, session.webId, createAgentVerifier(session)),
      300,
    ),
    client.paths.memoryPending,
  );

  useEffect(() => {
    if (!link || work.link === link) return;
    // Words already in the box are the person's own, and stay.
    const fill = (words: string) => {
      work.link = link;
      work.set((current) => (current.text.trim() ? {} : { text: words }));
    };
    composer.current?.focus();
    if (!message) {
      fill(question.slice(0, TURN_TEXT_LIMIT));
      return;
    }
    // The link holds only the message's id, which means nothing to a person.
    let active = true;
    void (async () => {
      const known = loadedRecords(await readAccounts(client));
      const inbox = await readInboxes(client, [...new Set(known.map((a) => a.provider))]);
      const found = loadedRecords(inbox).find(({ id }) => resourceSlug(id) === message);
      if (!active) return;
      if (found) fill(replyRequest(found, known));
      else {
        work.link = link;
        toast.error("That link doesn't point to a message.");
      }
    })().catch(() => {
      if (active) fill("Please help me reply to ");
    });
    return () => {
      active = false;
    };
  }, [link, question, message, work, client]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!id && work.slug && saved.length) move(work.slug);
  }, [id, saved, work, move]);

  const loaded = thread.status === "ready" ? thread.data : undefined;
  const turns = useMemo(() => {
    const rows = loaded ? loadedRecords(loaded) : id ? knownThread(client, id) : [];
    const known = new Set(rows.map((turn) => turn.id));
    return [...rows, ...saved.filter((turn) => !known.has(turn.id))];
  }, [loaded, id, client, saved]);
  const unreadable = loaded ? loaded.filter((row) => !isLoaded(row)).length : 0;
  // A message whose answer from the pod was lost may have been saved all the same.
  const unsent = useMemo(
    () => pending.filter((turn) => !turns.some((row) => isSameMessage(row, turn))),
    [pending, turns],
  );
  useEffect(() => {
    const landed = pending.filter((turn) => turn.failed && !unsent.includes(turn));
    if (landed.length)
      work.set((current) => ({
        pending: current.pending.filter((turn) => !landed.includes(turn)),
      }));
  }, [unsent, pending, work]);
  const latest = turns.at(-1);
  const refs = useMemo(
    () => [
      ...new Set(turns.flatMap((turn) => (turn.role === "agent" ? turn.refersToProposal : []))),
    ],
    [turns],
  );
  const records = useRequestRecords({ refs });
  const { proposals, approvals, progress, lookup, hold } = records;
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
  const reload = threadQuery.reload;
  useBackoffPoll(latest?.role === "owner" ? latest.id : undefined, () =>
    invalidate(threadKey, true),
  );
  // An answer to "remember" may come with something to approve.
  const answer = remembers && latest?.role === "agent" ? latest.id : undefined;
  const pushed = session.mode === "demo";
  useEffect(() => {
    if (answer && !pushed) invalidate(client.paths.memoryPending, true);
  }, [answer, pushed, invalidate, client]);

  const save = (turn: PendingTurn) =>
    work.queue(async () => {
      // One record of the attempts, so a retry knows what the earlier ones wrote.
      // An open conversation has messages. If it has none any more, it was deleted.
      const existing = id !== undefined || work.get().saved.length > 0;
      const tried = { from: turn.from, existing };
      if (work.dropped) return;
      try {
        const slug = work.slug ?? (await newConversation(client));
        work.slug = slug;
        const record = await appendOwnerTurn(
          client,
          slug,
          session.webId,
          turn.text,
          () => new Date(turn.at),
          turn.about ? [turn.about.id] : [],
          tried,
          turn.files,
        );
        if (!id) openChatWork(session, work, slug);
        work.set((current) => ({
          saved: [...current.saved, record],
          pending: current.pending.filter(({ key }) => key !== turn.key),
        }));
      } catch (error) {
        const refused = refusedFor(error);
        work.set((current) => ({
          pending: current.pending.map((row) =>
            row.key === turn.key ? { ...row, from: tried.from, failed: true, refused } : row,
          ),
        }));
        // It may have been saved although no answer came back.
        if (id && mounted.current) reload();
      }
    });
  const removeFile = (file: DraftFile) => {
    work.set((current) => ({ files: current.files.filter(({ key }) => key !== file.key) }));
    composer.current?.focus();
    if (!storedAt(file)) return;
    // An earlier try had sent it already, so it is taken out of the pod too.
    void work.queue(async () => {
      const { files: others, pending: unsaved, saved: sent } = work.get();
      const slug = work.slug;
      if (!slug || [...others, ...unsaved.flatMap((turn) => turn.files ?? [])].includes(file))
        return;
      try {
        await releaseFile(client, slug, file);
        if (id || others.length || unsaved.length || sent.length) return;
        // Nothing is left of a first message: neither is its conversation.
        work.slug = undefined;
        await tidyConversation(client, client.paths.resolveSlug("conversations", slug));
      } catch {
        // It stays until the conversation is deleted.
      }
    });
  };
  const [preparing, setPreparing] = useState(0);
  const addFiles = async (chosen: File[]) => {
    if (!chosen.length) return;
    composer.current?.focus();
    // More than can be sent are not worth opening, and the first ones are enough to say so.
    const room = Math.max(0, MAX_FILES - work.get().files.length - preparing);
    if (chosen.length > room) toast.error(`A message can bring ${MAX_FILES} files.`);
    const taken = chosen.slice(0, room);
    setPreparing((count) => count + taken.length);
    for (const file of taken) {
      try {
        const ready = await draftFile(file, redrawPicture);
        work.set((current) => ({ files: [...current.files, ready] }));
      } catch (error) {
        toast.error((error as FileRefused).message);
      }
      setPreparing((count) => count - 1);
    }
  };
  const drop = useFileDrop((dropped) => void addFiles(dropped));
  const send = (suggestion?: string) => {
    // A suggestion is sent as it is. Anything typed stays in the box, be it the same words.
    const typed = suggestion === undefined;
    const words = suggestion ?? text;
    const brings = typed ? files : [];
    if ((!words.trim() && !brings.length) || words.length > TURN_TEXT_LIMIT) return;
    if (brings.length && /^\s*\/remember\b/i.test(words)) {
      toast.error("Your agent remembers words only. Remove the files to send this.");
      return;
    }
    if (typed && (preparing > 0 || brings.length > MAX_FILES)) return;
    if (words.trim().toLowerCase() === "/stop") {
      setText("");
      setStopRequest((count) => count + 1);
      return;
    }
    const turn: PendingTurn = {
      key: crypto.randomUUID(),
      text: words,
      at: turnTime(work.get()),
      failed: false,
      about: typed ? about : undefined,
      files: brings.length ? brings : undefined,
    };
    work.set((current) => ({
      pending: [...current.pending, turn],
      ...(typed ? { text: "", about: undefined, files: [] } : {}),
    }));
    composer.current?.focus();
    void save(turn);
  };

  const decide = useCallback(
    (proposal: ActionProposal, decision: "approve" | "deny") =>
      void device.requireKey(() => {
        setDeciding(true);
        void whileSaving(createAgentSigner(session, client).signApproval(proposal, decision))
          .then(hold, () => toast.error("Your decision wasn't saved. Try again."))
          .finally(() => setDeciding(false));
      }),
    [device, session, client, hold],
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
  const saving = remember.requests
    .filter(
      ({ state, terms }) =>
        state === "approved" && !remembered.some((stored) => stored.terms.target === terms.target),
    )
    .map(({ id: request }) => request)
    .join(" ");
  useBackoffPoll(saving || undefined, () => {
    invalidate(client.paths.memoryPending, true);
    invalidate(memoryKey, true);
  });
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
  const outlook = useOutlook(status, accounts);
  const requests = useMemo((): Omit<ThreadRequests, "memories"> => {
    const all = proposals.status === "ready" ? loadedRecords(proposals.data) : [];
    const newer = new Set(all.map(({ intent }) => intent.parameters.replaces));
    return {
      find: (ref) => {
        const proposal = lookup(ref) === "found" && all.find((row) => row.id === ref);
        return proposal ? { proposal, progress: progress(proposal) } : undefined;
      },
      lookup,
      reload: records.reload,
      replaced: (ref) => newer.has(ref) && all.find((row) => row.id === ref)?.state === "expired",
      outlook,
      accounts: accounts.status === "ready" ? loadedRecords(accounts.data) : [],
      busy: deciding,
      decide,
      change: (proposal) => {
        work.set((current) => ({ about: proposal, text: asChange(current.text) }));
        composer.current?.focus();
      },
    };
  }, [proposals, progress, lookup, records.reload, outlook, accounts, deciding, decide, work]);

  const takeBack = ({
    text: words,
    about: request,
    files: brought,
  }: Pick<PendingTurn, "text" | "about" | "files">) => {
    work.set((current) => takenBack(current, words, request, brought));
    composer.current?.focus();
  };
  // "Change: make it shorter" stays about the draft that it was about. When that can't be read,
  // the words come back alone, so that they never change another draft.
  const again = (turn: ConversationTurn) => {
    const {
      text: words,
      refersToProposal: [ref],
    } = turn;
    const request = ref ? requests.find(ref)?.proposal : undefined;
    takeBack({
      text: ref && !request ? withoutChange(words) : words,
      about: request,
      files: againFiles(turn),
    });
  };
  const discard = (turn: PendingTurn) => {
    work.set((current) => ({
      pending: current.pending.filter(({ key }) => key !== turn.key),
    }));
    takeBack(turn);
  };
  const recall = () => {
    const last = unsent.at(-1);
    if (last) return last.failed ? discard(last) : takeBack(last);
    const sent = turns.findLast(({ role }) => role === "owner");
    if (sent) again(sent);
  };
  const waiting = latest?.role === "owner" && unsent.length === 0;
  const expecting = waiting && status.state === "running" ? latest.id : undefined;
  const progressKey = expecting ? client.paths.progress : `${client.paths.progress}#none`;
  const telling = useAgentQuery(
    progressKey,
    (c) => (expecting ? readProgress(c) : Promise.resolve(undefined)),
    100,
  );
  const says = telling.status !== "ready" || telling.data !== null;
  useBackoffPoll(
    expecting,
    () => invalidate(progressKey, true),
    (attempt) => progressPollDelay(attempt, says),
  );
  const told =
    telling.status === "ready" && telling.data?.answering === expecting
      ? (telling.data ?? undefined)
      : undefined;
  // It ends when the answer is there to read. Until that has been read, what was shown stays.
  const [last, setLast] = useState(told);
  if (told && told !== last) setLast(told);
  const doing = told ?? (last?.answering === expecting ? last : undefined);
  const ended = telling.status === "ready" && !told && doing !== undefined;
  useEffect(() => {
    if (!ended) return;
    invalidate(threadKey, true);
    // A try that failed ends in the same way, without an answer.
    const timer = setTimeout(() => setLast(undefined), 10_000);
    return () => clearTimeout(timer);
  }, [ended, invalidate, threadKey]);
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
  // An address can outlive its conversation: in Back, a bookmark, or when it is deleted elsewhere.
  const gone = id !== undefined && thread.status === "ready" && !thread.failed && !loaded?.length;
  /** What was written here and is in no conversation. */
  const left = [...unsent.map((turn) => turn.text), text].filter((words) => words.trim());
  // Files of its own messages went with it.
  const leftFiles: DraftFile[] = [...unsent.flatMap((turn) => turn.files ?? []), ...files].filter(
    ({ blob }) => blob,
  );
  const started = !gone && (turns.length > 0 || unsent.length > 0);
  const composing =
    id !== undefined || question !== "" || ["new", "about"].some((name) => params.has(name));
  const named =
    conversations.status === "ready" &&
    loadedRecords(conversations.data).find((row) => row.id === threadKey)?.title;
  const title = id
    ? named ||
      conversationTitle(
        turns[0] ? messageWords(turns[0]) : unsent[0]?.text || names(unsent[0]?.files ?? []),
      )
    : "New conversation";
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
      <ConversationList
        query={conversations}
        current={id}
        markers={markers}
        now={now}
        deleted={(slug) => {
          const written = dropChatWork(session, slug);
          // Another conversation may have been opened while this one was being deleted.
          const open = slug === id && mounted.current;
          if (open) {
            focusNew(session);
            router.replace("/agent/chat");
          }
          return {
            saved: () => written.get().saved,
            settled: written.settled,
            keep: () => bringBackChatWork(session, slug, written),
            back: () => {
              bringBackChatWork(session, slug, written);
              // Someone who has gone on to something else stays there.
              if (open && location.pathname === "/agent/chat" && !location.search)
                router.push(`/agent/chat/c/${slug}`);
            },
          };
        }}
      />
      <div className="agent-chat-main" {...drop.area}>
        {drop.over && (
          <p className="agent-drop" aria-hidden="true">
            Drop to add to your message
          </p>
        )}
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
                    <ArrowLeft className="suite-rtl-mirror" size={20} aria-hidden="true" />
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
        {thread.status === "ready" && thread.failed && (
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
        ) : gone ? (
          <div className="agent-chat-scroller agent-chat-welcome">
            <h3>There is nothing here</h3>
            <p>This conversation has no messages. It may have been deleted.</p>
            {left.length + leftFiles.length > 0 && (
              <p>What you were writing is kept for a new conversation.</p>
            )}
            <Button
              variant="outline"
              onClick={() => {
                const next = chatWork(session, undefined);
                if (left.length)
                  next.set({ text: left.concat(next.get().text).join("\n\n").trim() });
                if (leftFiles.length)
                  next.set(({ files: waiting }) => ({ files: [...leftFiles, ...waiting] }));
                dropChatWork(session, id);
                router.push("/agent/chat?new=1");
              }}
            >
              Start a new conversation
            </Button>
          </div>
        ) : started ? (
          <>
            {id && (
              <RepeatStrip conversation={`${client.paths.conversations}${id}/`} turns={turns} />
            )}
            <Thread
              key={threadKey}
              turns={turns}
              pending={unsent}
              requests={{ ...requests, memories, busy: deciding || remember.busy }}
              session={session}
              client={client}
              now={now}
              at={params.get("at") ?? undefined}
              waiting={expecting !== undefined}
              progress={doing}
              notice={notice}
              retry={(turn) => {
                work.set((current) => ({
                  pending: current.pending.map((row) =>
                    row.key === turn.key ? { ...row, failed: false } : row,
                  ),
                }));
                void save(turn);
              }}
              discard={discard}
              again={again}
              ask={send}
              repeats={repeats}
            />
          </>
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
        {!gone && (
          <Composer
            text={text}
            setText={setText}
            input={composer}
            about={about && proposalSentence(about, requests.accounts).title}
            clearAbout={() => {
              work.set((current) => ({ about: undefined, text: withoutChange(current.text) }));
              composer.current?.focus();
            }}
            send={() => send()}
            recall={recall}
            stop={() => setStopRequest((count) => count + 1)}
            count={files.length}
            busy={preparing > 0}
            add={(chosen) => void addFiles(chosen)}
            files={
              <DraftFiles client={client} files={files} preparing={preparing} remove={removeFile} />
            }
          />
        )}
      </div>
    </section>
  );
}
const CONVERSATION = /^\/agent\/chat\/c\/([^/]+)$/;
/** The conversation in the address. A new one gets there without a new page being opened. */
function CurrentChat({ id }: { id?: string | undefined }) {
  const path = usePathname();
  const slug = id ?? CONVERSATION.exec(path)?.[1];
  const [moved, setMoved] = useState<string>();
  const [screen, setScreen] = useState({ slug, key: 0 });
  if (screen.slug !== slug) {
    // Only its own first message takes a conversation along. Any other address is another screen.
    const same = screen.slug === undefined && slug === moved;
    setScreen({ slug, key: screen.key + (same ? 0 : 1) });
    setMoved(undefined);
  }
  const move = useCallback((to: string) => {
    setMoved(to);
    // Next.js follows the address, but opens no page, which would drop what is typed meanwhile.
    history.pushState(null, "", `/agent/chat/c/${to}`);
  }, []);
  return <Chat key={screen.key} id={slug} move={move} />;
}
/** The address decides what a new conversation starts with, so it is read under a boundary. */
export function ChatScreen({ id }: { id?: string }) {
  return (
    <Suspense>
      <CurrentChat key={id ?? "new"} id={id} />
    </Suspense>
  );
}
