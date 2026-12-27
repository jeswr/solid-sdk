// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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
  showsGuestList,
} from "@jeswr/solid-events";
import { withJournalLock } from "@jeswr/solid-offline/journal";
import { Button, Input, Label, Textarea, toast } from "@jeswr/suite-ui";
import { Check, CircleHelp, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { moment } from "../lib/format";
import {
  planChange,
  planOf,
  readReceipt,
  receiptKey,
  responseText,
  writeReceipt,
} from "../lib/invitations";
import { replySession } from "../lib/reply-session";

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

export function RsvpPanel({
  event,
  fetch,
  session,
  again,
  onReply,
  own = false,
}: {
  event: Invitation;
  fetch: typeof globalThis.fetch;
  session?: PodSession | undefined;
  /** Read the event as it is now, and show it. */
  again?: (() => Promise<Invitation>) | undefined;
  onReply(reply: Reply, answered: Invitation): void;
  /** The organiser adding themselves to their own event. */
  own?: boolean;
}) {
  const id = useId();
  const [response, setResponse] = useState<RsvpData["response"]>(RSVP_RESPONSE.yes);
  const [sent, setSent] = useState<RsvpData["response"]>();
  const [sending, setSending] = useState(false);
  const [unsent, setUnsent] = useState(false);
  const [name, setName] = useState(session?.displayName ?? "");
  const [extra, setExtra] = useState("0");
  const [comment, setComment] = useState("");
  const guestKey = useRef<string>(crypto.randomUUID());
  const revision = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const receipt = readReceipt(session?.webId, event.url);
    if (receipt?.guestKey) guestKey.current = receipt.guestKey;
    if (receipt?.response) {
      setResponse(receipt.response);
      setSent(receipt.response);
    }
    if (receipt?.displayName !== undefined) setName(receipt.displayName);
    if (receipt?.additionalGuests !== undefined) setExtra(String(receipt.additionalGuests));
    if (receipt?.comment !== undefined) setComment(receipt.comment);
    const draft = replySession(session?.webId).unsent.get(event.url);
    setUnsent(Boolean(draft));
    if (draft) {
      guestKey.current = receipt?.guestKey ?? draft.guestKey;
      setResponse(draft.response);
      setName(draft.name);
      setExtra(draft.extra);
      setComment(draft.comment);
    }
    return () => {
      live.current = false;
      ++revision.current;
    };
  }, [event.url, session?.webId]);
  const closed = event.eventStatus !== EVENT_STATUS.scheduled || event.publication !== "published";
  const over = (event.endDate ?? event.startDate) < new Date();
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
            const device = replySession(session?.webId);
            setSending(true);
            // Moving to another page ends this form, not the reply. The shell can still finish
            // a requested save after closing the app, but never after an account change.
            const current = () => live.current && generation === revision.current;
            const keepIfClosed = () => {
              if (!current())
                device.unsent.set(event.url, {
                  response,
                  name,
                  extra,
                  comment,
                  guestKey: reply.guestKey ?? guestKey.current,
                });
            };
            const canFinish = () =>
              !device.ended &&
              (session?.active?.() !== false || (!live.current && session.resume?.() === true));
            const send = async () => {
              if (!canFinish()) return;
              const now = (await again?.()) ?? event;
              if (needsAnotherLook(event, now) || !canFinish()) return;
              // Tabs that opened the same invitation before either sent a reply now share a key.
              const key = readReceipt(session?.webId, event.url)?.guestKey;
              if (key) reply.guestKey = key;
              const result = await appendRsvp(
                async (input, init) => {
                  const response = await fetch(input, init);
                  if (response.status === 403) throw Object.assign(new Error(), { status: 403 });
                  return response;
                },
                now,
                reply,
              );
              if (!canFinish()) return;
              const saved = writeReceipt(session?.webId, now.url, reply, now);
              return { result, now, saved };
            };
            void withJournalLock(receiptKey(session?.webId, event.url), send).then(
              (result) => {
                if (!canFinish()) return;
                if (current()) setSending(false);
                if (!result) {
                  keepIfClosed();
                  toast.warning(
                    "Your reply wasn't sent, because the host has just changed this event. Check the details, then send it.",
                  );
                  return;
                }
                device.unsent.delete(event.url);
                if (current()) {
                  setUnsent(false);
                  setSent(response);
                }
                onReply(result.result, result.now);
                if (result.saved)
                  toast.success(own ? "You're on the list" : "Your reply has been sent");
                else
                  toast.warning(
                    "Your reply was sent, but this device couldn't save it. It may be missing when you return.",
                  );
              },
              (error: unknown) => {
                if (!canFinish()) return;
                if (current()) setSending(false);
                keepIfClosed();
                toast.error(
                  (error as { status?: number }).status === 403
                    ? "You don't have access. Your reply wasn't sent."
                    : "Couldn't send your reply. Check your connection and try again.",
                );
              },
            );
          }}
        >
          {unsent && <p role="status">Unsent reply. Check the details before sending.</p>}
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
