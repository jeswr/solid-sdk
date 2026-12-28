// AUTHORED-BY Claude Opus 5.6
import { EVENT_STATUS, type Invitation, RSVP_RESPONSE, summariseRsvps } from "@jeswr/solid-events";
import { expect, it, vi } from "vitest";
import { calendarEntry } from "../../src/apps/events/lib/calendar";
import { count, hostOf, moment, nameList, period } from "../../src/apps/events/lib/format";
import {
  changeText,
  hostOffered,
  planOf,
  readReceipt,
  receiptKey,
  rememberHostOffer,
  writeOffered,
  writeReceipt,
} from "../../src/apps/events/lib/invitations";
import {
  calendarFileName,
  cancellationEmail,
  eventsHref,
  guestPage,
  invitationEmail,
  readPlace,
} from "../../src/apps/events/lib/links";
import { replyOverview, tallyText } from "../../src/apps/events/lib/overview";
import { forgetReplies } from "../../src/apps/events/lib/reply-session";
import { invitationFetch, ownEventFetch } from "../../src/apps/events/state/transport";
import type { PodSession } from "../../src/lib/session/pod-session";

// Outside a browser the guard refuses host names without a DNS-pinned transport.
vi.mock("@jeswr/solid-events", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-events")>()),
  publicEventFetch: (fetch: typeof globalThis.fetch) => (input: RequestInfo, init?: RequestInit) =>
    fetch(input, init),
}));
const now = new Date(2027, 0, 1, 12);
const event: Invitation = {
  url: "https://host.example/events/e/index.ttl",
  etag: '"one"',
  name: "Supper & games",
  startDate: new Date(2027, 0, 9, 19),
  organizer: "https://host.example/me",
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: now,
  modified: now,
};
it("writes dates the way people say them, in the reader's own format", () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2027, 0, day, hour, minute);
  const [gb, us] = ["en-GB", "en-US"];
  expect(moment(at(9, 9, 5), now, true, gb)).toBe("Saturday 9 January, 09:05");
  expect(moment(at(9, 9, 5), new Date(2026, 0, 1), false, gb)).toBe("Sat 9 Jan 2027, 09:05");
  expect(period({ startDate: at(9, 19) }, now, true, gb)).toBe("Saturday 9 January, 19:00");
  expect(period({ startDate: at(9, 19), endDate: at(9, 22) }, now, true, gb)).toBe(
    "Saturday 9 January, 19:00 to 22:00",
  );
  expect(period({ startDate: at(9, 19), endDate: at(10, 1) }, now, false, gb)).toBe(
    "Sat 9 Jan, 19:00 to 01:00",
  );
  expect(period({ startDate: at(8, 18), endDate: at(10, 12) }, now, false, gb)).toBe(
    "Fri 8 Jan, 18:00 to Sun 10 Jan, 12:00",
  );
  expect(
    period({ startDate: at(9, 19), endDate: at(9, 22) }, now, true, us).replace(/\s/g, " "),
  ).toBe("Saturday January 9, 7:00 PM to 10:00 PM");
  // Without a locale it is whatever the browser uses.
  expect(period({ startDate: at(9, 19) })).toBe(moment(at(9, 19), new Date(), true, undefined));
});
it("counts and lists in plain words", () => {
  expect([count(1, "reply", "replies"), count(2, "reply", "replies"), count(0, "guest")]).toEqual([
    "1 reply",
    "2 replies",
    "0 guests",
  ]);
  expect(nameList([])).toBe("");
  expect(nameList(["Bob"])).toBe("Bob");
  expect(nameList(["Bob", "Maya", "Sam"])).toBe("Bob, Maya and Sam");
  expect(nameList(["Bob", "Maya", "Sam", "Alex"])).toBe("Bob, Maya and 2 others");
  expect(hostOf("https://a.example/x")).toBe("a.example");
  expect([hostOf(undefined), hostOf("urn:x")]).toEqual([undefined, undefined]);
});
it("keeps the open list, event or invitation in the address, and ignores a broken one", () => {
  expect(eventsHref({ view: "upcoming" })).toBe("/events");
  for (const place of [
    { view: "past", event: event.url, invitation: undefined },
    { view: "invited", event: undefined, invitation: event.url },
  ] as const) {
    const href = eventsHref(place);
    expect(readPlace(new URL(href, "https://suite.example").searchParams)).toEqual(place);
  }
  expect(readPlace(new URLSearchParams("show=nonsense&event=%%%"))).toEqual({
    view: "upcoming",
    event: undefined,
    invitation: undefined,
  });
});
it("prepares an email that says what, when, where and how to reply", () => {
  const link = guestPage(event.url, "https://suite.example");
  expect(new URL(link).searchParams.get("event")).toBe(event.url);
  const mail = new URL(invitationEmail({ ...event, location: "Kitchen", address: "1 Row" }, link));
  expect(mail.protocol).toBe("mailto:");
  expect(mail.searchParams.get("subject")).toBe("Invitation: Supper & games");
  const body = mail.searchParams.get("body");
  expect(body).toContain("Where: Kitchen, 1 Row");
  expect(body).toContain("no account needed");
  expect(body).toContain(link);
  const closed = new URL(invitationEmail({ ...event, visibility: "invitees" }, link));
  expect(closed.searchParams.get("body")).toContain("Sign in with the account I invited");
  expect(closed.searchParams.get("body")).not.toContain("Where:");
  const to = (...people: string[]) => invitationEmail(event, link, people);
  expect(to("a+b@example.org")).toMatch(/^mailto:a%2Bb%40example\.org\?subject=/);
  // Several people don't see each other's addresses.
  expect(to("a@example.org", "b@example.org")).toMatch(/^mailto:\?bcc=a%40example\.org%2Cb%40/);
  const off = new URL(cancellationEmail(event, ["a@example.org"]));
  expect(off.searchParams.get("subject")).toBe("Cancelled: Supper & games");
  expect(off.searchParams.get("body")).toContain("It was planned for: ");
  expect(new URL(cancellationEmail(event)).pathname).toBe("");
  expect(calendarFileName("Supper & games!")).toBe("Supper-games.ics");
  expect(calendarFileName("///")).toBe("event.ics");
});
it("describes an event for a calendar", () => {
  expect(calendarEntry({ ...event, location: "Kitchen" })).toMatchObject({
    source: `${event.url}#it`,
    location: "Kitchen",
    start: event.startDate,
  });
  expect(calendarEntry({ ...event, onlineUrl: "https://meet.example/" }).location).toBe(
    "https://meet.example/",
  );
});
it("leads with checked replies, never adds unchecked ones to them, and says who is missing", () => {
  const subject = `${event.url}#it`;
  const reply = (id: string, response: string, patch = {}) => ({
    url: `https://host.example/events/e/rsvps/${id}.ttl`,
    event: subject,
    agent: `https://${id}.example/me`,
    response: response as typeof RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: now,
    ...patch,
  });
  const guest = (id: string) => ({
    webId: `https://${id}.example/me`,
    event: subject,
    invitedAt: now,
  });
  const invitees = [
    guest("bob"),
    guest("maya"),
    { displayName: "No account", event: subject, invitedAt: now },
  ];
  const about = { url: subject };
  const claims = [reply("bob", RSVP_RESPONSE.yes, { additionalGuests: 1 })];
  const unchecked = replyOverview(summariseRsvps(claims, about, now), invitees, true);
  expect(unchecked).toMatchObject({ checked: false, unchecked: null, replies: 1 });
  expect(tallyText(unchecked.tally)).toBe("2 going");
  expect(unchecked.waiting).toEqual([guest("maya")]);
  const mixed = replyOverview(
    summariseRsvps(
      [
        ...claims,
        reply("maya", RSVP_RESPONSE.no, { verifiedAgent: "https://maya.example/me" }),
        reply("sam", RSVP_RESPONSE.maybe, { verifiedAgent: "https://sam.example/me" }),
      ],
      about,
      now,
    ),
    invitees,
    false,
  );
  expect(tallyText(mixed.tally)).toBe("1 maybe, 1 can't go");
  expect(mixed.checked).toBe(true);
  expect(mixed.unchecked && tallyText(mixed.unchecked)).toBe("2 going");
  // Until every reply is read, a missing one says nothing.
  expect(mixed.waiting).toBeNull();
  expect(
    mixed.groups.map(({ verified, unverified }) => [verified.length, unverified.length]),
  ).toEqual([
    [0, 1],
    [1, 0],
    [1, 0],
  ]);
  const all = [
    ...claims,
    reply("sam", RSVP_RESPONSE.no, { verifiedAgent: "https://sam.example/me" }),
  ];
  const none = replyOverview(summariseRsvps(all.slice(1), about, now), [], true);
  expect(none.unchecked).toBeNull();
});
it("sends no sign-in to a stranger's pod, and keeps the demo inside the browser", async () => {
  const web = vi.fn(async () => new Response("", { status: 404 }));
  vi.stubGlobal("fetch", web);
  const own = vi.fn(async () => new Response("", { status: 404 }));
  const session = (mode: string) =>
    ({
      mode,
      fetch: own,
      storageUrl: "https://alice.demo.pod/",
      webId: "x",
    }) as unknown as PodSession;
  await invitationFetch(undefined, event.url)(event.url);
  expect(web).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ credentials: "omit" }),
  );
  web.mockClear();
  // The demo reads its own pod and its friends' in memory; only a real address goes to the web.
  const demo = session("demo");
  expect(invitationFetch(demo, "https://alice.demo.pod/events/a/index.ttl")).toBe(own);
  const friend = "https://alex.demo.pod/events/none/index.ttl";
  expect((await invitationFetch(demo, friend)(friend)).status).toBe(404);
  expect(web).not.toHaveBeenCalled();
  await invitationFetch(demo, event.url)(event.url);
  expect(web).toHaveBeenCalledOnce();
  expect(own).not.toHaveBeenCalled();
  await invitationFetch(session("solid"), event.url)(event.url);
  expect(own).toHaveBeenCalledOnce();
  expect(ownEventFetch(demo)).toBe(own);
  const solid = session("solid");
  expect(ownEventFetch(solid)).not.toBe(own);
  expect(ownEventFetch(solid)).toBe(ownEventFetch(solid));
  vi.unstubAllGlobals();
});

/** The event with a plan; a field given as undefined isn't part of it. */
const plan = (patch: { [K in keyof Invitation]?: Invitation[K] | undefined } = {}) =>
  Object.fromEntries(
    Object.entries({
      ...event,
      endDate: new Date(2027, 0, 9, 22),
      location: "The Blue Door",
      ...patch,
    }).filter(([, value]) => value !== undefined),
  ) as unknown as Invitation;
it("says what changed since somebody replied, and what it was", () => {
  const before = planOf(plan());
  expect(changeText(undefined, plan())).toBeUndefined();
  expect(changeText(before, plan({ name: "Dinner", description: "New" }))).toBeUndefined();
  expect(changeText(before, plan({ startDate: new Date(2027, 0, 9, 20) }))).toEqual({
    title: "The time has changed since you replied.",
    before: `It was ${period(before)}.`,
  });
  expect(changeText(before, plan({ endDate: undefined }))?.title).toContain("The time has");
  expect(changeText(planOf(plan({ endDate: undefined })), plan())?.title).toContain("The time has");
  expect(changeText(before, plan({ address: "Quay Street" }))).toEqual({
    title: "The place has changed since you replied.",
    before: "It was at The Blue Door.",
  });
  expect(
    changeText(planOf(plan({ location: undefined })), plan({ startDate: new Date(2027, 0, 8) })),
  ).toMatchObject({
    title: "The time and place have changed since you replied.",
    before: expect.stringMatching(/, without a place\.$/),
  });
});
it("keeps the plan somebody answered with their reply", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
  const event = plan({ endDate: undefined, location: undefined });
  const reply = {
    event: `${event.url}#it`,
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  };
  writeReceipt(undefined, event.url, reply, event);
  expect(readReceipt(undefined, event.url)?.plan).toEqual(planOf(event));
  writeReceipt(undefined, event.url, reply, plan());
  expect(readReceipt(undefined, event.url)?.plan).toEqual(planOf(plan()));
  for (const broken of [undefined, null, {}, { startDate: "never" }]) {
    kept.set(receiptKey(undefined, event.url), JSON.stringify({ plan: broken }));
    expect(readReceipt(undefined, event.url)?.plan).toBeUndefined();
  }
});
it("keeps what the calendar last got beside the reply, and reads nothing broken as such", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
  const event = plan();
  const entry = calendarEntry(event);
  const offered = () => readReceipt("me", event.url)?.offered;
  // Without a reply there is nothing to keep it beside.
  writeOffered("me", event.url, entry);
  expect(kept.size).toBe(0);
  const reply = {
    event: `${event.url}#it`,
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    repliedAt: new Date(),
  };
  writeReceipt("me", event.url, reply, event);
  expect(offered()).toBeUndefined();
  writeOffered("me", event.url, entry);
  expect(offered()).toEqual(entry);
  // Another reply doesn't lose it.
  writeReceipt("me", event.url, reply, event);
  expect(offered()).toEqual(entry);
  writeOffered("me", event.url, undefined);
  expect(offered()).toBeUndefined();
  for (const broken of [
    null,
    {},
    { start: "never" },
    { start: entry.start, source: 1, name: "a" },
  ]) {
    kept.set(receiptKey("me", event.url), JSON.stringify({ offered: broken }));
    expect(offered()).toBeUndefined();
  }
  kept.set(receiptKey("me", event.url), "{");
  expect(() => writeOffered("me", event.url, entry)).not.toThrow();
});

// AUTHORED-BY GPT-6.3 Astra
it("never treats somebody else's or a partially readable calendar entry as the last offer", () => {
  const entry = calendarEntry(plan());
  const getItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem });
  for (const patch of [
    { source: "https://other.example/events/e/index.ttl#it" },
    { start: "01/02/2027" },
    { end: null },
    { end: "never" },
    { end: entry.start },
    { location: false },
    { description: [] },
    { name: " " },
  ]) {
    getItem.mockReturnValue(JSON.stringify({ offered: { ...entry, ...patch } }));
    expect(readReceipt("me", event.url)?.offered, JSON.stringify(patch)).toBeUndefined();
  }
  getItem.mockReturnValue("[]");
  expect(readReceipt("me", event.url)).toBeUndefined();
});

it("bounds the whole receipt without cutting a note or mistaking partial text for a baseline", () => {
  let raw = "";
  vi.stubGlobal("localStorage", {
    getItem: () => raw,
    setItem: (_: string, text: string) => {
      raw = text;
    },
  });
  const reply = {
    event: `${event.url}#it`,
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    comment: "🥝".repeat(1000),
    displayName: "Mae",
    repliedAt: new Date(),
  };
  const read = () => readReceipt("me", event.url);
  const huge = "🌴".repeat(12_000);
  const big = { ...event, description: huge };
  writeReceipt("me", event.url, reply, big);
  writeOffered("me", event.url, calendarEntry(big));
  expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(16_384);
  expect(read()).toMatchObject({
    comment: reply.comment,
    response: reply.response,
    plan: planOf(big),
  });
  expect(read()?.offered).toBeUndefined();
  writeReceipt("me", event.url, reply, { ...event, location: huge });
  expect(read()?.plan).toBeUndefined();
  expect(read()?.comment).toBe(reply.comment);
  expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(16_384);
  raw = JSON.stringify({ offered: calendarEntry(big) });
  expect(read()?.offered).toBeUndefined();
});

it("doesn't leave a stale receipt when even the answer alone exceeds the limit", () => {
  const removeItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem: () => "{}", removeItem });
  writeReceipt(
    "me",
    event.url,
    {
      event: event.url,
      response: RSVP_RESPONSE.no,
      additionalGuests: 0,
      comment: "a".repeat(16_384),
      repliedAt: new Date(),
    },
    event,
  );
  expect(removeItem).toHaveBeenCalledWith(receiptKey("me", event.url));
});

it("remembers only the version of an invitation a host actually put in this calendar", () => {
  const host = { webId: event.organizer, storageUrl: "https://host.example/" };
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  rememberHostOffer(host, event, true);
  expect([...kept.values()]).toEqual([event.etag]);
  expect([...kept.keys()][0]).toMatch(/^events:reply:/);
  expect(hostOffered(host, event)).toBe(true);
  expect(hostOffered({ ...host, storageUrl: "https://different.example/" }, event)).toBe(false);
  expect(hostOffered({ ...host, webId: "another" }, event)).toBe(false);
  expect(hostOffered(host, { ...event, etag: '"two"' })).toBe(false);
  rememberHostOffer(host, event, false);
  expect(kept.size).toBe(0);
  for (const etag of [null, "*", 'W/"weak"', "x".repeat(513)]) {
    const unconfirmed = { ...event, etag };
    rememberHostOffer(host, unconfirmed, true);
    expect(hostOffered(host, unconfirmed)).toBe(false);
    expect(kept.size).toBe(0);
  }
  vi.stubGlobal("localStorage", undefined);
  rememberHostOffer(host, event, true);
  expect(hostOffered(host, event)).toBe(false);
});

it("keeps confirmed answers during blocked storage only for the account's session", () => {
  const reply = {
    event: `${event.url}#it`,
    response: RSVP_RESPONSE.yes,
    additionalGuests: 0,
    comment: "Looking forward to it",
    repliedAt: new Date(),
  };
  vi.stubGlobal("localStorage", undefined);
  for (const who of ["sam", "lee", undefined]) {
    expect(writeReceipt(who, event.url, reply, event)).toBe(false);
    expect(readReceipt(who, event.url)?.comment).toBe(reply.comment);
  }
  forgetReplies("sam");
  expect(readReceipt("sam", event.url)).toBeUndefined();
  expect(readReceipt("lee", event.url)?.comment).toBe(reply.comment);
  forgetReplies();
  expect(readReceipt("lee", event.url)).toBeUndefined();
  expect(readReceipt(undefined, event.url)?.comment).toBe(reply.comment);
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, text: string) => kept.set(key, text),
  });
  expect(readReceipt(undefined, event.url)?.response).toBe(RSVP_RESPONSE.yes);
  expect(writeReceipt(undefined, event.url, { ...reply, response: RSVP_RESPONSE.no }, event)).toBe(
    true,
  );
  expect(readReceipt(undefined, event.url)?.response).toBe(RSVP_RESPONSE.no);
  kept.clear();
  expect(readReceipt(undefined, event.url)).toBeUndefined();
});
