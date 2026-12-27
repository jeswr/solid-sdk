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
import { type ReplyDraft, replySession, sessionGuard } from "../lib/reply-session";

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

interface RsvpProps {
  event: Invitation;
  fetch: typeof globalThis.fetch;
  session?: PodSession | undefined;
  /** Read the event as it is now, and show it. */
  again?: (() => Promise<Invitation>) | undefined;
  onReply(reply: Reply, answered: Invitation): void;
  /** The organiser adding themselves to their own event. */
  own?: boolean;
}

export function RsvpPanel(props: RsvpProps) {
  return <ReplyForm key={receiptKey(props.session?.webId, props.event.url)} {...props} />;
}

function ReplyForm({ event, fetch, session, again, onReply, own = false }: RsvpProps) {
  const id = useId();
  const [{ device, active, receipt, held }] = useState(() => {
    const device = replySession(session?.webId);
    const active = sessionGuard(session);
    const receipt = active() ? readReceipt(session?.webId, event.url) : undefined;
    const draft = active() ? device.unsent.get(event.url) : undefined;
    // A different anonymous guest may have replied on this device.
    const held = !session && receipt?.guestKey && receipt.guestKey !== draft?.guestKey ? undefined : draft;
    return { device, active, receipt, held };
  });
  const [draft, setDraft] = useState<ReplyDraft>(() => held ?? {
    response: receipt?.response ?? RSVP_RESPONSE.yes,
    name: receipt?.displayName ?? session?.displayName ?? "",
    extra: String(receipt?.additionalGuests ?? 0),
    comment: receipt?.comment ?? "",
    guestKey: receipt?.guestKey ?? crypto.randomUUID(),
  });
  const { response, name, extra, comment } = draft;
  const [sent, setSent] = useState(receipt?.response);
  const [sending, setSending] = useState(false);
  const [unsent, setUnsent] = useState(Boolean(held));
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  function edit(change: Partial<ReplyDraft>) {
    if (!active()) return;
    const next = { ...draft, ...change };
    device.unsent.set(event.url, next);
    setDraft(next);
  }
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
            if (sending || !active()) return;
            const reply: RsvpData = {
              event: entities.Event.subject(event.url),
              ...(session ? { agent: session.webId } : {}),
              displayName: name.trim(),
              guestKey: draft.guestKey,
              response,
              additionalGuests: response === RSVP_RESPONSE.yes ? Number(extra || 0) : 0,
              comment: comment.trim(),
              repliedAt: new Date(),
            };
            // Keep raw fields through navigation or an account switch. Only a confirmed
            // send of this exact draft can clear it. Later edits belong to the next reply.
            device.unsent.set(event.url, draft);
            setSending(true);
            const canFinish = () =>
              active() || (!device.ended && !live.current && session?.resume?.() === true);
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
                if (live.current) setSending(false);
                if (!result) {
                  if (!active()) return;
                  if (live.current) setUnsent(true);
                  toast.warning(
                    "Your reply wasn't sent, because the host has just changed this event. Check the details, then send it.",
                  );
                  return;
                }
                if (device.unsent.get(event.url) === draft) device.unsent.delete(event.url);
                if (live.current) {
                  setUnsent(device.unsent.has(event.url));
                  setSent(response);
                }
                onReply(result.result, result.now);
                if (!active()) return;
                if (result.saved)
                  toast.success(own ? "You're on the list" : "Your reply has been sent");
                else
                  toast.warning(
                    "Your reply was sent, but this device couldn't save it. It may be missing when you return.",
                  );
              },
              (error: unknown) => {
                if (!active()) return;
                if (live.current) {
                  setSending(false);
                  setUnsent(true);
                }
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
                onClick={() => edit({ response: value })}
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
              onChange={(e) => edit({ name: e.target.value })}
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
                onChange={(e) => edit({ extra: e.target.value })}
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
              onChange={(e) => edit({ comment: e.target.value })}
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
