// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button, ErrorState } from "@jeswr/suite-ui";
import { useLayoutEffect } from "react";
import { useAddressBook } from "../state/contacts-context";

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

/**
 * Above contacts that are shown but may not be up to date: the last refresh failed, or a change
 * stopped part-way. The offline notice says enough on its own.
 */
export function ContactNotices() {
  const state = useAddressBook();
  if (state.offline || state.status !== "ready") return null;
  const again = (
    <Button variant="outline" size="sm" onClick={() => void state.retry()}>
      Try again
    </Button>
  );
  const names = state.unfinished ?? [];
  return (
    <>
      {state.refreshError !== undefined && (
        <section className="con-migration" aria-label="Contacts not updated">
          <p role="status">
            Your contacts couldn't be updated just now, so these may be out of date.
          </p>
          {again}
        </section>
      )}
      {names.length > 0 && (
        <section className="con-migration" aria-label="Unfinished changes">
          <p role="status">
            {names.length === 1
              ? `A change to your contacts isn't finished: ${names[0]}.`
              : `${names.length} changes to your contacts aren't finished: ${new Intl.ListFormat("en-GB").format(names.slice(0, 3))}${names.length > 3 ? " and others" : ""}.`}
          </p>
          {again}
        </section>
      )}
    </>
  );
}
