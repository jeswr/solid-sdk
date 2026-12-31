// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  type CoHostView,
  changeForReview,
  dayKey,
  HostingConflict,
  type Proposal,
  payload,
} from "@jeswr/solid-events";
import { Badge, Button } from "@jeswr/suite-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { OpenWithAccount } from "@/components/open-with-account";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { moment } from "../lib/format";
import { responseText } from "../lib/invitations";
import { sessionGuard } from "../lib/reply-session";
import { type VerifiedOffer, verifyOffer } from "../state/hosting";
import {
  ActionValue,
  accountLabel,
  Confirmation,
  CopyButton,
  Difference,
  detailName,
  dutyName,
  EventFacts,
  type Question,
  Unsent,
  useWriting,
} from "./hosting-controls";
import type { HostingWorkspace } from "./hosting-workspace";
import { cancelRequest, Proposals } from "./proposals";

const result = { applied: "Applied", reviewed: "Reviewed", rejected: "Rejected" };
const action: Record<string, string> = {
  edit: "Edit",
  guest: "Guest suggestion",
  notice: "Notice",
  skip: "Date to skip",
  cancel: "Cancel the event",
  accept: "Acceptance",
  decline: "Declined",
  leave: "Step down",
};

function AnswerList({ view }: { view: CoHostView }) {
  return (
    <section className="ev-panel" aria-label="Guests who shared with you">
      <h2>Guests who shared with you</h2>
      <p className="ev-muted">
        Unverified replies · Updated by the host {moment(view.modified, new Date(), false)}
      </p>
      {view.answers.length ? (
        <ul className="ev-host-rows">
          {view.answers.map((a, i) => (
            // Names are optional, unverified and not unique. These are read-only rows.
            // biome-ignore lint/suspicious/noArrayIndexKey: the briefing intentionally discloses no identifiers
            <li key={i}>
              <bdi>{a.name || "Guest"}</bdi> · {a.response && responseText(a.response)}{" "}
              {a.answerDay && <>· {dayKey(a.answerDay)}</>}
            </li>
          ))}
        </ul>
      ) : (
        <p>No shared answers yet</p>
      )}
    </section>
  );
}

function compare(view: CoHostView) {
  const { request, event } = view;
  if (!request || view.waiting || !event || request.operation === "accept") return;
  try {
    const { before, after } = changeForReview(
      event,
      payload(request),
      view.contact.webId,
      new Date(),
    );
    if (request.operation === "edit") {
      if (JSON.stringify(before) === JSON.stringify(after))
        return { reason: "This change is already in the event." };
      return { before, after };
    }
  } catch {
    return { reason: "This request no longer fits the event. You can make a new one." };
  }
}
function Latest({
  view,
  resubmit,
  blocked,
}: {
  view: CoHostView;
  resubmit(input: Proposal): void;
  blocked: boolean;
}) {
  const { request, last } = view;
  const reviewed = last && request?.requestId === last.requestId;
  const change = !reviewed ? compare(view) : undefined;
  return (
    <>
      {last && (
        <p role="status" className="ev-notice">
          {action[last.operation]} · {result[last.stage]}
        </p>
      )}
      {request && !reviewed && (
        <section className="ev-panel" aria-label="Last request">
          <h2>
            <span role="status">{view.waiting ? "Waiting for host" : "The event changed"}</span>
          </h2>
          <p>
            {action[request.operation]}
            {"detailField" in request && ` · ${detailName[request.detailField]}`}
          </p>
          {change?.before ? (
            <Difference
              before={change.before}
              after={change.after}
              beforeLabel="Now"
              afterLabel="Your request"
            />
          ) : (
            ("startDate" in request ||
              "actionDay" in request ||
              "actionText" in request ||
              "suggestedGuest" in request) && <ActionValue data={payload(request)} />
          )}
          {!view.waiting && (
            <>
              <p>
                {change?.reason ??
                  "Your request is out of date. Check the latest details before sending again."}
              </p>
              {!change?.reason && view.event && request.operation !== "accept" && (
                <Button
                  variant="outline"
                  disabled={blocked}
                  onClick={() => resubmit(payload(request))}
                >
                  Send again
                </Button>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}

export function CoHostPage({
  session,
  work,
  url,
  sender,
  hide,
}: {
  session: PodSession;
  work: HostingWorkspace;
  url: string;
  sender: string | undefined;
  hide(): void;
}) {
  const active = useMemo(() => sessionGuard(session), [session]);
  const writing = useWriting(session, url);
  // A page grant can outlive this screen. On return, hide the old briefing
  // until both files have been checked through that same grant.
  const [reopen, setReopen] = useState(() =>
    work.views.has(url) ? { check: work.check } : undefined,
  );
  const view = reopen ? undefined : work.views.get(url);
  useEffect(() => {
    if (!reopen) return;
    let here = true;
    void reopen.check(url).then(() => {
      if (here && active()) setReopen(undefined);
    });
    return () => {
      here = false;
    };
  }, [active, reopen, url]);
  const bookmark = work.saved.find((row) => row.contact.brief === url);
  const [proof, setProof] = useState<VerifiedOffer>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [lostLink, setLostLink] = useState(false);
  const [closing, setClosing] = useState(false);
  const [ask, setAsk] = useState<Question>();
  const title = useRef<HTMLHeadingElement>(null);
  const state = closing ? "closing" : (view?.stage ?? "check");
  const blocked = !!busy || work.offline;
  const checked = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the heading changes when a verified invitation opens or closes
  useEffect(() => {
    title.current?.focus();
  }, [state]);
  useEffect(() => (busy ? warnBeforeLeaving() : undefined), [busy]);
  useEffect(() => {
    if (!view) setAsk(undefined);
  }, [view]);
  async function verify() {
    if (blocked) return;
    setBusy("Checking invitation…");
    setError("");
    setProof(undefined);
    try {
      const checked = await verifyOffer(session, url, sender);
      if (active()) setProof(checked);
    } catch {
      setError("Can’t check access. Ask the host for the link again.");
    } finally {
      setBusy("");
    }
  }
  async function remember(current: CoHostView) {
    if (!workspaceLink()) return;
    try {
      await work.account?.links.remember(current.contact);
      if (!active()) return;
      setLostLink(false);
      await work.refresh();
    } catch {
      setLostLink(true);
    }
  }
  function workspaceLink() {
    if (!work.account) {
      setLostLink(true);
      return false;
    }
    return true;
  }
  async function forget() {
    if (!bookmark || !work.account) return;
    try {
      await work.account.links.forget(bookmark);
      if (active()) {
        await work.refresh();
        setLostLink(false);
      }
    } catch {
      setLostLink(true);
      setError("Couldn’t remove this private link. You can try again.");
    }
  }
  async function submit(input: Proposal, replace = false) {
    const connection = work.connection(url);
    if (!view || !connection || checked.current || blocked || !active()) return false;
    checked.current = true;
    setBusy("Sending to host…");
    setError("");
    const ending = input.operation === "decline" || input.operation === "leave";
    try {
      const next = await connection.send(view, input, replace);
      if (!active() || work.connection(url)?.send !== connection.send) return false;
      if (ending) {
        hide();
        work.release(url);
        setClosing(true);
        setProof(undefined);
        setLostLink(false);
        await forget();
      } else {
        work.show(next);
        if (input.operation === "accept") await remember(next);
      }
      return true;
    } catch (error) {
      if (!active()) return false;
      const latest = await work.check(url);
      if (!active()) return false;
      const sent =
        latest?.request &&
        latest.request.requestId === view.turn.requestId &&
        JSON.stringify(payload(latest.request)) === JSON.stringify(input);
      if (sent) {
        if (ending) {
          hide();
          work.release(url);
          setClosing(true);
          await forget();
        } else if (input.operation === "accept") await remember(latest);
        return true;
      }
      setError(
        error instanceof HostingConflict
          ? "Not sent. Check the newer request and your writing."
          : ending
            ? "Couldn’t confirm your request. Check again or contact the host."
            : "Outcome unknown. Check the latest request before sending again.",
      );
      return false;
    } finally {
      checked.current = false;
      setBusy("");
    }
  }
  const leaving =
    closing || view?.request?.operation === "decline" || view?.request?.operation === "leave";
  const canWrite = view?.event && !view.waiting && !leaving;
  const link = typeof window === "undefined" ? "" : window.location.href;
  const host = sender ?? view?.contact.owner;
  return (
    <div className="ev-column ev-host-page">
      <div className="ev-host-stack">
        <Badge variant="secondary">Co-host</Badge>
        <h1 className="ev-title" ref={title} tabIndex={-1} dir="auto">
          {!leaving && view ? view.name : "Co-host invitation"}
        </h1>
        {host && (
          <p className="ev-muted">
            {view ? "Hosted by" : "From"} <bdi>{accountLabel(host)}</bdi>
          </p>
        )}
      </div>
      {busy && <p role="status">{busy}</p>}
      {error && (
        <p role="alert" className="ev-error">
          {error}
        </p>
      )}
      {reopen ? (
        <p role="status">Checking access…</p>
      ) : leaving ? (
        <section className="ev-panel">
          <h2>Waiting for host to remove access</h2>
          <p role="status">
            The host needs to close the invitation. Earlier changes may still go through.
          </p>
          {bookmark && (
            <Button variant="outline" disabled={blocked} onClick={() => void forget()}>
              Remove saved link
            </Button>
          )}
        </section>
      ) : !view ? (
        <section className="ev-panel ev-host-opening">
          {work.denied.has(url) && !error.startsWith("Can’t check access") && (
            <p role="alert">
              Can’t check access. Your link may have expired or the host may be offline.
            </p>
          )}
          {!proof || work.offline ? (
            <>
              <p>
                Check who sent this invitation before using your account. This contacts the host
                without signing in.
              </p>
              <div className="ev-actions">
                <Button disabled={blocked} onClick={() => void verify()}>
                  Check invitation
                </Button>
                {bookmark && (
                  <Button
                    variant="outline"
                    disabled={blocked}
                    onClick={() =>
                      setAsk({
                        title: "Remove saved link",
                        body: "This only removes the link from your account. To stop co-hosting, contact the host.",
                        confirm: () => void forget(),
                      })
                    }
                  >
                    Remove saved link
                  </Button>
                )}
              </div>
            </>
          ) : (
            <>
              <p>
                Host · <bdi>{proof.contact.owner}</bdi>
              </p>
              <OpenWithAccount
                url={proof.addresses}
                kind="co-host invitation"
                lasts="page"
                open={async () => {
                  const connection = await proof.connect();
                  setError("");
                  await work.check(url, connection);
                  setProof(undefined);
                }}
              />
            </>
          )}
        </section>
      ) : (
        <>
          {lostLink && (
            <div className="ev-notice ev-host-stack" role="status">
              <p>Couldn’t save the private link. Keep a copy so you can come back.</p>
              <div className="ev-actions">
                <CopyButton label="Copy private link" value={link} />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={blocked}
                  onClick={() => void remember(view)}
                >
                  Save link again
                </Button>
              </div>
            </div>
          )}
          <div className="ev-detail-grid ev-host-grid">
            <div className="ev-column">
              {view.event ? <EventFacts event={view.event} /> : <p>{moment(view.startDate)}</p>}
              <Latest
                view={view}
                blocked={blocked}
                resubmit={(input) => {
                  if (input.operation === "cancel")
                    setAsk({
                      title: "Send to host",
                      body: cancelRequest,
                      danger: true,
                      confirm: () => void submit(input),
                    });
                  else void submit(input);
                }}
              />
              {canWrite && view.event && (
                <Proposals
                  event={view.event}
                  session={session}
                  duties={view.duties}
                  turn={view.turn.requestId}
                  writing={writing}
                  blocked={blocked}
                  send={submit}
                />
              )}
              {view.event && <AnswerList view={view} />}
            </div>
            <section className="ev-panel">
              <h2>{view.stage === "offered" ? "Help host this event?" : "Your duties"}</h2>
              <ul className="ev-host-list">
                {view.duties.map((d) => (
                  <li key={d}>{dutyName[d]}</li>
                ))}
              </ul>
              {view.stage === "offered" && (
                <>
                  <p>
                    The host approves every change. Guests can choose to share an answer with you.
                  </p>
                  <p>
                    Current and future guests will see your WebID. An approved notice can still name
                    you after you leave.
                  </p>
                  <p className="ev-muted">
                    Your account · <bdi>{session.webId}</bdi>
                  </p>
                  {!view.waiting && (
                    <div className="ev-actions">
                      <Button
                        disabled={blocked}
                        onClick={() => void submit({ operation: "accept" })}
                      >
                        Accept
                      </Button>
                      <Button
                        variant="outline"
                        disabled={blocked}
                        onClick={() => void submit({ operation: "decline" })}
                      >
                        Decline
                      </Button>
                    </div>
                  )}
                </>
              )}
              <div className="ev-actions">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={blocked}
                  onClick={async () => {
                    setError("");
                    setBusy("Checking…");
                    await work.check(url);
                    setBusy("");
                  }}
                >
                  Check again
                </Button>
                {(view.event || view.waiting) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={blocked}
                    onClick={() =>
                      setAsk({
                        title: "Step down",
                        danger: true,
                        confirm: () => void submit({ operation: "leave" }, true),
                        body:
                          (view.waiting
                            ? "This will replace the request waiting for the host. "
                            : "") +
                          "Your link will be removed. The host still needs to end your access.",
                      })
                    }
                  >
                    Step down
                  </Button>
                )}
              </div>
            </section>
          </div>
        </>
      )}
      <Unsent writing={writing} visible={canWrite && view ? [view.turn.requestId] : []} />
      <Confirmation action={ask} close={() => setAsk(undefined)} blocked={blocked} />
    </div>
  );
}
