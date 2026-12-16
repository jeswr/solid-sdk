// AUTHORED-BY Claude Opus 5.5 (L2 S1)
import type { AuditRecord } from "@jeswr/agent-audit";
import type { AgentMemory } from "@jeswr/agent-memory";
import { type ConversationTurn, digestOf, podRecordSchema } from "@jeswr/agent-model";
import {
  type ConversationInput,
  type Gateway,
  GatewayError,
  type ModelCall,
  type ProposerContext,
} from "@jeswr/agent-model-gateway";
import type { TaskContext } from "./instrumentation.js";
import { scrubLog } from "./logging.js";
import { checkedProposalResult } from "./proposal-results.js";
import type { ConversationReply, ProposalResult, ProposalResults } from "./types.js";
import type { PodWorkspace } from "./workspace.js";

/** Turns of context given to the model, the newest owner turn included. */
export const CONTEXT_TURNS = 20;
/** Characters kept of each earlier turn; the owner turn being answered is passed whole. */
export const CONTEXT_TEXT_LIMIT = 2_000;
/** Turn resources read per conversation and pass, ignored turns included. */
export const MAX_TURN_READS = 40;
/** Failed answers (model or staging) per owner turn before this process stops retrying it. */
export const MAX_ATTEMPTS = 3;
/** Numbered-name reservations per reply before the pass leaves it for the next one. */
const MAX_RESERVATIONS = 5;

export const REPLIES = {
  remembered:
    "I've asked to remember that. It is waiting in your approvals and is not saved until you approve it.",
  rememberEmpty: "Tell me what to remember after /remember.",
  rememberUnavailable: "Memory is not set up for this agent, so I can't remember that yet.",
} as const;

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
  ) => Promise<ProposalResult>;
  readonly recordCalls: (calls: readonly ModelCall[], task: TaskContext) => Promise<void>;
  readonly append: (record: AuditRecord) => Promise<void>;
  readonly now: () => number;
  readonly log?: (message: string) => void;
}

type Command =
  | { kind: "stop" }
  | { kind: "remember"; text: string }
  | { kind: "converse"; mode: ConversationInput["mode"] };

/** `/stop`, `/remember <text>` and `/propose <text>`; anything else is an ordinary turn. */
export function parseCommand(text: string): Command {
  const match = /^\s*\/(stop|remember|propose)(?=\s|$)\s*([\s\S]*)$/.exec(text);
  if (match?.[1] === "stop") return { kind: "stop" };
  if (match?.[1] === "remember") return { kind: "remember", text: (match[2] ?? "").trim() };
  return { kind: "converse", mode: match?.[1] === "propose" ? "propose" : "reply" };
}

/**
 * Answers owner conversation turns. Only turns stored in the owner's own (owner-only) agent
 * storage, attributed to the owner and in the owner role are answered; turn text is a request to
 * the model, never authority. Every proposal goes through `publish`, the same gate, projection,
 * approval and audit path as proposals from channel messages.
 */
export function createConversationWatcher(o: ConversationWatcherOptions) {
  const failures = new Map<string, number>();
  const owner = (turn: ConversationTurn) =>
    turn.role === "owner" && turn.attributedTo === o.ownerWebId;
  const agent = (turn: ConversationTurn) =>
    turn.role === "agent" && turn.attributedTo === o.agentWebId;
  /** Kept turns at or below `below`, newest first, reading at most MAX_TURN_READS resources. */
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
  async function fail(key: string, message: string) {
    failures.set(key, (failures.get(key) ?? 0) + 1);
    o.log?.(scrubLog(message));
  }
  /** Write the reply after the newest turn, unless a newer owner turn superseded it. */
  async function write(
    conversation: string,
    request: { n: number; turn: ConversationTurn },
    key: string,
    result: ProposalResult,
  ) {
    const reply = result.reply as ConversationReply;
    for (let attempt = 0; attempt < MAX_RESERVATIONS; attempt++) {
      if (!(await o.running())) return;
      const numbered = await o.workspace.turns(conversation);
      const later = numbered.filter(({ n }) => n > request.n);
      const after = await recent(later, later.length);
      const done = (state: ConversationReply["state"], turn?: string) =>
        o.results.put(key, {
          ...result,
          reply: { text: reply.text, state, ...(turn && { turn }) },
        });
      // An agent turn after the request (an earlier write whose bookkeeping was lost) answers it.
      if (after.some(({ turn }) => agent(turn))) return done("written");
      // A newer owner turn is answered instead, with this one as context.
      if (after.some(({ turn }) => owner(turn))) return done("skipped");
      const n = (numbered.at(-1)?.n ?? -1) + 1;
      const turn: ConversationTurn = {
        type: "conversation-turn",
        id: `${conversation}${n}.ttl`,
        conversation,
        attributedTo: o.agentWebId,
        role: "agent",
        text: reply.text,
        createdAt: new Date(o.now()).toISOString(),
        refersToProposal: result.proposals.map(({ id }) => id),
      };
      // A 412 means another writer reserved the name: re-list, as appendOwnerTurn does.
      if (await o.workspace.appendTurn(turn)) return done("written", turn.id);
    }
    o.log?.(scrubLog("Conversation busy; reply left for the next pass"));
  }
  async function answer(
    conversation: string,
    request: { n: number; turn: ConversationTurn },
    context: readonly ConversationTurn[],
  ) {
    const { turn } = request;
    const turnDigest = digestOf(turn);
    const key = digestOf({ conversationTurn: turn.id, digest: turnDigest });
    let result = await o.results.get(key);
    if (result) result = checkedProposalResult(result);
    if (result?.reply && result.reply.state !== "pending") return;
    if ((failures.get(key) ?? 0) >= MAX_ATTEMPTS) return;
    const task: TaskContext = Object.freeze({
      taskId: `task-${key.slice(8)}`,
      conversation,
      agent: o.agentWebId,
      owner: o.ownerWebId,
    });
    await o.append({
      type: "ingest",
      id: `urn:sha256:${digestOf({ source: turn.id, digest: turnDigest }).slice(8)}`,
      messageDigest: turnDigest,
      ...task,
    });
    if (!result?.reply) {
      const command = parseCommand(turn.text);
      if (command.kind === "stop") {
        // The suite signs the Halt itself; the daemon neither answers nor acts on /stop.
        await o.results.put(key, {
          proposals: [],
          calls: [],
          reply: { text: "", state: "skipped" },
        });
        return;
      }
      let text: string;
      let generated: Awaited<ReturnType<typeof o.converse>> | undefined;
      if (command.kind === "remember") {
        if (!command.text) text = REPLIES.rememberEmpty;
        else if (!o.memory) text = REPLIES.rememberUnavailable;
        else {
          try {
            // Staged only: the memory is written after the owner approves the exact bytes.
            await o.memory.proposeRemember({
              fact: {
                template: "preference",
                value: { propertyID: "owner-note", value: command.text },
              },
              categories: ["pd:Preference"],
              origin: { kind: "owner-conversation", source: turn.id, quote: command.text },
            });
          } catch {
            return fail(key, "Remember staging failed; nothing was written");
          }
          text = REPLIES.remembered;
        }
      } else {
        const input: ConversationInput = {
          kind: "owner-conversation",
          mode: command.mode,
          turns: context.map((t) => ({
            role: t.role,
            text: t.id === turn.id ? t.text : t.text.slice(0, CONTEXT_TEXT_LIMIT),
            createdAt: t.createdAt,
          })),
        };
        try {
          generated = await o.converse(input, o.proposerContext);
        } catch (error) {
          // A failed model call writes no turn and no partial result; its counters are audited.
          if (!(error instanceof GatewayError)) throw error;
          await o.recordCalls(error.calls, task);
          return fail(key, "Conversation model call failed; nothing was written");
        }
        text = generated.reply;
      }
      const calls = generated?.calls ?? [];
      result = checkedProposalResult({
        calls,
        proposals: (generated?.proposals ?? []).map((untrusted) =>
          podRecordSchema.parse({
            ...untrusted,
            type: "action-proposal",
            id: o.workspace.proposalLocation(untrusted.id),
            state: "proposed",
            wasGeneratedBy:
              calls.find((call) => call.id === untrusted.wasGeneratedBy)?.id ??
              `urn:sha256:${digestOf({ source: turn.id, id: untrusted.id }).slice(8)}`,
          }),
        ),
        reply: { text, state: "pending" },
      });
      // Replay data is durable before any proposal, audit record or turn escapes.
      await o.results.put(key, result);
    }
    const published = await o.publish(key, result, task);
    await write(conversation, request, key, published);
  }
  return {
    /** One pass over every conversation; answers each whose newest kept turn is the owner's. */
    async pass(): Promise<void> {
      for (const conversation of await o.workspace.conversations()) {
        if (!(await o.running())) return;
        const numbered = await o.workspace.turns(conversation);
        const [newest] = await recent(numbered, 1);
        if (!newest || !owner(newest.turn)) continue;
        const below = numbered.filter(({ n }) => n <= newest.n);
        const context = (await recent(below, CONTEXT_TURNS)).reverse();
        await answer(
          conversation,
          newest,
          context.map(({ turn }) => turn),
        );
      }
    },
  };
}
