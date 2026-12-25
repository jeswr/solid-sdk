// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import {
  type ConversationInput,
  FILE_TEXT_LIMIT,
  type Gateway,
  GatewayError,
  type ModelCall,
} from "@jeswr/agent-model-gateway";
import { join } from "path";
import { z } from "zod";
import { readPrivate, writePrivate } from "./local.js";
import type { DailyLimit } from "./settings.js";

const FILE = "model-usage.json";
const amount = z.number().finite().nonnegative();
const schema = z.strictObject({
  version: z.literal(1),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  requests: amount.int(),
  dollars: amount,
});
type Usage = z.infer<typeof schema>;

/** Dollars for a million tokens in and out. */
export interface ModelPrice {
  readonly input: number;
  readonly output: number;
}
export const dollars = (value: number) => `$${value.toFixed(2)}`;
export const describeLimit = (limit: DailyLimit) =>
  `about ${dollars(limit.dollars)} or ${limit.requests} requests a day, whichever comes first`;

/** The model was not asked. `reply` tells the owner why, in the conversation. */
export class DailyLimitError extends GatewayError {
  constructor(readonly reply: string) {
    super();
    this.name = "DailyLimitError";
  }
}

export interface ModelBudgetOptions {
  /** The agent's private folder. */
  readonly directory: string;
  readonly limit: DailyLimit;
  readonly price: ModelPrice;
  /** The day ends at midnight here. */
  readonly timeZone: string;
  /** Counted before a run and corrected after it, so a run that is cut off isn't free. */
  readonly reserve: { readonly requests: number; readonly outputTokens: number };
  readonly now?: () => Date;
}

/**
 * How much of the model one day may use. It is counted on disk, so restarting the agent doesn't
 * start the count again. Dollars are an estimate from the tokens the provider reports: all input
 * is counted at full price. A run with a request that failed without a report costs at least what
 * was held for it, because the provider may charge for it all the same.
 */
export function createModelBudget(o: ModelBudgetOptions) {
  const now = o.now ?? (() => new Date());
  let tail: Promise<unknown> = Promise.resolve();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = tail.then(work);
    tail = next.catch(() => undefined);
    return next;
  }
  async function today(): Promise<Usage> {
    // Sweden's dates are written year first, as the file needs them.
    const day = new Intl.DateTimeFormat("sv-SE", { timeZone: o.timeZone }).format(now());
    const text = await readPrivate(join(o.directory, FILE));
    const usage = text === undefined ? undefined : schema.parse(JSON.parse(text));
    return usage?.day === day ? usage : { version: 1, day, requests: 0, dollars: 0 };
  }
  const save = (usage: Usage) =>
    writePrivate(o.directory, FILE, JSON.stringify(schema.parse(usage)));
  const cost = (input: number, output: number) =>
    (input * o.price.input + output * o.price.output) / 1_000_000;

  return {
    today: () => serial(today),
    /** Count a run before it starts, with what it brings. Call the result with its real use. */
    open: (inputTokens = 0) =>
      serial(async () => {
        let usage: Usage;
        try {
          usage = await today();
        } catch {
          throw new DailyLimitError(
            `I can't read my record of today's AI use, so I'm not using the model. Delete the file ${FILE} in my folder on the computer I run on (awp status shows the folder), then ask me again.`,
          );
        }
        if (usage.requests >= o.limit.requests || usage.dollars >= o.limit.dollars)
          throw new DailyLimitError(
            `I've reached today's limit for my AI model (${describeLimit(o.limit)}), so I can't answer questions until tomorrow. The limit protects you from an unexpected bill. To change it, stop me and run awp setup on the computer I run on. You can still use /remember, approve things and stop or resume me.`,
          );
        const held = {
          requests: o.reserve.requests,
          dollars: cost(inputTokens, o.reserve.outputTokens),
        };
        await save({
          ...usage,
          requests: usage.requests + held.requests,
          dollars: usage.dollars + held.dollars,
        });
        return (calls: readonly ModelCall[]) =>
          serial(async () => {
            const current = await today();
            const reported = calls.reduce(
              (sum, { inputTokens = 0, outputTokens = 0 }) => sum + cost(inputTokens, outputTokens),
              0,
            );
            const unknown = calls.some(
              ({ failed, refused, inputTokens, outputTokens }) =>
                failed && !refused && (inputTokens === undefined || outputTokens === undefined),
            );
            // The held amount belongs to the day the run began on.
            const sameDay = current.day === usage.day;
            const add = (total: number, reserved: number, used: number) =>
              Math.max(0, total - (sameDay ? reserved : 0)) + used;
            await save({
              ...current,
              requests: add(
                current.requests,
                held.requests,
                calls.reduce((sum, call) => sum + 1 + call.retries, 0),
              ),
              dollars: add(
                current.dollars,
                held.dollars,
                unknown ? Math.max(reported, held.dollars) : reported,
              ),
            });
          });
      }),
  };
}
export type ModelBudget = ReturnType<typeof createModelBudget>;

/**
 * Roughly what the files of a message cost to read, held until the provider says. A page of a PDF
 * is a few thousand tokens and some tens of kilobytes.
 */
const fileTokens = (files: ConversationInput["files"] = []) =>
  files.reduce((sum, { content }) => {
    if (!content) return sum;
    const { type, bytes } = content;
    if (type === "text/plain") return sum + Math.min(bytes.byteLength, FILE_TEXT_LIMIT) / 4;
    return sum + (type === "application/pdf" ? Math.max(3000, bytes.byteLength / 20) : 3000);
  }, 0);

/** The same gateway, with every run counted. Past the limit it rejects without a request. */
export function limitedGateway(gateway: Gateway, budget: ModelBudget): Gateway {
  async function run<T extends { calls: ModelCall[] }>(
    work: () => Promise<T>,
    inputTokens = 0,
  ): Promise<T> {
    let settle: Awaited<ReturnType<ModelBudget["open"]>>;
    try {
      settle = await budget.open(inputTokens);
    } catch (error) {
      // A count that can't be saved stops the model too.
      throw error instanceof GatewayError ? error : new GatewayError();
    }
    // If this write fails, the amount held stays counted.
    const count = (calls: readonly ModelCall[]) => settle(calls).catch(() => {});
    try {
      const result = await work();
      await count(result.calls);
      return result;
    } catch (error) {
      if (error instanceof GatewayError) await count(error.calls);
      throw error;
    }
  }
  const { reader, proposer } = gateway;
  const converse = proposer.converse?.bind(proposer);
  return {
    reader: { extract: (input, schema) => run(() => reader.extract(input, schema)) },
    proposer: {
      propose: (turns, ctx) => run(() => proposer.propose(turns, ctx)),
      ...(converse && {
        converse: (input, ctx) => run(() => converse(input, ctx), fileTokens(input.files)),
      }),
    },
  };
}
