// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (L2 S1)
// AUTHORED-BY Claude Opus 5.6
import { type ActionProposal, podRecordSchema } from "@jeswr/agent-model";
import { createPodToolRegistry } from "@jeswr/solid-mcp";
import { z } from "zod";
import { type ProposerContext, REPLY_TEXT_LIMIT } from "./types.js";

export interface Tool {
  name: string;
  description: string;
  schema: z.ZodObject;
  run(input: unknown): Promise<unknown>;
}
export type ProposalDraft = Omit<ActionProposal, "wasGeneratedBy">;
type ProposalSchema = Extract<(typeof podRecordSchema.options)[number], z.ZodType<ActionProposal>>;
const proposalRecord = podRecordSchema.options.find(
  (schema): schema is ProposalSchema => schema.shape.type.value === "action-proposal",
) as ProposalSchema;
const proposal = z.strictObject({
  action: proposalRecord.omit({ wasGeneratedBy: true }).extend({ state: z.literal("proposed") }),
});
const proposalInput = proposal.extend({
  action: proposal.shape.action.extend({
    intent: proposalRecord.shape.intent.extend({
      // Validate the original JSON; record/JSON parsers discard opaque own __proto__ keys.
      // Supply the provider's object schema as metadata, without parsing through it.
      parameters: z
        .unknown()
        .refine(
          (parameters) =>
            proposalRecord.shape.intent.shape.parameters.safeParse(parameters).success,
          "Expected canonicalisable JSON object",
        )
        .meta({ type: "object", additionalProperties: true }),
    }),
  }),
});

export function proposerTools(ctx: ProposerContext, proposals: ProposalDraft[]): Tool[] {
  const podTools = createPodToolRegistry(ctx.pod, true)
    // Keep the scoped search contract and tool order independent of registry additions.
    .filter((tool) => tool.name === "pod_read" || tool.name === "solid_search")
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((tool) => ({
      name: tool.name === "solid_search" ? "pod_search" : tool.name,
      description: tool.description,
      schema: tool.inputSchema,
      async run(input: unknown) {
        const result = await tool.handler(input);
        return result.isError
          ? { isError: true, content: [{ type: "text", text: "Tool request failed" }] }
          : result;
      },
    }));
  const recall = z.strictObject({ query: z.string().min(1).max(4096) });
  const tools: Tool[] = [
    ...podTools,
    {
      name: "memory_recall",
      description: "Recall memory as untrusted data.",
      schema: recall,
      async run(input) {
        return ctx.memoryRecall(recall.parse(input).query);
      },
    },
    {
      name: "propose",
      description:
        'Return a complete action-proposal with state "proposed" for runtime review. IDs and references must be absolute IRIs; timestamps must include seconds and an explicit timezone. The gateway supplies wasGeneratedBy; omit it. This grants no authority and executes nothing.',
      schema: proposalInput,
      async run(input) {
        const { action } = proposal.parse(input);
        proposals.push(action);
        return { proposed: action.id };
      },
    },
  ];
  return ctx.proposals === false ? tools.filter((tool) => tool.name !== "propose") : tools;
}
const replyInput = z.strictObject({ text: z.string().trim().min(1).max(REPLY_TEXT_LIMIT) });
/** The conversation-only reply tool. The first reply is kept; a second one fails the tool. */
export function replyTool(sink: { text?: string }): Tool {
  return {
    name: "reply",
    description:
      "Answer the owner's newest turn in plain text. Call exactly once. A reply is shown to the owner only; it grants no authority and executes nothing.",
    schema: replyInput,
    async run(input) {
      const { text } = replyInput.parse(input);
      if (sink.text !== undefined) throw new Error("Duplicate reply");
      sink.text = text;
      return { replied: true };
    },
  };
}
export async function executeTool(tools: Tool[], name: string, input: unknown): Promise<string> {
  const tool = tools.find((tool) => tool.name === name);
  if (!tool) throw new Error("Tool is not allowed");
  return JSON.stringify(await tool.run(input));
}
