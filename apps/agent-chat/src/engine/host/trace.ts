// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import { compactTrace as compactTraceFile } from "@jeswr/agent-reference/host";
import type { EngineHost } from "./host.js";

export async function compactTrace(trace: Awaited<ReturnType<EngineHost["trace"]>>) {
  return { ...compactTraceFile(trace), droppedEvents: trace.droppedEvents };
}

export { type TraceLink, traceChecks } from "./trace-checks.js";
