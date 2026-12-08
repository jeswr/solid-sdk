// AUTHORED-BY Claude Opus 5.5
"use client";
/** The three-step registration progress with per-step errors and Retry (02-suite-shell §8.2). */
import { Button } from "@jeswr/suite-ui";
import { Check, Circle, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  progressAnnouncement,
  REGISTRATION_STEPS,
  type RegistrationProgress,
  type StepStatus,
  stepStatusText,
} from "../lib/registration-steps";
import styles from "./registration.module.css";

const ICONS: Record<StepStatus, typeof Check> = {
  pending: Circle,
  active: LoaderCircle,
  done: Check,
  failed: TriangleAlert,
};

/** Recovery choices after a failure; the demo offers Retry, and Change my details on the pod step. */
export interface PanelRecovery {
  retry?: { label: string } | undefined;
  changeDetails?: boolean | undefined;
  /** Finish at the provider's own site. */
  provider?: { href: string; label: string } | undefined;
}

export function ProgressPanel({
  progress,
  onRetry,
  onChangeDetails,
  recovery,
  signIn,
}: {
  progress: RegistrationProgress;
  onRetry: () => void;
  onChangeDetails: () => void;
  recovery?: PanelRecovery | undefined;
  /** The run is paused until the person presses Sign in (the provider's window needs a click). */
  signIn?: { message: string; onSignIn: () => void } | undefined;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const signInButton = useRef<HTMLButtonElement>(null);
  const failed = progress.phase === "failed";
  const waiting = signIn !== undefined;
  const actions: PanelRecovery = recovery ?? {
    retry: { label: "Retry" },
    changeDetails: progress.error?.step === "pod",
  };
  // Focus follows the work: the heading while steps run, Sign in when it is needed,
  // and the first recovery action when a step fails.
  useEffect(() => {
    if (failed) (retry.current ?? heading.current)?.focus();
    else if (waiting) signInButton.current?.focus();
    else heading.current?.focus();
  }, [failed, waiting]);
  return (
    <section className={styles.progress} aria-labelledby="signup-progress-title">
      <h2 id="signup-progress-title" ref={heading} tabIndex={-1}>
        Setting up your account
      </h2>
      <ol className={styles.steps}>
        {REGISTRATION_STEPS.map((step) => {
          const status = progress.steps[step.id];
          const Icon = ICONS[status];
          return (
            <li key={step.id} data-status={status}>
              <Icon aria-hidden="true" size={20} className={styles.stepIcon} />
              <span>{step.label}</span>
              <span className="suite-sr-only">: {stepStatusText(status)}</span>
            </li>
          );
        })}
      </ol>
      <p role="status" className={styles.status}>
        {signIn ? signIn.message : progressAnnouncement(progress)}
      </p>
      {signIn && (
        <div className={styles.actions}>
          <Button ref={signInButton} onClick={signIn.onSignIn}>
            Sign in
          </Button>
        </div>
      )}
      {failed && progress.error && (
        <div className={styles.failure}>
          <p role="alert" className={styles.error}>
            {progress.error.message}
          </p>
          <div className={styles.actions}>
            {actions.retry && (
              <Button ref={retry} onClick={onRetry}>
                {actions.retry.label}
              </Button>
            )}
            {actions.changeDetails && (
              <Button variant="outline" onClick={onChangeDetails}>
                Change my details
              </Button>
            )}
            {actions.provider && (
              <a
                href={actions.provider.href}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.providerLink}
              >
                {actions.provider.label}
                <span className="suite-sr-only"> (opens in a new tab)</span>
              </a>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
