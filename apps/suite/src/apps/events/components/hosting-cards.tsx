// AUTHORED-BY GPT-6.3 Astra
"use client";
import { currentDate, type HostView } from "@jeswr/solid-events";
import { Badge, IconButton } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { coHostHref } from "@/lib/event-invitation";
import { period } from "../lib/format";
import type { Claim, InvitedRow } from "../lib/invitations";
import { repeatText } from "../lib/repeat-text";
import { Card } from "./event-cards";
import { statusOf } from "./event-view";
import { accountLabel } from "./hosting-controls";
import { type HostingWorkspace, invitationOf } from "./hosting-workspace";

export function HostedCard({ card, href, now }: { card: HostView; href: string; now: Date }) {
  const event = invitationOf(card);
  const date = currentDate(event, now);
  const repeat = repeatText(event, false);
  const status = statusOf(event, now);
  return (
    <Card id={card.url} name={event.name} date={date.startDate} href={href}>
      <p>{period(date, now, false)}</p>
      {repeat && <p>{repeat}</p>}
      <p dir="auto">{event.location ?? "No place set yet"}</p>
      <p className="ev-card-foot">
        <Badge variant="secondary">Host</Badge>
        {card.log.pending ? <span>Needs your attention</span> : (status ?? "Named guests only")}
      </p>
    </Card>
  );
}

export function HostingLink({
  url,
  sender,
  work,
  now,
  hide,
}: {
  url: string;
  sender: string | undefined;
  work: HostingWorkspace;
  now: Date;
  hide?: (() => void) | undefined;
}) {
  const view = work.views.get(url);
  const href = coHostHref(url);
  if (!href) return null;
  const name = view?.name ?? (hide ? "Invitation to co-host" : "Event you co-host");
  const host = view?.contact.owner ?? sender;
  const denied = work.denied.has(url) || work.offline;
  return (
    <Card
      id={url}
      name={name}
      href={href}
      date={view?.startDate}
      aside={
        hide && (
          <IconButton label="Hide co-host invitation" variant="ghost" onClick={hide}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        )
      }
    >
      {view && <p>{period(view.event ? currentDate(view.event, now) : view, now, false)}</p>}
      {host && (
        <p>
          {hide && !view ? "From" : "Hosted by"} <bdi>{accountLabel(host)}</bdi>
        </p>
      )}
      <p className="ev-card-foot">
        <Badge variant="secondary">Co-host</Badge>
        <span>
          {denied
            ? "Can’t check access"
            : view?.waiting
              ? "Waiting for host"
              : view?.stage === "active"
                ? "Propose a change"
                : hide
                  ? "Review invitation"
                  : "Open to check access"}
        </span>
      </p>
    </Card>
  );
}

/** Never let an unverified claim hide a different assignment. When a later
 * one is confirmed, its failed or retired links remain removable separately. */
export function hostingLists(work: HostingWorkspace, claims: Claim[], rows: InvitedRow[]) {
  const active = new Set<string>();
  const saved = work.saved.map(({ contact }) => contact);
  const visible = new Map(saved.map((c) => [c.brief, c]));
  for (const view of work.views.values()) {
    if (view.stage === "active") active.add(view.contact.eventUrl);
    if (view.stage === "active" || view.request?.operation === "accept")
      visible.set(view.contact.brief, view.contact);
  }
  const offers = new Map(claims.filter((c) => !visible.has(c.url)).map((c) => [c.url, c]));
  return {
    saved: [...visible.values()],
    offers: [...offers.values()],
    guests: rows.filter((row) => !active.has(row.url)),
  };
}
