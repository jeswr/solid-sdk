// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import { compactTrace as compactTraceFile, type TraceEvent } from "@jeswr/agent-reference/host";
import { SAVED_HISTORY } from "../types.js";
import type { EngineHost } from "./host.js";

/**
 * Events saved before this load are not re-checked here, so none of them is exported as
 * evidence: every saved caption, verdict, decision or record becomes a saved-history line.
 * The principal's own chat words stay readable, marked the same way.
 */
export function traceForExport(events: readonly TraceEvent[], savedThrough: number): TraceEvent[] {
  return events.map((event) => {
    if (event.seq > savedThrough) return event;
    const { seq, step, agent, chat } = event;
    if (
      event.kind === "principal-instruction" &&
      event.part === "principal" &&
      chat?.who === "principal" &&
      typeof chat.text === "string"
    )
      return {
        seq,
        step,
        agent,
        part: "principal",
        kind: "principal-instruction",
        chat: { who: "principal", text: chat.text },
        caption: `${SAVED_HISTORY} The principal's chat message. It authorizes nothing by itself.`,
      };
    return { seq, step, agent, part: "record", kind: "record", caption: SAVED_HISTORY };
  });
}

/** Step titles saved before this load are shown as saved history in an export. */
export function stepsForExport(
  steps: Readonly<Record<number, string>>,
  savedStep: number,
): Record<number, string> {
  return Object.fromEntries(
    Object.entries(steps).map(([step, title]) => [
      step,
      Number(step) <= savedStep ? SAVED_HISTORY : title,
    ]),
  );
}

export async function compactTrace(trace: Awaited<ReturnType<EngineHost["trace"]>>) {
  return { ...compactTraceFile(trace), droppedEvents: trace.droppedEvents };
}

export { type TraceLink, traceChecks } from "./trace-checks.js";
