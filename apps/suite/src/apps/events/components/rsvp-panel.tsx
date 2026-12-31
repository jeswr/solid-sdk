// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  appendRsvp,
  dayDate,
  EVENT_STATUS,
  entities,
  guestListAvailable,
  type Invitation,
  onDate,
  publicName,
  type Reply,
  RSVP_RESPONSE,
  type RsvpData,
  repeatOf,
  showsGuestList,
  validateHostedEvent,
} from "@jeswr/solid-events";
import { withJournalLock } from "@jeswr/solid-offline/journal";
import { Button, Input, Label, Textarea, toast } from "@jeswr/suite-ui";
import { Check, CircleHelp, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { moment } from "../lib/format";
import {
  type Answers,
  answerOn,
  dateOn,
  dayText,
  firstDate,
  keepAnswer,
  planChange,
  planOf,
  readAnswers,
  receiptKey,
  responseText,
} from "../lib/invitations";
import {
  keepReplyDrafts,
  type ReplyDraft,
  type ReplyDrafts,
  readReplyDrafts,
  replyDraftKey,
} from "../lib/reply-drafts";
import { replySession, sessionGuard } from "../lib/reply-session";
import { TeamConsent } from "./team-consent";

const RESPONSES = [
  [RSVP_RESPONSE.yes, Check],
  [RSVP_RESPONSE.maybe, CircleHelp],
  [RSVP_RESPONSE.no, X],
] as const;

/** Whether others can see an answer to this event. */
const seenByOthers = (event: Invitation) => guestListAvailable(event) || showsGuestList(event);
// Team consent covers this invitation, its schedule, and these exact accounts.
// Keep private replies on the same recheck path as shared ones.
function audience(e: Invitation) {
  return JSON.stringify([
    e.url,
    e.organizer,
    e.visibility,
    e.guestListVisible,
    e.teamVersion,
    [...(e.coHosts ?? [])].sort(),
    e.startDate,
    e.endDate,
    e.repeats,
    e.timeZone,
    e.rsvpDeadline,
    (e.skippedDates ?? []).map((d) => +d).sort(),
  ]);
}
/** Whether the event changed so much while it was open that an answer to it may not be meant. */
const needsAnotherLook = (shown: Invitation, now: Invitation, day?: string) =>
  (shown.url.includes("/hosted/events/") && audience(shown) !== audience(now)) ||
  (seenByOthers(now) && !seenByOthers(shown)) ||
  now.eventStatus !== shown.eventStatus ||
  now.publication !== shown.publication ||
  (day && (!repeatOf(now) || dateOn(now, day)?.skipped !== false)) ||
  planChange(planOf(shown), now, new Date(), day) !== undefined;

// appendRsvp returns the key hash the host sees. The next reply needs the original key.
const receiptOf = (reply: RsvpData, { url, receivedAt }: Reply): Reply => ({
  ...reply,
  url,
  ...(receivedAt && { receivedAt }),
});

const keyIn = ({ all, dates }: Answers) =>
  [all, ...dates.values()].find((one) => one?.guestKey)?.guestKey;

interface RsvpProps {
  event: Invitation;
  /** The picked date of an event that repeats; without it, the one that is on or comes next. */
  day?: string | undefined;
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

function ReplyForm({ event, day: picked, fetch, session, again, onReply, own = false }: RsvpProps) {
  const id = useId();
  const note = useRef<HTMLTextAreaElement>(null);
  const [sending, setSending] = useState(false);
  const hosted = event.url.includes("/hosted/events/");
  const { disabled: disconnected } = useNeedsConnection();
  const offline = hosted && disconnected && session?.mode !== "demo";
  const [consent, agree] = useState<string>();
  const date = useMemo(() => {
    const first = firstDate(event);
    return first && picked ? (dateOn(event, picked) ?? first) : first;
  }, [event, picked]);
  const day = date?.day;
  const guestKey = useRef<string>("");
  const [device] = useState(() => replySession(session?.webId));
  const [active] = useState(() => sessionGuard(session));
  const live = useRef(true);
  const [answers, setAnswers] = useState<Answers>({ all: undefined, dates: new Map() });
  const draftKey = replyDraftKey(session?.webId, event.url);
  const [drafts, setDrafts] = useState<ReplyDrafts>(new Map());
  const latest = useRef(drafts);
  const [temporary, setTemporary] = useState(false);
  useEffect(() => {
    if (sending || temporary) return warnBeforeLeaving();
    if (drafts.size) return warnBeforeLeaving(undefined, { within: "/events" });
  }, [sending, temporary, drafts.size]);
  // The first confirmed reply identifies this guest for every date in every tab.
  // Keep the fields from this tab, even when another tab supplied the key.
  const syncAnswers = useCallback(() => {
    const kept = readAnswers(session?.webId, event.url);
    setAnswers(kept);
    const key = keyIn(kept);
    if (key && key !== guestKey.current) {
      guestKey.current = key;
      if (latest.current.size) setTemporary(!keepReplyDrafts(draftKey, key, latest.current));
    }
    return guestKey.current;
  }, [draftKey, event.url, session?.webId]);
  useEffect(() => {
    live.current = true;
    const old = active() ? readReplyDrafts(draftKey) : undefined;
    latest.current = old?.drafts ?? new Map();
    setDrafts(latest.current);
    setTemporary(false);
    setSending(false);
    guestKey.current = old?.guestKey ?? "";
    syncAnswers();
    guestKey.current ||= crypto.randomUUID();
    const address = receiptKey(session?.webId, event.url);
    const changed = ({ key }: StorageEvent) => {
      if (!key || key === address || key.startsWith(`${address}#`)) syncAnswers();
    };
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener("storage", changed);
      live.current = false;
    };
  }, [active, draftKey, event.url, session?.webId, syncAnswers]);

  // Keep the last confirmed answer separate from each date's unfinished edits.
  const receipt = answerOn(answers, day);
  const sent = receipt?.response;
  const answered = day && answers.dates.has(day) ? "one" : "every";
  const draft = drafts.get(day);
  const initial: ReplyDraft = {
    response: sent ?? RSVP_RESPONSE.yes,
    scope: answered,
    name:
      receipt?.displayName ??
      answers.dates.values().next().value?.displayName ??
      session?.displayName ??
      "",
    extra: String(receipt?.additionalGuests ?? 0),
    comment: receipt?.comment ?? "",
    ...(hosted && { sharedName: "" }),
  };
  const { response, scope, name, extra, comment, sharedName = "" } = draft ?? initial;
  const question = JSON.stringify([audience(event), day, scope, response]);
  const team = hosted && !!session && !!again && !!event.teamVersion && !!event.coHosts?.length;
  const sharing = team && !offline && consent === question;
  useEffect(() => {
    if (offline || consent !== question) agree(undefined);
  }, [consent, question, offline]);
  const remember = (next: ReplyDrafts) => {
    latest.current = next;
    setDrafts(next);
    setTemporary(!keepReplyDrafts(draftKey, guestKey.current, next) && next.size > 0);
  };
  const edit = (patch: Partial<ReplyDraft>) => {
    if (!active()) return;
    const next = new Map(latest.current);
    const edited = { ...(next.get(day) ?? initial), ...patch };
    // While a reply is in flight, even changing back can be a new, unsent edit.
    if (
      !sending &&
      Object.entries(initial).every(([key, value]) => edited[key as keyof ReplyDraft] === value)
    )
      next.delete(day);
    else next.set(day, edited);
    remember(next);
  };
  const discard = (sent: ReplyDraft) => {
    if (latest.current.get(day) !== sent) return;
    const next = new Map(latest.current);
    next.delete(day);
    remember(next);
  };
  /** The form can go before the POST finishes. Only finish its draft if it hasn't been changed,
   * discarded or cleared since. */
  const discardKept = (sent: ReplyDraft) => {
    const kept = readReplyDrafts(draftKey);
    if (!kept || JSON.stringify(kept.drafts.get(day)) !== JSON.stringify(sent)) return;
    kept.drafts.delete(day);
    keepReplyDrafts(draftKey, kept.guestKey, kept.drafts);
  };
  const closed = event.eventStatus !== EVENT_STATUS.scheduled || event.publication !== "published";
  const { endDate, startDate, rsvpDeadline } = date ? onDate(event, date) : event;
  const elsewhere = event.repeats && !date;
  const over = !elsewhere && (endDate ?? startDate) < new Date();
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
            if (sending || !active() || offline) return;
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
              ...(sharing &&
                event.teamVersion && {
                  sharedWithTeam: event.teamVersion,
                  ...(publicName(sharedName) && { sharedName: publicName(sharedName) as string }),
                }),
            };
            // Keep the raw fields through navigation or an account switch. Only a confirmed
            // send of this exact draft can clear it. Later edits belong to the next reply.
            const submitted = draft ?? initial;
            if (!draft) remember(new Map(latest.current).set(day, submitted));
            // A persistent failure must leave the button clear for retry. Replace that
            // message when the retry succeeds, even if the guest has changed dates.
            const notice = { id: `${id}-reply`, position: "top-center" } as const;
            setSending(true);
            agree(undefined);
            const canFinish = () =>
              active() || (!device.ended && !live.current && session?.resume?.() === true);
            const send = async () => {
              if (!canFinish()) return;
              const now = hosted ? event : ((await again?.()) ?? event);
              if (needsAnotherLook(event, now, about) || !canFinish()) return;
              // Only the first reply has to wait for another tab: from then on both know the
              // key, and the times on the replies say which one is the last.
              const known = keyIn(readAnswers(session?.webId, event.url));
              return known
                ? post(now)
                : withJournalLock(receiptKey(session?.webId, event.url), () => post(now));
            };
            const post = async (now: Invitation) => {
              if (!canFinish()) return;
              if (hosted) {
                if (
                  !session ||
                  !again ||
                  (session.mode !== "demo" && !navigator.onLine) ||
                  !active()
                )
                  return;
                now = await again();
                if (!active() || needsAnotherLook(event, now, about)) return;
                validateHostedEvent(now, event.organizer);
              }
              // Tabs that opened the same invitation before either sent a reply now share a key.
              const shared =
                (live.current && syncAnswers()) || keyIn(readAnswers(session?.webId, event.url));
              if (shared) reply.guestKey = shared;
              const result = await appendRsvp(
                async (input, init) => {
                  if (
                    hosted &&
                    (!active() ||
                      String(input) !== new URL("rsvps/", event.url).href ||
                      init?.method !== "POST")
                  )
                    throw new Error("Couldn’t confirm the reply address.");
                  const response = await fetch(input, init);
                  if (response.status === 403) throw Object.assign(new Error(), { status: 403 });
                  return response;
                },
                now,
                reply,
              );
              if (!canFinish()) return;
              const confirmed = receiptOf(reply, result);
              return { result, now, confirmed, saved: keepAnswer(session?.webId, confirmed, now) };
            };
            void send().then(
              (sent) => {
                if (!canFinish()) return;
                if (live.current) setSending(false);
                if (!sent) {
                  if (active())
                    toast.warning(
                      "Your reply wasn't sent, because the host has just changed this event. Check the details, then send it.",
                      notice,
                    );
                  return;
                }
                const { result, now, confirmed, saved } = sent;
                if (live.current) {
                  if (saved) syncAnswers();
                  else
                    setAnswers((previous) =>
                      about
                        ? { ...previous, dates: new Map(previous.dates).set(about, confirmed) }
                        : { all: confirmed, dates: new Map() },
                    );
                  // The guest may have switched dates or kept typing while the host responded.
                  discard(submitted);
                } else discardKept(submitted);
                onReply(result, now);
                if (!active()) return;
                if (saved)
                  toast.success(own ? "You're on the list" : "Your reply has been sent", notice);
                else
                  toast.warning(
                    "Your reply was sent, but this device couldn't remember it. It may be missing when you return.",
                    notice,
                  );
              },
              (error: unknown) => {
                if (!active()) return;
                if (live.current) setSending(false);
                toast.error(
                  (error as { status?: number }).status === 403
                    ? "You don't have access. Your reply wasn't sent."
                    : "Couldn't send your reply. Check your connection and try again.",
                  notice,
                );
              },
            );
          }}
        >
          {elsewhere && <p className="ev-muted">Your reply applies to every date.</p>}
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
                    disabled={own && sending}
                    onChange={() => edit({ scope: value })}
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
                type="button"
                disabled={own && sending}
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
              dir="auto"
              id={`${id}-name`}
              value={name}
              readOnly={own && sending}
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
                readOnly={own && sending}
                onChange={(e) => edit({ extra: e.target.value })}
              />
            </div>
          )}
          <div>
            <Label htmlFor={`${id}-comment`}>
              {own ? "Note (optional)" : "Note for the host (optional)"}
            </Label>
            <Textarea
              dir="auto"
              ref={note}
              id={`${id}-comment`}
              maxLength={2000}
              rows={2}
              value={comment}
              readOnly={own && sending}
              onChange={(e) => edit({ comment: e.target.value })}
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
          {team && session ? (
            <TeamConsent
              event={event}
              session={session}
              checked={sharing}
              disabled={sending || offline}
              change={(v) => agree(v ? question : undefined)}
              name={sharedName}
              edit={(sharedName) => edit({ sharedName })}
              response={response}
              when={
                day && scope === "one"
                  ? dayName
                  : event.repeats
                    ? "Every date"
                    : dayText(event.startDate)
              }
            />
          ) : (
            (!own || showsGuestList(event)) && (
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
            )
          )}
          {offline && (
            <p role="status" className="ev-muted">
              You’re offline. Reconnect to check the hosts and send your reply.
            </p>
          )}
          <Button
            type="submit"
            className="ev-full"
            disabled={offline}
            aria-disabled={sending || offline}
          >
            {sending ? "Sending…" : sent ? "Update reply" : own ? "Add me" : "Send reply"}
          </Button>
          {draft && !sending && (
            <div className="ev-kept ev-muted">
              <span role="status">
                {temporary
                  ? "Your changes will be lost if you leave this page."
                  : "Your changes haven't been sent."}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  agree(undefined);
                  if (draft) discard(draft);
                  note.current?.focus();
                }}
              >
                Discard changes
              </Button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
