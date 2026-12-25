// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  currentDate,
  EVENT_STATUS,
  type Invitation,
  isEventPicture,
  validateHttpUrl,
} from "@jeswr/solid-events";
import { Badge, Button } from "@jeswr/suite-ui";
import { CalendarDays, Globe2, MapPin, UserRound } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { period } from "../lib/format";
import { mapHref } from "../lib/links";
import { repeatText } from "../lib/repeat-text";

/** What an event's state is called, or undefined for one that is simply on. One that repeats has
 * ended once all its dates are over. */
export function statusOf(event: Invitation, now = new Date()): string | undefined {
  if (event.eventStatus === EVENT_STATUS.cancelled) return "Cancelled";
  if (event.eventStatus === EVENT_STATUS.postponed) return "Postponed";
  if (event.publication === "draft") return "Draft";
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
  own = false,
  host,
  actions,
  focus = false,
}: {
  event: Invitation;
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
  // One that repeats shows the date that is on or comes next.
  const date = currentDate(event);
  const repeats = repeatText(event);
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
          {event.name}
        </AppHeading>
        <ul className="ev-facts">
          <li>
            <CalendarDays size={18} aria-hidden="true" />
            {repeats ? (
              <span>
                <time dateTime={date.startDate.toISOString()}>{period(date)}</time>
                <span className="ev-repeats">{repeats}</span>
              </span>
            ) : (
              <time dateTime={date.startDate.toISOString()}>{period(date)}</time>
            )}
          </li>
          {(event.location || event.address) && (
            <li>
              <MapPin size={18} aria-hidden="true" />
              <span>
                {event.location && <span className="ev-place">{event.location}</span>}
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
