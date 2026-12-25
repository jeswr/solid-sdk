// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Mail, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { dateLocale, formatDateTime } from "@/lib/dates";
import { useRecentActivity } from "../state/use-recent";

/** Today's time, this year's day, or the full date. */
export function shortDate(date: Date, now = new Date(), locale = dateLocale()): string {
  const options: Intl.DateTimeFormatOptions =
    date.toDateString() === now.toDateString()
      ? { hour: "numeric", minute: "2-digit" }
      : date.getFullYear() === now.getFullYear()
        ? { day: "numeric", month: "short" }
        : { day: "numeric", month: "short", year: "numeric" };
  return new Intl.DateTimeFormat(locale, options).format(date);
}

function When({ date }: { date: Date | undefined }) {
  if (!date || Number.isNaN(date.getTime())) return null;
  return (
    <time dateTime={date.toISOString()} title={formatDateTime(date)}>
      {shortDate(date)}
    </time>
  );
}

/** The last few emails with this person and the direct chat, from the user's own pod. */
export function ContactRecent({
  name,
  emails,
  webId,
}: {
  name: string;
  emails: readonly string[];
  webId: string | undefined;
}) {
  const heading = useId();
  const activity = useRecentActivity(emails, webId);
  if (!activity || (!activity.emails.length && !activity.chat && !activity.partial)) return null;
  const { chat } = activity;
  return (
    <section className="con-recent" aria-labelledby={heading}>
      <h3 id={heading}>Recent</h3>
      <ul hidden={!chat && !activity.emails.length}>
        {chat && (
          <li>
            <Link href={chat.href} prefetch={false}>
              <MessageCircle size={16} aria-hidden="true" />
              <span className="con-recent-text">
                <span className="con-recent-title">Chat with {name}</span>
                {chat.text && (
                  <span className="con-recent-meta">
                    {chat.own ? `You: ${chat.text}` : chat.text}
                  </span>
                )}
              </span>
              <When date={chat.date} />
            </Link>
          </li>
        )}
        {activity.emails.map((email) => (
          <li key={email.id}>
            <Link href={email.href} prefetch={false} data-unread={email.unread || undefined}>
              <Mail size={16} aria-hidden="true" />
              <span className="con-recent-text">
                <span className="con-recent-title">{email.subject}</span>
                <span className="con-recent-meta">
                  {email.received ? "Received" : "Sent"}
                  {email.unread ? ", unread" : ""}
                </span>
              </span>
              <When date={email.date} />
            </Link>
          </li>
        ))}
      </ul>
      {activity.partial && (
        <p className="con-recent-meta" role="status">
          {activity.mailProblem === "forbidden"
            ? "You don't have access to some mail."
            : activity.mailProblem === "unavailable"
              ? "We couldn't check all your mail."
              : "Only some mail was checked."}
        </p>
      )}
      {(activity.emails.length > 0 || activity.partial) && (
        <Link className="con-recent-more" href={activity.searchHref} prefetch={false}>
          {activity.partial ? "Search all mail with" : "See all mail with"} {name}
        </Link>
      )}
    </section>
  );
}
