// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import type { ExecutionResult } from "@jeswr/site-executor";
import { parseActionRequest, renderCatalogue, untrusted } from "@jeswr/site-model";
import { fallbackReceipt } from "./fallback/receipt.js";
import { budgetHistory, plainText, promptFor } from "./planner.js";
import { orderObservations, readQuads, writeQuads } from "./rdf.js";
import type {
  ApprovalDecision,
  PlannerHistory,
  RunTaskOptions,
  TaskExecutionResult,
  TaskTrace,
  TraceStep,
} from "./types.js";

const failure = (error: string): ExecutionResult => ({
  status: "error",
  error,
  observations: [],
  committed: [],
  requests: 0,
});

function permits(decision: ApprovalDecision, result: ExecutionResult): boolean {
  if (decision === "approve") return true;
  if (decision === "deny") return false;
  const amount = Number(result.approval?.amount);
  return (
    result.approval?.amount !== undefined &&
    Boolean(result.approval.currency) &&
    Number.isFinite(amount) &&
    amount >= 0 &&
    Number.isFinite(decision.limit) &&
    decision.limit >= 0 &&
    amount <= decision.limit
  );
}

export async function runTask(options: RunTaskOptions): Promise<TaskTrace> {
  const { planner, approver } = options;
  let executor = options.executor;
  let model = options.model;
  const maxSteps = options.maxSteps ?? 12;
  const budget = options.observationBudget ?? 12_000;
  const maxApprovals = options.maxApprovals ?? 25;
  if (
    !Number.isSafeInteger(maxSteps) ||
    maxSteps < 0 ||
    !Number.isSafeInteger(budget) ||
    budget < 0 ||
    !Number.isSafeInteger(maxApprovals) ||
    maxApprovals < 1
  )
    throw new Error("Invalid task bounds.");
  const redact = (text: string) => executor.redact?.(text) ?? text;
  const history: PlannerHistory[] = [];
  const completed = new Map<string, string>();
  let current = 0;
  // Labels can be the site's own words, so an earlier write is named by its step.
  const remember = (result: ExecutionResult): void => {
    for (const entry of result.committed)
      if (!completed.has(entry.fingerprint))
        completed.set(entry.fingerprint, `the action of step ${current}`);
  };
  const retryAllowed = new Set(options.allowRetryOf ?? []);
  const taskSessionIsCurrent =
    maxSteps && executor.bindSession
      ? await executor.bindSession().catch(() => async () => false)
      : undefined;
  const exclusions = () => ({
    ...(taskSessionIsCurrent ? { taskSessionIsCurrent } : {}),
    ...(!options.allowRepeats && completed.size
      ? {
          excludeFingerprints: [...completed.keys()].filter(
            (fingerprint) => !retryAllowed.has(fingerprint),
          ),
        }
      : {}),
  });
  const start = performance.now();
  const trace: TaskTrace = {
    format: "agent-browser-trace/0.1",
    goal: redact(options.goal),
    outcome: "maxSteps",
    steps: [],
    promptTokensEstimate: 0,
    elapsedMs: 0,
  };
  const stopped = async () => {
    if (!taskSessionIsCurrent) return false;
    try {
      if (await taskSessionIsCurrent()) return false;
    } catch {
      // The host could not confirm the original sign-in.
    }
    trace.outcome = "stopped";
    return true;
  };
  for (let index = 0; index < maxSteps; index++) {
    if (await stopped()) break;
    current = index + 1;
    const began = performance.now();
    const input = budgetHistory(
      {
        goal: redact(options.goal),
        catalogue: redact(renderCatalogue(model)),
        history: history.map((h) => ({
          ...h,
          request: redact(h.request),
          observations: redact(h.observations),
          ...(h.error ? { error: redact(h.error) } : {}),
        })),
        ...(options.persona ? { persona: redact(options.persona) } : {}),
      },
      budget,
    );
    const step: TraceStep = {
      index: index + 1,
      kind: "error",
      promptTokensEstimate: Math.ceil(promptFor(input).length / 4),
      status: "error",
      statuses: [],
      observations: "",
      elapsedMs: 0,
    };
    trace.steps.push(step);
    trace.promptTokensEstimate += step.promptTokensEstimate;
    let retained: TaskExecutionResult | undefined;
    const previousModel = model;
    const previousExecutor = executor;
    try {
      const output = await planner.next(input);
      if (await stopped()) {
        step.error = "The shared sign-in is no longer available.";
        step.statuses.push(step.status);
        break;
      }
      step.kind = output.kind;
      if (output.kind === "answer" || output.kind === "ask") {
        step.status = output.kind;
        step.statuses.push(output.kind);
        trace.outcome = output.kind;
        trace.text = redact(output.kind === "answer" ? output.text : output.question);
        break;
      }
      step.request = redact(output.turtle);
      let result: TaskExecutionResult;
      let request: ReturnType<typeof parseActionRequest>;
      try {
        // Parse and serialise, so missing conventional prefix declarations are accepted.
        request = parseActionRequest(writeQuads(readQuads(output.turtle)));
      } catch {
        result = failure(
          "Could not parse the RDF action. Return exactly one schema.org Action node with typed inputs.",
        );
        step.statuses.push(result.status);
        step.error = result.error;
        history.push({
          request: step.request,
          status: result.status,
          observations: "",
          error: result.error,
        });
        continue;
      }
      // Concrete writes use the executor's canonical wire fingerprint. Writes
      // depending on future read values are checked again at its write boundary.
      let previous: string | undefined;
      let knownEffect = false;
      try {
        const plan = executor.planToRequests(request);
        step.effect = plan.effect;
        knownEffect = plan.effect !== undefined || Boolean(plan.missing?.length);
        for (const write of plan.requests) {
          if (
            write.fingerprint &&
            !retryAllowed.has(write.fingerprint) &&
            completed.has(write.fingerprint)
          ) {
            previous = completed.get(write.fingerprint);
            break;
          }
        }
      } catch {
        // The executor returns its usual safe error for invalid/unmatched actions.
      }
      if (!options.allowRepeats && previous !== undefined) {
        step.status = "repeat-blocked";
        step.statuses.push(step.status);
        step.error = plainText(
          redact(
            `already done in this task: ${previous}; ask the person if they really want another`,
          ),
        );
        history.push({
          request: step.request,
          status: step.status,
          observations: "",
          error: step.error,
        });
        continue;
      }
      try {
        result = await executor.execute(request, exclusions());
      } catch {
        result = failure("Executor failed to execute the action.");
        if (step.effect && step.effect !== "read") step.outcome = "uncertain";
      }
      retained = result;
      remember(result);
      if (
        options.fallback &&
        result.status === "no-path" &&
        !knownEffect &&
        !result.missing?.length
      ) {
        step.statuses.push(result.status);
        step.via = "fallback";
        const fallback = await options.fallback.run({
          goal: options.goal,
          request,
          model,
          executor,
          approver,
          persona: options.persona,
          maxApprovals,
          exclusions: exclusions(),
          allowRepeats: options.allowRepeats,
        });
        result = fallback.result;
        retained = result;
        if (result.committed.length) step.effect = "irreversible-write";
        // Retain commitments before reading/adopting any auxiliary learning output.
        remember(result);
        // An operation can send the same write in its own way.
        for (const { fingerprint } of result.committed) {
          if (retryAllowed.has(fingerprint)) continue;
          for (const other of fallback.otherFingerprints?.get(fingerprint) ?? [])
            completed.set(other, `the action of step ${current}`);
        }
        model = fallback.model;
        executor = fallback.executor ?? executor;
        trace.model = model;
        step.learned = fallback.proposed.map((operation) => operation.id);
        if (fallback.approvals.length) {
          step.approvals = fallback.approvals;
          step.approval = fallback.approvals.at(-1);
        }
        if (fallback.refreshError) step.refreshError = fallback.refreshError;
      }
      remember(result);
      if (result.refreshError) step.refreshError = result.refreshError;
      step.statuses.push(result.status);
      let approvalCount = 0;
      while (result.status === "needs-approval" && result.approval) {
        if (approvalCount++ >= maxApprovals) {
          result = {
            ...failure("Approval limit reached; do not assume the action completed."),
            committed: result.committed,
            observations: result.observations,
          };
          step.statuses.push(result.status);
          break;
        }
        // Keep the original request and approval id for the retry; the planner cannot edit either.
        const approval = result.approval;
        let decision: ApprovalDecision;
        try {
          decision = await approver(structuredClone(approval));
        } catch {
          decision = "deny";
        }
        const allowed = !(await stopped()) && permits(decision, result);
        step.approval = {
          summary: redact(approval.summary),
          decision:
            typeof decision === "string"
              ? decision
              : Number.isFinite(decision.limit)
                ? { limit: decision.limit }
                : "deny",
          outcome: allowed ? "approved" : "denied",
        };
        step.approvals ??= [];
        step.approvals.push(step.approval);
        if (!allowed) {
          executor.reject?.(approval.id);
          result = {
            status: "denied",
            observations: result.observations,
            committed: result.committed,
            requests: result.requests,
            error:
              trace.outcome === "stopped"
                ? "The shared sign-in is no longer available."
                : "The user denied this action.",
          };
        } else {
          executor.approve?.(approval.id);
          try {
            result = await executor.execute(request, { approvalId: approval.id, ...exclusions() });
          } catch {
            result = {
              ...failure(
                "Executor failed to execute the approved action; do not assume it was completed.",
              ),
              committed: result.committed,
              observations: result.observations,
            };
            step.outcome = "uncertain";
          }
        }
        retained = result;
        remember(result);
        if (result.refreshError) step.refreshError = result.refreshError;
        step.statuses.push(result.status);
      }
      step.status = result.errorKind === "repeat" ? "repeat-blocked" : result.status;
      if (step.status === "repeat-blocked") step.statuses[step.statuses.length - 1] = step.status;
      step.outcome ??=
        result.outcome?.status ??
        (result.committed.length
          ? result.status === "done"
            ? "completed"
            : "uncertain"
          : undefined);
      step.observations = orderObservations(result.observations.map((o) => redact(o.turtle)));
      if (result.error) step.error = plainText(redact(result.error));
      if (result.missing?.length)
        step.error = `Missing required inputs: ${plainText(redact(result.missing.join(", ")))}`;
      if (result.candidates?.length)
        step.error = `Ambiguous action: ${plainText(redact(untrusted(...result.candidates)))}`;
      history.push({
        request: step.request,
        status: step.status,
        observations: step.observations,
        ...(step.error ? { error: step.error } : {}),
      });
    } catch {
      model = previousModel;
      executor = previousExecutor;
      if (step.via === "fallback") {
        trace.model = model;
        step.learned = [];
      }
      if (retained?.committed.length) {
        remember(retained);
        const safe: TaskExecutionResult = {
          ...retained,
          observations: [],
          status: retained.status === "done" ? "done" : "error",
        };
        fallbackReceipt(safe);
        step.status = safe.status;
        step.outcome ??= safe.status === "done" ? "completed" : "uncertain";
        step.observations = orderObservations(safe.observations.map((o) => redact(o.turtle)));
        step.error =
          "Write result retained; later processing failed and the previous model was kept.";
      } else {
        step.status = "error";
        step.error = "Planner or execution failed safely.";
      }
      step.statuses.push(step.status);
      history.push({
        request: step.request ?? "",
        status: step.status,
        observations: step.observations,
        error: step.error,
      });
    } finally {
      step.elapsedMs = Math.round(performance.now() - began);
    }
    if (trace.outcome === "stopped" || (index + 1 === maxSteps && (await stopped()))) break;
  }
  trace.elapsedMs = Math.round(performance.now() - start);
  // Also cover values learned from refreshed cookies during the final execution.
  // Redact data values, never the JSON's structural keys, enums or delimiters.
  trace.goal = redact(trace.goal);
  if (trace.text !== undefined) trace.text = redact(trace.text);
  for (const step of trace.steps) {
    if (step.request !== undefined) step.request = redact(step.request);
    if (step.error !== undefined) step.error = redact(step.error);
    step.observations = redact(step.observations);
    for (const approval of step.approvals ?? []) approval.summary = redact(approval.summary);
  }
  return trace;
}
