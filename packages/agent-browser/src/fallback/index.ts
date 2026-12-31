// AUTHORED-BY Codex GPT-6.1-Sol
import type { ExecuteOptions, ExecutionResult } from "@jeswr/site-executor";
import type { ActionRequest, SiteModel } from "@jeswr/site-model";
import { type CredentialContext, createTaskExecutor } from "../session.js";
import type { Approver, TaskExecutor, TraceStep } from "../types.js";
import { BrowserDriver, BrowserDriverError, type BrowserDriverOptions } from "./driver.js";
import { type LearnFallbackOptions, type LearningResult, learnFallback } from "./learn.js";
import { asksForMoney } from "./payment.js";
import { type FallbackHistory, type FallbackPlanner, maskedBrowserAction } from "./planner.js";
import { fallbackReceipt } from "./receipt.js";

export {
  BrowserDriver,
  BrowserDriverError,
  type BrowserDriverOptions,
  type DriverClock,
} from "./driver.js";
export { type LearnFallbackOptions, type LearningResult, learnFallback } from "./learn.js";
export {
  type BrowserAction,
  type BrowserSnapshot,
  type FallbackHistory,
  type FallbackPlanner,
  type FallbackPlannerInput,
  type FallbackPlannerOutput,
  type ScriptedFallbackStep,
  scriptedFallbackPlanner,
} from "./planner.js";

export interface FallbackInput {
  goal: string;
  request: ActionRequest;
  model: SiteModel;
  /** Retained if learning or construction fails after a sent write. */
  executor?: TaskExecutor;
  approver: Approver;
  persona?: string;
  maxApprovals: number;
  exclusions: ExecuteOptions;
  /** The person allowed the same write more than once. */
  allowRepeats?: boolean;
}
export interface FallbackResult extends LearningResult {
  result: ExecutionResult;
  executor?: TaskExecutor;
  approvals: NonNullable<TraceStep["approvals"]>;
  /** How an operation would send the same write, by that write's own fingerprint. */
  otherFingerprints?: ReadonlyMap<string, readonly string[]>;
  refreshError?: string;
}
export interface Fallback {
  run(input: FallbackInput): Promise<FallbackResult>;
}
export interface FallbackOptions
  extends Omit<
    BrowserDriverOptions,
    | "site"
    | "approver"
    | "maxApprovals"
    | "excludeFingerprints"
    | "taskSessionIsCurrent"
    | "allowRepeats"
    | "operations"
    | "requested"
  > {
  planner: FallbackPlanner | (() => FallbackPlanner);
  maxSteps?: number;
  transport?: LearnFallbackOptions["transport"];
  labeller?: LearnFallbackOptions["labeller"];
  /** Custom executors must preserve their host configuration when replacing the model. */
  executorFactory?: (
    model: SiteModel,
    credentialContext: CredentialContext,
  ) => TaskExecutor | Promise<TaskExecutor>;
}

/** Opt-in, prompt-free fallback. The host supplies both planners and storage policy. */
export function createFallback(options: FallbackOptions): Fallback {
  const maxSteps = options.maxSteps ?? 20;
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 0)
    throw new Error("Invalid fallback step bound.");
  return {
    async run(input) {
      // The browser makes no payment, so it could never finish this task.
      if (asksForMoney(input.request.types))
        return {
          model: input.model,
          executor: input.executor,
          proposed: [],
          rejected: [],
          observations: [],
          approvals: [],
          result: {
            status: "no-path",
            committed: [],
            observations: [],
            requests: 0,
            error: "The fallback browser can't check a price, so it makes no payment.",
          },
        };
      const driver = await BrowserDriver.create({
        ...options,
        site: input.model.site,
        cookieContext: { ...options.cookieContext, model: input.model },
        persona: input.persona ?? options.persona,
        approver: input.approver,
        maxApprovals: input.maxApprovals,
        excludeFingerprints: input.exclusions.excludeFingerprints,
        taskSessionIsCurrent: input.exclusions.taskSessionIsCurrent,
        allowRepeats: input.allowRepeats,
        operations: input.model.operations,
        requested: input.request.types,
      });
      let learning: LearningResult = {
        model: input.model,
        proposed: [],
        rejected: [],
        observations: [],
      };
      let result: ExecutionResult = {
        status: "error",
        committed: [],
        observations: [],
        requests: 0,
      };
      const history: FallbackHistory[] = [];
      let executor = input.executor;
      let browserDone = false;
      try {
        const planner = typeof options.planner === "function" ? options.planner() : options.planner;
        await driver.goto("/");
        let done = false;
        for (let count = 0; count <= maxSteps; count++) {
          if (!(await driver.sessionIsCurrent()))
            throw new BrowserDriverError("guard", "The shared sign-in is no longer available.");
          const next = await planner.next({
            goal: driver.redact(input.goal),
            request: input.request,
            snapshot: await driver.snapshot(),
            history,
          });
          if (next.kind === "done") {
            done = true;
            browserDone = true;
            break;
          }
          if (next.kind === "give-up")
            throw new BrowserDriverError("browser", "Fallback planner gave up.");
          if (count === maxSteps)
            throw new BrowserDriverError("limit", "Fallback step limit reached.");
          await driver.act(next.action);
          // Mask independently of the focus guard, including physical-key and modifier aliases.
          history.push({
            action: maskedBrowserAction(next.action),
            status: "done",
          });
        }
        // Finalize evidence, then persist the jar before executor verification.
        await driver.candidates();
        await driver.close();
        if (done) {
          learning = await learnFallback({
            ...options,
            model: input.model,
            request: input.request,
            driver,
            persona: input.persona ?? options.persona,
          });
          // Construct before publishing the new model. Failure retains the prior pair.
          if (learning.proposed.length) {
            if (options.executorFactory)
              executor = await options.executorFactory(learning.model, driver.credentialContext);
            else if (input.executor?.withModel)
              executor = input.executor.withModel(learning.model, driver.credentialContext);
            else if (input.executor)
              throw new Error("Host executor cannot rebuild with a learned model.");
            else
              executor = createTaskExecutor({
                credentialContext: driver.credentialContext,
                model: learning.model,
                cookieContext: { ...options.cookieContext, model: learning.model },
                sessions: options.sessions,
                persona: input.persona ?? options.persona,
                fetch: options.transport,
              });
          } else learning.model = input.model;
          const uncertain = driver.committed.length > 0 && !driver.writesCompleted;
          result = {
            ...result,
            status: uncertain
              ? "error"
              : driver.committed.length || learning.proposed.length
                ? "done"
                : "no-path",
            observations: learning.observations,
            ...(uncertain
              ? { error: "The change was sent, but the site didn't say that it succeeded." }
              : {}),
            ...(!uncertain && driver.committed.length && !learning.proposed.length
              ? {
                  error: "Write completed but was not learned; previous model retained.",
                }
              : {}),
          };
        }
      } catch (error) {
        learning = {
          model: input.model,
          proposed: [],
          observations: [],
          rejected: [
            { candidate: "Fallback learning", reason: "Fallback model was not admitted." },
          ],
        };
        executor = input.executor;
        const completed = browserDone && driver.writesCompleted;
        result = {
          ...result,
          status: completed
            ? "done"
            : error instanceof BrowserDriverError && error.kind === "denied"
              ? "denied"
              : "error",
          error: completed
            ? "Write completed but was not learned; previous model retained."
            : error instanceof BrowserDriverError
              ? error.message
              : "Fallback failed safely.",
          ...(error instanceof BrowserDriverError && error.kind === "repeat"
            ? { errorKind: "repeat" as const }
            : {}),
        };
      } finally {
        try {
          await driver.close();
        } catch {
          result.error = "Fallback cleanup failed safely.";
        }
      }
      result.committed = [...driver.committed];
      result.requests = driver.requests;
      fallbackReceipt(result);
      return {
        ...learning,
        result,
        executor,
        approvals: driver.approvals,
        otherFingerprints: driver.otherFingerprints,
        ...(driver.refreshError ? { refreshError: driver.refreshError } : {}),
      };
    },
  };
}
