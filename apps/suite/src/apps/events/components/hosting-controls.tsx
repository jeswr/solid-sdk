// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { Duty, EventData, HostingActionData } from "@jeswr/solid-events";
import { currentDate, dayKey } from "@jeswr/solid-events";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
  Label,
  toast,
} from "@jeswr/suite-ui";
import { CalendarDays, MapPin } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { shortWebId } from "@/lib/profile/display-name";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { period, zone } from "../lib/format";
import { hostingDrafts, type TypedFields } from "../lib/hosting-drafts";
import { repeatText } from "../lib/repeat-text";
import { sessionGuard } from "../lib/reply-session";
import { type Contacts, useContacts } from "../state/contacts";

export const dutyName: Record<Duty, string> = {
  edit: "Edit details",
  guest: "Suggest guests",
  notice: "Write notices",
  skip: "Skip a date",
  cancel: "Cancel the event",
};
export const detailName: Record<string, string> = {
  name: "Name",
  description: "Description",
  location: "Place",
  address: "Address",
  times: "Start and end",
};
/** A path-based pod can share a hostname with everyone else at the event.
 * Use the visible pod name locally, without fetching a proposed WebID. */
export function accountLabel(webId: string) {
  const site = shortWebId(webId);
  const slug = /^https:\/\/[^/]+\/([a-zA-Z0-9._-]+)\/profile\/card#me$/.exec(webId)?.[1];
  return slug ? `${slug} · ${site}` : site;
}
export function nameOf(contacts: Contacts, webId: string) {
  return contacts.people.find((c) => c.webId === webId)?.displayName || accountLabel(webId);
}

export function useWriting(session: PodSession, url: string) {
  const active = useMemo(() => sessionGuard(session), [session]);
  const drafts = useMemo(() => hostingDrafts(session.webId, url), [session.webId, url]);
  const [entries, setEntries] = useState(
    () => new Map(drafts.read().map(({ turn, fields }) => [turn, fields])),
  );
  const current = useRef(entries);
  const [temporary, setTemporary] = useState(false);
  const change = useCallback(
    (turn: string, patch?: TypedFields) => {
      if (!active()) return;
      const next = new Map(current.current);
      if (patch) next.set(turn, { ...next.get(turn), ...patch });
      else next.delete(turn);
      current.current = next;
      setEntries(next);
      if (!drafts.write(turn, next.get(turn))) setTemporary(true);
    },
    [active, drafts],
  );
  useEffect(() => {
    if (temporary) return warnBeforeLeaving();
    if (entries.size) return warnBeforeLeaving(undefined, { within: "/events" });
  }, [temporary, entries]);
  return { entries, change, temporary };
}
export type Writing = ReturnType<typeof useWriting>;
export function CopyButton({
  label,
  value,
  describedBy,
}: {
  label: string;
  value: string;
  describedBy?: string;
}) {
  const [fallback, setFallback] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-describedby={describedBy}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast("Copied");
            setFallback(false);
          } catch {
            setFallback(true);
          }
        }}
      >
        {label}
      </Button>
      {fallback && (
        <label className="ev-host-field">
          Select and copy this text
          <textarea
            aria-describedby={describedBy}
            readOnly
            rows={3}
            value={value}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
    </>
  );
}
export function Unsent({ writing, visible = [] }: { writing: Writing; visible?: string[] }) {
  const rows = [...writing.entries].filter(([turn]) => !visible.includes(turn));
  const [discard, setDiscard] = useState<string>();
  return (
    <>
      {writing.temporary && (
        <p className="ev-error" role="alert">
          This browser can’t keep your writing. Copy it before leaving or signing out.
        </p>
      )}
      {rows.length > 0 && (
        <section className="ev-panel" aria-label="Unsent writing">
          <h2>Unsent writing</h2>
          <p className="ev-muted">Only in this tab. Copy anything you need before signing out.</p>
          {rows.map(([turn, fields]) => {
            const text = Object.values(fields).filter(Boolean).join("\n");
            return (
              <div key={turn} className="ev-host-stack">
                <p dir="auto" className="ev-description">
                  {text || "Empty draft"}
                </p>
                <div className="ev-actions">
                  <CopyButton label="Copy draft" value={text} />
                  <Button size="sm" variant="ghost" onClick={() => setDiscard(turn)}>
                    Discard draft
                  </Button>
                </div>
              </div>
            );
          })}
        </section>
      )}
      <Confirmation
        action={
          discard
            ? {
                title: "Discard draft",
                body: "This removes your unsent writing from this tab.",
                confirm: () => writing.change(discard),
                danger: true,
              }
            : undefined
        }
        close={() => setDiscard(undefined)}
      />
    </>
  );
}

export interface Question {
  title: string;
  body: ReactNode;
  confirm(): void;
  danger?: boolean;
}
export function Confirmation({
  action,
  close,
  blocked = false,
}: {
  action: Question | undefined;
  close(): void;
  blocked?: boolean;
}) {
  const restore = useRef<HTMLElement | null>(null);
  return (
    <AlertDialog
      open={!!action}
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <AlertDialogContent
        className="ev-dialog"
        onOpenAutoFocus={() => {
          restore.current = document.activeElement as HTMLElement;
        }}
        onCloseAutoFocus={(e) => {
          if (restore.current?.isConnected) {
            e.preventDefault();
            restore.current.focus();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{action?.title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="ev-host-stack">{action?.body}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Go back</AlertDialogCancel>
          <AlertDialogAction
            disabled={blocked}
            variant={action?.danger ? "destructive" : "default"}
            onClick={() => action?.confirm()}
          >
            {action?.title}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function AccountField({
  session,
  label,
  value,
  change,
  exclude = [],
  disabled = false,
}: {
  session: PodSession;
  label: string;
  value: string;
  change(value: string): void;
  exclude?: readonly string[];
  disabled?: boolean;
}) {
  const id = useId();
  const [used, setUsed] = useState(false);
  const contacts = useContacts(session, used);
  const choices = contacts.people
    .filter(
      (c) =>
        !exclude.includes(c.webId) &&
        c.webId !== value &&
        (!value || `${c.displayName} ${c.webId}`.toLowerCase().includes(value.toLowerCase())),
    )
    .slice(0, 5);
  return (
    <div className="ev-host-field">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="Name or https://…"
        value={value}
        onFocus={() => setUsed(true)}
        onChange={(e) => change(e.target.value)}
      />
      {used && !!choices.length && (
        <fieldset className="ev-actions" aria-label="Choose from Contacts">
          {choices.map((person) => (
            <Button
              size="sm"
              type="button"
              key={person.webId}
              variant="secondary"
              disabled={disabled}
              onClick={() => change(person.webId)}
            >
              {person.displayName || shortWebId(person.webId)}
            </Button>
          ))}
        </fieldset>
      )}
      {used && contacts.status === "error" && (
        <p className="ev-muted">Couldn’t load Contacts. Paste the full WebID.</p>
      )}
      {value.startsWith("https://") && (
        <p className="ev-muted" dir="ltr">
          <bdi>{value}</bdi>
        </p>
      )}
    </div>
  );
}

export function EventFacts({ event }: { event: EventData }) {
  const date = currentDate(event);
  const repeat = repeatText(event, true);
  return (
    <div className="ev-host-stack">
      <ul className="ev-facts">
        <li>
          <CalendarDays size={18} aria-hidden="true" />
          <span>
            {period(date)} {zone(date.startDate)}
            {repeat && (
              <>
                <br />
                {repeat}
              </>
            )}
          </span>
        </li>
        {(event.location || event.address) && (
          <li>
            <MapPin size={18} aria-hidden="true" />
            <span>
              {event.location && <bdi>{event.location}</bdi>}
              {event.location && event.address && <br />}
              {event.address && <bdi>{event.address}</bdi>}
            </span>
          </li>
        )}
      </ul>
      {event.description && (
        <p className="ev-description" dir="auto">
          {event.description}
        </p>
      )}
    </div>
  );
}

export function ActionValue({
  data,
  contacts,
}: {
  data: HostingActionData;
  contacts?: Contacts | undefined;
}) {
  const account = (webId: string) => (contacts ? nameOf(contacts, webId) : webId);
  return (
    <div className="ev-host-value">
      {data.actionDay && <span>{dayKey(data.actionDay)} · </span>}
      {data.startDate && (
        <span>
          {period({ startDate: data.startDate, endDate: data.endDate })} {zone(data.startDate)}
        </span>
      )}
      {data.suggestedGuest && <bdi>{account(data.suggestedGuest)}</bdi>}
      {data.recipient && (
        <span>
          <bdi>{account(data.recipient)}</bdi> ·{" "}
        </span>
      )}
      {data.name && <bdi>{data.name}</bdi>}
      {data.actionText !== undefined ? (
        <bdi>{data.actionText || "Empty"}</bdi>
      ) : (
        !data.name && !data.startDate && !data.suggestedGuest && <span>None</span>
      )}
      {data.allowedActions && (
        <p>{data.allowedActions.map((a) => dutyName[a as Duty]).join(", ")}</p>
      )}
    </div>
  );
}
export function Difference({
  before,
  after,
  contacts,
  beforeLabel = "Before",
  afterLabel = "After",
}: {
  before: HostingActionData;
  after: HostingActionData;
  contacts?: Contacts;
  beforeLabel?: string;
  afterLabel?: string;
}) {
  return (
    <dl className="ev-host-diff">
      <div>
        <dt>{beforeLabel}</dt>
        <dd>
          <ActionValue data={before} contacts={contacts} />
        </dd>
      </div>
      <div>
        <dt>{afterLabel}</dt>
        <dd>
          <ActionValue data={after} contacts={contacts} />
        </dd>
      </div>
    </dl>
  );
}
