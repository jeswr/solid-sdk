// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button, ErrorState } from "@jeswr/suite-ui";
import { useLayoutEffect, useState } from "react";
import { AddressBookIndexError } from "../lib/model";

/**
 * A failed load, named by its category: only a network failure is described as a connection
 * problem (PR 562 review F5). Retry is always offered, after the explanation.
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
  // The explanation is ErrorState's body, between the title and the actions, and the alert is
  // described by it (PR 562 review F6). Retry is the app's own button after it: ErrorState offers
  // Retry only for connection failures, and Contacts offers it for every failed load.
  const connection = category === "unreachable" || category === "offline";
  const [repairing, setRepairing] = useState(false);
  if (error instanceof AddressBookIndexError)
    return (
      <ErrorState
        error={category}
        body={
          <p>
            Your address book now keeps a list of your contacts in a different folder, so we haven't
            opened it. Repair it to use the lists in its own folder again. If you didn't change it,
            check who can edit your Contacts folder in Drive.
          </p>
        }
      >
        <Button
          disabled={repairing}
          onClick={() => {
            setRepairing(true);
            // A failed repair shows this explanation, or the newer failure, again.
            void error
              .repair()
              .catch(() => {})
              .finally(() => {
                setRepairing(false);
                onRetry();
              });
          }}
        >
          Repair address book
        </Button>
        <Button variant="outline" onClick={onRetry}>
          Retry
        </Button>
      </ErrorState>
    );
  return (
    <ErrorState
      error={connection ? "unreachable" : category}
      body={
        <p>
          {connection
            ? "We couldn't load your contacts. Check your connection and try again."
            : "We couldn't load your contacts."}
        </p>
      }
    >
      <Button onClick={onRetry}>Retry</Button>
    </ErrorState>
  );
}
