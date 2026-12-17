// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { useT } from "@jeswr/suite-i18n/react";

import { Button } from "./primitives.js";

export type SharingError =
  | "reauth"
  | "forbidden"
  | "not-found"
  | "unreachable"
  | "unsupported"
  | "unknown";
export type SharingState =
  | { kind: "ready" }
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "filtered"; query: string }
  | { kind: "error"; code: SharingError }
  | { kind: "offline"; cached: boolean };

export function hasSharingContent(state: SharingState) {
  return state.kind === "ready" || (state.kind === "offline" && state.cached);
}

export function SharingStatus({
  state,
  empty,
  onRetry,
  onClear,
}: {
  state: SharingState;
  empty: string;
  onRetry?: (() => void) | undefined;
  onClear?: (() => void) | undefined;
}) {
  const t = useT();
  if (state.kind === "ready") return null;
  if (state.kind === "loading")
    return (
      <div role="status" aria-label={t("common.loading")} className="su-stack">
        <span className="su-skeleton" />
        <span className="su-skeleton" />
        <span className="su-skeleton" />
      </div>
    );
  if (state.kind === "error")
    return (
      <div className="su-stack">
        <p role="alert">
          {state.code === "reauth" ? t("sharing.reauth") : t(`errors.${state.code}`)}
        </p>
        {onRetry && (
          <Button onClick={onRetry}>
            {state.code === "reauth" ? t("sharing.signIn") : t("common.retry")}
          </Button>
        )}
      </div>
    );
  return (
    <div className="su-stack">
      <p role="status">
        {state.kind === "filtered"
          ? t("navigation.noResults", { filter: state.query })
          : state.kind === "empty"
            ? empty
            : state.cached
              ? t("sharing.saved")
              : t("errors.offline")}
      </p>
      {state.kind === "filtered" && onClear && (
        <Button onClick={onClear}>{t("navigation.clearFilters")}</Button>
      )}
      {state.kind === "offline" && !state.cached && onRetry && (
        <Button onClick={onRetry}>{t("common.retry")}</Button>
      )}
    </div>
  );
}
