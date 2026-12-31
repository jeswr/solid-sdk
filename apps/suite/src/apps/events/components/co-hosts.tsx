// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  type Confirmation as Approval,
  EVENT_STATUS,
  type HostChange,
  HostingConflict,
  HostingError,
  type HostingPlan,
  type HostView,
  type Invitation,
  type Review,
  repliesOn,
} from "@jeswr/solid-events";
import { Badge, Button, toast } from "@jeswr/suite-ui";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { dateOn, dayText, firstDate, onlyOn } from "../lib/invitations";
import { sessionGuard } from "../lib/reply-session";
import { useContacts } from "../state/contacts";
import type { HostingAccount } from "../state/hosting";
import { useReplies } from "../state/replies";
import { ownEventFetch } from "../state/transport";
import { EventDates } from "./event-dates";
import { HostHistory, HostMessages } from "./host-messages";
import { HostGuests, HostTeam } from "./host-team";
import {
  Confirmation,
  EventFacts,
  nameOf,
  type Question,
  Unsent,
  useWriting,
} from "./hosting-controls";
import { type HostingWorkspace, invitationOf } from "./hosting-workspace";
import { Proposals } from "./proposals";
import { RepliesPanel } from "./replies-panel";
import { RequestReview } from "./request-review";
import { TeamDescription } from "./team-consent";

function recovery(plan: HostingPlan) {
  const op = plan.decision.operation;
  if (op === "refresh")
    return {
      label: "Finish clearing answers",
      detail:
        "Earlier answers may still be visible to co-hosts. Clear them before refreshing again.",
    };
  if (plan.phase === "deleting")
    return {
      label: "Finish deletion",
      detail: "Deleting this event. Check for files the host didn’t create before continuing.",
    };
  if (
    plan.phase === "rollback" ||
    op === "remove" ||
    op === "leave" ||
    op === "decline" ||
    op === "drop" ||
    op === "withdraw"
  )
    return {
      label: "Finish removal",
      detail: "Access may still be open. Check and close remaining permissions.",
    };
  if (op === "cancel")
    return {
      label: "Finish cancellation",
      detail: "Replies or co-host access may still be open. Check before telling guests.",
    };
  if (plan.phase === "applying" && ["offer", "publish", "guest", "repair"].includes(op))
    return {
      label: "Finish removal",
      detail:
        "We couldn’t confirm access. Close any new permissions, then review the change again.",
    };
  return {
    label: "Finish setup",
    detail: "This change hasn’t been fully checked. Finish it before making another.",
  };
}
const effect: Record<string, string> = {
  accept: "Co-host confirmed",
  leave: "Co-host removed",
  remove: "Co-host removed",
  decline: "Invitation closed",
  offer: "Invited",
  edit: "Details updated",
  guest: "Guest added",
  drop: "Guest removed",
  publish: "Published",
  withdraw: "Sharing stopped",
  notice: "Notice posted",
  skip: "Date skipped",
  cancel: "Event cancelled. Replies are closed.",
  repair: "Guest access restored",
};
export function HostDetail({
  session,
  card,
  account,
  work,
  back,
  copy,
  deleted,
}: {
  session: PodSession;
  card: HostView;
  account: HostingAccount;
  work: HostingWorkspace;
  back: ReactNode;
  copy(source: Invitation): void;
  deleted(): void;
}) {
  const { repo } = account;
  const { url, log } = card;
  const event = invitationOf(card);
  const contacts = useContacts(session, true);
  const writing = useWriting(session, url);
  const current = useMemo(() => sessionGuard(session), [session]);
  const [question, ask] = useState<Question>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [reviews, setReviews] = useState<Review[]>([]);
  const locked = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const audience = useId();
  const alert = useRef<HTMLDivElement>(null);
  const review = useRef<HTMLDivElement>(null);
  const ongoing = log.pending;
  const draft = event.publication === "draft";
  const scheduled = event.eventStatus === EVENT_STATUS.scheduled;
  const live = !draft && scheduled;
  const blocked = !!busy || work.offline;
  const problem = ongoing && recovery(ongoing);
  const replies = useReplies(ownEventFetch(session), url, !draft && !ongoing && !work.offline);
  const [picked, pick] = useState<string>();
  const date = picked ? (dateOn(event, picked) ?? firstDate(event)) : firstDate(event);
  const team = !!event.coHosts?.length;
  const visited = useRef(false);
  const turn = `host-${log.revision}`;
  const changes = reviews.filter((r) => r.card.etag === card.etag);
  const waiting = reviews.length > 0 && !changes.length;
  useEffect(() => {
    title.current?.focus();
  }, []);
  useEffect(() => (busy ? warnBeforeLeaving() : undefined), [busy]);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  useEffect(() => {
    if (reviews.length) review.current?.focus();
  }, [reviews]);

  async function refreshAnswers() {
    if (locked.current || blocked || !current() || ongoing) return;
    replies.reload();
    if (!team) return;
    locked.current = true;
    setBusy("Checking shared answers…");
    setError("");
    setStatus("");
    try {
      const fresh = await repo.refresh(card);
      if (!current()) return;
      work.update(url, fresh.card);
      setStatus(
        fresh.complete
          ? "Shared answers updated"
          : "Shared answers cleared. Some replies couldn’t be checked.",
      );
    } catch {
      if (!current()) return;
      const fresh = await repo.open(url).catch(() => undefined);
      if (!current()) return;
      if (fresh) work.update(url, fresh);
      setError("Couldn’t check all shared answers. Earlier answers may still be visible.");
    } finally {
      locked.current = false;
      setBusy("");
    }
  }
  // Refresh once on entering an active event. A reload after a host
  // decision must not replace the result or invalidate a new review.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-entering or reconnecting starts a visit
  useEffect(() => {
    if (work.offline) {
      visited.current = false;
      return;
    }
    if (!visited.current && !ongoing && team) void refreshAnswers();
    visited.current = true;
  }, [work.offline]);
  async function run(message: string, job: () => Promise<HostView | undefined>) {
    if (!current() || locked.current || blocked) return false;
    locked.current = true;
    setBusy(message);
    setStatus("");
    setError("");
    try {
      const next = await job();
      if (!current()) return false;
      setReviews([]);
      work.update(url, next);
      if (!next) {
        deleted();
        toast("Event deleted", {
          description: "You can copy its details into a new private draft.",
          action: {
            label: "Copy details",
            onClick: () => {
              if (current()) copy(event);
            },
          },
        });
        return true;
      }
      if (ongoing?.decision.operation === "refresh" && !next.log.pending) {
        setStatus("Shared answers cleared. Refresh replies to check again.");
        return true;
      }
      const last = next.log.history.at(-1);
      if (!last || next.log.pending) {
        setError("Outcome unknown. Check this event before trying again.");
        return false;
      }
      if (last.outcome === "stopped") {
        setStatus("New access was withdrawn. Review the change before trying again.");
        return false;
      }
      setStatus(
        last.outcome === "rejected"
          ? "Request rejected"
          : (effect[last.operation] ?? "Change checked"),
      );
      return true;
    } catch (err) {
      if (!current()) return false;
      setReviews([]);
      const next = await repo.open(url).catch(() => undefined);
      if (!current()) return false;
      if (next) work.update(url, next);
      setError(
        err instanceof HostingConflict
          ? "Something changed. Check the latest details and review again."
          : err instanceof HostingError
            ? err.message
            : err instanceof AggregateError && err.message.startsWith("Finish removal of ")
              ? err.message
              : next?.log.pending
                ? "The change was interrupted. Check what remains below."
                : "Outcome unknown. Check the event before trying again.",
      );
      return false;
    } finally {
      locked.current = false;
      setBusy("");
    }
  }
  function change(input: HostChange, choice: Approval = {}) {
    return run("Checking changes…", () => repo.change(card, input, choice));
  }
  async function check() {
    if (locked.current || blocked || !current()) return;
    locked.current = true;
    setBusy("Checking requests…");
    setError("");
    setStatus("");
    try {
      const fresh = await repo.open(url);
      if (!current()) return;
      work.update(url, fresh);
      const found: Review[] = [];
      const failed: string[] = [];
      if (!fresh.log.pending)
        for (const a of fresh.log.assignments) {
          if (a.stage !== "active" && a.stage !== "offered") continue;
          try {
            const item = await repo.preview(fresh, a.id);
            if (item) found.push(item);
          } catch {
            failed.push(nameOf(contacts, a.webId));
          }
          if (!current()) return;
        }
      setReviews(found);
      if (failed.length)
        setError(
          `Couldn’t verify requests from ${failed.join(", ")}. You can still remove a co-host.`,
        );
      else if (!found.length && !fresh.log.pending) setStatus("No new requests");
    } catch {
      setError("Couldn’t check requests. Try again when you’re connected.");
    } finally {
      locked.current = false;
      setBusy("");
    }
  }
  const controls = { session, card, account, contacts, writing, blocked, ask, change };
  function decide(shown: Review, choice: Approval & { approve: boolean }) {
    return run("Checking this request…", () => repo.decide(shown, choice));
  }
  function confirmPublish() {
    ask({
      title: "Publish",
      body: (
        <>
          <p>
            These guests can read the invitation and add replies. Only you see their names together.
          </p>
          <ul className="ev-host-list">
            {log.guests.map((g) => (
              <li key={g.id}>
                <bdi>{g.data.webId}</bdi>
              </li>
            ))}
          </ul>
          <p>No messages will be sent.</p>
        </>
      ),
      confirm: () => change({ operation: "publish" }),
    });
  }
  function confirmDelete() {
    ask({
      title: "Delete event",
      danger: true,
      body: "Delete this event, guest records, replies and history? A copy can only bring back the details.",
      confirm: () =>
        run("Deleting…", async () => {
          await repo.delete(card);
          return undefined;
        }),
    });
  }
  return (
    <div className="ev-column ev-host-page">
      {back}
      <div className="ev-host-stack">
        <div className="ev-host-line">
          <Badge variant="secondary" id={audience}>
            {draft
              ? "Private draft"
              : scheduled
                ? "You host · Named guests only"
                : "Cancelled · Replies closed"}
          </Badge>
          <div className="ev-actions">
            {!draft && !ongoing && <HostMessages {...controls} />}
            {!ongoing && <HostHistory {...controls} />}
          </div>
        </div>
        <h1 className="ev-title" tabIndex={-1} ref={title} dir="auto" aria-describedby={audience}>
          {event.name}
        </h1>
        <EventFacts event={event} />
        {event.hostUpdate && <TeamDescription event={event} session={session} />}
        {draft && !ongoing && (
          <div className="ev-actions">
            {scheduled && (
              <Button disabled={blocked || !log.guests.length} onClick={confirmPublish}>
                Publish
              </Button>
            )}
            <Button variant="outline" onClick={() => copy(event)}>
              Duplicate
            </Button>
            <Button variant="ghost" disabled={blocked} onClick={confirmDelete}>
              Delete event
            </Button>
          </div>
        )}
      </div>
      <div role="status" className={status || busy ? "ev-notice" : "sr-only"}>
        {busy || status}
      </div>
      {(error || waiting) && (
        <div className="ev-notice ev-host-stack" tabIndex={-1} ref={alert}>
          <p role="alert" className="ev-error">
            {error || "The event changed. Check requests again."}
          </p>
          <div className="ev-actions">
            <Button variant="outline" size="sm" disabled={blocked} onClick={() => void check()}>
              Check again
            </Button>
          </div>
        </div>
      )}
      {ongoing && problem && (
        <section className="ev-panel">
          <h2>{ongoing.phase === "deleting" ? "Deleting event" : "Change in progress"}</h2>
          <p>{problem.detail}</p>
          <div className="ev-actions">
            <Button
              disabled={blocked}
              onClick={() => void run("Checking progress…", () => repo.recover(card))}
            >
              {problem.label}
            </Button>
          </div>
        </section>
      )}
      {!!changes.length && (
        <div tabIndex={-1} ref={review} className="ev-column">
          {changes.map((shown) => (
            <RequestReview
              key={shown.request.assignmentId}
              {...controls}
              shown={shown}
              decide={decide}
            />
          ))}
        </div>
      )}
      <div className="ev-detail-grid ev-host-grid" data-hosting={(live && !ongoing) || undefined}>
        <HostTeam {...controls} check={() => void check()} />
        <div className="ev-column ev-host-guests">
          {!ongoing && <HostGuests {...controls} />}
          {!ongoing && !draft && (
            <>
              {date && <EventDates event={event} day={date.day} onPick={pick} />}
              <RepliesPanel
                event={date ? onlyOn(event, date) : event}
                organiser
                date={date && dayText(date.start)}
                replies={{
                  ...replies,
                  state: { ...replies.state, replies: repliesOn(replies.state.replies, date?.day) },
                }}
                invitees={log.guests.map((g) => ({
                  ...g.data,
                  displayName: nameOf(contacts, g.data.webId),
                }))}
                actions={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={blocked || !!changes.length}
                    onClick={() => void refreshAnswers()}
                  >
                    Refresh replies
                  </Button>
                }
              >
                {team && (
                  <p className="ev-muted">
                    Only answers shared with this team reach co-hosts. Names and answers are
                    unverified. Notes and extra guests stay private.
                  </p>
                )}
              </RepliesPanel>
            </>
          )}
        </div>
        <div className="ev-column">
          {!ongoing && scheduled && (
            <Proposals
              host
              event={event}
              session={session}
              blocked={blocked}
              turn={turn}
              writing={writing}
              duties={live ? ["edit", "notice", "skip"] : ["edit", "skip"]}
              send={change}
            />
          )}
          {!ongoing && !draft && (
            <section className="ev-panel">
              <h2>Manage event</h2>
              <div className="ev-actions">
                <Button variant="outline" onClick={() => copy(event)}>
                  Duplicate
                </Button>
                <Button
                  variant="outline"
                  disabled={blocked}
                  onClick={() =>
                    ask({
                      title: "Stop sharing",
                      danger: true,
                      body: "End every co-host invitation and remove guest access. Your guest list, replies and history stay private. Publishing again won’t bring co-hosts back.",
                      confirm: () => change({ operation: "withdraw" }),
                    })
                  }
                >
                  Stop sharing
                </Button>
                {live && (
                  <Button
                    variant="ghost"
                    disabled={blocked}
                    onClick={() =>
                      ask({
                        title: "Cancel event",
                        danger: true,
                        body: "Cancel the whole event, including all dates? This closes replies and ends every co-host invitation. Guests can still read the cancellation.",
                        confirm: () => change({ operation: "cancel" }, { cancel: true }),
                      })
                    }
                  >
                    Cancel event
                  </Button>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
      <Unsent
        writing={writing}
        visible={
          ongoing
            ? []
            : [
                ...(scheduled ? ["guest", turn] : []),
                ...(live ? ["offer"] : []),
                ...changes.map((r) => r.request.requestId),
              ]
        }
      />
      <Confirmation action={question} close={() => ask(undefined)} blocked={blocked} />
    </div>
  );
}
