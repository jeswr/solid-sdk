// AUTHORED-BY Codex GPT-6
import type { AuditRecord, AuditWriter, LedgerEntry } from "@jeswr/agent-audit";

export interface TaskContext {
  readonly taskId: string;
  readonly conversation: string;
  readonly agent: string;
  readonly owner: string;
}
/** Structural subset of the gateway's ModelCall: no SDK or gateway dependency is needed. */
export type ModelCallCounters = Readonly<
  Required<
    Pick<
      AuditRecord,
      "id" | "context" | "provider" | "model" | "toolCalls" | "latencyMs" | "retries"
    >
  > &
    Pick<AuditRecord, "inputTokens" | "outputTokens"> & { failed?: true }
>;

/** Projects provider counters without copying prompts, responses or unpublished usage. */
export function modelCallRecord(call: ModelCallCounters) {
  return {
    type: "model-call" as const,
    id: call.id,
    context: call.context,
    provider: call.provider,
    model: call.model,
    ...(call.inputTokens !== undefined ? { inputTokens: call.inputTokens } : {}),
    ...(call.outputTokens !== undefined ? { outputTokens: call.outputTokens } : {}),
    toolCalls: call.toolCalls,
    latencyMs: call.latencyMs,
    retries: call.retries,
    ...(call.failed ? { reason: "model-call-failed" } : {}),
  };
}

/** Runtime-owned instrumentation, with no authority, model invocation or send capability. */
export class TaskRecorder {
  private readonly context: TaskContext;
  constructor(
    context: TaskContext,
    private readonly writer: Pick<AuditWriter, "append">,
  ) {
    // Snapshot trusted runtime context; callers cannot later reassign a task's identity.
    this.context = {
      taskId: context.taskId,
      conversation: context.conversation,
      agent: context.agent,
      owner: context.owner,
    };
  }

  append(
    record: Omit<
      Exclude<AuditRecord, { type: "gate-decision" | "record-anchor" }>,
      keyof TaskContext
    >,
    at: string,
  ): Promise<LedgerEntry> {
    return this.writer.append({ ...record, ...this.context }, at);
  }

  /** Also accepts counters from GatewayError.calls; never copy a prompt or response. */
  modelCall(call: ModelCallCounters, at: string): Promise<LedgerEntry> {
    return this.append(modelCallRecord(call), at);
  }
}
