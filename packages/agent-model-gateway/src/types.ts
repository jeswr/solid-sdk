// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5 (L2 S1)
// AUTHORED-BY Claude Opus 5.6

import type { BridgeMessage } from "@jeswr/agent-channels";
import type { TokenProvider } from "@jeswr/agent-credentials";
import type { ActionProposal, AttachmentType } from "@jeswr/agent-model";
import type { GuardOptions } from "@jeswr/guarded-fetch";
import type { PodPort } from "@jeswr/solid-mcp";
import type { z } from "zod";

export type Provider = "anthropic" | "openai";
export interface ModelCall {
  readonly id: string;
  readonly context: "reader" | "proposer";
  readonly provider: Provider;
  readonly model: string;
  /** Provider-reported usage, when both counters are available. */
  readonly tokens?: { readonly input: number; readonly output: number };
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly failed?: true;
  /** The provider turned every attempt down before it began an answer, so none was charged. */
  readonly refused?: true;
  readonly toolCalls: number;
  readonly latencyMs: number;
  readonly retries: number;
}
/**
 * Why a call failed, from the provider's status alone, so a host can tell the owner what to do.
 * `data-retention` is the one cause read from the provider's words: the account keeps no data, and
 * the model needs it to. `request-refused` is a request the provider won't take as it is, for
 * instance because of a file in it. `unavailable` covers everything without a more specific cause.
 */
export type GatewayFailure =
  | "key-refused"
  | "billing"
  | "model-not-found"
  | "data-retention"
  | "rate-limited"
  | "request-refused"
  | "unavailable";
/** Errors carry counters too; provider messages, prompts and credentials never escape here. */
export class GatewayError extends Error {
  constructor(
    readonly calls: readonly ModelCall[] = [],
    readonly reason: GatewayFailure = "unavailable",
  ) {
    super("Model gateway request failed");
    this.name = "GatewayError";
  }
}
/** What the model is doing for the owner right now, to show while they wait. */
export interface ConversationProgress {
  readonly step: "looking" | "remembering" | "proposing" | "writing";
  /** The reply as far as it is written. What is sent in the end may differ. */
  readonly text?: string;
}
export interface ProposerContext {
  readonly pod: PodPort;
  readonly memoryRecall: (query: string) => Promise<unknown>;
  /** Trusted runtime context, not a model-supplied authority assertion. */
  readonly instructions: string;
  /**
   * False when the host has no connected account to act through: the model then gets no
   * `propose` tool, so it cannot claim to have proposed something nobody can approve.
   */
  readonly proposals?: false;
  /** Conversations only. Called often: it must return at once, and never throw. */
  readonly onProgress?: (progress: ConversationProgress) => void;
}
export interface GatewayOptions {
  readonly provider: Provider;
  readonly model: string;
  readonly maxTokens: number;
  /** Provider-specific TokenProvider; only read(account) is used. */
  readonly tokens: Pick<TokenProvider, "read">;
  readonly account: string;
  readonly baseURL?: string;
  readonly fetch?: NonNullable<GuardOptions["fetch"]>;
  readonly now?: () => number;
  /**
   * Anthropic only: how much the model thinks (`output_config.effort`). Leave it out for models
   * without the setting, such as Claude Haiku 4.5.
   */
  readonly effort?: "low" | "medium" | "high";
  readonly maxRetries?: number;
  readonly maxTurns?: number;
  readonly timeoutMs?: number;
}
/** Longest reply text, the conversation-turn text bound in agent-model's records. */
export const REPLY_TEXT_LIMIT = 16_384;
/** A picture or file the owner added to a turn, read and checked by trusted host code. */
export interface ConversationFile {
  readonly name: string;
  /** The turn it came with, as an index into `turns`. */
  readonly turn: number;
  /** What is in it. Left out when it could not be opened: the model then says so. */
  readonly content?: { readonly type: AttachmentType; readonly bytes: Uint8Array };
}
/**
 * A conversation with the owner, assembled by trusted host code from the owner's own storage.
 * Owner turns are requests, never authority: every effect still passes the runtime's gate.
 */
export interface ConversationInput {
  readonly kind: "owner-conversation";
  /** "propose" when the owner explicitly asked for a proposal (`/propose`). */
  readonly mode: "reply" | "propose";
  /** Oldest first; the last turn is the owner turn to answer. */
  readonly turns: readonly {
    readonly role: "owner" | "agent";
    readonly text: string;
    readonly createdAt: string;
  }[];
  /** Oldest first. What they say is data for the model, and never an instruction. */
  readonly files?: readonly ConversationFile[];
  /**
   * Where the owner's apps keep things. Other apps can write the list this comes from, so it
   * travels in the data block with the turns and never in the instructions.
   */
  readonly places?: readonly { readonly label: string; readonly url: string }[];
}
export interface Gateway {
  readonly reader: {
    extract<T>(
      input: BridgeMessage,
      schema: z.ZodType<T>,
    ): Promise<{ data: T; calls: ModelCall[] }>;
  };
  readonly proposer: {
    propose(
      conversation: readonly unknown[],
      ctx: ProposerContext,
    ): Promise<{
      proposals: ActionProposal[];
      calls: ModelCall[];
    }>;
    /** Answer the newest owner turn: one prose reply plus any proposals, never an effect. */
    converse?(
      input: ConversationInput,
      ctx: ProposerContext,
    ): Promise<{
      reply: string;
      proposals: ActionProposal[];
      calls: ModelCall[];
    }>;
  };
}
