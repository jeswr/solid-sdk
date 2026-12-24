// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  entities,
  type Invitation,
  type InviteeData,
  type Reply,
  summariseRsvps,
} from "@jeswr/solid-events";
import { Badge, Button, ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { useId, useState } from "react";
import { shortWebId } from "@/lib/profile/display-name";
import { count, hostOf } from "../lib/format";
import { responseText } from "../lib/invitations";
import { replyOverview, tallyText } from "../lib/overview";
import { allRead, type useReplies } from "../state/replies";

const READ_LIMIT = 200;
/** Most people without an answer shown until the host asks for the rest. */
const WAITING_SHOWN = 10;

/** How many are coming, who, what they need, and who has not answered. */
export function RepliesPanel({
  event,
  replies: { state, reload, loadMore },
  invitees = [],
  organiser = false,
  actions,
  waitingAction,
}: {
  event: Invitation;
  replies: ReturnType<typeof useReplies>;
  invitees?: readonly InviteeData[];
  organiser?: boolean;
  actions?: React.ReactNode;
  /** Shown beside the people who have not answered. */
  waitingAction?: React.ReactNode;
}) {
  const id = useId();
  const [showAll, setShowAll] = useState(false);
  const summary = summariseRsvps(state.replies, {
    ...event,
    url: entities.Event.subject(event.url),
  });
  const { tally, checked, unchecked, groups, waiting, replies } = replyOverview(
    summary,
    invitees,
    allRead(state),
  );
  const unreadable = state.invalid + summary.invalid;
  return (
    <section className="ev-panel" aria-labelledby={`${id}-title`}>
      <div className="ev-panel-heading">
        <h2 id={`${id}-title`}>{organiser ? "Replies" : "Who's coming"}</h2>
        {actions}
      </div>
      {state.status === "loading" ? (
        <LoadingSkeleton preset="list" />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: reload }} />
      ) : (
        <>
          <dl className="ev-tally">
            {[
              ["Going", tally.attending],
              ["Maybe", tally.maybe],
              ["Can't go", tally.no],
              ...(organiser && waiting && invitees.length
                ? [["No answer", waiting.length] as const]
                : []),
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {unchecked && (
            <p className="ev-muted">
              Not counted above, because the accounts aren't checked: {tallyText(unchecked)}.
            </p>
          )}
          {tally.additionalGuests > 0 && (
            <p className="ev-muted">
              {tally.attending} going, including {count(tally.additionalGuests, "extra guest")}.
            </p>
          )}
          {/* A guest is told only what every reply was counted for. */}
          {!organiser && !!event.capacity && summary.remaining !== null && allRead(state) && (
            <p className="ev-muted">
              {summary.remaining
                ? `${count(summary.remaining, "place")} left of ${event.capacity}.`
                : "All places are taken. The host may still have room, so reply anyway."}
            </p>
          )}
          {organiser && summary.remaining !== null && (
            <p className="ev-muted">
              {summary.overCapacity > 0
                ? `${count(summary.overCapacity, "person", "people")} over the ${event.capacity} places you set.`
                : `${count(summary.remaining, "place")} left of ${event.capacity}. Places aren't held automatically.`}
            </p>
          )}
          {!replies && !state.listingLimited && (
            <p className="ev-muted">
              {organiser ? "Nobody has replied yet." : "Nobody else has replied yet."}
            </p>
          )}
          {groups.map(
            ({ response, label, verified, unverified }) =>
              verified.length + unverified.length > 0 && (
                <div key={response}>
                  <h3>{label}</h3>
                  <ul className="ev-people">
                    {verified.map((reply) => (
                      <Person key={reply.url} reply={reply} late={summary.late} checked />
                    ))}
                    {unverified.map((reply) => (
                      <Person key={reply.url} reply={reply} late={summary.late} />
                    ))}
                  </ul>
                </div>
              ),
          )}
          {organiser && !!waiting?.length && (
            <div>
              <div className="ev-panel-heading">
                <h3>No answer yet</h3>
                {waitingAction}
              </div>
              <ul className="ev-people">
                {(showAll ? waiting : waiting.slice(0, WAITING_SHOWN)).map((invitee) => (
                  <li key={invitee.webId}>
                    <Avatar name={invitee.displayName ?? shortWebId(invitee.webId)} />
                    <span>
                      <strong>{invitee.displayName ?? shortWebId(invitee.webId)}</strong>
                    </span>
                  </li>
                ))}
              </ul>
              {waiting.length > WAITING_SHOWN && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={showAll}
                  onClick={() => setShowAll(!showAll)}
                >
                  {showAll ? "Show fewer" : `Show all ${waiting.length}`}
                </Button>
              )}
            </div>
          )}
          {replies > 0 && !checked && (
            <p className="ev-muted ev-small">
              Names and accounts are as given in each reply. They haven't been checked.
            </p>
          )}
          {summary.earlierReplies.length > 0 && (
            <details>
              <summary>
                {count(summary.earlierReplies.length, "earlier reply", "earlier replies")}, since
                changed
              </summary>
              <ul className="ev-people">
                {summary.earlierReplies.map((reply) => (
                  <Person key={reply.url} reply={reply} late={[]} answer />
                ))}
              </ul>
            </details>
          )}
          {unreadable > 0 && (
            <p role="status" className="ev-muted">
              {count(unreadable, "reply", "replies")} couldn't be read, so{" "}
              {unreadable === 1 ? "it isn't" : "they aren't"} counted.
            </p>
          )}
          {state.listingLimited && (
            <p role="status" className="ev-muted">
              There are too many replies to list safely, or the list couldn't be read. Some aren't
              shown. Try again later.
            </p>
          )}
          {state.total !== null && state.total > READ_LIMIT && (
            <p role="status" className="ev-muted">
              Showing {Math.min(state.nextOffset ?? state.total, state.total)} of {state.total}{" "}
              replies. The numbers above cover the ones shown.
            </p>
          )}
          {state.nextOffset !== null && (
            <Button variant="outline" disabled={state.more === "loading"} onClick={loadMore}>
              {state.more === "loading"
                ? "Loading more…"
                : state.more === "error"
                  ? "Try loading more again"
                  : "Load more replies"}
            </Button>
          )}
          {state.more === "error" && (
            <p role="status">Couldn't load more replies. The ones already loaded are shown.</p>
          )}
        </>
      )}
    </section>
  );
}

function Avatar({ name }: { name: string }) {
  return (
    <span className="ev-avatar" aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
function Person({
  reply,
  late,
  checked = false,
  answer = false,
}: {
  reply: Reply;
  late: readonly Reply[];
  checked?: boolean;
  answer?: boolean;
}) {
  const name = reply.displayName?.trim() || "Guest";
  const about = [
    reply.agent ? hostOf(reply.agent) : "No account",
    checked && "checked",
    answer && responseText(reply.response),
  ].filter(Boolean);
  return (
    <li>
      <Avatar name={name} />
      <span>
        <strong>
          {name}
          {reply.additionalGuests > 0 ? ` +${reply.additionalGuests}` : ""}
        </strong>
        <small>{about.join(", ")}</small>
        {reply.comment && <q>{reply.comment}</q>}
      </span>
      {late.includes(reply) && <Badge variant="outline">Late</Badge>}
    </li>
  );
}
