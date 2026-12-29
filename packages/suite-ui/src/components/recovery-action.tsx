// AUTHORED-BY Claude Opus 5.5
// Internal: shared by ErrorState and SurfaceFeedback; not re-exported from the package index.
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import type { ErrorAction } from "./async-copy.js";

const labels = {
  signIn: "signin.signIn",
  switchAccount: "account.switch",
  home: "apps.home",
  retry: "common.retry",
  report: "account.report",
  requestAccess: "recovery.requestAccess",
  goToParent: "recovery.goToParent",
  resolveConflict: "recovery.resolveConflict",
  manageStorage: "recovery.manageStorage",
  showSavedCopies: "recovery.showSavedCopies",
  reload: "recovery.reload",
} as const;

export function RecoveryAction({
  name,
  action,
  disabled = false,
}: {
  name: ErrorAction;
  action: (() => void) | string;
  disabled?: boolean;
}) {
  const t = useT();
  if (typeof action === "string" && !disabled) {
    // Use native links for navigation; never expose non-HTTP executable schemes.
    if (!/^(?:\/(?!\/)|https?:\/\/)/i.test(action)) return null;
    return (
      <a className="suite-async-action" href={action} rel="noopener noreferrer">
        {t(labels[name])}
      </a>
    );
  }
  return (
    <button
      type="button"
      className="suite-async-action"
      disabled={disabled}
      onClick={typeof action === "function" ? action : undefined}
    >
      {t(labels[name])}
    </button>
  );
}
