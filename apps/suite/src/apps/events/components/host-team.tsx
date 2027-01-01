// AUTHORED-BY GPT-6.3 Astra
"use client";

import {
  type Appointment,
  type Confirmation,
  DUTIES,
  EVENT_STATUS,
  type HostChange,
  type HostView,
  hostedTarget,
  hostingPaths,
  validateOffer,
} from "@jeswr/solid-events";
import { Badge, Button } from "@jeswr/suite-ui";
import { UserPlus } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { coHostHref } from "@/lib/event-invitation";
import type { PodSession } from "@/lib/session/pod-session";
import { PUBLIC_SUITE_URL } from "@/lib/urls";
import { guestPage } from "../lib/links";
import { sessionGuard } from "../lib/reply-session";
import type { Contacts } from "../state/contacts";
import { deliverOffer, type HostingAccount } from "../state/hosting";
import {
  AccountField,
  CopyButton,
  dutyName,
  nameOf,
  type Question,
  type Writing,
} from "./hosting-controls";

export interface HostControls {
  session: PodSession;
  card: HostView;
  account: HostingAccount;
  contacts: Contacts;
  writing: Writing;
  blocked: boolean;
  ask(question: Question): void;
  change(action: HostChange, choice?: Confirmation): Promise<boolean>;
}

function exclude(card: HostView) {
  return [
    card.log.event.organizer,
    ...card.log.guests.map((g) => g.data.webId),
    ...card.log.assignments.filter((a) => a.stage !== "ended").map((a) => a.webId),
  ];
}

export function GrantPreview({ webId }: { webId: string }) {
  return (
    <div className="ev-host-stack">
      <bdi>{webId}</bdi>
      <p>
        This person can read the invitation and add replies. Only you see the guest list and private
        replies.
      </p>
    </div>
  );
}

function PrivateOffer({
  member,
  nameId,
  card,
  blocked,
  session,
  account,
}: HostControls & { member: Appointment; nameId: string }) {
  const [status, setStatus] = useState<"ready" | "sending" | "sent" | "failed" | "check">("ready");
  const active = useMemo(() => sessionGuard(session), [session]);
  const target = hostedTarget(card.url);
  if (!target || target.storageRoot !== session.storageUrl) return null;
  const { brief } = hostingPaths(target.storageRoot, target.eventId).assignment(member.id);
  const path = coHostHref(brief);
  if (!path) return null;
  const origin =
    process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? PUBLIC_SUITE_URL : window.location.origin;
  const link = new URL(path, origin).href;
  async function send() {
    if (status === "sending" || !active()) return;
    setStatus("sending");
    try {
      const sent = await deliverOffer(session, account.repo, card, member.id);
      if (active()) setStatus(sent ? "sent" : "failed");
    } catch {
      if (active()) setStatus("check");
    }
  }
  return (
    <div className="ev-host-stack">
      <div className="ev-actions">
        <CopyButton label="Copy private link" value={link} describedBy={nameId} />
        {status !== "sent" && (
          <Button
            variant="outline"
            size="sm"
            aria-describedby={nameId}
            disabled={blocked || status === "sending"}
            onClick={() => void send()}
          >
            {status === "failed"
              ? "Try delivery again"
              : status === "sending"
                ? "Sending…"
                : "Send to inbox"}
          </Button>
        )}
      </div>
      <p role="status" className="ev-muted">
        {status === "failed"
          ? "Invited · delivery failed. You can copy the link or try again."
          : status === "sent"
            ? "Sent to inbox"
            : status === "check"
              ? "Couldn’t verify the invitation. Check requests before sending."
              : "Only this person can open the link. Sending to an inbox can reveal its address."}
      </p>
    </div>
  );
}

export function HostTeam(props: HostControls & { check(): void }) {
  const { card, contacts, session, blocked, ask, change, writing, check } = props;
  const { log } = card;
  const team = log.assignments.filter((a) => a.stage !== "ended");
  const teamId = useId();
  const fields = writing.entries.get("offer");
  const [adding, setAdding] = useState(!!fields);
  const [problem, setProblem] = useState("");
  const webId = fields?.webId?.trim() ?? "";
  const duties = DUTIES.filter((d) => (fields?.[d] ?? (d === "edit" ? "on" : "off")) === "on");
  const live =
    !log.pending &&
    log.event.publication === "published" &&
    log.event.eventStatus === EVENT_STATUS.scheduled;
  const excludeIds = exclude(card);
  async function invite() {
    setProblem("");
    try {
      validateOffer(webId, duties, session.webId, excludeIds);
      if (await change({ operation: "offer", webId, duties })) {
        writing.change("offer");
        setAdding(false);
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Check the WebID and duties.");
    }
  }
  if (!live && !team.length) return null;
  return (
    <section className="ev-panel" aria-label="Co-hosts">
      <div className="ev-host-line">
        <h2>Co-hosts</h2>
        {live && team.length > 0 && (
          <Button size="sm" variant="outline" disabled={blocked} onClick={check}>
            Check requests
          </Button>
        )}
      </div>
      {!team.length && <p className="ev-muted">Share the work. You approve every change.</p>}
      <ul className="ev-host-rows">
        {team.map((member) => {
          const name = nameOf(contacts, member.webId);
          const nameId = `${teamId}-${member.id}`;
          const removable =
            !log.pending ||
            log.pending.phase === "sync" ||
            (log.pending.decision.operation === "offer" &&
              log.pending.decision.assignmentId === member.id);
          return (
            <li className="ev-host-stack" key={member.id}>
              <div className="ev-host-line">
                <strong id={nameId} dir="auto">
                  {name}
                </strong>
                <Badge variant="secondary">
                  {member.stage === "active"
                    ? "Co-host"
                    : member.stage === "offered"
                      ? "Invited"
                      : member.stage === "closing"
                        ? "Removing"
                        : "Setting up"}
                </Badge>
              </div>
              <p className="ev-muted">{member.duties.map((d) => dutyName[d]).join(" · ")}</p>
              {live && member.stage === "offered" && (
                <PrivateOffer {...props} member={member} nameId={nameId} />
              )}
              {removable && member.stage !== "closing" && (
                <div className="ev-actions">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-describedby={nameId}
                    disabled={blocked}
                    onClick={() =>
                      ask({
                        title: "Remove co-host",
                        danger: true,
                        body: (
                          <>
                            <bdi>{member.webId}</bdi>
                            <p>
                              Close this person’s briefing and request. Unreviewed changes will end.
                              They can keep earlier copies.
                            </p>
                            {member.stage === "active" && (
                              <p>Guests must choose to share replies with the new team.</p>
                            )}
                          </>
                        ),
                        confirm: () => change({ operation: "remove", assignmentId: member.id }),
                      })
                    }
                  >
                    Remove co-host
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {live &&
        (adding ? (
          <form
            className="ev-host-stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (!blocked) void invite();
            }}
          >
            <AccountField
              session={session}
              value={fields?.webId ?? ""}
              label="Co-host WebID"
              change={(value) => {
                writing.change("offer", { webId: value });
                setProblem("");
              }}
              exclude={excludeIds}
              disabled={blocked}
            />
            <fieldset disabled={blocked}>
              <legend>What can they propose?</legend>
              {DUTIES.map((d) => (
                <label className="ev-host-check" key={d}>
                  <input
                    type="checkbox"
                    checked={duties.includes(d)}
                    onChange={(e) =>
                      writing.change("offer", { [d]: e.target.checked ? "on" : "off" })
                    }
                  />
                  <span>{dutyName[d]}</span>
                </label>
              ))}
            </fieldset>
            <p>
              They can read a private briefing and edit one request. First they see the title,
              start, duties and both accounts.
            </p>
            <p className="ev-muted">
              Once confirmed, they see event details and answers guests choose to share. To change
              duties, remove them and invite them again.
            </p>
            {problem && (
              <p role="alert" className="ev-error">
                {problem}
              </p>
            )}
            <div className="ev-actions">
              <Button type="submit" disabled={blocked}>
                Invite co-host
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={blocked}
                onClick={() => setAdding(false)}
              >
                Close
              </Button>
            </div>
          </form>
        ) : (
          <div className="ev-actions">
            <Button variant="outline" disabled={blocked} onClick={() => setAdding(true)}>
              <UserPlus aria-hidden="true" size={16} />
              Add co-host
            </Button>
          </div>
        ))}
    </section>
  );
}

export function HostGuests({
  card,
  contacts,
  session,
  account,
  blocked,
  writing,
  change,
  ask,
}: HostControls) {
  const { log } = card;
  const [problem, setProblem] = useState("");
  const [checked, setChecked] = useState<{ tag: string; missing: string[] }>();
  const [busy, setBusy] = useState(false);
  const published = log.event.publication === "published";
  const scheduled = log.event.eventStatus === EVENT_STATUS.scheduled;
  const adding = writing.entries.get("guest")?.webId ?? "";
  const excluded = exclude(card);
  const active = useMemo(() => sessionGuard(session), [session]);
  async function check() {
    setBusy(true);
    setProblem("");
    setChecked(undefined);
    try {
      const missing = await account.repo.missingGuests(card);
      if (active()) setChecked({ tag: card.etag, missing });
    } catch {
      setProblem("Couldn’t check guest access. Check the event again.");
    } finally {
      setBusy(false);
    }
  }
  function add() {
    const webId = adding.trim();
    try {
      validateOffer(webId, ["edit"], session.webId, excluded);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Check this WebID.");
      return;
    }
    setProblem("");
    const commit = async () => {
      if (
        await change(
          { operation: "guest", suggestedGuest: webId },
          published ? { webId, grants: true } : {},
        )
      )
        writing.change("guest");
    };
    if (published)
      ask({ title: "Add guest", body: <GrantPreview webId={webId} />, confirm: commit });
    else void commit();
  }
  const missing = checked?.tag === card.etag ? checked.missing : undefined;
  return (
    <section className="ev-panel" aria-label="Guests">
      <div className="ev-host-line">
        <h2>Guests</h2>
        {published && <CopyButton label="Copy guest link" value={guestPage(card.url)} />}
      </div>
      {!log.guests.length ? (
        <p>No guests yet</p>
      ) : (
        <ul className="ev-host-rows">
          {log.guests.map(({ id, data: { webId } }) => (
            <li key={id} className="ev-host-line">
              <span>
                <bdi>{nameOf(contacts, webId)}</bdi>
                {missing?.includes(webId) && " · Missing access"}
              </span>
              {scheduled && (
                <div className="ev-actions">
                  {missing?.includes(webId) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={blocked}
                      onClick={() =>
                        ask({
                          title: "Restore guest access",
                          body: <GrantPreview webId={webId} />,
                          confirm: () =>
                            change({ operation: "repair", webId }, { webId, grants: true }),
                        })
                      }
                    >
                      Restore access
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={blocked || busy}
                    aria-label={`Remove guest ${nameOf(contacts, webId)}`}
                    onClick={() =>
                      ask({
                        title: "Remove guest",
                        danger: true,
                        body: (
                          <>
                            <bdi>{webId}</bdi>
                            <p>
                              {published
                                ? "They’ll lose access. We’ll keep their earlier replies private. Everyone must choose again to share answers with co-hosts."
                                : "Remove this person from your private draft?"}
                            </p>
                          </>
                        ),
                        confirm: () => change({ operation: "drop", webId }),
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {scheduled && (
        <form
          className="ev-host-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!blocked && !busy) add();
          }}
        >
          <AccountField
            label="Guest WebID"
            value={adding}
            session={session}
            exclude={excluded}
            disabled={blocked || busy}
            change={(webId) => {
              setProblem("");
              writing.change("guest", { webId });
            }}
          />
          <p className="ev-muted">
            {published
              ? "Named guests only. Nobody gets a message until you send one."
              : "Only you see this draft. Publish to give named guests access."}
          </p>
          <div className="ev-actions">
            <Button type="submit" disabled={blocked || busy} variant="outline">
              Add guest
            </Button>
            {published && (
              <Button
                type="button"
                variant="ghost"
                disabled={blocked || busy}
                onClick={() => void check()}
              >
                {busy ? "Checking…" : "Check guest access"}
              </Button>
            )}
          </div>
        </form>
      )}
      {problem && (
        <p role="alert" className="ev-error">
          {problem}
        </p>
      )}
      {missing && (
        <p role="status" className="ev-muted">
          {missing.length
            ? "Check each missing permission before restoring it."
            : "All guests have access."}
        </p>
      )}
    </section>
  );
}
