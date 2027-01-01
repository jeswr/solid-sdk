// AUTHORED-BY GPT-6.3 Astra
"use client";
import { type Decision, EVENT_STATUS, type HostView } from "@jeswr/solid-events";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@jeswr/suite-ui";
import { History, Mail } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { count, moment, nameList } from "../lib/format";
import { sessionGuard } from "../lib/reply-session";
import type { Contacts } from "../state/contacts";
import type { HostingAccount } from "../state/hosting";
import { tellGuests } from "../state/telling";
import { Difference, detailName, nameOf } from "./hosting-controls";

interface Props {
  card: HostView;
  account: HostingAccount;
  contacts: Contacts;
  session: PodSession;
  blocked: boolean;
}

export function HostMessages({ card, account, contacts, session, blocked }: Props) {
  const current = useMemo(() => sessionGuard(session), [session]);
  const [open, setOpen] = useState(false);
  const [selected, select] = useState<string[]>([]);
  const [update, setUpdate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [missed, setMissed] = useState<string[]>([]);
  const [error, setError] = useState("");
  const running = useRef(false);
  const cancelled = card.log.event.eventStatus === EVENT_STATUS.cancelled;
  const kind = cancelled ? "cancelled" : update ? "update" : "invited";
  useEffect(() => (busy ? warnBeforeLeaving() : undefined), [busy]);
  async function deliver(ids: string[]) {
    if (!ids.length || !current() || blocked || running.current) return;
    setBusy(true);
    running.current = true;
    setError("");
    setMessage("");
    try {
      const chosen = await account.repo.recipients(card, ids);
      if (!current()) return;
      const result = await tellGuests(session, card, chosen, kind);
      if (!current()) return;
      const failed = result.missed.map((g) => g.webId as string);
      setMissed(failed);
      select([]);
      setMessage(
        result.reached.length
          ? `Sent to ${count(result.reached.length, "guest")}`
          : "No deliveries confirmed",
      );
    } catch {
      if (current())
        setError("Couldn’t check these guests. Refresh the event before trying again.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  if (!card.log.guests.length) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(show) => {
        if (!busy) setOpen(show);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={blocked}>
          <Mail size={15} aria-hidden="true" />
          Tell guests
        </Button>
      </DialogTrigger>
      <DialogContent className="ev-dialog">
        <DialogHeader>
          <DialogTitle>Tell guests</DialogTitle>
          <DialogDescription>
            Send a link to the guest’s Solid inbox. An inbox may be public. The message won’t
            include event details.
          </DialogDescription>
        </DialogHeader>
        {!cancelled ? (
          <fieldset disabled={busy} className="ev-host-line">
            <legend className="sr-only">Message</legend>
            {[
              ["invited", "Invitation"],
              ["update", "Event update"],
            ].map(([value, label]) => (
              <label key={value} className="ev-host-check">
                <input
                  name="message"
                  type="radio"
                  value={value}
                  checked={kind === value}
                  onChange={() => {
                    setUpdate(value === "update");
                    setMessage("");
                    setMissed([]);
                  }}
                />
                {label}
              </label>
            ))}
          </fieldset>
        ) : (
          <p>Guests will be told the event is cancelled.</p>
        )}
        <fieldset disabled={busy} className="ev-host-stack">
          <legend>Choose guests</legend>
          {card.log.guests.map(({ id, data: { webId } }) => (
            <label key={id} className="ev-host-check">
              <input
                type="checkbox"
                checked={selected.includes(webId)}
                onChange={(e) => {
                  select(
                    e.target.checked ? [...selected, webId] : selected.filter((w) => w !== webId),
                  );
                  setError("");
                  setMissed([]);
                  setMessage("");
                }}
              />
              <span>
                <bdi>{nameOf(contacts, webId)}</bdi>
                <br />
                <bdi className="ev-muted">{webId}</bdi>
              </span>
            </label>
          ))}
        </fieldset>
        <div role="status">
          {busy ? "Checking and sending…" : message}
          {missed.length > 0 && (
            <p>
              Couldn’t reach{" "}
              {nameList(
                missed.map((id) => nameOf(contacts, id)),
                missed.length,
              )}
              .
            </p>
          )}
        </div>
        {error && (
          <p role="alert" className="ev-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button disabled={busy} variant="outline" onClick={() => setOpen(false)}>
            Done
          </Button>
          {missed.length ? (
            <Button disabled={blocked || busy} onClick={() => void deliver(missed)}>
              Retry failed deliveries
            </Button>
          ) : (
            <Button
              disabled={blocked || busy || !selected.length}
              onClick={() => void deliver(selected)}
            >
              {cancelled ? "Send cancellation" : update ? "Send update" : "Send invitation"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const operations: Record<string, string> = {
  create: "New draft",
  publish: "Publish",
  offer: "Co-host invitation",
  accept: "Co-host confirmation",
  decline: "Decline",
  leave: "Step down",
  remove: "Remove co-host",
  edit: "Edit",
  guest: "Add guest",
  drop: "Remove guest",
  repair: "Restore guest access",
  notice: "Notice",
  skip: "Skip date",
  cancel: "Cancel event",
  withdraw: "Stop sharing",
};
const outcomes = {
  applied: "Applied",
  rejected: "Rejected",
  stopped: "Stopped · access withdrawn",
};
export function HostHistory({ account, card, session, contacts, blocked }: Props) {
  const current = useMemo(() => sessionGuard(session), [session]);
  const [entries, setEntries] = useState<Decision[]>();
  const [error, setError] = useState(false);
  const run = useRef(0);
  async function load() {
    const request = ++run.current;
    setEntries(undefined);
    setError(false);
    try {
      const rows = await account.repo.history(card);
      if (current() && run.current === request)
        setEntries(rows.reverse().sort((a, b) => +b.created - +a.created));
    } catch {
      if (current() && run.current === request) setError(true);
    }
  }
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) void load();
        else run.current++;
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" disabled={blocked}>
          <History size={16} aria-hidden="true" />
          History
        </Button>
      </DialogTrigger>
      <DialogContent className="ev-dialog ev-host-history">
        <DialogHeader>
          <DialogTitle>History</DialogTitle>
          <DialogDescription>Only you see these decisions. Newest first.</DialogDescription>
        </DialogHeader>
        {error ? (
          <div role="alert">
            Couldn’t read the whole history.{" "}
            <Button variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : !entries ? (
          <p role="status">Loading decisions…</p>
        ) : !entries.length ? (
          <p>No decisions yet</p>
        ) : (
          <ol className="ev-host-rows">
            {entries.map((row) => (
              <li className="ev-host-stack" key={row.id}>
                <div className="ev-host-line">
                  <h3>
                    {operations[row.operation]}
                    {row.after.detailField && ` · ${detailName[row.after.detailField]}`}
                  </h3>
                  <span>{outcomes[row.outcome]}</span>
                </div>
                <p className="ev-muted">
                  <bdi>{row.actor === session.webId ? "You" : nameOf(contacts, row.actor)}</bdi> ·{" "}
                  <time dateTime={row.created.toISOString()}>{moment(row.created)}</time>
                </p>
                <Difference before={row.before} after={row.after} contacts={contacts} />
                <details className="ev-team-details">
                  <summary>Accounts</summary>
                  {row.actor !== session.webId && (
                    <p>
                      Proposed by <bdi>{row.actor}</bdi>
                    </p>
                  )}
                  <p>
                    Decided by <bdi>{session.webId}</bdi>
                  </p>
                  {row.after.suggestedGuest && (
                    <p>
                      Guest <bdi>{row.after.suggestedGuest}</bdi>
                    </p>
                  )}
                  {row.after.recipient && (
                    <p>
                      {row.operation === "offer" || row.operation === "remove"
                        ? "Co-host"
                        : "Guest"}{" "}
                      <bdi>{row.after.recipient}</bdi>
                    </p>
                  )}
                </details>
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
