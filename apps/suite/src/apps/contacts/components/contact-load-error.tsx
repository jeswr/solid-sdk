// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
"use client";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button, ErrorState } from "@jeswr/suite-ui";
import { useLayoutEffect } from "react";

/**
 * A failed load, named by its category: only a network failure is described as a connection
 * problem (PR 562 review F5). Retry is always offered.
 */
export function ContactLoadError({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const category = classifyError(error);
  // Retry removes this alert together with the focused button. Hand focus to the page's main
  // region first, so a keyboard user is not dropped back at the top of the document.
  useLayoutEffect(
    () => () => {
      if (document.activeElement?.closest('[role="alert"]'))
        document.getElementById("main-content")?.focus();
    },
    [],
  );
  if (category === "unreachable" || category === "offline")
    return (
      <ErrorState error="unreachable" actions={{ retry: onRetry }}>
        <p>We couldn't load your contacts. Check your connection and try again.</p>
      </ErrorState>
    );
  return (
    <ErrorState error={category}>
      <p>We couldn't load your contacts.</p>
      <Button onClick={onRetry}>Retry</Button>
    </ErrorState>
  );
}
