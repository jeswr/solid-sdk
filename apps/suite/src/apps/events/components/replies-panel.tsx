// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import {
  dayKey,
  entities,
  type Invitation,
  type InviteeData,
  type Reply,
  summariseRsvps,
} from "@jeswr/solid-events";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  ErrorState,
  LoadingSkeleton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@jeswr/suite-ui";
import { Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { cleanName, shortWebId } from "@/lib/profile/display-name";
import { count, hostOf } from "../lib/format";
import { responseText } from "../lib/invitations";
import { replyOverview, tallyText } from "../lib/overview";
import { allRead, type useReplies } from "../state/replies";
import { PeopleList } from "./people-list";

const READ_LIMIT = 200;

/** How many are coming, who, what they need, and who has not answered. */
export function RepliesPanel({
  event,
  replies: { state, reload, loadMore },
  invitees = [],
  organiser = false,
  date,
  actions,
  waitingAction,
  onRemove,
  children,
}: {
  event: Invitation;
  replies: ReturnType<typeof useReplies>;
  invitees?: readonly InviteeData[];
  organiser?: boolean;
  /** Which date of an event that repeats this is about, in words. */
  date?: string | undefined;
  actions?: React.ReactNode;
  /** Shown beside the people who have not answered. */
  waitingAction?: React.ReactNode;
  /** Delete a reply. It is asked about here first. */
  onRemove?: ((reply: Reply) => void) | undefined;
  /** What the organiser chose to show to guests. */
  children?: React.ReactNode;
}) {
  const id = useId();
  const summary = summariseRsvps(state.replies, {
    ...event,
    url: entities.Event.subject(event.url),
  });
  const { tally, checked, unchecked, groups, waiting, replies } = replyOverview(
    summary,
    invitees,
    allRead(state),
  );
  const unreadable = state.invalid + state.missed + summary.invalid;
  const title = useRef<HTMLHeadingElement>(null);
  const [removing, setRemoving] = useState<Reply>();
  /** Where focus goes when the question closes: its button, until that goes with its reply. */
  const returnTo = useRef<HTMLElement>(null);
  return (
    <section className="ev-panel" aria-labelledby={`${id}-title`}>
      <div className="ev-panel-heading">
        <h2 ref={title} tabIndex={-1} id={`${id}-title`}>
          {organiser
            ? date
              ? "Replies for "
              : "Replies"
            : date
              ? "Who's coming on "
              : "Who's coming"}
          {date}
        </h2>
        {actions}
      </div>
      {state.status === "loading" ? (
        <LoadingSkeleton preset="list" />
      ) : state.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: reload }} />
      ) : (
        <>
          <Tally
            counts={[
              ["Going", tally.attending],
              ["Maybe", tally.maybe],
              ["Can't go", tally.no],
              ...(organiser && waiting && invitees.length
                ? [["No answer", waiting.length] as const]
                : []),
            ]}
          />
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
                  <PeopleList>
                    {[...verified, ...unverified].map((reply, index) => (
                      <Person
                        key={reply.url}
                        reply={reply}
                        late={summary.late}
                        checked={index < verified.length}
                        onRemove={
                          onRemove &&
                          ((button) => {
                            returnTo.current = button;
                            setRemoving(reply);
                          })
                        }
                      />
                    ))}
                  </PeopleList>
                </div>
              ),
          )}
          {organiser && !!waiting?.length && (
            <div>
              <div className="ev-panel-heading">
                <h3>No answer yet</h3>
                {waitingAction}
              </div>
              <PeopleList>
                {waiting.map((invitee) => (
                  <li key={invitee.webId}>
                    <Avatar name={invitee.displayName ?? shortWebId(invitee.webId)} />
                    <span>
                      <strong dir="auto">{invitee.displayName ?? shortWebId(invitee.webId)}</strong>
                    </span>
                  </li>
                ))}
              </PeopleList>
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
          {children}
        </>
      )}
      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(undefined)}>
        <AlertDialogContent
          onCloseAutoFocus={(focus) => {
            focus.preventDefault();
            returnTo.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this reply?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing &&
                (date || event.repeats) &&
                (removing.onDate
                  ? `This reply is only for ${date ?? dayKey(removing.onDate)}. `
                  : "This reply covers every date. Replies for individual dates stay. ")}
              {removing &&
                `Deleting ${nameOf(removing)}'s reply from your pod can't be undone. ${
                  summary.earlierReplies.some(sameSender(removing))
                    ? "The one sent before it in the same name counts again. You can delete that too."
                    : "They can still open the event and reply again."
                }`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                returnTo.current = title.current;
                if (removing) onRemove?.(removing);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** Big numbers in a row, each over its word. */
export function Tally({
  counts,
}: {
  counts: readonly (readonly [label: string, value: number])[];
}) {
  return (
    <dl className="ev-tally">
      {counts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Avatar({ name }: { name: string }) {
  return (
    <span className="ev-avatar" aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
const nameOf = (reply: Reply) => cleanName(reply.displayName ?? "") ?? "Guest";
const sameSender = (reply: Reply) => (other: Reply) =>
  reply.agent ? other.agent === reply.agent : other.guestKey === reply.guestKey;
function Person({
  reply,
  late,
  checked = false,
  answer = false,
  onRemove,
}: {
  reply: Reply;
  late: readonly Reply[];
  checked?: boolean;
  answer?: boolean;
  onRemove?: ((button: HTMLElement) => void) | undefined;
}) {
  const name = nameOf(reply);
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
        {reply.comment && <q dir="auto">{reply.comment}</q>}
      </span>
      {late.includes(reply) && <Badge variant="outline">Late</Badge>}
      {onRemove && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete the reply from ${name}`}
                onClick={(event) => onRemove(event.currentTarget)}
              >
                <Trash2 size={16} aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Delete the reply</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </li>
  );
}
