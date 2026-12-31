// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { withWriteAccess } from "@jeswr/storage-client";
import { mayOpenAddress } from "@/lib/other-pods/address";
import { withdrawAgreement } from "@/lib/other-pods/agreements";
import { sharedTransport } from "@/lib/other-pods/transport";
import { cleanName } from "@/lib/profile/display-name";
import { decodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { canWriteFromWacAllow } from "../../drive/lib/open-with/docs";
import { CalendarHttpError, calendarIO, malformed } from "../lib/model";
import type { AddedCalendar } from "./added";
import { type CalendarAccount, calendarDocument, eventContainer } from "./repository";
import { type CalendarInfo, calendarColour, type SharedFrom } from "./view";

/** The calendar a link to `/calendar/shared` names, or undefined when it names none. */
export function sharedAddress(ref: string | null): string | undefined {
  try {
    return calendarDocument(decodeRef(ref ?? ""));
  } catch {
    return undefined;
  }
}

/** Longest wait for one answer from someone else's pod. */
export const SHARED_WAIT_MS = 15_000;

/** The link leads somewhere that isn't asked, or to something that is no calendar. */
export class SharedLinkError extends Error {
  constructor(readonly reason: "address" | "wrong") {
    super(reason);
  }
}
/** Refused, and it may open once the reader agrees to use their account there. */
export const isPrivate = (error: unknown) => statusOf(error) === 401;
export const statusOf = (error: unknown): number | undefined => {
  const status = error instanceof Error && "status" in error ? error.status : undefined;
  return typeof status === "number" ? status : undefined;
};

/**
 * What another person's calendar is read and written with: only addresses beside that calendar,
 * and nothing that tells who is reading until they agree to that for the calendar.
 */
export function sharedAccount(
  session: PodSession,
  url: string,
  transport: typeof globalThis.fetch = sharedTransport(session),
): CalendarAccount {
  return {
    webId: session.webId,
    storageUrl: new URL(".", url).href,
    fetch: (input, init) => {
      const wait = AbortSignal.timeout(SHARED_WAIT_MS);
      const signal = init?.signal ? AbortSignal.any([init.signal, wait]) : wait;
      return transport(input, { ...init, signal });
    },
  };
}
/**
 * The addresses a person agrees to: the calendar, and the folder with its events. An agreement to
 * a folder is never kept on the device, as it would cover events that were not there when the
 * person agreed, so a calendar asks once each time the page is loaded.
 */
export const sharedAddresses = (url: string): string[] => [url, eventContainer(url)];

/** Which calendars were opened with which account since the page loaded; never stored. */
const consents = new Set<string>();
const consentKey = ({ webId }: Pick<PodSession, "webId">, url: string) =>
  JSON.stringify([webId, url]);
export const consented = (session: PodSession, url: string) =>
  consents.has(consentKey(session, url));
export const noteConsent = (session: PodSession, url: string) =>
  consents.add(consentKey(session, url));

/** The person took the calendar off their list: what they agreed to for it ends in this page. */
export function withdrawConsent(session: PodSession, url: string): void {
  consents.delete(consentKey(session, url));
  for (const address of sharedAddresses(url)) withdrawAgreement(session, address);
}

/** An answer that says only what everyone may do, without that: `withWriteAccess` then asks. */
function forThisPerson(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    const { headers, status, statusText, url } = response;
    if (!headers.has("wac-allow") || canWriteFromWacAllow(headers.get("wac-allow")) !== undefined)
      return response;
    const rest = new Headers(headers);
    rest.delete("wac-allow");
    return Object.defineProperty(
      new Response(response.body, { status, statusText, headers: rest }),
      "url",
      { value: url },
    );
  };
}

export interface OpenedCalendar {
  calendar: CalendarInfo & { shared: SharedFrom };
  /** The other pod did not say whether this person may change it, as it wasn't told who asks. */
  mayAsk: boolean;
}
/** Opens another person's calendar. Fails with their pod's own status, or a `SharedLinkError`. */
export async function loadSharedCalendar(
  session: PodSession,
  address: string,
  {
    transport,
    known,
    offlineAccess,
  }: {
    transport?: typeof globalThis.fetch | undefined;
    known?: Pick<AddedCalendar, "owner" | "colour" | "title"> | undefined;
    /** A hint for the editor if the saved copy opens without a connection. */
    offlineAccess?: () => boolean | undefined;
  } = {},
): Promise<OpenedCalendar> {
  const url = calendarDocument(address);
  if (!mayOpenAddress(session, url)) throw new SharedLinkError("address");
  if (new URL(url).pathname.endsWith("/")) throw new SharedLinkError("wrong");
  const reader = sharedAccount(session, url, transport);
  const container = eventContainer(url);
  const agreed = consented(session, url);
  const head = createPodScopedFetch(reader.storageUrl, { fetch: reader.fetch })(container, {
    method: "HEAD",
  }).catch((error: unknown) => {
    const last = error instanceof TypeError ? offlineAccess?.() : undefined;
    if (last === undefined) throw error;
    return last;
  });
  /** Whether the person may add to the folder with the events; undefined when it doesn't say. */
  const folderSays = async () => {
    const answer = await head;
    if (typeof answer === "boolean") return answer;
    const { ok, headers } = answer;
    return ok ? canWriteFromWacAllow(headers.get("wac-allow")) : false;
  };
  let documentSays: boolean | undefined;
  const asking = withWriteAccess(forThisPerson(reader.fetch));
  // Some pods answer about a document and never about a folder. The document is asked with the
  // person's account, so only once they agreed to use it there.
  const read: typeof globalThis.fetch = async (input, init) => {
    if (!agreed || (await folderSays()) !== undefined) return reader.fetch(input, init);
    const response = await asking(input, init);
    documentSays = canWriteFromWacAllow(response.headers.get("wac-allow"));
    return response;
  };
  const [item, folder] = await Promise.all([
    calendarIO(read, reader.storageUrl)
      .loadCalendar(url)
      .catch((error: unknown) => {
        throw malformed(error) ? new SharedLinkError("wrong") : error;
      }),
    head,
  ]);
  if (!item) throw new SharedLinkError("wrong");
  const saved = typeof folder === "boolean";
  // Its name without its events would look like a calendar with nothing in it.
  if (!saved && !folder.ok && folder.status !== 404 && folder.status !== 410)
    throw new CalendarHttpError(folder.status, null);
  const may = (await folderSays()) ?? documentSays;
  return {
    calendar: {
      url,
      title: cleanName(item.data.title) ?? known?.title ?? "Calendar",
      colour: known?.colour ?? calendarColour(url, item.data.color),
      etag: item.etag,
      container,
      shared: {
        host: new URL(url).host,
        ...(known?.owner ? { owner: known.owner } : {}),
        // Never offered when the pod says nothing. Saving still reports a refusal.
        canEdit: may ?? false,
        ...(saved ? { savedAccess: true } : {}),
        account: sharedAccount(session, url),
        reader,
      },
    },
    mayAsk: may === undefined && !agreed && session.mode === "solid",
  };
}

/** Why a calendar on the list has no events to show, in a few words for the sidebar. */
export function sharedProblem(error: unknown): string {
  if (error instanceof SharedLinkError)
    return error.reason === "address"
      ? "Its address can't be opened"
      : "It is no longer a calendar";
  const status = statusOf(error);
  if (status === 401) return "Private";
  if (status === 403) return "No longer shared with you";
  if (status === 404 || status === 410) return "It isn't there any more";
  return "Can't be reached right now";
}

/** A change to someone else's calendar that was not saved, with the reason in plain words. */
export class SharedSaveError extends Error {
  readonly status: number | undefined;
  constructor(
    { title, shared }: Pick<CalendarInfo, "title" | "shared">,
    override readonly cause: unknown,
    offline: boolean,
  ) {
    const status = statusOf(cause);
    super(
      offline
        ? `You're offline. Changes to ${title} need a connection to reach everyone. Save again to keep your change on this device and send it when you're back online.`
        : status === 401 || status === 403
          ? `${shared?.owner ?? shared?.host} doesn't let you change ${title}.`
          : status === 412 || status === 409
            ? "Someone changed this event since you opened it. Open it again to see the latest version."
            : status === undefined
              ? `Couldn't reach ${shared?.host}. Check your connection and try again.`
              : `${shared?.host} didn't save the change. Try again later.`,
    );
    this.name = "SharedSaveError";
    this.status = status;
  }
}
