// AUTHORED-BY Claude Opus 5.6
import type { InboxNotification } from "@jeswr/pod-access/notify";
import { EVENT_STATUS, type Invitation, RSVP_RESPONSE } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import {
  type Claim,
  claimOf,
  inOrganisersPod,
  invitedRows,
  MAX_KNOWN,
  offeredEvent,
  readKnown,
  readReceipt,
  remember,
  responseText,
  senderText,
  setHidden,
  writeReceipt,
} from "../../src/apps/events/lib/invitations";
import { type Invited, useInvited } from "../../src/apps/events/state/invited";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, deferred, h, mount } from "../drive-ui-dom";

// A public address: the inbox transport needs a DNS-pinned resolver for host names outside a browser.
const STORAGE = "https://8.8.4.4/";
const ME = `${STORAGE}profile#me`;
const HOST = "https://host.example/";
const event = (id: string, patch: Partial<Invitation> = {}): Invitation => ({
  url: `${HOST}events/${id}/index.ttl`,
  etag: '"a"',
  name: `Event ${id}`,
  startDate: new Date("2027-02-01T18:00:00Z"),
  organizer: `${HOST}me`,
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "invitees",
  guestListVisible: false,
  publication: "published",
  created: new Date(),
  modified: new Date(),
  ...patch,
});
const now = new Date("2027-01-01T12:00:00Z");
beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("takes only another pod's event document from an offer", () => {
  const url = event("a").url;
  expect(offeredEvent(`${url}#it`, STORAGE)).toBe(url);
  for (const bad of [
    undefined,
    "",
    "not a url",
    "javascript:alert(1)",
    `${url}?next=https://evil.example/`,
    "https://user:pass@host.example/events/a/index.ttl",
    `${HOST}chat/rooms/lunch/index.ttl#it`,
    `${HOST}events/a/`,
    `${STORAGE}events/a/index.ttl`,
    `${HOST}events/a/${"x".repeat(2000)}`,
  ])
    expect(offeredEvent(bad, STORAGE)).toBeUndefined();
});
it("keeps each sender's claim apart, so that a second one never replaces the first", () => {
  const offer = (patch: Partial<InboxNotification>) =>
    claimOf(
      {
        url: `${STORAGE}inbox/1`,
        types: [],
        object: event("a").url,
        ...patch,
      } as InboxNotification,
      STORAGE,
    );
  const first = offer({ actor: `${HOST}me`, published: "2027-01-01T10:00:00Z" });
  expect(first?.value).toEqual({
    url: event("a").url,
    sender: `${HOST}me`,
    received: new Date("2027-01-01T10:00:00Z"),
  });
  const nobody = offer({});
  expect(nobody?.value.received).toBeUndefined();
  expect(nobody?.key).not.toBe(first?.key);
  expect(offer({ object: "https://host.example/" })).toBeNull();
});
it("names the host only when the event is in the organiser's own pod", () => {
  expect(inOrganisersPod(event("a"))).toBe(true);
  expect(inOrganisersPod(event("a", { organizer: "https://other.example/me" }))).toBe(false);
  // Many pods can share one host.
  expect(
    inOrganisersPod({
      url: "https://pods.example/mallory/events/a/index.ttl",
      organizer: "https://pods.example/alice/profile#me",
    }),
  ).toBe(false);
  // Two folders up says nothing about the pod when the event isn't where events are kept. A link
  // to a file at the top of Mallory's pod used to vouch for everyone on the host.
  const alice = "https://pods.example/alice/profile/card#me";
  for (const path of ["mallory/e.ttl", "mallory/x/e.ttl", "mallory/events/e.ttl", "events/e.ttl"])
    expect(inOrganisersPod({ url: `https://pods.example/${path}`, organizer: alice })).toBe(false);
  expect(
    inOrganisersPod({
      url: "https://pods.example/mallory/e.ttl",
      organizer: "https://pods.example/profile/card#me",
    }),
  ).toBe(false);
  // Nor does it when Mallory's pod is itself called "events".
  for (const organizer of [alice, "https://pods.example/alice/#me", "https://pods.example/a/me"])
    expect(inOrganisersPod({ url: "https://pods.example/events/a/index.ttl", organizer })).toBe(
      false,
    );
  for (const profile of ["profile/card#me", "profile#me", "profile/", "card?a=/b#me", "#me"])
    expect(
      inOrganisersPod({
        url: "https://pods.example/alice/events/a/index.ttl",
        organizer: `https://pods.example/alice/${profile}`,
      }),
    ).toBe(true);
});
it("remembers opened invitations for one account, newest first and within a limit", () => {
  remember(ME, event("a", { location: "Kitchen", endDate: new Date("2027-02-01T20:00:00Z") }));
  remember(ME, event("b", { onlineUrl: "https://meet.example/" }));
  remember(ME, event("a", { name: "Renamed" }));
  expect(readKnown(ME).map(({ name, location }) => [name, location])).toEqual([
    ["Renamed", undefined],
    ["Event b", "Online"],
  ]);
  expect(readKnown("https://other.example/me")).toEqual([]);
  // Sign-out clears everything that starts with this prefix.
  expect(localStorage.key(0)).toMatch(`events:reply:${ME}:`);
  for (let index = 0; index < MAX_KNOWN + 5; index++) remember(ME, event(`n${index}`));
  expect(readKnown(ME)).toHaveLength(MAX_KNOWN);
});
it("hides a row and puts it back, opened or not", () => {
  const known = remember(ME, event("a"))[0];
  if (!known) throw new Error("Nothing remembered");
  expect(setHidden(ME, { url: known.url, known }, true)).toMatchObject([{ hidden: true }]);
  expect(setHidden(ME, { url: known.url, known }, false)).toMatchObject([{ hidden: false }]);
  const unopened = { url: event("b").url, known: undefined };
  expect(setHidden(ME, unopened, true)).toHaveLength(2);
  expect(readKnown(ME).find(({ url }) => url === unopened.url)?.hidden).toBe(true);
  expect(setHidden(ME, unopened, false)).toHaveLength(1);
});
it("survives storage that is missing, full or holds something else", () => {
  const key = `events:reply:${ME}:@known`;
  for (const value of ["{", "{}", '[null, {"url":1}, {"url":"a","name":"b","startDate":"x"}]']) {
    localStorage.setItem(key, value);
    expect(readKnown(ME)).toEqual([]);
  }
  localStorage.setItem(
    key,
    JSON.stringify([{ url: "a", name: "b", organizer: "c", startDate: "2027-01-01", endDate: 3 }]),
  );
  expect(readKnown(ME)).toMatchObject([{ endDate: undefined, cancelled: false, hidden: false }]);
  const url = event("a").url;
  for (const value of ["{", "3", "null"]) {
    localStorage.setItem(`events:reply:${ME}:${url}`, value);
    expect(readReceipt(ME, url)).toBeUndefined();
  }
  localStorage.setItem(
    `events:reply:${ME}:${url}`,
    JSON.stringify({ response: "nonsense", additionalGuests: -1, comment: 4 }),
  );
  expect(readReceipt(ME, url)).toEqual({});
  vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  expect(remember(ME, event("a"))[0]?.name).toBe("Event a");
  expect(() =>
    writeReceipt(
      ME,
      url,
      {
        event: `${url}#it`,
        response: RSVP_RESPONSE.yes,
        additionalGuests: 0,
        repliedAt: now,
      },
      event("a"),
    ),
  ).not.toThrow();
});
it("lists unanswered invitations first, then answered, then those that are over", () => {
  const known = [
    event("answered"),
    event("later", { startDate: new Date("2027-03-01T18:00:00Z") }),
    event("sooner", { startDate: new Date("2027-01-10T18:00:00Z") }),
    event("ended", { startDate: new Date("2026-10-01T18:00:00Z") }),
    event("older", {
      startDate: new Date("2026-09-01T18:00:00Z"),
      endDate: new Date("2026-09-01T20:00:00Z"),
    }),
    event("off", { eventStatus: EVENT_STATUS.cancelled }),
    event("hidden"),
  ].flatMap((row) => remember(ME, row)[0] ?? []);
  const hidden = known.find(({ url }) => url.includes("hidden"));
  if (hidden) hidden.hidden = true;
  const claim = (id: string, sender?: string, received?: Date): Claim => ({
    url: event(id).url,
    sender,
    received,
  });
  const rows = invitedRows(
    [
      claim("new-b"),
      claim("new-a", `${HOST}me`, now),
      claim("new-a", "https://imitator.example/me"),
      claim("sooner", `${HOST}me`),
      claim("hidden", `${HOST}me`),
    ],
    known,
    (url) => (url.includes("answered") ? RSVP_RESPONSE.no : undefined),
    now,
  );
  expect(rows.map(({ url }) => url.split("/")[4])).toEqual([
    "new-a",
    "new-b",
    "sooner",
    "later",
    "answered",
    "off",
    "ended",
    "older",
  ]);
  expect(rows[0]).toMatchObject({ received: now, known: undefined, response: undefined });
  expect(rows[0]?.senders).toHaveLength(2);
});
it("words a sender as a claim and a reply as an answer", () => {
  expect(senderText([])).toBe("Unknown sender");
  expect(senderText(["nonsense"])).toBe("Unknown sender");
  expect(senderText([`${HOST}me`])).toBe("Claims to be from host.example");
  expect(senderText([`${HOST}me`, "https://b.example/"])).toBe(
    "Invitations claim 2 different senders",
  );
  expect(Object.values(RSVP_RESPONSE).map(responseText)).toEqual(["Going", "Can't go", "Maybe"]);
});

function pod(profile = true) {
  const inbox = `${STORAGE}inbox/`;
  const demo = createDemoPod({
    root: STORAGE,
    seed: [
      {
        path: "profile",
        contentType: "text/turtle",
        body: profile
          ? `<${ME}> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`
          : `<${ME}> <http://xmlns.com/foaf/0.1/name> "Me".`,
      },
      {
        path: "inbox/one.ttl",
        contentType: "text/turtle",
        body: `@prefix as: <https://www.w3.org/ns/activitystreams#>.
          <#it> a as:Offer; as:actor <${HOST}me>; as:object <${event("a").url}>.`,
      },
    ],
  });
  return {
    session: { mode: "demo", webId: ME, storageUrl: STORAGE, fetch: demo.fetch } as PodSession,
  };
}
let invited: Invited;
function Probe({ session, ready }: { session: PodSession; ready: boolean }) {
  invited = useInvited(session, ready, now);
  return null;
}
it("reads the inbox once the app is ready, then keeps what was opened, answered or removed", async () => {
  const { session } = pod();
  const fetch = vi.fn(session.fetch);
  const live = { ...session, fetch } as PodSession;
  const view = await mount(h(Probe, { session: live, ready: false }));
  expect(fetch).not.toHaveBeenCalled();
  expect(invited.status).toBe("loading");
  await view.render(h(Probe, { session: live, ready: true }));
  await vi.waitFor(() => expect(invited.status).toBe("ready"));
  expect(invited.rows).toMatchObject([{ url: event("a").url, senders: [`${HOST}me`] }]);
  // Only this person's own pod is read: nothing tells the sender or the host.
  expect(fetch.mock.calls.every(([input]) => String(input).startsWith(STORAGE))).toBe(true);
  await act(() => invited.opened(event("a")));
  expect(invited.rows[0]?.known?.name).toBe("Event a");
  writeReceipt(
    ME,
    event("a").url,
    {
      event: `${event("a").url}#it`,
      response: RSVP_RESPONSE.maybe,
      additionalGuests: 0,
      repliedAt: now,
    },
    event("a"),
  );
  await act(() => invited.replied());
  expect(invited.rows[0]?.response).toBe(RSVP_RESPONSE.maybe);
  const row = invited.rows[0];
  if (!row) throw new Error("Missing row");
  await act(() => invited.hide(row, true));
  expect(invited.rows).toEqual([]);
  await act(() => invited.hide(row, false));
  expect(invited.rows).toHaveLength(1);
});
it("says when the inbox cannot be read, tries again, and stops when it is closed", async () => {
  const { session } = pod();
  let failing = true;
  let gate = Promise.resolve();
  const broken = {
    ...session,
    fetch: (async (input, init) => {
      await gate;
      if (failing) throw new Error("offline");
      return session.fetch(input, init);
    }) as typeof fetch,
  } as PodSession;
  const view = await mount(h(Probe, { session: broken, ready: true }));
  await vi.waitFor(() => expect(invited.status).toBe("error"));
  failing = false;
  await act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await vi.waitFor(() => expect(invited.status).toBe("ready"));
  for (const outcome of [true, false]) {
    const closed = deferred<void>();
    gate = closed.promise;
    failing = outcome;
    await act(() => invited.refresh());
    await view.render(h(Probe, { session: broken, ready: false }));
    await act(async () => {
      closed.resolve();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(invited.status).toBe("ready");
    failing = false;
    await view.render(h(Probe, { session: broken, ready: true }));
    await vi.waitFor(() => expect(invited.rows).toHaveLength(1));
  }
});
it("has no invitations to show for someone without an inbox, which is not an error", async () => {
  await mount(h(Probe, { session: pod(false).session, ready: true }));
  await vi.waitFor(() => expect(invited.status).toBe("ready"));
  expect(invited.rows).toEqual([]);
});

it("puts an answered invitation first when a later notice says that it changed", () => {
  const seen = (id: string) => {
    const [row] = remember(ME, event(id));
    if (!row) throw new Error("Not remembered");
    return { ...row, seen: new Date("2027-01-01T10:00:00Z") };
  };
  const known = [seen("a"), seen("b"), seen("c")];
  const notice = (id: string, summary: string | undefined, published: string) =>
    claimOf(
      {
        url: `${STORAGE}inbox/${id}`,
        type: "Offer",
        types: [],
        object: event(id).url,
        actor: `${HOST}me`,
        published,
        ...(summary && { summary }),
      } as InboxNotification,
      STORAGE,
    )?.value as Claim;
  const changed = "The time or place of an event you were invited to has changed";
  const rows = (claims: Claim[]) =>
    invitedRows(claims, known, () => RSVP_RESPONSE.yes, now).map(({ url, news }) => [
      url.split("/")[4],
      news,
    ]);
  expect(
    rows([
      notice("c", changed, "2027-01-01T11:00:00Z"),
      notice("b", "An event you were invited to is cancelled", "2027-01-01T11:00:00Z"),
      notice("a", "Anything else", "2027-01-01T11:00:00Z"),
    ]),
  ).toEqual([
    ["b", "cancelled"],
    ["c", "changed"],
    ["a", undefined],
  ]);
  // Opened since, or dated further ahead than a clock is out.
  for (const when of ["2027-01-01T09:00:00Z", "2027-02-01T11:00:00Z"])
    expect(rows([notice("c", changed, when)]).map(([, news]) => news)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
});

it("keeps a co-host inbox offer out of guest rows and never reads the briefing on arrival", async () => {
  const { createNotify, roomInvitation } = await import("@jeswr/pod-access/notify");
  const { session } = pod();
  const url = `${HOST}hosted/events/${"a".repeat(32)}/hosting/${"b".repeat(32)}/brief.ttl`;
  const actor = `${HOST}profile/card#me`;
  const notify = createNotify({ fetch: session.fetch, webId: actor, ownStorageRoots: [HOST] });
  expect(
    (await notify(ME, { ...roomInvitation(url), actor, summary: "Co-host an event" })).delivered,
  ).toBe(true);
  const fetch = vi.fn(session.fetch);
  await mount(h(Probe, { session: { ...session, fetch } as PodSession, ready: true }));
  await vi.waitFor(() => expect(invited.status).toBe("ready"));
  expect(invited.rows.map((v) => v.url)).toEqual([event("a").url]);
  expect(invited.offers).toEqual([expect.objectContaining({ url, sender: actor })]);
  expect(fetch.mock.calls.every(([url]) => String(url).startsWith(STORAGE))).toBe(true);
});

it("hides a declined co-host offer by address without retaining its briefing", async () => {
  const { createNotify, roomInvitation } = await import("@jeswr/pod-access/notify");
  const { session } = pod();
  const url = `${HOST}hosted/events/${"a".repeat(32)}/hosting/${"b".repeat(32)}/brief.ttl`;
  const actor = `${HOST}profile/card#me`;
  await createNotify({ fetch: session.fetch, webId: actor, ownStorageRoots: [HOST] })(ME, {
    ...roomInvitation(url),
    actor,
  });
  await mount(h(Probe, { session, ready: true }));
  await vi.waitFor(() => expect(invited.offers).toHaveLength(1));
  await act(() => invited.hide({ url, known: undefined }, true));
  expect(invited.offers).toHaveLength(0);
  expect(invited.rows).toHaveLength(1);
});
