// AUTHORED-BY Claude Opus 5.6
import { type CredentialStore, StoreTokenProvider } from "@jeswr/agent-credentials";
import {
  createGateway,
  type Gateway,
  GatewayError,
  type GatewayFailure,
  type GatewayOptions,
} from "@jeswr/agent-model-gateway";
import type { Briefing } from "./instructions.js";
import {
  type AgentHome,
  type AgentSettings,
  DAILY_LIMIT,
  MODEL_ACCOUNT,
  type ModelProvider,
} from "./settings.js";
import { createModelBudget, DailyLimitError, type ModelBudget, type ModelPrice } from "./usage.js";

export const PROVIDERS: Readonly<Record<ModelProvider, { name: string; keys: string }>> = {
  anthropic: { name: "Anthropic", keys: "https://platform.claude.com/settings/keys" },
  openai: { name: "OpenAI", keys: "https://platform.openai.com/api-keys" },
};
/** Prices are Anthropic's, in dollars for a million tokens, as published in December 2026. */
export const ANTHROPIC_MODELS = [
  {
    id: "claude-opus-5-6",
    label: "Claude Opus 5.6: the most capable. Anthropic keeps your requests for 30 days",
    price: { input: 4, output: 20 },
  },
  {
    id: "claude-sonnet-5-6",
    label: "Claude Sonnet 5.6: faster, and about half the price",
    price: { input: 2, output: 10 },
  },
] as const;
/** Any other model is counted at the price of the dearest one offered here. */
export const modelPrice = (name: string): ModelPrice =>
  ANTHROPIC_MODELS.find(({ id }) => id === name)?.price ?? ANTHROPIC_MODELS[0].price;

/** One answer: at most this many model turns, each with at most this much output. */
const LIMITS = { maxTokens: 16_000, maxTurns: 9, maxRetries: 2, timeoutMs: 180_000 } as const;

export const NO_MODEL_REPLY =
  "I don't have an AI model yet, so I can't answer questions. I am running, and you can still use /remember, approve things and stop or resume me. To give me a model, run awp setup on the computer I run on and add an Anthropic or OpenAI key.";
/** Failures that trying again cannot fix, said in the conversation rather than left silent. */
const FAILURE_REPLIES: Partial<Record<GatewayFailure, string>> = {
  "key-refused":
    "I can't answer because my AI provider refused the key I was given. Run awp setup on the computer I run on to enter a new one.",
  billing:
    "I can't answer because the account for my AI model is out of credit. Add credit with the provider, then ask me again.",
  "model-not-found":
    "I can't answer because the AI model I was set up with isn't available to this key. Run awp setup on the computer I run on to choose another.",
  "data-retention":
    "I can't answer because my Anthropic account is set to keep no data, and Claude Opus 5.6 only works for accounts that keep requests for 30 days. Run awp setup on the computer I run on and choose Claude Sonnet 5.6, which has no such rule, or ask whoever manages the account to turn on 30-day retention.",
};

/** The model the settings name, with its key read from the private store for each request. */
export function modelGateway(
  store: CredentialStore,
  model: NonNullable<AgentSettings["model"]>,
  /** Tests only: a scripted provider. No setting, file or argument can choose a transport. */
  modelFetch?: GatewayOptions["fetch"],
  limits: Partial<Pick<GatewayOptions, "maxTokens" | "maxTurns" | "maxRetries" | "effort">> = {},
): Gateway {
  return createGateway({
    provider: model.provider,
    model: model.name,
    account: MODEL_ACCOUNT,
    tokens: new StoreTokenProvider(model.provider, { store }),
    ...LIMITS,
    // Sent only to models known to accept it.
    ...(ANTHROPIC_MODELS.some(({ id }) => id === model.name) && { effort: "medium" as const }),
    ...limits,
    ...(modelFetch && { fetch: modelFetch }),
  });
}

/** What one day may use, from the settings, counted in the agent's folder. */
export const modelBudget = (
  home: AgentHome,
  settings: Pick<AgentSettings, "dailyLimit" | "timeZone">,
  model: NonNullable<AgentSettings["model"]>,
): ModelBudget =>
  createModelBudget({
    directory: home.directory,
    limit: settings.dailyLimit ?? DAILY_LIMIT,
    price: modelPrice(model.name),
    timeZone: settings.timeZone,
    reserve: { requests: LIMITS.maxTurns, outputTokens: LIMITS.maxTokens },
  });

/** Conversations through the model, with fresh facts for each answer and honest failures. */
export function conversationGateway(
  model: Gateway | undefined,
  briefing: () => Promise<Briefing>,
): Gateway {
  const unavailable = async (): Promise<never> => {
    throw new GatewayError();
  };
  const converse = model?.proposer.converse?.bind(model.proposer);
  return {
    reader: model?.reader ?? { extract: unavailable },
    proposer: {
      propose: model ? (turns, ctx) => model.proposer.propose(turns, ctx) : unavailable,
      async converse(input, ctx) {
        if (!converse) return { reply: NO_MODEL_REPLY, proposals: [], calls: [] };
        try {
          const { instructions, places } = await briefing();
          return await converse(
            { ...input, places },
            { ...ctx, instructions: [ctx.instructions, instructions].filter(Boolean).join("\n") },
          );
        } catch (error) {
          if (error instanceof DailyLimitError)
            return { reply: error.reply, proposals: [], calls: [] };
          const reply = error instanceof GatewayError && FAILURE_REPLIES[error.reason];
          if (!reply) throw error;
          return { reply, proposals: [], calls: [...error.calls] };
        }
      },
    },
  };
}
