// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button, ErrorState } from "@jeswr/suite-ui";
import { useLayoutEffect, useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import { AddressBookIndexError } from "../lib/model";
import { useAddressBook, useContactMutations } from "../state/contacts-context";
import type { RetryReview } from "../state/outbox";
import { ContactConflict } from "./contact-conflict";
import { saveContact } from "./contact-export";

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

function WaitingDraft({ review, bookUrl }: { review: RetryReview; bookUrl: string }) {
  const mutations = useContactMutations();
  // Keep the versions being compared still while the dialog is open.
  const [shown, setShown] = useState<RetryReview>();
  return (
    <section className="con-migration con-draft" aria-label="Changes to review">
      <p role="status">{review.mine.name} changed elsewhere. Choose which details to keep.</p>
      <Button variant="outline" size="sm" onClick={() => setShown(review)}>
        Review changes
      </Button>
      <ContactConflict
        bookUrl={bookUrl}
        conflict={shown}
        queued
        onClose={() => setShown(undefined)}
        onChoose={(mine) => {
          if (shown) void mutations.resolveRetry(shown, mine);
          setShown(undefined);
        }}
      />
    </section>
  );
}

function UnsentDraft({
  draft,
}: {
  draft: NonNullable<ReturnType<typeof useAddressBook>["paused"]>[number];
}) {
  const mutations = useContactMutations();
  const session = usePodSessionState();
  const [retrying, setRetrying] = useState(false);
  return (
    <section
      className="con-migration con-draft"
      aria-label={`Unsaved changes to ${draft.data.name}`}
    >
      <p role="status">
        {draft.reason === "access"
          ? "You don't have access to save these changes."
          : draft.reason === "missing"
            ? "This contact was deleted. If it's in Trash, restore it before trying again."
            : "These changes couldn't be saved."}{" "}
        Your changes to {draft.data.name} are still on this device. The file includes the name and
        the details you changed.
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          void saveContact(draft.data, session.status === "ready" ? session.session : undefined)
        }
      >
        Save changes as a file
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={retrying}
        onClick={() => {
          setRetrying(true);
          void mutations.retryDraft(draft.id).finally(() => setRetrying(false));
        }}
      >
        Try saving again
      </Button>
    </section>
  );
}

/**
 * Above contacts that are shown but may not be up to date: the last refresh failed, or a change
 * stopped part-way. The offline notice says enough on its own.
 */
export function ContactNotices() {
  const state = useAddressBook();
  const drafts = state.paused?.map((draft) => <UnsentDraft key={draft.id} draft={draft} />);
  if (state.offline || state.status !== "ready") return drafts ?? null;
  const again = (
    <Button variant="outline" size="sm" onClick={() => void state.retry()}>
      Try again
    </Button>
  );
  const names = state.unfinished ?? [];
  const review = state.reviews?.[0];
  // Trying again can't help until the address book is repaired.
  if (state.refreshError instanceof AddressBookIndexError)
    return <ContactLoadError error={state.refreshError} onRetry={() => void state.retry()} />;
  return (
    <>
      {drafts}
      {review && <WaitingDraft key={review.entry.id} review={review} bookUrl={state.bookUrl} />}
      {state.refreshError !== undefined && (
        <section className="con-migration" aria-label="Contacts not updated">
          <p role="status">
            {classifyError(state.refreshError) === "forbidden"
              ? "You don't have access to refresh these contacts. They may be out of date."
              : "Your contacts couldn't be updated just now, so these may be out of date."}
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
