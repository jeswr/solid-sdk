// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  appendRsvp,
  EVENT_STATUS,
  entities,
  guestListAvailable,
  type Invitation,
  type Reply,
  RSVP_RESPONSE,
  type RsvpData,
} from "@jeswr/solid-events";
import { Button, Input, Label, Textarea, toast } from "@jeswr/suite-ui";
import { Check, CircleHelp, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { changedText, changesBetween, type WhenWhere, whenWhere } from "../lib/changes";
import { moment } from "../lib/format";
import { readReceipt, responseText, writeReceipt } from "../lib/invitations";

const RESPONSES = [
  [RSVP_RESPONSE.yes, Check],
  [RSVP_RESPONSE.maybe, CircleHelp],
  [RSVP_RESPONSE.no, X],
] as const;

export function RsvpPanel({
  event,
  fetch,
  session,
  onReply,
  own = false,
}: {
  event: Invitation;
  fetch: typeof globalThis.fetch;
  session?: PodSession | undefined;
  onReply(reply: Reply): void;
  /** The organiser adding themselves to their own event. */
  own?: boolean;
}) {
  const id = useId();
  const [response, setResponse] = useState<RsvpData["response"]>(RSVP_RESPONSE.yes);
  const [sent, setSent] = useState<RsvpData["response"]>();
  const [sending, setSending] = useState(false);
  /** When and where the event was to be, when this person last answered. */
  const [answered, setAnswered] = useState<WhenWhere>();
  const [name, setName] = useState(session?.displayName ?? "");
  const [extra, setExtra] = useState("0");
  const [comment, setComment] = useState("");
  const guestKey = useRef(crypto.randomUUID());
  const confirmed = useRef<RsvpData["response"]>(undefined);
  const revision = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const receipt = readReceipt(session?.webId, event.url);
    if (receipt?.guestKey) guestKey.current = receipt.guestKey;
    if (receipt?.response) {
      setResponse(receipt.response);
      setSent(receipt.response);
      confirmed.current = receipt.response;
      setAnswered(receipt.about);
    }
    if (receipt?.displayName !== undefined) setName(receipt.displayName);
    if (receipt?.additionalGuests !== undefined) setExtra(String(receipt.additionalGuests));
    if (receipt?.comment !== undefined) setComment(receipt.comment);
    return () => {
      live.current = false;
      ++revision.current;
    };
  }, [event.url, session?.webId]);
  const closed = event.eventStatus !== EVENT_STATUS.scheduled || event.publication !== "published";
  const over = (event.endDate ?? event.startDate) < new Date();
  const changes = !own && sent && answered && !over ? changesBetween(answered, event) : [];
  const deadlinePassed = event.rsvpDeadline && event.rsvpDeadline < new Date();
  return (
    <section className="ev-rsvp ev-panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>
        {closed
          ? "Replies are closed"
          : sent
            ? `You replied: ${responseText(sent)}`
            : own
              ? "Add yourself"
              : over
                ? "This event has ended"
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
      ) : !session && event.visibility !== "link" ? (
        <p>Sign in with the account that was invited to reply.</p>
      ) : (
        <form
          onSubmit={(formEvent) => {
            formEvent.preventDefault();
            if (sending) return;
            const reply: RsvpData = {
              event: entities.Event.subject(event.url),
              ...(session ? { agent: session.webId } : {}),
              displayName: name.trim(),
              guestKey: guestKey.current,
              response,
              additionalGuests: response === RSVP_RESPONSE.yes ? Number(extra || 0) : 0,
              comment: comment.trim(),
              repliedAt: new Date(),
            };
            const generation = ++revision.current;
            setSent(response);
            setSending(true);
            void appendRsvp(fetch, event, reply).then(
              (result) => {
                if (!live.current) return;
                confirmed.current = response;
                if (generation !== revision.current) return;
                setSending(false);
                writeReceipt(session?.webId, event.url, reply, event);
                setAnswered(whenWhere(event));
                onReply(result);
                toast.success(own ? "You're on the list" : "Your reply has been sent");
              },
              () => {
                if (!live.current || generation !== revision.current) return;
                setSent(confirmed.current);
                setSending(false);
                toast.error("Couldn't send your reply. Check your connection and try again.");
              },
            );
          }}
        >
          {changes.length > 0 && (
            <div className="ev-notice ev-changed">
              <p>
                <strong>The host changed {changedText(changes)} since you replied.</strong> Is your
                answer still right?
              </p>
              <ul>
                {changes.map(({ what, was }) => (
                  <li key={what}>
                    {was ? `The ${what} was ${was}.` : `There was no ${what} before.`}
                  </li>
                ))}
              </ul>
            </div>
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
              The host asked for replies by {moment(event.rsvpDeadline as Date)}. Yours will be
              marked late.
            </p>
          ) : (
            event.rsvpDeadline &&
            !sent && <p className="ev-muted">Please reply by {moment(event.rsvpDeadline)}.</p>
          )}
          <Button type="submit" className="ev-full" aria-disabled={sending}>
            {sending ? "Sending…" : sent ? "Update reply" : own ? "Add me" : "Send reply"}
          </Button>
          {!own && (
            <p className="ev-muted ev-small">
              {guestListAvailable(event)
                ? "The host and the other guests can see your name, answer and note."
                : "Only the host can see your reply."}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
