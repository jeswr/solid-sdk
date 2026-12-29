// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { AlertCircle } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { type ErrorAction, type ErrorCategory, errorStateCopy } from "./async-copy.js";
import type { AsyncHeadingLevel } from "./empty-state.js";
import { type LoadingPreset, LoadingSkeleton } from "./loading-skeleton.js";
import { RecoveryAction } from "./recovery-action.js";

export interface ClassifiedError {
  category: ErrorCategory;
  retryAfterMs?: number | undefined;
}
export type ErrorRecovery = Partial<Record<ErrorAction, (() => void) | string>>;
export interface ErrorStateProps {
  /** Keep the classified object stable for one occurrence; replace it for each new error. */
  error: ErrorCategory | ClassifiedError;
  actions?: ErrorRecovery | undefined;
  accessRequests?: boolean | undefined;
  loadingPreset?: LoadingPreset | undefined;
  /** Safe, user-facing guidance before recovery actions. Never pass raw error details. */
  body?: ReactNode;
  /** Session/conflict dialog supplied by the application; raw error details never render. */
  children?: ReactNode;
  /**
   * Heading level of the title (default 3). Pass 2 where the state replaces a page's whole
   * content directly below its h1, so the outline does not skip a level.
   */
  headingLevel?: AsyncHeadingLevel | undefined;
}

function RetryAction({
  error,
  delay,
  action,
}: {
  error: ErrorStateProps["error"];
  delay: number;
  action: (() => void) | string;
}) {
  const [elapsed, setElapsed] = useState<{ error: typeof error; delay: number }>();
  const waiting = delay > 0 && (elapsed?.error !== error || elapsed.delay !== delay);
  useEffect(() => {
    if (!(delay > 0)) return;
    // Chunk long Retry-After values instead of overflowing the browser's 32-bit timeout.
    const deadline = Date.now() + delay;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) setElapsed({ error, delay });
      else timer = setTimeout(tick, Math.min(remaining, 2_147_483_647));
    };
    tick();
    return () => clearTimeout(timer);
  }, [delay, error]);
  return <RecoveryAction name="retry" action={action} disabled={waiting} />;
}

export function ErrorState({
  error,
  actions = {},
  accessRequests = false,
  loadingPreset = "list",
  body,
  children,
  headingLevel = 2,
}: ErrorStateProps) {
  const t = useT();
  const bodyId = useId();
  const hasBody = body != null && typeof body !== "boolean" && body !== "";
  const Heading = `h${headingLevel}` as const;
  const category = typeof error === "string" ? error : error.category;
  const delay = typeof error === "string" ? 0 : (error.retryAfterMs ?? 0);
  const copy = errorStateCopy[category];
  return (
    <div className="suite-error-state">
      {category === "reauth" && (
        <LoadingSkeleton preset={loadingPreset} label={t("common.loading")} />
      )}
      <div
        className="suite-async-state suite-async-error"
        role="alert"
        data-category={category}
        aria-describedby={hasBody ? bodyId : undefined}
      >
        <span className="suite-async-tile" aria-hidden="true">
          <AlertCircle size={24} strokeWidth={1.5} aria-hidden="true" />
        </span>
        <Heading>{t(`errors.${category}`)}</Heading>
        {hasBody && (
          <div className="suite-error-body" id={bodyId}>
            {body}
          </div>
        )}
        <div className="suite-async-actions">
          {copy.actions.map((name) => {
            const action = actions[name];
            if (!action || (name === "requestAccess" && !accessRequests)) return null;
            return name === "retry" ? (
              <RetryAction
                key={`${category}:${delay}`}
                error={error}
                delay={Number.isFinite(delay) ? Math.max(0, delay) : 0}
                action={action}
              />
            ) : (
              <RecoveryAction key={name} name={name} action={action} />
            );
          })}
        </div>
        {children}
      </div>
    </div>
  );
}
