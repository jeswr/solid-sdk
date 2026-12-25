// AUTHORED-BY Claude Opus 5.6
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import type { PersonWithoutAccount } from "@jeswr/suite-ui";

/** Who is invited, as far as a form needs to know them. */
export type FormGuest = { [Key in "webId" | "displayName"]?: InviteeData[Key] | undefined };

/**
 * A new event as far as it has been written, kept for this tab until it is saved or discarded. A
 * reload loses what a form holds, and so does a phone that closes the page to open its camera.
 */
export interface KeptForm {
  /** The address the event will have, so that saving it again never makes a second one. */
  id: string;
  template: { [Key in keyof Invitation]?: Invitation[Key] | undefined };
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

export function keepForm(webId: string, form: KeptForm | undefined): void {
  try {
    if (form) sessionStorage.setItem(PREFIX + webId, JSON.stringify(form));
    else sessionStorage.removeItem(PREFIX + webId);
  } catch {
    // Storage can be full or blocked; the form is still on screen.
  }
}

export function keptForm(webId: string): KeptForm | undefined {
  try {
    const { id, template, invitees, send, toEmail, untouched }: KeptForm = JSON.parse(
      sessionStorage.getItem(PREFIX + webId) as string,
    );
    if (!Array.isArray(invitees)) return undefined;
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
      ...(send === false && { send }),
      ...(Array.isArray(toEmail) && { toEmail }),
      ...(untouched === true && { untouched }),
    };
  } catch {
    // None is kept, it can't be read, or storage is blocked.
    return undefined;
  }
}
