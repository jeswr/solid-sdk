// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  currentDate,
  entities,
  type Invitation,
  isEventPicture,
  repliesOn,
  summariseRsvps,
} from "@jeswr/solid-events";
import { Badge, IconButton } from "@jeswr/suite-ui";
import { Mail, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { dateLocale } from "@/lib/dates";
import { hostOf, moment, period } from "../lib/format";
import { type InvitedRow, responseText, senderText } from "../lib/invitations";
import { replyOverview, tallyText } from "../lib/overview";
import { repeatText } from "../lib/repeat-text";
import type { EventsController } from "../state/controller";
import { useHostedList } from "../state/guest-list";
import { useReplies } from "../state/replies";
import { firstDate } from "./event-dates";
import { statusOf } from "./event-view";

export function Card({
  id,
  name,
  href,
  date,
  children,
  picture,
  aside,
}: {
  /** The event's address, by which focus finds the card again after Back. */
  id: string;
  name: string;
  href: string;
  date?: Date | undefined;
  children: ReactNode;
  /** One kept in the event itself: a list never asks another website for anything. */
  picture?: string | undefined;
  aside?: ReactNode;
}) {
  return (
    <article className="ev-card" aria-label={name}>
      <div className="ev-date" aria-hidden="true">
        {date ? (
          <>
            <span>{date.toLocaleDateString(dateLocale(), { month: "short" })}</span>
            <strong>{date.getDate()}</strong>
          </>
        ) : (
          <Mail size={22} />
        )}
      </div>
      <div className="ev-card-text">
        <h2>
          <Link dir="auto" href={href} data-event={id}>
            {name}
          </Link>
        </h2>
        {children}
      </div>
      {picture && isEventPicture(picture) && (
        // biome-ignore lint/performance/noImgElement: a data URL has nothing for Next to optimise
        <img className="ev-card-picture" src={picture} alt="" loading="lazy" decoding="async" />
      )}
      {aside}
    </article>
  );
}

/** One of the person's own events. Replies are read only for those that can have some. */
export function EventCard({
  event,
  href,
  fetch,
  controller,
  now,
}: {
  event: Invitation;
  href: string;
  fetch: typeof globalThis.fetch;
  controller: EventsController;
  now: Date;
}) {
  const shared = event.publication === "published" && event.etag !== null;
  const reading = useReplies(fetch, event.url, shared);
  // Guests' list of who's coming follows the replies as soon as Events is opened.
  useHostedList(controller, fetch, event, reading, true);
  const { state } = reading;
  const status = statusOf(event, now);
  // One that repeats shows the date that is on or comes next, and who comes to that one.
  const date = currentDate(event, now);
  const day = firstDate(event, now)?.day;
  const repeats = repeatText(event, false);
  const summary = summariseRsvps(
    repliesOn(state.replies, day),
    { ...date, url: entities.Event.subject(event.url) },
    now,
  );
  const { tally, replies } = replyOverview(summary, [], false);
  return (
    <Card id={event.url} name={event.name} href={href} date={date.startDate} picture={event.image}>
      <p>{period(date, now, false)}</p>
      {repeats && <p>{repeats}</p>}
      <p>{event.location ?? (event.onlineUrl ? "Online" : "No place set yet")}</p>
      <p className="ev-card-foot">
        {status && (
          <Badge variant={status === "Cancelled" ? "destructive" : "secondary"}>{status}</Badge>
        )}
        {shared && (
          <span>
            {state.status === "error"
              ? "Couldn't load replies"
              : state.status === "loading"
                ? "Loading replies…"
                : replies
                  ? `${tallyText(tally)}${state.nextOffset === null ? "" : " so far"}`
                  : "No replies yet"}
          </span>
        )}
        {!shared && <span>Only you can see it</span>}
      </p>
    </Card>
  );
}

/** An event someone else organises. Until it is opened, only the sender's claim is known. */
export function InvitedCard({
  row,
  href,
  now,
  onHide,
}: {
  row: InvitedRow;
  href: string;
  now: Date;
  onHide(): void;
}) {
  const { known } = row;
  const name = known?.name ?? "Event invitation";
  return (
    <Card
      id={row.url}
      name={name}
      href={href}
      date={known?.startDate}
      aside={
        <IconButton label={`Remove ${name} from this list`} variant="ghost" onClick={onHide}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      }
    >
      {known ? (
        <>
          <p>{period(known, now, false)}</p>
          {known.location && <p dir="auto">{known.location}</p>}
          <p>From {hostOf(row.url)}</p>
        </>
      ) : (
        <>
          <p>{senderText(row.senders)}</p>
          {row.received && <p>Received {moment(row.received, now, false)}</p>}
        </>
      )}
      <p className="ev-card-foot">
        {known?.cancelled ? (
          <Badge variant="destructive">Cancelled</Badge>
        ) : row.over ? (
          <Badge variant="secondary">Ended</Badge>
        ) : null}
        {row.news && !row.over && (
          <span className="ev-news">
            {row.news !== "cancelled"
              ? "A message says this has changed. Open it to see."
              : "A message says this is cancelled. Open it to check."}
          </span>
        )}
        {row.response ? (
          <span>You replied: {responseText(row.response)}</span>
        ) : known ? (
          !row.over && !row.news && <span>You haven't replied yet</span>
        ) : (
          <span>Open it to see what it is and reply</span>
        )}
      </p>
    </Card>
  );
}
