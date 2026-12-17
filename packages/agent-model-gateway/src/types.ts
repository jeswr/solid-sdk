// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5 (L2 S1)

import type { BridgeMessage } from "@jeswr/agent-channels";
import type { TokenProvider } from "@jeswr/agent-credentials";
import type { ActionProposal } from "@jeswr/agent-model";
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
  readonly toolCalls: number;
  readonly latencyMs: number;
  readonly retries: number;
}
/** Errors carry counters too; provider messages, prompts and credentials never escape here. */
export class GatewayError extends Error {
  constructor(readonly calls: readonly ModelCall[] = []) {
    super("Model gateway request failed");
    this.name = "GatewayError";
  }
}
export interface ProposerContext {
  readonly pod: PodPort;
  readonly memoryRecall: (query: string) => Promise<unknown>;
  /** Trusted runtime context, not a model-supplied authority assertion. */
  readonly instructions: string;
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
  readonly maxRetries?: number;
  readonly maxTurns?: number;
  readonly timeoutMs?: number;
}
/** Longest reply text, the conversation-turn text bound in agent-model's records. */
export const REPLY_TEXT_LIMIT = 16_384;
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
