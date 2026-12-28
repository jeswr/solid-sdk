// AUTHORED-BY Claude Opus 5.6
import { type ConversationProgress, REPLY_TEXT_LIMIT } from "./types.js";

const STEPS: ReadonlyMap<string, ConversationProgress["step"]> = new Map([
  ["pod_read", "looking"],
  ["pod_search", "looking"],
  ["memory_recall", "remembering"],
  ["propose", "proposing"],
  ["reply", "writing"],
]);
export const stepOf = (tool: string): ConversationProgress | undefined => {
  const step = STEPS.get(tool);
  return step && { step };
};
/** The reply's text so far, from the start of the JSON that will hold it. */
export function textSoFar(json: string): string | undefined {
  const [, body = ""] =
    /^\s*\{\s*"text"\s*:\s*"((?:[^"\\]|\\u[\dA-Fa-f]{4}|\\[^u])*)/.exec(json) ?? [];
  try {
    // Half of a pair (an emoji, say) waits for its other half.
    const text = (JSON.parse(`"${body}"`) as string).replace(/[\ud800-\udbff]$/, "");
    const shown = text.trim() && text.length <= REPLY_TEXT_LIMIT && !/\p{Surrogate}/u.test(text);
    return shown ? text : undefined;
  } catch {
    return undefined;
  }
}
/** Follows the model's stream, one event at a time, and says what it is doing. */
export function followStream(report: (progress: ConversationProgress) => void) {
  let reply: string | undefined;
  return (streamed: { type: string }) => {
    const event = streamed as {
      type: string;
      content_block?: { type: string; name?: string };
      delta?: { type: string; partial_json?: string };
    };
    if (event.type === "content_block_start") {
      reply = undefined;
      const { type, name = "" } = event.content_block ?? { type: "" };
      const progress = type === "tool_use" && stepOf(name.replace(/^mcp__gateway__/, ""));
      if (!progress) return;
      if (progress.step === "writing") reply = "";
      report(progress);
    } else if (reply !== undefined && event.delta?.type === "input_json_delta") {
      reply += event.delta.partial_json ?? "";
      const text = textSoFar(reply);
      if (text) report({ step: "writing", text });
    }
  };
}
