// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
"use client";
import { ErrorState } from "@jeswr/suite-ui";
import { useLayoutEffect } from "react";

export function ContactLoadError({ onRetry }: { onRetry(): void }) {
  // Retry removes this alert together with the focused button. Hand focus to the page's main
  // region first, so a keyboard user is not dropped back at the top of the document.
  useLayoutEffect(
    () => () => {
      if (document.activeElement?.closest('[role="alert"]'))
        document.getElementById("main-content")?.focus();
    },
    [],
  );
  return (
    <ErrorState error="unreachable" actions={{ retry: onRetry }}>
      <p>We couldn't load your contacts. Check your connection and try again.</p>
    </ErrorState>
  );
}
