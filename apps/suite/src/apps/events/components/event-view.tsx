// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  currentDate,
  EVENT_STATUS,
  type EventDate,
  type Invitation,
  isEventPicture,
  onDate,
  repeatOf,
  validateHttpUrl,
} from "@jeswr/solid-events";
import { Badge, Button } from "@jeswr/suite-ui";
import { CalendarDays, Globe2, MapPin, UserRound } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { calendarBlock, calendarSkips } from "../lib/calendar";
import { period } from "../lib/format";
import { deviceZone } from "../lib/forms";
import { mapHref } from "../lib/links";
import { clockName, repeatText } from "../lib/repeat-text";

/** What an event's state is called, or undefined for one that is simply on. One that repeats has
 * ended once all its dates are over. */
export function statusOf(event: Invitation, now = new Date()): string | undefined {
  if (event.eventStatus === EVENT_STATUS.cancelled) return "Cancelled";
  if (event.eventStatus === EVENT_STATUS.postponed) return "Postponed";
  if (event.publication === "draft") return "Draft";
  if (event.repeats && !repeatOf(event)) return "Schedule set elsewhere";
  const { startDate, endDate } = currentDate(event, now);
  return (endDate ?? startDate) < now ? "Ended" : undefined;
}
function coverOf(event: Invitation): string | undefined {
  if (event.image && isEventPicture(event.image)) return event.image;
  try {
    return event.image ? validateHttpUrl(event.image).href : undefined;
  } catch {
    /* Invalid images are never requested. */
    return undefined;
  }
}

/** The top of an event for its organiser and its guests alike: what, when, where and actions. */
export function EventHeader({
  event,
  picked,
  own = false,
  host,
  actions,
  focus = false,
}: {
  event: Invitation;
  /** Show this occurrence while the status and repetition still refer to the whole event. */
  picked?: EventDate | undefined;
  /** The organiser's own event, whose cover image they chose. */
  own?: boolean;
  host?: ReactNode;
  actions?: ReactNode;
  /** Move focus to the title, after the person opened this from a list. */
  focus?: boolean;
}) {
  const [showImage, setShowImage] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) title.current?.focus();
  }, [focus]);
  const image = coverOf(event);
  // A picture kept in the event came with it: showing it asks nobody for anything.
  const shown = own || showImage || !!image?.startsWith("data:");
  const status = statusOf(event);
  const date = picked ? onDate(event, picked) : currentDate(event);
  const repeats = repeatText(event);
  const blocked = calendarBlock(event);
  return (
    <header className="ev-head">
      {image && shown && (
        // biome-ignore lint/performance/noImgElement: foreign pod images must load in the browser without a server image proxy
        <img
          className="ev-cover-image"
          src={image}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
        />
      )}
      <div className="ev-head-text">
        {status && (
          <Badge variant={status === "Cancelled" ? "destructive" : "secondary"}>{status}</Badge>
        )}
        <AppHeading ref={title} tabIndex={-1} className="ev-title">
          <span dir="auto">{event.name}</span>
        </AppHeading>
        <ul className="ev-facts">
          <li>
            <CalendarDays size={18} aria-hidden="true" />
            {event.repeats ? (
              <span>
                <time dateTime={date.startDate.toISOString()}>{period(date)}</time>
                {picked?.skipped && " · Called off"}
                <span className="ev-repeats">
                  {repeats ?? "Only the first date is shown and added to Calendar."}
                  {repeats && !own && ". Pick a date to see it and reply."}
                </span>
                {repeats && event.timeZone && event.timeZone !== deviceZone() && (
                  <span className="ev-repeats">
                    The schedule follows {clockName(event.timeZone)} time. Dates are shown in your
                    time zone.
                  </span>
                )}
                {calendarSkips(event, picked) ? (
                  <span className="ev-repeats">
                    The clocks jump forward. Calendar skips this date
                    {repeatOf(event)?.count && " and may show an extra date at the end"}. Add the
                    dates by hand.
                  </span>
                ) : (
                  blocked && <span className="ev-repeats">{blocked}</span>
                )}
              </span>
            ) : (
              <time dateTime={date.startDate.toISOString()}>{period(date)}</time>
            )}
          </li>
          {(event.location || event.address) && (
            <li>
              <MapPin size={18} aria-hidden="true" />
              <span>
                {event.location && (
                  <span dir="auto" className="ev-place">
                    {event.location}
                  </span>
                )}
                {event.address && (
                  <a href={mapHref(event.address)} target="_blank" rel="noreferrer">
                    {event.address}
                    <span className="sr-only"> (opens a map)</span>
                  </a>
                )}
              </span>
            </li>
          )}
          {event.onlineUrl && (
            <li>
              <Globe2 size={18} aria-hidden="true" />
              <a href={event.onlineUrl} target="_blank" rel="noreferrer">
                Join online at {new URL(event.onlineUrl).host}
              </a>
            </li>
          )}
          {host && (
            <li>
              <UserRound size={18} aria-hidden="true" />
              <span>{host}</span>
            </li>
          )}
        </ul>
        {(actions || (image && !shown)) && (
          <div className="ev-actions">
            {actions}
            {image && !shown && (
              // An invitation from someone else names an image anywhere on the web: loading it would
              // tell that host who opened the invitation, so it waits for a click (C-9).
              <Button variant="ghost" onClick={() => setShowImage(true)}>
                Load cover image from {new URL(image).host}
              </Button>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
