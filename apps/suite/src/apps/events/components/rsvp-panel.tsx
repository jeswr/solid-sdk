// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  appendRsvp,
  dayDate,
  EVENT_STATUS,
  entities,
  guestListAvailable,
  type Invitation,
  onDate,
  type Reply,
  RSVP_RESPONSE,
  type RsvpData,
  showsGuestList,
} from "@jeswr/solid-events";
import { Button, Input, Label, Textarea, toast } from "@jeswr/suite-ui";
import { Check, CircleHelp, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { moment } from "../lib/format";
import {
  answerOn,
  currentDay,
  dateOn,
  dayText,
  keepAnswer,
  planChange,
  planOf,
  readAnswers,
  responseText,
} from "../lib/invitations";

const RESPONSES = [
  [RSVP_RESPONSE.yes, Check],
  [RSVP_RESPONSE.maybe, CircleHelp],
  [RSVP_RESPONSE.no, X],
] as const;

/** Whether others can see an answer to this event. */
const seenByOthers = (event: Invitation) => guestListAvailable(event) || showsGuestList(event);
/** Whether the event changed so much while it was open that an answer to it may not be meant. */
const needsAnotherLook = (shown: Invitation, now: Invitation) =>
  (seenByOthers(now) && !seenByOthers(shown)) ||
  now.eventStatus !== shown.eventStatus ||
  now.publication !== shown.publication ||
  planChange(planOf(shown), now) !== undefined;

/** An answer is about every date of an event that repeats, or about the picked one only. */
type Scope = "every" | "one";

export function RsvpPanel({
  event,
  day: picked,
  fetch,
  session,
  again,
  onReply,
  own = false,
}: {
  event: Invitation;
  /** The picked date of an event that repeats; without it, the one that is on or comes next. */
  day?: string | undefined;
  fetch: typeof globalThis.fetch;
  session?: PodSession | undefined;
  /** Read the event as it is now, and show it. */
  again?: (() => Promise<Invitation>) | undefined;
  onReply(reply: Reply): void;
  /** The organiser adding themselves to their own event. */
  own?: boolean;
}) {
  const id = useId();
  const [response, setResponse] = useState<RsvpData["response"]>(RSVP_RESPONSE.yes);
  const [sent, setSent] = useState<RsvpData["response"]>();
  const [sending, setSending] = useState(false);
  const [name, setName] = useState(session?.displayName ?? "");
  const [extra, setExtra] = useState("0");
  const [comment, setComment] = useState("");
  const day = useMemo(() => {
    const current = currentDay(event);
    return current && picked && dateOn(event, picked) ? picked : current;
  }, [event, picked]);
  const date = useMemo(() => (day ? dateOn(event, day) : undefined), [event, day]);
  const [scope, setScope] = useState<Scope>("every");
  /** Which dates the answer that is shown was about. */
  const [answered, setAnswered] = useState<Scope>("every");
  const shownDay = useRef(day);
  /** Whether what the form holds came from an answer that was sent. */
  const filled = useRef(false);
  const guestKey = useRef(crypto.randomUUID());
  const confirmed = useRef<RsvpData["response"]>(undefined);
  const revision = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      ++revision.current;
    };
  }, []);
  useEffect(() => {
    shownDay.current = day;
    const answers = readAnswers(session?.webId, event.url);
    const receipt = answerOn(answers, day);
    // One guest has one key, whichever dates they answered.
    const key = [receipt, answers.all, ...answers.dates.values()].find((one) => one?.guestKey);
    if (key?.guestKey) guestKey.current = key.guestKey;
    const about = day && answers.dates.has(day) ? "one" : "every";
    setScope(about);
    setAnswered(about);
    if (!receipt?.response) {
      setSent(undefined);
      confirmed.current = undefined;
    }
    if (!receipt && filled.current) {
      // What was said about another date isn't an answer for this one.
      setResponse(RSVP_RESPONSE.yes);
      setExtra("0");
      setComment("");
    }
    filled.current = !!receipt;
    if (receipt?.response) {
      setResponse(receipt.response);
      setSent(receipt.response);
      confirmed.current = receipt.response;
    }
    if (receipt?.displayName !== undefined) setName(receipt.displayName);
    if (receipt?.additionalGuests !== undefined) setExtra(String(receipt.additionalGuests));
    if (receipt?.comment !== undefined) setComment(receipt.comment);
  }, [event.url, session?.webId, day]);
  const closed = event.eventStatus !== EVENT_STATUS.scheduled || event.publication !== "published";
  const { endDate, startDate, rsvpDeadline } = date ? onDate(event, date) : event;
  const over = (endDate ?? startDate) < new Date();
  const deadlinePassed = rsvpDeadline && rsvpDeadline < new Date();
  const dayName = date && dayText(date.start);
  return (
    <section className="ev-rsvp ev-panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>
        {closed
          ? "Replies are closed"
          : date?.skipped
            ? `${dayName} is called off`
            : sent
              ? `You replied: ${responseText(sent)}`
              : own
                ? "Add yourself"
                : over
                  ? date
                    ? "This date is over"
                    : "This event has ended"
                  : "Will you be there?"}
      </h2>
      {closed ? (
        <p className="ev-muted">
          {event.publication === "draft"
            ? "This event is a draft and hasn't been published yet."
            : event.eventStatus === EVENT_STATUS.cancelled
              ? "The host has cancelled this event."
              : "The host has postponed this event."}
          {sent && ` You had replied: ${responseText(sent)}.`}
        </p>
      ) : date?.skipped ? (
        <p className="ev-muted">
          The host has called this date off, so there is nothing to answer. Pick another date to
          reply.
        </p>
      ) : !session && event.visibility !== "link" ? (
        <p>Sign in with the account that was invited to reply.</p>
      ) : (
        <form
          onSubmit={(formEvent) => {
            formEvent.preventDefault();
            if (sending) return;
            const about = day && scope === "one" ? day : undefined;
            const reply: RsvpData = {
              event: entities.Event.subject(event.url),
              ...(session ? { agent: session.webId } : {}),
              displayName: name.trim(),
              guestKey: guestKey.current,
              response,
              additionalGuests: response === RSVP_RESPONSE.yes ? Number(extra || 0) : 0,
              comment: comment.trim(),
              repliedAt: new Date(),
              ...(about && { onDate: dayDate(about) }),
            };
            const generation = ++revision.current;
            setSent(response);
            setSending(true);
            const send = async () => {
              const now = (await again?.()) ?? event;
              if (needsAnotherLook(event, now)) return undefined;
              return appendRsvp(fetch, now, reply);
            };
            const settle = () => {
              setSent(confirmed.current);
              setSending(false);
            };
            void send().then(
              (result) => {
                if (!live.current) return;
                // Another date may have been picked while it was on its way.
                const applies = !about || about === shownDay.current;
                if (result && applies) {
                  confirmed.current = response;
                  filled.current = true;
                }
                if (generation !== revision.current) return;
                if (!result) {
                  settle();
                  toast.warning(
                    "Your reply wasn't sent, because the host has just changed this event. Check the details, then send it.",
                  );
                  return;
                }
                setSending(false);
                keepAnswer(session?.webId, reply, event);
                if (applies) {
                  setSent(response);
                  setAnswered(about ? "one" : "every");
                }
                onReply(result);
                toast.success(own ? "You're on the list" : "Your reply has been sent");
              },
              () => {
                if (!live.current || generation !== revision.current) return;
                settle();
                toast.error("Couldn't send your reply. Check your connection and try again.");
              },
            );
          }}
        >
          {date && sent && !sending && (
            <p className="ev-muted">
              {answered === "one"
                ? `That is your answer for ${dayName} only.`
                : "That is your answer for every date."}
            </p>
          )}
          {date && (
            <fieldset className="ev-scope">
              <legend>Which dates?</legend>
              {(["every", "one"] as const).map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name={`${id}-scope`}
                    value={value}
                    checked={scope === value}
                    onChange={() => setScope(value)}
                  />
                  {value === "every" ? "Every date" : `Only ${dayName}`}
                </label>
              ))}
            </fieldset>
          )}
          <fieldset className="ev-response" aria-label="Your answer">
            {RESPONSES.map(([value, Icon]) => (
              <Button
                key={value}
                className="ev-response-option"
                variant={response === value ? "default" : "outline"}
                aria-pressed={response === value}
                onClick={() => setResponse(value)}
              >
                <Icon size={16} aria-hidden="true" />
                {responseText(value)}
              </Button>
            ))}
          </fieldset>
          <div>
            <Label htmlFor={`${id}-name`}>Your name</Label>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={100}
              autoComplete="name"
            />
          </div>
          {response === RSVP_RESPONSE.yes && (
            <div>
              <Label htmlFor={`${id}-extra`}>Extra guests you're bringing</Label>
              <Input
                id={`${id}-extra`}
                name="additionalGuests"
                type="number"
                inputMode="numeric"
                min={0}
                max={20}
                step={1}
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
              />
            </div>
          )}
          <div>
            <Label htmlFor={`${id}-comment`}>
              {own ? "Note (optional)" : "Note for the host (optional)"}
            </Label>
            <Textarea
              id={`${id}-comment`}
              maxLength={2000}
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Dietary needs, arrival time…"
            />
          </div>
          {deadlinePassed ? (
            <p className="ev-muted">
              The host asked for replies by {moment(rsvpDeadline)}. Yours will be marked late.
            </p>
          ) : (
            rsvpDeadline &&
            !sent && <p className="ev-muted">Please reply by {moment(rsvpDeadline)}.</p>
          )}
          {/* Said before the button, so that it is read before answering. */}
          {(!own || showsGuestList(event)) && (
            <p className={seenByOthers(event) ? "ev-seen" : "ev-muted ev-small"}>
              {guestListAvailable(event) ? (
                "The host and the other guests can see your name, answer and note."
              ) : showsGuestList(event) ? (
                <>
                  <strong>Anyone with the link can see your name and answer</strong> in the guest
                  list. Only the host sees the rest.
                </>
              ) : (
                "Only the host can see your reply."
              )}
            </p>
          )}
          <Button type="submit" className="ev-full" aria-disabled={sending}>
            {sending ? "Sending…" : sent ? "Update reply" : own ? "Add me" : "Send reply"}
          </Button>
        </form>
      )}
    </section>
  );
}
