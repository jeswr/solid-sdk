// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import type { PersonWithoutAccount } from "@jeswr/suite-ui";
import { type DateFields, type RepeatFields, USUAL } from "./forms";

/** Who is invited, as far as a form needs to know them. */
export type FormGuest = { [Key in "webId" | "displayName"]?: InviteeData[Key] | undefined };

/** Keep the controls as typed, including an unfinished time or invalid count. The template only
 * describes the dates and rule that could be read from them. */
interface Schedule {
  start: DateFields;
  end: DateFields;
  deadline: DateFields;
  repeat: RepeatFields;
}

function validSchedule(value: Schedule | undefined) {
  if (!value?.repeat) return false;
  const { choice, every, interval, by, ends, count, until } = value.repeat;
  return (
    [value.start, value.end, value.deadline].every(
      (fields) => typeof fields?.day === "string" && typeof fields.time === "string",
    ) &&
    ["never", "custom", ...Object.keys(USUAL)].includes(choice) &&
    ["day", "week", "month"].includes(every) &&
    ["date", "weekday"].includes(by) &&
    ["never", "until", "count"].includes(ends) &&
    [interval, count, until].every((text) => typeof text === "string")
  );
}

/**
 * A new event as far as it has been written, kept for this tab until it is saved or discarded. A
 * reload loses what a form holds, and so does a phone that closes the page to open its camera.
 */
export interface KeptForm {
  /** The address the event will have, so that saving it again never makes a second one. */
  id: string;
  template: { [Key in keyof Invitation]?: Invitation[Key] | undefined };
  schedule?: Schedule;
  invitees: readonly FormGuest[];
  /** Whether its guests are written to when it is published. */
  send?: boolean;
  /** People without an account to email the link to. */
  toEmail?: readonly PersonWithoutAccount[];
  /** A link filled it in, and the person has changed nothing yet. */
  untouched?: boolean;
}
/** Starts the key, which names its account. `device-storage.ts` has it removed at sign-out. */
const PREFIX = "events:form:";

/** Usually one form. When somebody starts another while a save is still going, the earlier
 * form stays behind it until its own save succeeds. Keep both in the same account key. */
function forms(webId: string): KeptForm[] {
  try {
    const { earlier, ...first } = JSON.parse(sessionStorage.getItem(PREFIX + webId) as string);
    return [first, ...(Array.isArray(earlier) ? earlier : [])].filter(
      (form) => typeof form?.id === "string" && Array.isArray(form.invitees),
    );
  } catch {
    return [];
  }
}

function store(webId: string, [first, ...earlier]: KeptForm[]): boolean {
  try {
    if (first)
      sessionStorage.setItem(
        PREFIX + webId,
        JSON.stringify(earlier.length ? { ...first, earlier } : first),
      );
    else sessionStorage.removeItem(PREFIX + webId);
    return true;
  } catch {
    return false;
  }
}

export function keepForm(webId: string, form: KeptForm | undefined): boolean {
  if (!form) return store(webId, []);
  // The first save may already have failed by the time somebody types in the next form.
  const earlier = forms(webId).filter((kept) => !kept.untouched && kept.id !== form.id);
  return store(webId, [form, ...earlier]);
}

export function forgetForm(webId: string, id: string): void {
  const kept = forms(webId);
  const rest = kept.filter((form) => form.id !== id);
  if (rest.length !== kept.length) store(webId, rest);
}

export function keptForm(webId: string, available?: (id: string) => boolean): KeptForm | undefined {
  const form = forms(webId).find(({ id }) => !available || available(id));
  if (!form) return undefined;
  try {
    const { id, template, invitees, send, toEmail, untouched, schedule } = form;
    const { startDate, endDate, rsvpDeadline, skippedDates, ...rest } = template;
    return {
      id,
      template: {
        ...rest,
        ...(startDate && { startDate: new Date(startDate) }),
        ...(endDate && { endDate: new Date(endDate) }),
        ...(rsvpDeadline && { rsvpDeadline: new Date(rsvpDeadline) }),
        ...(skippedDates && { skippedDates: skippedDates.map((date) => new Date(date)) }),
      },
      invitees,
      ...(schedule && validSchedule(schedule) && { schedule }),
      ...(send === false && { send }),
      ...(Array.isArray(toEmail) && { toEmail }),
      ...(untouched === true && { untouched }),
    };
  } catch {
    // Unreadable template.
    return undefined;
  }
}
