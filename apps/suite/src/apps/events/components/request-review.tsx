// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { Confirmation, Review } from "@jeswr/solid-events";
import { Button } from "@jeswr/suite-ui";
import { GrantPreview, type HostControls } from "./host-team";
import { AccountField, Difference, detailName, dutyName, nameOf } from "./hosting-controls";
import { actionNames } from "./proposals";

export function RequestReview({
  session,
  contacts,
  writing,
  shown,
  blocked,
  decide,
  ask,
}: HostControls & {
  shown: Review;
  decide(review: Review, choice: Confirmation & { approve: boolean }): Promise<boolean>;
}) {
  const { request, before, after } = shown;
  const { operation, actor, requestId } = request;
  const name = nameOf(contacts, actor);
  const leaving = operation === "decline" || operation === "leave";
  const webId = writing.entries.get(requestId)?.webId?.trim() ?? "";
  async function apply(approve: boolean, choice: Confirmation = {}) {
    if (await decide(shown, { approve, ...choice })) writing.change(requestId);
  }
  function approve() {
    if (operation === "cancel")
      ask({
        title: "Cancel event",
        body: "Cancel all dates? Guests will still see the invitation. Replies will close and every co-host will lose access.",
        danger: true,
        confirm: () => apply(true, { cancel: true }),
      });
    else if (operation === "guest")
      ask({
        title: "Add guest",
        body: <GrantPreview webId={webId} />,
        confirm: () => apply(true, { webId, grants: true }),
      });
    else if (operation === "notice")
      ask({
        title: "Post notice",
        body: (
          <>
            <p>Replace the notice for all current and future guests?</p>
            <p dir="auto" className="ev-description">
              {request.actionText}
            </p>
            <p>
              Written by <bdi>{name}</bdi> · Approved by you
            </p>
          </>
        ),
        confirm: () => apply(true),
      });
    else void apply(true);
  }
  return (
    <section className="ev-panel" aria-label="Review request">
      <h2>
        <bdi>{name}</bdi> ·{" "}
        {operation === "edit"
          ? before.detailField
            ? detailName[before.detailField]
            : "Start and end"
          : operation === "accept"
            ? "Wants to co-host"
            : operation === "notice"
              ? "Notice for guests"
              : operation === "guest"
                ? "Suggested guest"
                : operation === "skip"
                  ? "Skip a date"
                  : operation === "cancel"
                    ? "Cancel the event"
                    : operation === "leave"
                      ? "Stepping down"
                      : "Declined"}
      </h2>
      <Difference before={before} after={after} />
      {operation === "accept" && (
        <>
          <p>
            <bdi>{actor}</bdi>
          </p>
          <p>{shown.view.duties.map((d) => dutyName[d]).join(" · ")}</p>
          <p>
            Guests will see this account and must choose again to share answers. This person can
            read event details and shared answers.
          </p>
        </>
      )}
      {leaving && <p>This closes both files. Earlier copies may remain.</p>}
      {operation === "skip" && <p>Existing replies and other dates stay as they are.</p>}
      {operation === "cancel" && <p>Close replies for every date and remove all co-hosts.</p>}
      {operation === "notice" && (
        <p>
          Written by <bdi>{name}</bdi> · Approved by you if posted
        </p>
      )}
      {operation === "guest" && (
        <>
          <AccountField
            session={session}
            label="Confirm guest WebID"
            disabled={blocked}
            value={writing.entries.get(requestId)?.webId ?? ""}
            change={(webId) => writing.change(requestId, { webId })}
          />
          <p className="ev-muted">
            Choose the same person from Contacts or enter their WebID. They’ll be able to read the
            invitation and add replies.
          </p>
        </>
      )}
      <div className="ev-actions">
        <Button
          disabled={blocked || (operation === "guest" && webId !== request.suggestedGuest)}
          onClick={approve}
        >
          {actionNames[operation]}
        </Button>
        {!leaving && (
          <Button variant="outline" disabled={blocked} onClick={() => void apply(false)}>
            Reject
          </Button>
        )}
      </div>
    </section>
  );
}
