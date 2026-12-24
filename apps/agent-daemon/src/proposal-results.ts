// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5 (L2 S1)
// AUTHORED-BY Claude Opus 5.6
import { canonicalJson, podRecordSchema } from "@jeswr/agent-model";
import { z } from "zod";
import type { ProposalResult } from "./types.js";

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const call = z.strictObject({
  id: z.string(),
  context: z.enum(["reader", "proposer"]),
  provider: z.enum(["openai", "anthropic"]),
  model: z.string(),
  tokens: z.strictObject({ input: count, output: count }),
  inputTokens: count,
  outputTokens: count,
  toolCalls: count,
  latencyMs: z.number().nonnegative().finite(),
  retries: count,
});
/** A refused request reports no usage. Its counters are kept with the reply that explains it. */
const failedCall = call
  .partial({ tokens: true, inputTokens: true, outputTokens: true })
  .extend({ failed: z.literal(true), refused: z.literal(true).optional() });
const resultSchema = z.strictObject({
  proposals: z.array(
    podRecordSchema.transform((record) => {
      if (record.type !== "action-proposal" || record.state !== "proposed")
        throw new Error("Invalid cached proposal");
      return record;
    }),
  ),
  refused: z
    .array(
      z.strictObject({
        id: z.string(),
        reason: z.string().min(1).max(1024),
      }),
    )
    .optional(),
  reply: z
    .strictObject({
      text: z.string().max(16_384),
      state: z.enum(["pending", "written", "skipped"]),
      turn: z.string().max(4096).optional(),
    })
    .optional(),
  calls: z.array(z.union([call, failedCall])),
});

export function checkedProposalResult(value: unknown): ProposalResult {
  const json = canonicalJson(value);
  if (Buffer.byteLength(json) > 1024 * 1024) throw new Error("Proposal result exceeds bound");
  return resultSchema.parse(JSON.parse(json));
}
export function proposalResultKey(key: string): string {
  if (!/^sha-256:[a-f0-9]{64}$/.test(key)) throw new Error("Invalid proposal result key");
  return key.slice(8);
}
