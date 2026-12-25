// AUTHORED-BY Claude Opus 5.6

import { type CalendarEvent, calendarIO } from "../src/apps/calendar/lib/model";
import { CalendarSharingAdapter } from "../src/apps/calendar/state/sharing";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { ALICE, createWacPod, ROOT, type Sent } from "./forms-pod";

export const READER = DEMO_WEBID;
export const OWN = DEMO_ROOT;
export const THEIRS = `${ROOT}calendar/`;
export type SolidSession = Extract<PodSession, { mode: "solid" }>;

/**
 * Two people on two servers. The reader keeps the demo's calendars in their own pod; Alice's pod
 * enforces who may do what. Requests to Alice's pod carry the reader's account only for addresses
 * the reader agreed to, as in the signed-in session.
 */
export async function twoPeople(now = Date.UTC(2026, 10, 1, 12)) {
  const mine = createDemoPod({ root: OWN, seed: await buildDemoSeed(now), now: () => now });
  const theirs = createWacPod();
  await theirs.ready;
  const alice = calendarIO(theirs.as(ALICE), ROOT);
  const granted = new Set<string>();
  const grants: string[] = [];
  const hooks: {
    /** Answers, delays or fails one of the reader's requests before it reaches a pod. */
    intercept?: (method: string, url: string) => Promise<Response | undefined> | undefined;
  } = {};
  const sent: Sent[] = [];
  const send: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = request?.url ?? String(input);
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const agreed = [...granted].some((at) => (at.endsWith("/") ? url.startsWith(at) : url === at));
    const who = url.startsWith(OWN) || agreed ? READER : undefined;
    sent.push({ who, method, url, init: init ?? {} });
    const answer = await hooks.intercept?.(method, url);
    if (answer) return answer;
    if (url.startsWith(OWN)) return mine.fetch(input, init);
    const headers = init?.headers ?? request?.headers;
    return theirs.as(who)(url, {
      ...init,
      method,
      ...(headers ? { headers } : {}),
      ...(request?.body ? { body: await request.text() } : {}),
    });
  };
  /** A new sign-in, with nothing agreed to yet. */
  const session = (): SolidSession => ({
    mode: "solid",
    webId: READER,
    displayName: "Robin",
    storageUrl: OWN,
    fetch: send,
    publicFetch: (input, init) => send(input, init),
    subscribe: (listener) => mine.subscribe(listener),
    grantResource: async (url) => {
      grants.push(url);
      granted.add(url);
      return { revoke: () => granted.delete(url) } as never;
    },
  });
  /** One of Alice's calendars, shared with the reader (or with everyone) in this role. */
  const calendar = async (
    slug: string,
    title: string,
    events: Record<string, CalendarEvent>,
    share?: "viewer" | "editor" | "link",
  ) => {
    const url = `${THEIRS}${slug}.ttl`;
    const folder = `${THEIRS}${slug}/`;
    await alice.saveCalendar(url, { title }, { create: true });
    for (const [name, event] of Object.entries(events))
      await alice.saveEvent(`${folder}${name}.ttl`, event, { create: true });
    const adapter = new CalendarSharingAdapter(theirs.session(), folder);
    await adapter.load(url, new AbortController().signal);
    if (share === "link") await adapter.setGeneral(url, { mode: "link", role: "viewer" });
    else if (share) await adapter.setPerson(url, READER, share);
    return { url, folder, adapter };
  };
  return { mine, theirs, alice, session, calendar, granted, grants, sent, hooks };
}
