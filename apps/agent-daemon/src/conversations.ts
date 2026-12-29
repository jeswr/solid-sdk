// AUTHORED-BY Claude Opus 5.5 (L2 S1)
// AUTHORED-BY Claude Opus 5.6
import type { AuditRecord } from "@jeswr/agent-audit";
import type { AgentMemory } from "@jeswr/agent-memory";
import {
  attachmentName,
  attachmentType,
  type ConversationTurn,
  digestOf,
  dueTime,
  MAX_PICTURE_BYTES,
  podRecordSchema,
  type Repeat,
} from "@jeswr/agent-model";
import {
  type ConversationFile,
  type ConversationInput,
  type Gateway,
  GatewayError,
  type ModelCall,
  type ProposerContext,
} from "@jeswr/agent-model-gateway";
import type { TaskContext } from "./instrumentation.js";
import { scrubLog } from "./logging.js";
import { createProgressWriter } from "./progress.js";
import { checkedProposalResult } from "./proposal-results.js";
import { checkRememberFact, MAX_REMEMBER_FACT_LENGTH, rememberClaim } from "./remember-command.js";
import type { ConversationReply, ProposalResult, ProposalResults } from "./types.js";
import type { PodWorkspace } from "./workspace.js";

/** Turns of context given to the model, the newest owner turn included. */
export const CONTEXT_TURNS = 20;
/** Characters kept of each earlier turn; the owner turn being answered is passed whole. */
export const CONTEXT_TEXT_LIMIT = 2_000;
/** Files given to the model for one answer, those of earlier turns included. */
export const CONTEXT_FILES = 10;
/** Their size together, in bytes. Encoded, they still fit in one request to a provider. */
export const CONTEXT_FILE_BYTES = 15 * 1024 * 1024;
/** Turn resources read per conversation and pass, ignored turns included. */
export const MAX_TURN_READS = 40;
/**
 * Failed answers (model or staging) per owner turn, or failed passes per conversation listing,
 * before this process stops retrying it. The budget is renewed RECHECK_MS after its first
 * failure, so a short pod outage delays an answer instead of abandoning it.
 */
export const MAX_ATTEMPTS = 3;
/** Numbered-name reservations per reply before the pass leaves it for the next one. */
const MAX_RESERVATIONS = 5;
/** Conversations whose turns are listed in one pass; the rest wait for the next pass. */
export const MAX_CONVERSATIONS_PER_PASS = 32;
/**
 * Failure windows per owner turn (or conversation listing) in this process. After the last one
 * is spent the key stays spent until a new owner turn or a restart, so a turn that always fails
 * costs at most MAX_ATTEMPTS * MAX_WINDOWS model calls.
 */
export const MAX_WINDOWS = 4;
/**
 * A settled conversation is listed again after this long even if its container looks unchanged,
 * and a spent failure budget is renewed this long after its first failure.
 */
export const RECHECK_MS = 5 * 60_000;
/**
 * A container's modified time is trusted to show it unchanged only when it was at least this
 * old when observed: listings report whole seconds, so a turn written in the same second as the
 * listing can leave it unchanged.
 */
export const MODIFIED_MARGIN_MS = 2_000;

/**
 * Servers notify about a new conversation but not about a further turn inside one, so a
 * conversation in use is polled: every ACTIVE_POLL_MS until ACTIVE_FOR_MS after its last turn,
 * then every RECENT_POLL_MS until RECENT_FOR_MS, then only with the ordinary passes.
 */
export const ACTIVE_POLL_MS = 2_000;
export const ACTIVE_FOR_MS = 2 * 60_000;
export const RECENT_POLL_MS = 5_000;
export const RECENT_FOR_MS = 10 * 60_000;
/** Conversations polled this way at once, most recently used first (one listing each). */
export const MAX_POLLED = 3;

export const REPLIES = {
  remembered:
    "I've asked to remember that. It is waiting in your approvals and is not saved until you approve it.",
  rememberEmpty: "Tell me what to remember after /remember.",
  rememberTooLong: `That is too long to remember. Keep it to ${MAX_REMEMBER_FACT_LENGTH} characters or fewer.`,
  rememberRefused: "I can't remember that because it contains hidden formatting characters.",
  rememberUnavailable: "Memory is not set up for this agent, so I can't remember that yet.",
  repeatFailed: "I couldn't answer your repeated question this time.",
  draftOff:
    "I haven't prepared a message, because drafting is turned off for this kind of account or its settings couldn't be read. You can change that under Accounts.",
  draftDropped:
    "The message I had prepared was dropped, because this conversation was deleted meanwhile. Ask me again if you still want it.",
} as const;
/** Added to the model's instructions when it answers a question at the time its owner set for it. */
export const REPEAT_INSTRUCTIONS =
  "The owner asked for this question to be answered again by itself at a set time, and that time has come. The owner may not be here, so answer with what you can find now and don't ask anything back.";
/** The refusal reason of a proposal for an account whose Draft switch is off. */
export const DRAFT_OFF_REASON = "account-draft-off";
/** The refusal reason of a proposal for a question that was deleted or replaced meanwhile. */
export const QUESTION_GONE_REASON = "question-gone";
/** The stored length of a reply (checkedProposalResult). */
const MAX_REPLY_LENGTH = 16_384;

/** The model wrote its reply before its drafts were refused, so the reply says so itself. */
function withDraftNote(result: ProposalResult): ProposalResult {
  const isRefusedFor = (reason: string) =>
    result.refused?.some((refusal) => refusal.reason === reason);
  const note = isRefusedFor(DRAFT_OFF_REASON)
    ? REPLIES.draftOff
    : isRefusedFor(QUESTION_GONE_REASON) && REPLIES.draftDropped;
  // An answer that is written again, after Undo, may have been kept with its note.
  if (!result.reply || !note || result.reply.text.endsWith(note)) return result;
  const text = `${result.reply.text.slice(0, MAX_REPLY_LENGTH - note.length - 2)}\n\n${note}`;
  return { ...result, reply: { ...result.reply, text } };
}

export interface ConversationWatcherOptions {
  readonly workspace: PodWorkspace;
  readonly ownerWebId: string;
  readonly agentWebId: string;
  readonly converse: NonNullable<Gateway["proposer"]["converse"]>;
  readonly proposerContext: ProposerContext;
  readonly results: ProposalResults;
  readonly memory?: Pick<AgentMemory, "proposeRemember">;
  /** False while the agent is halted. Checked per conversation and before every write. */
  readonly running: () => Promise<boolean>;
  /** The daemon's single gate, projection, audit and publication path for proposals. */
  readonly publish: (
    key: string,
    result: ProposalResult,
    task: TaskContext,
    /** The question is gone: what the owner wasn't asked yet is refused, not asked. */
    gone?: true,
  ) => Promise<ProposalResult | undefined>;
  /** `proposal` is the only one of its result, if it has one: publishing names it as well. */
  readonly recordCalls: (
    calls: readonly ModelCall[],
    task: TaskContext,
    proposal?: string,
  ) => Promise<void>;
  readonly append: (record: AuditRecord) => Promise<void>;
  readonly now: () => number;
  readonly log?: (message: string) => void;
  /**
   * True for errors that must end the session: audit and gate failures. Any other error is
   * contained to its conversation and counted against that turn's failure budget.
   */
  readonly fatal?: (error: unknown) => boolean;
}

/** What the last pass saw of a conversation it had nothing left to do for. */
interface Settled {
  /** The container's modified time in the parent listing, if it gave one. */
  readonly at: number | undefined;
  /** Whether `at` was old enough when observed to show the container unchanged (MODIFIED_MARGIN_MS). */
  readonly trusted: boolean;
  /** The newest numbered turn listed, or NaN when it must be read again on the next listing. */
  readonly newest: number;
  readonly checkedAt: number;
  /** When it was checked in this process, as a sequence: the least recently checked go first. */
  readonly order: number;
}

type Command =
  | { kind: "stop" }
  | { kind: "remember"; text: string }
  | { kind: "converse"; mode: ConversationInput["mode"] };

/** `/stop`, `/remember <text>` and `/propose <text>`; anything else is an ordinary turn. */
export function parseCommand(text: string): Command {
  const match = /^\s*\/(stop|remember|propose)(?=\s|$)\s*([\s\S]*)$/.exec(text);
  if (match?.[1] === "stop") return { kind: "stop" };
  // Group 2 always participates when group 1 matched.
  if (match?.[1] === "remember") return { kind: "remember", text: String(match[2]).trim() };
  return { kind: "converse", mode: match?.[1] === "propose" ? "propose" : "reply" };
}

/**
 * Answers owner conversation turns. Only turns stored in the owner's own (owner-only) agent
 * storage, attributed to the owner and in the owner role are answered; turn text is a request to
 * the model, never authority. Every proposal goes through `publish`, the same gate, projection,
 * approval and audit path as proposals from channel messages.
 */
export function createConversationWatcher(o: ConversationWatcherOptions) {
  /**
   * Failed attempts per owner turn (or per conversation listing) in this process, and when the
   * first of them happened: the budget is renewed RECHECK_MS later.
   */
  const failures = new Map<string, { count: number; since: number; windows: number }>();
  /**
   * The current failure window of `key`. An expired window opens the next one, until
   * MAX_WINDOWS have been spent; the last one never expires in this process.
   */
  const budget = (key: string, at: number) => {
    const current = failures.get(key);
    if (!current) return undefined;
    if (at - current.since < RECHECK_MS || current.windows + 1 >= MAX_WINDOWS) return current;
    current.windows++;
    current.count = 0;
    current.since = at;
    return current;
  };
  const spent = (key: string, at: number) => (budget(key, at)?.count ?? 0) >= MAX_ATTEMPTS;
  const progress = createProgressWriter(o);
  /**
   * Turns whose files the provider wouldn't take, a damaged PDF for instance. They aren't sent
   * again, so one file doesn't spoil the rest of its conversation.
   */
  const refusedFiles = new Set<string>();
  /** Conversations checked in this process, for the order of unchanged ones. */
  let checks = 0;
  /** Conversations with nothing left to do, by container URL. */
  const settled = new Map<string, Settled>();
  /** Conversations in use: when the last turn was written, by container URL. */
  const inUse = new Map<string, number>();
  /** The newest turn `changed` last reported, so one it cannot answer yet is reported once. */
  const reported = new Map<string, number>();
  const touch = (conversation: string, at: number) => {
    const now = o.now();
    if (Number.isFinite(at) && now - at < RECENT_FOR_MS)
      inUse.set(conversation, Math.max(Math.min(at, now), inUse.get(conversation) ?? 0));
  };
  /** Conversations in use now, most recently used first. */
  function polled(at: number) {
    for (const [conversation, last] of inUse)
      if (at - last >= RECENT_FOR_MS) {
        inUse.delete(conversation);
        reported.delete(conversation);
      }
    return [...inUse].sort((a, b) => b[1] - a[1]).slice(0, MAX_POLLED);
  }
  const owner = (turn: ConversationTurn) =>
    turn.role === "owner" && turn.attributedTo === o.ownerWebId;
  const agent = (turn: ConversationTurn) =>
    turn.role === "agent" && turn.attributedTo === o.agentWebId;
  /** Where the answer to an owner turn is kept. */
  const keyOf = (turn: ConversationTurn) =>
    digestOf({ conversationTurn: turn.id, digest: digestOf(turn) });
  /** The audit trail names conversations by digest, as it does channel threads. */
  const taskOf = (key: string, conversation: string): TaskContext =>
    Object.freeze({
      taskId: `task-${key.slice(8)}`,
      conversation: `urn:sha256:${digestOf({ conversation }).slice(8)}`,
      agent: o.agentWebId,
      owner: o.ownerWebId,
    });
  /** What the model answered, as it is kept until the reply is written. */
  const pendingResult = (
    source: ConversationTurn,
    text: string,
    { calls, proposals }: Pick<Awaited<ReturnType<typeof o.converse>>, "calls" | "proposals">,
    named = (id: string) => id,
  ): ProposalResult =>
    checkedProposalResult({
      calls,
      proposals: proposals.map((untrusted) =>
        podRecordSchema.parse({
          ...untrusted,
          type: "action-proposal",
          id: o.workspace.proposalLocation(named(untrusted.id)),
          state: "proposed",
          wasGeneratedBy:
            calls.find((call) => call.id === untrusted.wasGeneratedBy)?.id ??
            `urn:sha256:${digestOf({ source: source.id, id: untrusted.id }).slice(8)}`,
        }),
      ),
      reply: { text, state: "pending" },
    });
  /** The next turn of the conversation, in the agent's name. */
  const agentTurn = (
    conversation: string,
    numbered: readonly { n: number }[],
    text: string,
    proposals: ProposalResult["proposals"],
  ): ConversationTurn => ({
    type: "conversation-turn",
    id: `${conversation}${Math.max(-1, ...numbered.map(({ n }) => n)) + 1}.ttl`,
    conversation,
    attributedTo: o.agentWebId,
    role: "agent",
    text,
    createdAt: new Date(o.now()).toISOString(),
    refersToProposal: proposals.map(({ id }) => id),
  });
  /** Kept turns of `numbered`, newest first, reading at most MAX_TURN_READS resources. */
  async function recent(numbered: readonly { n: number; url: string }[], count: number) {
    const kept: { n: number; turn: ConversationTurn }[] = [];
    let reads = 0;
    for (let i = numbered.length - 1; i >= 0 && reads < MAX_TURN_READS; i--) {
      const { n, url } = numbered[i] as { n: number; url: string };
      reads++;
      const turn = await o.workspace.turn(url);
      // A turn from anyone else, or in a role it may not take, is neither context nor answered.
      if (turn && (owner(turn) || agent(turn))) kept.push({ n, turn });
      if (kept.length >= count) break;
    }
    return kept;
  }
  /**
   * The files of these turns, for the model: the newest message's first, then earlier ones while
   * they fit. Those of the newest message that can't be used are named without content, so that
   * the answer says so; what an earlier turn brought was already answered, so the first of those
   * that doesn't fit ends the reading.
   */
  async function filesOf(
    conversation: string,
    turns: readonly ConversationTurn[],
    withhold: boolean,
  ): Promise<ConversationFile[]> {
    const files: ConversationFile[] = [];
    let left = CONTEXT_FILE_BYTES;
    let full = false;
    for (let turn = turns.length - 1; turn >= 0 && !full; turn--) {
      const { id, role, attachments = [] } = turns[turn] as ConversationTurn;
      const newest = turn === turns.length - 1;
      const refused = withhold || refusedFiles.has(id);
      if (role !== "owner" || (refused && !newest)) continue;
      const mine: ConversationFile[] = [];
      for (const url of attachments) {
        if (files.length + mine.length >= CONTEXT_FILES) break;
        const name = attachmentName(conversation, url);
        if (!name) continue;
        const bytes = refused ? undefined : await o.workspace.attachment(conversation, url, left);
        const type = bytes && attachmentType(bytes);
        const fits =
          !type?.startsWith("image/") || (bytes as Uint8Array).byteLength <= MAX_PICTURE_BYTES;
        if (bytes && type && fits) {
          left -= bytes.byteLength;
          mine.push({ name, turn, content: { type, bytes } });
        } else if (newest) mine.push({ name, turn });
        else if (bytes === null) {
          full = true;
          break;
        }
      }
      files.unshift(...mine);
    }
    return files;
  }
  /** Whether this very message still stands at its address: another one can take its place. */
  async function stands(turn: ConversationTurn): Promise<boolean> {
    const now = await o.workspace.turn(turn.id);
    return !!now && digestOf(now) === digestOf(turn);
  }
  /** Write the reply after the newest turn, unless a newer owner turn superseded it. */
  const gone = new Set<string>();
  async function write(
    conversation: string,
    request: { n: number; turn: ConversationTurn },
    key: string,
    result: ProposalResult,
  ): Promise<boolean> {
    const reply = result.reply as ConversationReply;
    for (let attempt = 0; attempt < MAX_RESERVATIONS; attempt++) {
      if (!(await o.running())) return false;
      const numbered = await o.workspace.turns(conversation);
      const later = numbered.filter(({ n }) => n > request.n);
      const after = await recent(later, later.length);
      const done = async (state: ConversationReply["state"], turn?: string) => {
        await o.results.put(key, {
          ...result,
          reply: { text: reply.text, state, ...(turn && { turn }) },
        });
        return true;
      };
      // The owner deleted the conversation: a reply would bring it back with nothing else in it.
      // The answer stays pending, for if they undo that.
      if (!(await stands(request.turn))) {
        gone.add(conversation);
        // As it was published: what was withheld from an owner who had deleted it stays withheld.
        await o.results.put(key, { ...result, reply: { text: reply.text, state: "pending" } });
        return true;
      }
      // An agent turn after the request (an earlier write whose bookkeeping was lost) answers it.
      if (after.some(({ turn }) => agent(turn))) return done("written");
      // A newer owner turn is answered instead, with this one as context.
      if (after.some(({ turn }) => owner(turn))) return done("skipped");
      const turn = agentTurn(conversation, numbered, reply.text, result.proposals);
      // A 412 means another writer reserved the name: re-list, as appendOwnerTurn does.
      if (await o.workspace.appendTurn(turn)) {
        touch(conversation, o.now());
        return done("written", turn.id);
      }
    }
    o.log?.(scrubLog("Conversation busy; reply left for the next pass"));
    return false;
  }
  /** The budget the current conversation's failures count against, and its give-up record. */
  interface Attempt {
    key: string;
    giveUp?: AuditRecord;
    /** Set when the owner turn's budget is spent: it is read again once the budget is renewed. */
    spent?: boolean;
    /** What the owner sees meanwhile. */
    progress?: ReturnType<typeof progress.follow>;
  }
  /**
   * Answer the owner turn `request`, the newest kept turn of `numbered`. True when nothing is
   * left to do for it: answered, skipped, or its failure budget is spent.
   */
  async function answer(
    conversation: string,
    request: { n: number; turn: ConversationTurn },
    numbered: readonly { n: number; url: string }[],
    attempt: Attempt,
  ): Promise<boolean> {
    const { turn } = request;
    const turnDigest = digestOf(turn);
    const key = keyOf(turn);
    let result = await o.results.get(key);
    if (result) result = checkedProposalResult(result);
    // An answer that was written but isn't there went with a conversation that was deleted while
    // it was on its way, and has since been brought back without it.
    const lost = result?.reply?.state === "written" && numbered.at(-1)?.n === request.n;
    if (result?.reply && result.reply.state !== "pending" && !lost) return true;
    if (spent(key, o.now())) {
      attempt.spent = true;
      return true;
    }
    const task = taskOf(key, conversation);
    attempt.key = key;
    // Visible once the budget is spent: no turn is written, but the give-up is audited.
    attempt.giveUp = {
      type: "conversation",
      id: `urn:sha256:${digestOf({ conversationTurn: turn.id, digest: turnDigest, event: "gave-up" }).slice(8)}`,
      status: "not-sent",
      reason: "retry-budget-exhausted",
      messageDigest: turnDigest,
      ...task,
    };
    await o.append({
      type: "ingest",
      id: `urn:sha256:${digestOf({ source: turn.id, digest: turnDigest }).slice(8)}`,
      messageDigest: turnDigest,
      ...task,
    });
    const fresh = !result?.reply;
    if (!result?.reply) {
      const command = parseCommand(turn.text);
      if (command.kind === "stop") {
        // The suite signs the Halt itself; the daemon neither answers nor acts on /stop.
        await o.results.put(key, {
          proposals: [],
          calls: [],
          reply: { text: "", state: "skipped" },
        });
        return true;
      }
      let text: string;
      let generated: Awaited<ReturnType<typeof o.converse>> | undefined;
      if (command.kind === "remember") {
        // The same checks and claim as the `/remember` hook in remember-command.ts.
        const refusal = checkRememberFact(command.text);
        if (refusal === "empty") text = REPLIES.rememberEmpty;
        else if (refusal === "too-long") text = REPLIES.rememberTooLong;
        else if (refusal === "control") text = REPLIES.rememberRefused;
        else if (!o.memory) text = REPLIES.rememberUnavailable;
        else {
          try {
            // Staged only: the memory is written after the owner approves the exact bytes.
            // The key makes a replay after a crash find the same pending memory.
            await o.memory.proposeRemember({
              ...rememberClaim(turn.id, command.text),
              idempotencyKey: key,
            });
          } catch {
            return giveUp(attempt, "Remember staging failed; nothing was written");
          }
          text = REPLIES.remembered;
        }
      } else {
        // Context is read only for a turn that still needs the model.
        const below = numbered.filter(({ n }) => n <= request.n);
        const context = (await recent(below, CONTEXT_TURNS)).reverse();
        // A file can also make every try run out of time. After a first window of those, the last
        // try of each goes without files, so that the owner isn't left without an answer.
        const failed = budget(key, o.now());
        const files = await filesOf(
          conversation,
          context.map((row) => row.turn),
          !!failed?.windows && failed.count >= MAX_ATTEMPTS - 1,
        );
        const input: ConversationInput = {
          kind: "owner-conversation",
          mode: command.mode,
          turns: context.map(({ turn: t }) => ({
            role: t.role,
            text: t.id === turn.id ? t.text : t.text.slice(0, CONTEXT_TEXT_LIMIT),
            createdAt: t.createdAt,
          })),
          ...(files.length && { files }),
        };
        const follow = progress.follow(turn.id);
        attempt.progress = follow;
        try {
          generated = await o.converse(input, {
            ...o.proposerContext,
            onProgress: (doing) => follow.report(doing),
          });
        } catch (error) {
          // A failed model call writes no turn and no partial result; its counters are audited.
          if (!(error instanceof GatewayError)) throw error;
          await o.recordCalls(error.calls, task);
          if (error.reason === "request-refused") {
            // Any file can be why. The next try goes without the earlier ones, and the one after
            // without the newest message's too, so the owner hears of it instead of nothing.
            const sent = files.flatMap((file) =>
              file.content ? [(context[file.turn] as { turn: ConversationTurn }).turn.id] : [],
            );
            const earlier = sent.filter((id) => id !== turn.id);
            for (const id of earlier.length ? earlier : sent) refusedFiles.add(id);
          }
          return giveUp(attempt, "Conversation model call failed; nothing was written");
        }
        text = generated.reply;
      }
      const calls = generated?.calls ?? [];
      try {
        result = pendingResult(turn, text, { calls, proposals: generated?.proposals ?? [] });
      } catch (error) {
        // Model calls that were made are audited even when their output fails validation.
        await o.recordCalls(calls, task);
        throw error;
      }
      // Replay data is durable before any proposal, audit record or turn escapes.
      await o.results.put(key, result);
    }
    // A Halt that landed while the model ran stops the proposals too, not only the turn. The call
    // was made all the same, so it is audited now.
    if (!(await o.running())) {
      const [first, ...others] = result.proposals;
      if (fresh) await o.recordCalls(result.calls, task, others.length ? undefined : first?.id);
      return false;
    }
    // Nor is anything asked of an owner who deleted the conversation meanwhile.
    const published =
      !result.proposals.length || (await stands(turn))
        ? await o.publish(key, result, task)
        : await o.publish(key, result, task, true);
    return published ? write(conversation, request, key, withDraftNote(published)) : false;
  }
  /**
   * Count a failure; once the budget is spent, audit the give-up (once per window; the record's
   * id is stable, so a repeat in a later window is a replay) and settle the conversation.
   */
  async function giveUp(attempt: Attempt, message: string): Promise<boolean> {
    const at = o.now();
    const current = budget(attempt.key, at) ?? { count: 0, since: at, windows: 0 };
    current.count++;
    failures.set(attempt.key, current);
    o.log?.(scrubLog(message));
    if (current.count < MAX_ATTEMPTS) return false;
    attempt.spent = true;
    if (attempt.giveUp) await o.append(attempt.giveUp);
    return true;
  }
  /** Handle one conversation; true when nothing is left to do for it until it changes. */
  async function handle(
    conversation: string,
    seen: Omit<Settled, "newest">,
    attempt: Attempt,
  ): Promise<boolean> {
    const numbered = await o.workspace.turns(conversation);
    const newestListed = numbered.at(-1)?.n ?? -1;
    // No new turn since the conversation settled: nothing is read.
    if (settled.get(conversation)?.newest === newestListed) {
      settled.set(conversation, { ...seen, newest: newestListed });
      return true;
    }
    const [newest] = await recent(numbered, 1);
    if (newest) touch(conversation, Date.parse(newest.turn.createdAt));
    if (newest && owner(newest.turn) && !(await answer(conversation, newest, numbered, attempt)))
      return false;
    // The newest listed turn is remembered only if it was read and kept, and not left with a
    // spent budget: otherwise the next listing reads it again.
    const kept = numbered.length === 0 || newest?.n === newestListed;
    settled.set(conversation, {
      ...seen,
      newest: kept && !attempt.spent && !gone.delete(conversation) ? newestListed : Number.NaN,
    });
    return true;
  }
  /** More questions whose time has come: the next pass follows at once. */
  let moreDue = false;
  /**
   * Whether an answer may follow the newest kept turn. One of the owner's that is still to be
   * answered comes first: an agent turn after it would pass for its answer.
   */
  async function open(numbered: readonly { n: number; url: string }[]): Promise<boolean> {
    const [newest] = await recent(numbered, 1);
    if (!newest || agent(newest.turn)) return true;
    const key = keyOf(newest.turn);
    const reply = (await o.results.get(key))?.reply;
    if (reply && reply.state !== "pending") return true;
    // Its last failure window is spent, so this process won't answer it any more.
    const failed = failures.get(key);
    return !!failed && failed.count >= MAX_ATTEMPTS && failed.windows + 1 >= MAX_WINDOWS;
  }
  /** Write the answer to a repeated question as the newest turn, once for each due time. */
  async function writeRepeat(
    { conversation }: Repeat,
    key: string,
    /** As it was published. What was refused once stays refused, also when this is tried again. */
    published: ProposalResult,
    /** Whether this is still what the owner chose. */
    chosen: () => Promise<boolean>,
  ): Promise<boolean> {
    const kept = published.reply as ConversationReply;
    const { text } = withDraftNote(published).reply as ConversationReply;
    const written = (turn: string) =>
      o.results.put(key, { ...published, reply: { text, state: "written", turn } });
    // The name an earlier try was about to take. If the answer stands there, only word of it was lost.
    if (kept.turn) {
      const earlier = await o.workspace.turn(kept.turn);
      if (earlier && agent(earlier) && earlier.text === text) {
        await written(kept.turn);
        return true;
      }
    }
    for (let attempt = 0; attempt < MAX_RESERVATIONS; attempt++) {
      const numbered = await o.workspace.turns(conversation);
      // The owner wrote something meanwhile that is answered first.
      if (!(await open(numbered))) return false;
      const turn = agentTurn(conversation, numbered, text, published.proposals);
      await o.results.put(key, { ...published, reply: { ...kept, turn: turn.id } });
      if (!(await chosen())) return false;
      if (await o.workspace.appendTurn(turn)) {
        touch(conversation, o.now());
        await written(turn.id);
        return true;
      }
    }
    o.log?.(scrubLog("Conversation busy; reply left for the next pass"));
    return false;
  }
  /**
   * Answer a repeated question whose time has come. The model gets that question alone, with its
   * files and as if asked now. "waiting" when it has to wait for something else and cost nothing,
   * "done" when nothing is left to do for this time, and "answered" when it was answered now.
   */
  async function answerRepeat(
    repeat: Repeat,
    due: string,
    key: string,
    attempt: Attempt,
  ): Promise<"waiting" | "done" | "answered"> {
    const { conversation, question, questionDigest } = repeat;
    const started = new Date(o.now());
    let result = await o.results.get(key);
    if (result) result = checkedProposalResult(result);
    if ((result?.reply && result.reply.state !== "pending") || spent(key, o.now())) return "done";
    const numbered = await o.workspace.turns(conversation);
    if (!numbered.some(({ url }) => url === question)) return "waiting";
    const turn = await o.workspace.turn(question);
    // Only what the owner asked. A command is meant for the moment it was written.
    if (!turn || !owner(turn)) return "waiting";
    const messageDigest = digestOf(turn);
    // Another message at that address isn't the one that was chosen.
    if (questionDigest !== undefined && questionDigest !== messageDigest) return "waiting";
    const command = parseCommand(turn.text);
    if (command.kind !== "converse" || command.mode !== "reply") return "waiting";
    if (!(await open(numbered)) || !(await o.running())) return "waiting";
    const same = (other: Repeat) =>
      other.question === question &&
      other.owner === repeat.owner &&
      other.questionDigest === questionDigest &&
      dueTime(other, started) === due;
    /** Why this can't go on, or undefined while it is still what the owner chose. */
    const obstacle = async (): Promise<"stopped" | "gone" | "changed" | undefined> => {
      if (!(await o.running())) return "stopped";
      if (!(await o.workspace.repeats()).some(same)) return "changed";
      const now = await o.workspace.turn(question);
      if (!now) return "gone";
      return digestOf(now) === messageDigest ? undefined : "changed";
    };
    const task = taskOf(key, conversation);
    attempt.giveUp = {
      type: "conversation",
      id: `urn:sha256:${digestOf({ repeat: key, event: "gave-up" }).slice(8)}`,
      status: "not-sent",
      reason: "retry-budget-exhausted",
      messageDigest,
      ...task,
    };
    await o.append({
      type: "ingest",
      id: `urn:sha256:${digestOf({ repeat: key }).slice(8)}`,
      messageDigest,
      ...task,
    });
    if (!result?.reply) {
      const failed = budget(key, o.now());
      const files = await filesOf(
        conversation,
        [turn],
        !!failed?.windows && failed.count >= MAX_ATTEMPTS - 1,
      );
      let generated: Awaited<ReturnType<typeof o.converse>>;
      try {
        generated = await o.converse(
          {
            kind: "owner-conversation",
            mode: "reply",
            turns: [{ role: "owner", text: turn.text, createdAt: new Date(o.now()).toISOString() }],
            ...(files.length && { files }),
          },
          {
            ...o.proposerContext,
            instructions: [o.proposerContext.instructions, REPEAT_INSTRUCTIONS]
              .filter(Boolean)
              .join("\n"),
          },
        );
      } catch (error) {
        if (!(error instanceof GatewayError)) throw error;
        await o.recordCalls(error.calls, task);
        if (error.reason === "request-refused" && files.some(({ content }) => content))
          refusedFiles.add(turn.id);
        await giveUp(attempt, "Repeated question: model call failed; nothing was written");
        return "waiting";
      }
      try {
        // The model names its proposals, and may well name next week's as it did this one.
        result = pendingResult(
          turn,
          generated.reply,
          generated,
          (id) => `urn:sha256:${digestOf({ repeat: key, id }).slice(8)}`,
        );
      } catch (error) {
        await o.recordCalls(generated.calls, task);
        throw error;
      }
      const { calls } = result;
      let stopped: Awaited<ReturnType<typeof obstacle>>;
      try {
        stopped = await obstacle();
        if (stopped) {
          // Nothing that was drafted is kept, so nothing can be asked of the owner later. Without
          // drafts the answer may still be given, once it can go on. With them it may speak of
          // what nobody was asked, and what was changed has no use for it.
          const later = stopped !== "changed" && result.proposals.length === 0;
          const { text } = result.reply as ConversationReply;
          result = {
            calls,
            proposals: [],
            reply: { text, state: later ? "pending" : "skipped" },
          };
        }
        // Durable before any proposal, audit record or turn escapes, as for an ordinary answer.
        await o.results.put(key, result);
      } catch (error) {
        // The call was made and is audited, whatever failed after it. Its answer is lost.
        await o.recordCalls(calls, task);
        throw error;
      }
      if (stopped) {
        await o.recordCalls(calls, task);
        return "waiting";
      }
    } else if (await obstacle()) return "waiting";
    const published = await o.publish(key, result, task);
    if (!published) return "waiting";
    const chosen = async () => !(await obstacle());
    return (await writeRepeat(repeat, key, published, chosen)) ? "answered" : "waiting";
  }
  /**
   * After the last failed try for one time, the owner gets a short note in the conversation. It is
   * kept like an answer, so it is written once, also after a restart, and the model isn't asked again.
   */
  async function noteFailure(key: string): Promise<boolean> {
    const failed = failures.get(key);
    if (!failed || failed.count < MAX_ATTEMPTS || failed.windows + 1 < MAX_WINDOWS) return false;
    if ((await o.results.get(key))?.reply) return false;
    await o.results.put(key, {
      proposals: [],
      calls: [],
      reply: { text: REPLIES.repeatFailed, state: "pending" },
    });
    // Writing it has tries of its own.
    failures.delete(key);
    return true;
  }
  /**
   * Answer the first of the owner's repeated questions whose time has come. One in a pass, so that
   * what the owner writes meanwhile doesn't wait for all of them.
   */
  async function repeatPass(): Promise<void> {
    if (!(await o.running())) return;
    let repeats: Repeat[];
    try {
      repeats = await o.workspace.repeats();
    } catch {
      o.log?.(scrubLog("Repeated questions could not be read; left for the next pass"));
      return;
    }
    let answered = false;
    for (const repeat of repeats) {
      const due = repeat.owner === o.ownerWebId ? dueTime(repeat, new Date(o.now())) : undefined;
      if (!due) continue;
      if (answered) {
        moreDue = true;
        return;
      }
      const { conversation, question } = repeat;
      const key = digestOf({ repeat: question, conversation, due });
      const attempt: Attempt = { key };
      try {
        answered = (await answerRepeat(repeat, due, key, attempt)) === "answered";
        if (await noteFailure(key))
          answered = (await answerRepeat(repeat, due, key, attempt)) === "answered";
      } catch (error) {
        if (o.fatal?.(error)) throw error;
        await giveUp(attempt, "Repeated question failed; left for the next pass");
      }
    }
  }
  /**
   * One pass over the conversations, answering each whose newest kept turn is the owner's.
   * A conversation that settled and whose container's (trusted) modified time is unchanged is
   * skipped without a request until RECHECK_MS passes. At most MAX_CONVERSATIONS_PER_PASS are
   * listed per pass; unchanged ones least recently checked first, so on a server whose
   * listing gives no modified times every conversation is listed within a few passes. A
   * failure in one conversation is counted against its turn (or, before a turn is known,
   * its listing) and does not stop the others; audit and gate failures (`fatal`) end the
   * pass.
   */
  async function answerNew(): Promise<void> {
    const observed = o.now();
    await progress.clear();
    const newestFirst = (a: { at?: number }, b: { at?: number }) =>
      (b.at ?? Number.MIN_SAFE_INTEGER) - (a.at ?? Number.MIN_SAFE_INTEGER);
    // Only settled conversations are unchanged, so `memo` is set for both.
    const leastRecentlyChecked = (a: { memo?: Settled }, b: { memo?: Settled }) => {
      const [x, y] = [a.memo as Settled, b.memo as Settled];
      return x.checkedAt - y.checkedAt || x.order - y.order;
    };
    const entries = (await o.workspace.conversations()).map(({ url, modified }) => {
      const at = modified?.getTime();
      const memo = settled.get(url);
      return { url, at, memo, changed: !memo || memo.at !== at };
    });
    // Never seen first (so the agent's own replies cannot starve them), then changed, then
    // the rest. Most recently modified first in the first two groups; least recently checked
    // first in the last, so the cap rotates through conversations that all look unchanged.
    const order = [
      ...entries.filter((e) => !e.memo).sort(newestFirst),
      ...entries.filter((e) => e.memo && e.changed).sort(newestFirst),
      ...entries.filter((e) => !e.changed).sort(leastRecentlyChecked),
    ];
    let listed = 0;
    for (const { url, at, memo, changed } of order) {
      if (!changed && memo?.trusted && observed - memo.checkedAt < RECHECK_MS) continue;
      const attempt: Attempt = { key: `conversation:${url}:${at ?? ""}` };
      if (spent(attempt.key, observed)) continue;
      if (listed >= MAX_CONVERSATIONS_PER_PASS) return;
      if (!(await o.running())) return;
      listed++;
      const seen = {
        at,
        trusted: at !== undefined && observed - at >= MODIFIED_MARGIN_MS,
        checkedAt: observed,
        order: ++checks,
      };
      try {
        if (!(await handle(url, seen, attempt))) settled.delete(url);
      } catch (error) {
        if (o.fatal?.(error)) throw error;
        settled.delete(url);
        if (await giveUp(attempt, "Conversation pass failed; left for the next pass"))
          settled.set(url, { ...seen, newest: Number.NaN });
      } finally {
        // Only now: until then the reply so far stands in for the one being saved.
        await attempt.progress?.finish();
      }
    }
  }
  return {
    /** Answer what the owner wrote, then what is to be answered again at a set time. */
    async pass(): Promise<void> {
      moreDue = false;
      await answerNew();
      await repeatPass();
    },
    /** How long until the conversations in use should be looked at again, if there are any. */
    nextPoll(): number | undefined {
      if (moreDue) return 0;
      const at = o.now();
      const [latest] = polled(at);
      if (!latest) return undefined;
      return at - latest[1] < ACTIVE_FOR_MS ? ACTIVE_POLL_MS : RECENT_POLL_MS;
    },
    /**
     * List only the conversations in use; true when one has a turn no pass has seen, which the
     * next pass then answers with every ordinary check. An unreadable listing changes nothing.
     */
    async changed(): Promise<boolean> {
      let found = moreDue;
      for (const [conversation] of polled(o.now())) {
        const memo = settled.get(conversation);
        // Not settled, or to be read again anyway: that is the ordinary pass's work.
        if (!memo || Number.isNaN(memo.newest)) continue;
        try {
          const newest = (await o.workspace.turns(conversation)).at(-1)?.n ?? -1;
          if (newest === memo.newest || newest === reported.get(conversation)) continue;
          reported.set(conversation, newest);
          settled.set(conversation, { ...memo, at: undefined, trusted: false });
          found = true;
        } catch {
          // The ordinary pass reports a pod that cannot be read.
        }
      }
      return found;
    },
    /**
     * Stop trusting what is known of the conversation holding `url` (a change notification), or
     * of every conversation (a resync): the next pass lists it again, and reads its turns only
     * if a new one was listed.
     */
    invalidate(url?: string): void {
      for (const [conversation, memo] of settled)
        if (url === undefined || url.startsWith(conversation))
          settled.set(conversation, { ...memo, at: undefined, trusted: false });
    },
  };
}
