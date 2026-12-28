// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** A guest and an event that repeats: picking a date, answering for it, and hearing of changes. */
import {
  dayDate,
  EVENT_STATUS,
  type Invitation,
  type Reply,
  RSVP_RESPONSE,
  type RsvpData,
  readGuestList,
  readInvitation,
  readReplies,
  repliesOn,
  summariseRsvps,
} from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import {
  answerOn,
  changeSince,
  changeText,
  currentDay,
  dateOn,
  dayText,
  invitedRows,
  keepAnswer,
  knownFrom,
  type Plan,
  planChange,
  planOf,
  readAnswers,
  readKnown,
  receiptKey,
  remember,
  setHidden,
} from "../../src/apps/events/lib/invitations";
import { changeEmail, invitationEmail } from "../../src/apps/events/lib/links";
import { readReplyDrafts, replyDraftKey } from "../../src/apps/events/lib/reply-drafts";
import { forgetReplies } from "../../src/apps/events/lib/reply-session";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { act, click, deferred, h, mount } from "../drive-ui-dom";

vi.mock("@jeswr/solid-events", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-events")>()),
  readInvitation: vi.fn(),
  readReplies: vi.fn(),
  readGuestList: vi.fn(),
}));
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: unknown }) => h("h1", null, children as never),
}));
vi.mock("../../src/apps/events/state/transport", () => ({
  invitationFetch: () => web,
}));
const saveFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/native/save-file", () => ({ saveBlob: saveFile }));
const notices = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: notices,
}));

import { GuestInvitation } from "../../src/apps/events/components/guest-invitation";
import { RsvpPanel } from "../../src/apps/events/components/rsvp-panel";

const { yes, no, maybe } = RSVP_RESPONSE;
const ME = "https://me.example/profile#me";
/** Thursdays at seven, from 7 January. */
const event: Invitation = {
  url: "https://host.example/events/e/index.ttl",
  etag: '"one"',
  name: "Choir",
  startDate: new Date("2027-01-07T19:00:00Z"),
  endDate: new Date("2027-01-07T21:00:00Z"),
  rsvpDeadline: new Date("2027-01-06T12:00:00Z"),
  repeats: "FREQ=WEEKLY;COUNT=6",
  timeZone: "UTC",
  organizer: "https://host.example/me",
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: new Date("2026-12-01T12:00:00Z"),
  modified: new Date("2026-12-01T12:00:00Z"),
};
const now = new Date("2027-01-10T12:00:00Z");
const named = (day: string) => dayText(new Date(`${day}T19:00:00Z`), now);
const reply = (response: RsvpData["response"], day?: string): RsvpData => ({
  event: `${event.url}#it`,
  displayName: "Tavi",
  guestKey: "k",
  response,
  additionalGuests: 0,
  repliedAt: now,
  ...(day && { onDate: dayDate(day) }),
});
let posted: string[] = [];
const web = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  posted.push(String(init?.body));
  return new Response(null, {
    status: 201,
    headers: { location: new URL("one.ttl", String(input)).href },
  });
});
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  posted = [];
  vi.clearAllMocks();
  vi.mocked(readInvitation).mockResolvedValue(event);
  vi.useFakeTimers({ now, toFake: ["Date"] });
  return () => vi.useRealTimers();
});

it("finds the date on a day, and the one to show first", () => {
  expect(dateOn(event, "2027-01-14")).toEqual({
    day: "2027-01-14",
    start: new Date("2027-01-14T19:00:00Z"),
    end: new Date("2027-01-14T21:00:00Z"),
    deadline: new Date("2027-01-13T12:00:00Z"),
    skipped: false,
  });
  expect(dateOn(event, "2027-01-15")).toBeUndefined();
  expect(dateOn(event, "nonsense")).toBeUndefined();
  expect(currentDay(event, now)).toBe("2027-01-14");
  expect(currentDay(event, new Date("2028-01-01"))).toBe("2027-02-11");
  // The host and the guest still see the same called-off date if none went ahead.
  expect(
    currentDay(
      {
        ...event,
        repeats: "FREQ=WEEKLY;COUNT=2",
        skippedDates: [dayDate("2027-01-07"), dayDate("2027-01-14")],
      },
      now,
    ),
  ).toBe("2027-01-14");
  expect(currentDay({ startDate: event.startDate }, now)).toBeUndefined();
  // By the event's own clock: it is already Friday there.
  const far = { startDate: event.startDate, repeats: "FREQ=DAILY", timeZone: "Pacific/Auckland" };
  expect(currentDay(far, event.startDate)).toBe("2027-01-08");
  expect(dateOn(far, "2027-01-08")?.start).toEqual(event.startDate);
  expect(dayText(new Date(2028, 0, 13, 12), now, "en-GB")).toBe("Thursday 13 January 2028");
});
it("takes no harm from an event whose dates no calendar reaches", () => {
  const wild = { startDate: new Date(8.64e15), repeats: "FREQ=DAILY", timeZone: "UTC" };
  expect(currentDay(wild, now)).toBeUndefined();
  expect(planChange(planOf({ ...event, ...wild }), { ...event, ...wild }, now)).toBeUndefined();
  for (const odd of [
    { repeats: "FREQ=SECONDLY" },
    { repeats: "x" },
    { timeZone: "Nowhere/Land" },
  ]) {
    expect(currentDay({ ...event, ...odd }, now)).toBeUndefined();
    expect(planChange(planOf({ ...event, ...odd }), { ...event, ...odd }, now)).toBeUndefined();
  }
});

it("explains an unfamiliar schedule before a guest exports or answers it", async () => {
  vi.mocked(readInvitation).mockResolvedValue({ ...event, repeats: "FREQ=YEARLY" });
  const view = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
  await vi.waitFor(() => expect(text(view)).toContain("Add to calendar"));
  expect(text(view)).toContain("Schedule set elsewhere");
  expect(text(view)).toContain("Only the first date is shown and added to Calendar.");
  expect(text(view)).toContain("Your reply applies to every date.");
  expect(text(view)).not.toContain("Ended");
  expect(text(view)).not.toContain("This event has ended");
  expect(view.host.querySelector('[role="radiogroup"]')).toBeNull();
  expect(posted).toEqual([]);
});

it("keeps an answer for one date beside the one for all, until all are answered again", () => {
  const day = "2027-01-14";
  const answer = (one?: string) => answerOn(readAnswers(ME, event.url), one)?.response;
  keepAnswer(ME, reply(yes), event);
  keepAnswer(ME, reply(no, day), event);
  expect([answer(), answer(day), answer("2027-01-21")]).toEqual([yes, no, yes]);
  // Sign-out clears everything that starts with this.
  for (let index = 0; index < localStorage.length; index++)
    expect(localStorage.key(index)).toMatch(`events:reply:${ME}:`);
  // Another event, and something that isn't a day.
  localStorage.setItem(receiptKey(ME, `${event.url}x#${day}`), "{}");
  localStorage.setItem(receiptKey(ME, `${event.url}#it`), "{}");
  const corruptDay = "2027-01-28";
  localStorage.setItem(receiptKey(ME, `${event.url}#${corruptDay}`), "{");
  expect([...readAnswers(ME, event.url).dates.keys()]).toEqual([day]);
  keepAnswer(ME, reply(maybe), event);
  expect([answer(), answer(day)]).toEqual([maybe, maybe]);
  expect(localStorage.getItem(receiptKey(ME, `${event.url}x#${day}`))).toBe("{}");
  expect(answerOn(readAnswers(undefined, event.url), day)).toBeUndefined();
});
it("keeps the newest applicable receipt when replies from two tabs finish out of order", () => {
  const day = "2027-01-14";
  const answer = (one?: string) => answerOn(readAnswers(ME, event.url), one)?.response;
  const later = new Date(+now + 60_000);
  keepAnswer(ME, { ...reply(maybe, day), repliedAt: later }, event);
  keepAnswer(ME, reply(yes), event);
  expect([answer(), answer(day)]).toEqual([yes, maybe]);
  keepAnswer(ME, reply(no, day), event);
  expect(answer(day)).toBe(maybe);
  keepAnswer(ME, { ...reply(no), repliedAt: new Date(+later + 1) }, event);
  keepAnswer(ME, reply(yes), event);
  keepAnswer(ME, reply(maybe, day), event);
  expect([answer(), answer(day)]).toEqual([no, no]);
});
it.each([
  "different times",
  "same second",
  "same date",
  "same scope",
])("matches the host's answer regardless of completion order (%s)", (scenario) => {
  const day = "2027-01-14";
  const earlier: Reply = {
    ...reply(no, scenario === "same date" ? day : undefined),
    repliedAt: new Date(+now + 3_000),
    receivedAt: new Date(+now + 5_000),
    url: "https://host.example/events/e/rsvps/a.ttl",
  };
  const later: Reply = {
    ...reply(yes, scenario === "same scope" ? undefined : day),
    receivedAt: new Date(+now + (scenario === "same second" ? 5_000 : 8_000)),
    url: "https://host.example/events/e/rsvps/z.ttl",
  };
  for (const rows of [
    [earlier, later],
    [later, earlier],
  ]) {
    localStorage.clear();
    const host = summariseRsvps(repliesOn(rows, day), event, now);
    expect(host.unverified).toEqual([later]);
    for (const row of rows) expect(keepAnswer(ME, row, event)).toBe(true);
    expect(answerOn(readAnswers(ME, event.url), day)).toMatchObject({
      response: yes,
      receivedAt: later.receivedAt,
      url: later.url,
    });
  }
});
it("ignores a superseded answer even if removing its old receipt was refused", () => {
  const day = "2027-01-14";
  keepAnswer(ME, reply(no, day), event);
  const refused = vi.spyOn(window.Storage.prototype, "removeItem").mockImplementation(() => {
    throw new Error("locked");
  });
  try {
    keepAnswer(ME, { ...reply(yes), repliedAt: new Date(+now + 1000) }, event);
    expect(answerOn(readAnswers(ME, event.url), day)?.response).toBe(yes);
  } finally {
    refused.mockRestore();
  }
});
it("still works when the device keeps nothing", () => {
  keepAnswer(ME, reply(no, "2027-01-14"), event);
  const storage = Object.getPrototypeOf(localStorage);
  const refuse = () => {
    throw new Error("refused");
  };
  const remove = vi.spyOn(storage, "removeItem").mockImplementation(refuse);
  expect(() => keepAnswer(ME, reply(yes), event)).not.toThrow();
  remove.mockRestore();
  const key = vi.spyOn(storage, "key").mockImplementation(refuse);
  expect(readAnswers(ME, event.url).dates.size).toBe(0);
  key.mockRestore();
});

const change = (after: Partial<Invitation>, before: Partial<Invitation> = {}, day?: string) =>
  changeText(planOf({ ...event, ...before }), { ...event, ...after }, now, day);
const at = (day: string, hours = "19:00:00Z") => new Date(`${day}T${hours}`);
it("tells of a change only when it touches a date still to come", () => {
  expect(change({})).toBeUndefined();
  // Time passing changes nothing, whenever it is asked.
  for (const later of ["2027-01-14T20:00:00Z", "2027-02-01", "2028-01-01"])
    expect(planChange(planOf(event), event, new Date(later))).toBeUndefined();
  // The one of last week.
  expect(change({ skippedDates: [dayDate("2027-01-07")] })).toBeUndefined();
  expect(change({ skippedDates: [dayDate("2027-01-21")] })).toEqual({
    title: `${named("2027-01-21")} is called off.`,
    before: "",
  });
  expect(change({ skippedDates: [dayDate("2027-01-21"), dayDate("2027-01-28")] })?.title).toBe(
    `${named("2027-01-21")} and ${named("2027-01-28")} are called off.`,
  );
  expect(change({}, { skippedDates: [dayDate("2027-01-21")] })?.title).toBe(
    `${named("2027-01-21")} is on again.`,
  );
  // Still off, whatever its time would be now.
  const off = { skippedDates: [dayDate("2027-01-21")] };
  expect(change(off, off)).toBeUndefined();
  // One that was called off, and isn't among the dates any more.
  expect(
    change({ repeats: "FREQ=WEEKLY;COUNT=5" }, { skippedDates: [dayDate("2027-02-11")] }),
  ).toBeUndefined();
  const over = { location: "Hall" };
  expect(planChange(planOf(event), { ...event, ...over }, new Date("2028-01-01"))).toBeUndefined();
  expect(change(over)).toEqual({
    title: "The place has changed since you replied.",
    before: "It was without a place.",
  });
});
it("says that the time or the dates changed, and what they were", () => {
  const time = change({ startDate: at("2027-01-07", "18:00:00Z") });
  expect(time?.title).toBe("The time has changed since you replied.");
  expect(time?.before).toMatch(new RegExp(`^It was ${named("2027-01-14")}, .* to .*\\.$`));
  expect(change({ endDate: at("2027-01-07", "22:00:00Z") })?.title).toContain("The time has");
  const { endDate: _end, ...open } = event;
  expect(changeText(planOf(open), event, now)?.title).toContain("The time has");
  expect(changeText(planOf(event), open, now)?.title).toContain("The time has");
  expect(changeText(planOf(open), open, now)).toBeUndefined();
  const earlier = { ...open, startDate: at("2027-01-07", "18:00:00Z") };
  expect(changeText(planOf(open), earlier, now, "2027-01-14")?.title).toContain("The time has");
  const dates = change({ repeats: "FREQ=WEEKLY;INTERVAL=2;COUNT=6", location: "Hall" });
  expect(dates?.title).toBe("The dates and place have changed since you replied.");
  expect(dates?.before).toMatch(/, every week on .*, 6 dates in all, without a place\.$/);
  // It ended, and now goes on.
  expect(change({}, { repeats: "FREQ=WEEKLY;COUNT=1" })).toEqual({
    title: "The dates have changed since you replied.",
    before: "",
  });
  // It didn't repeat, and does now.
  const { repeats: _repeats, timeZone: _zone, ...once } = event;
  expect(changeText(planOf({ ...once, startDate: at("2027-01-14") }), event, now)?.title).toBe(
    "The dates have changed since you replied.",
  );
});
it("compares as far ahead as both can be seen", () => {
  const daily = { repeats: "FREQ=DAILY" };
  expect(change(daily, daily)).toBeUndefined();
  // Today's was over at its old time, and isn't at the new one: the same days, at another time.
  const early = {
    ...daily,
    startDate: at("2027-01-07", "08:00:00Z"),
    endDate: at("2027-01-07", "09:00:00Z"),
  };
  expect(change(daily, early)?.title).toBe("The time has changed since you replied.");
  expect(change(early, daily)?.title).toBe("The time has changed since you replied.");
  // Ends long after the last one that is compared.
  expect(change({ repeats: "FREQ=DAILY;COUNT=300" }, daily)).toBeUndefined();
});
it("reports dates explicitly called off or restored beyond the first hundred", () => {
  const daily = { repeats: "FREQ=DAILY" };
  const day = "2027-09-30";
  const off = { ...daily, skippedDates: [dayDate(day)] };
  expect(change(off, daily)?.title).toBe(`${named(day)} is called off.`);
  expect(change(daily, off)?.title).toBe(`${named(day)} is on again.`);
  expect(change(off, daily, "2027-02-01")).toBeUndefined();
  expect(change(off, off)).toBeUndefined();
});
it("tells somebody who answered one date about that one only", () => {
  const off = { ...event, skippedDates: [dayDate("2027-01-21")] };
  expect(change(off, {}, "2027-01-14")).toBeUndefined();
  expect(change(off, {}, "2027-01-21")?.title).toContain("is called off");
  expect(change({ startDate: at("2027-01-07", "18:00:00Z") }, {}, "2027-01-07")).toBeUndefined();
  const gone = change({ repeats: "FREQ=WEEKLY;COUNT=2" }, {}, "2027-01-21");
  expect(gone?.title).toBe("The dates have changed since you replied.");
  expect(gone?.before).not.toContain("every");
  const since = (now: Invitation) => changeSince(ME, readAnswers(ME, event.url), now);
  keepAnswer(ME, reply(yes, "2027-01-14"), event);
  keepAnswer(ME, reply(yes, "2027-01-21"), event);
  expect(since(event)).toBeUndefined();
  expect(since(off)?.title).toBe(`${named("2027-01-21")} is called off.`);
  keepAnswer(ME, reply(yes), event);
  expect(since(event)).toBeUndefined();
  expect(since({ ...event, skippedDates: [dayDate("2027-01-28")] })?.title).toContain("called off");
  // Signed out in another tab while this one was open.
  const answers = readAnswers(ME, event.url);
  const receipt = localStorage.getItem(receiptKey(ME, event.url)) as string;
  localStorage.removeItem(receiptKey(ME, event.url));
  expect(() => changeSince(ME, answers, event)).not.toThrow();
  localStorage.setItem(receiptKey(ME, event.url), receipt);
  // A receipt that somebody meddled with.
  const kept = JSON.parse(localStorage.getItem(receiptKey(ME, event.url)) as string);
  for (const odd of [{ repeats: 3, timeZone: {}, skippedDates: "x" }, { skippedDates: [4, "x"] }]) {
    localStorage.setItem(
      receiptKey(ME, event.url),
      JSON.stringify({ ...kept, plan: { ...kept.plan, ...odd } }),
    );
    expect(() => since(event)).not.toThrow();
  }
});

it("lists a remembered event that repeats by its next date, until its last is over", () => {
  const other = { ...event, url: "https://host.example/events/o/index.ttl" };
  const { repeats: _repeats, timeZone: _zone, ...once } = other;
  remember(ME, { ...event, skippedDates: [dayDate("2027-01-14")] });
  const known = remember(ME, { ...once, startDate: at("2027-01-18"), endDate: at("2027-01-19") });
  expect(readKnown(ME)).toEqual(known);
  const response = vi.fn((url: string, day?: string) =>
    url === event.url && day === "2027-01-21" ? no : undefined,
  );
  const rows = (when = now) => invitedRows([], known, response, when);
  expect(rows().map(({ url }) => url)).toEqual([other.url, event.url]);
  const row = rows()[1];
  expect(row).toMatchObject({
    over: false,
    response: no,
    known: { startDate: at("2027-01-21"), endDate: at("2027-01-21", "21:00:00Z") },
  });
  expect(response).toHaveBeenCalledWith(other.url);
  expect(rows(new Date("2027-02-12")).every(({ over }) => over)).toBe(true);
  // Taking it off the list and putting it back keeps the first date.
  if (!row) throw new Error("No row");
  expect(setHidden(ME, row, true)[0]).toMatchObject({ hidden: true, startDate: event.startDate });
  expect(setHidden(ME, row, false)[0]).toMatchObject({ hidden: false, repeats: event.repeats });
  localStorage.clear();
  expect(setHidden(ME, row, true)[0]?.url).toBe(event.url);
  // Whatever storage holds, the list still shows.
  localStorage.setItem(
    `events:reply:${ME}:@known`,
    JSON.stringify([
      { ...knownFrom(event), repeats: 5, timeZone: [], skippedDates: [null, "x"] },
      { ...knownFrom(event), url: "b", startDate: new Date(8.64e15), repeats: "FREQ=DAILY" },
    ]),
  );
  expect(readKnown(ME)[0]).not.toHaveProperty("repeats");
  expect(invitedRows([], readKnown(ME), response, now)).toHaveLength(2);
});

it("says in an email how the event repeats, and what is different", () => {
  const body = (mail: string) => new URL(mail).searchParams.get("body") as string;
  const link = "https://suite.example/e";
  const invited = body(invitationEmail(event, link));
  expect(invited).toContain(`When: ${named("2027-01-14")}`);
  expect(invited).toMatch(/Repeats: every week on .*, 6 dates in all/);
  const { repeats: _repeats, timeZone: _zone, ...once } = event;
  expect(body(invitationEmail(once, link))).not.toContain("Repeats");
  const off = body(changeEmail(event, { ...event, skippedDates: [dayDate("2027-01-21")] }, link));
  expect(off).toContain(`${named("2027-01-21")} is called off.`);
  expect(off).not.toContain("it was");
  const moved = { ...event, startDate: at("2027-01-07", "18:00:00Z") };
  expect(body(changeEmail(event, moved, link))).toContain(`(it was ${named("2027-01-14")}`);
  expect(body(changeEmail(once, { ...once, startDate: at("2027-01-09") }, link))).toContain(
    "(it was ",
  );
});

const text = (view: { host: HTMLElement }) => view.host.textContent ?? "";
const radio = (host: HTMLElement, value: string) => {
  const found = host.querySelector<HTMLInputElement>(`input[value="${value}"]`);
  if (!found) throw new Error(`No ${value}`);
  return found;
};
const press = (host: HTMLElement, label: string) => {
  const found = [...host.querySelectorAll("button")].find((one) => one.textContent === label);
  if (!found) throw new Error(`No ${label}`);
  return click(found);
};
const submit = (host: HTMLElement) =>
  act(async () => {
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
const store = (response: RsvpData["response"], day?: string) =>
  keepAnswer(undefined, reply(response, day), event);

const noteOf = (host: HTMLElement) => host.querySelector("textarea") as HTMLTextAreaElement;
const typeNote = (host: HTMLElement, value: string) =>
  act(() => {
    const field = noteOf(host);
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const demoReplies = () =>
  createDemoPod({
    root: "https://host.example/",
    seed: [{ path: "events/e/rsvps/", body: "", contentType: "text/turtle" }],
  });
async function hostAnswers(fetch: typeof globalThis.fetch, day: string) {
  const real = await vi.importActual<typeof import("@jeswr/solid-events")>("@jeswr/solid-events");
  const { replies } = await real.readReplies(fetch, event.url);
  expect(replies).toHaveLength(2);
  return summariseRsvps(repliesOn(replies, day), event).unverified.map((one) => one.response);
}

it.each([
  true,
  false,
])("agrees with the demo host when an earlier click reaches the pod last (server time %s)", async (stamped) => {
  const day = "2027-01-21";
  const pod = demoReplies();
  const transport: typeof fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (!stamped) response.headers.delete("last-modified");
    return response;
  };
  const pending = deferred<void>();
  const slow = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    await pending.promise;
    return transport(input, init);
  });
  const onReply = vi.fn();
  store(yes);
  const one = await mount(h(RsvpPanel, { event, day, fetch: slow, onReply }));
  const all = await mount(h(RsvpPanel, { event, day, fetch: transport, onReply }));
  await click(radio(one.host, "one"));
  await submit(one.host);
  await vi.waitFor(() => expect(slow).toHaveBeenCalledOnce());
  vi.setSystemTime(+now + 2_000);
  await press(all.host, "Can't go");
  await submit(all.host);
  await act(() => vi.waitFor(() => expect(onReply).toHaveBeenCalledOnce()));
  vi.setSystemTime(+now + 4_000);
  await act(() => pending.resolve());
  await act(() => vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(2)));
  const expected = stamped ? yes : no;
  expect(await hostAnswers(transport, day)).toEqual([expected]);
  expect(answerOn(readAnswers(undefined, event.url), day)?.response).toBe(expected);
  expect(text(one)).toContain(stamped ? "You replied: Going" : "You replied: Can't go");
});

it.each([
  "storage",
  "submit",
  "preflight",
])("uses the confirmed anonymous key in a tab opened before the first answer (%s)", async (when) => {
  const day = "2027-01-21";
  const pod = demoReplies();
  const onReply = vi.fn<(response: Reply) => void>();
  localStorage.setItem(receiptKey(undefined, event.url), JSON.stringify({ displayName: "Tavi" }));
  const first = await mount(h(RsvpPanel, { event, day, fetch: pod.fetch, onReply }));
  const wait = deferred<Invitation>();
  const second = await mount(
    h(RsvpPanel, {
      event,
      day,
      fetch: pod.fetch,
      onReply,
      again: () => wait.promise,
    }),
  );
  await typeNote(second.host, "See you next week");
  await press(second.host, "Can't go");
  if (when === "preflight") await submit(second.host);
  await submit(first.host);
  await act(() => vi.waitFor(() => expect(onReply).toHaveBeenCalledOnce()));
  const confirmed = readAnswers(undefined, event.url).all;
  if (when === "storage") {
    await act(() => {
      window.dispatchEvent(
        new window.StorageEvent("storage", { key: receiptKey(undefined, event.url) }),
      );
    });
    expect(text(second)).toContain("Update reply");
    expect(noteOf(second.host).value).toBe("See you next week");
    expect(readReplyDrafts(replyDraftKey(undefined, event.url))?.guestKey).toBe(
      confirmed?.guestKey,
    );
  }
  vi.setSystemTime(+now + 2_000);
  if (when !== "preflight") await submit(second.host);
  await act(() => wait.resolve(event));
  await act(() => vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(2)));
  expect(await hostAnswers(pod.fetch, day)).toEqual([no]);
  expect(onReply.mock.lastCall?.[0].guestKey).toBe(onReply.mock.calls[0]?.[0].guestKey);
  expect(readAnswers(undefined, event.url).all).toMatchObject({
    guestKey: confirmed?.guestKey,
    comment: "See you next week",
  });
});

it("uses the response time and URL of a delayed reply and keeps the guest's original key", async () => {
  const day = "2027-01-21";
  const pending = deferred<Response>();
  const fetch = vi.fn(() => pending.promise);
  const onReply = vi.fn();
  store(yes);
  const view = await mount(h(RsvpPanel, { event, day, fetch, onReply }));
  await click(radio(view.host, "one"));
  await submit(view.host);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  const other = {
    ...reply(no),
    repliedAt: new Date(+now + 1_000),
    receivedAt: new Date(+now + 2_000),
    url: "https://host.example/events/e/rsvps/other.ttl",
  };
  keepAnswer(undefined, other, event);
  const receivedAt = new Date(+now + 3_000);
  await act(async () =>
    pending.resolve(
      new Response(null, {
        status: 201,
        headers: { location: "one.ttl", "last-modified": receivedAt.toUTCString() },
      }),
    ),
  );
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledOnce());
  expect(answerOn(readAnswers(undefined, event.url), day)).toMatchObject({
    response: yes,
    receivedAt,
    url: onReply.mock.lastCall?.[0].url,
    guestKey: "k",
  });
  expect(text(view)).toContain("You replied: Going");
  expect(text(view)).toContain("only.");
});
it("refreshes the answer from the other tab without replacing an unsent note", async () => {
  const day = "2027-01-21";
  store(yes);
  const view = await mount(h(RsvpPanel, { event, day, fetch: web, onReply: vi.fn() }));
  await typeNote(view.host, "My unfinished note");
  store(no, day);
  await act(() => {
    window.dispatchEvent(
      new window.StorageEvent("storage", { key: receiptKey(undefined, `${event.url}#${day}`) }),
    );
  });
  expect(text(view)).toContain("You replied: Can't go");
  expect(noteOf(view.host).value).toBe("My unfinished note");
  store(maybe);
  await act(() => {
    window.dispatchEvent(
      new window.StorageEvent("storage", { key: receiptKey(undefined, event.url) }),
    );
  });
  expect(text(view)).toContain("You replied: Maybe");
  expect(noteOf(view.host).value).toBe("My unfinished note");
});
it("leaves a note in drafts instead of posting to the 101st meeting after the series is shortened", async () => {
  const full = {
    ...event,
    startDate: at("2027-01-11"),
    endDate: at("2027-01-11", "21:00:00Z"),
    repeats: "FREQ=DAILY;COUNT=101",
  };
  const day = "2027-04-21";
  const shorter = { ...full, repeats: "FREQ=DAILY;COUNT=100" };
  expect(dateOn(full, day)).toBeDefined();
  expect(dateOn(shorter, day)).toBeUndefined();
  const onReply = vi.fn();
  const panel = () =>
    h(RsvpPanel, { event: full, day, fetch: web, again: async () => shorter, onReply });
  store(yes);
  const view = await mount(panel());
  await click(radio(view.host, "one"));
  await typeNote(view.host, "I can bring the piano");
  await submit(view.host);
  await vi.waitFor(() => expect(text(view)).not.toContain("Sending…"));
  expect(web).not.toHaveBeenCalled();
  expect(onReply).not.toHaveBeenCalled();
  expect(notices.warning.mock.lastCall?.[0]).toContain("wasn't sent");
  await view.unmount();
  const reopened = await mount(panel());
  expect(noteOf(reopened.host).value).toBe("I can bring the piano");
  expect(radio(reopened.host, "one").checked).toBe(true);
});
it("keeps unsent notes and choices separate as the guest moves between dates", async () => {
  store(yes);
  store(no, "2027-01-28");
  const panel = (day: string) => h(RsvpPanel, { event, day, fetch: web, onReply: vi.fn() });
  const view = await mount(panel("2027-01-21"));
  await click(radio(view.host, "one"));
  await press(view.host, "Maybe");
  await typeNote(view.host, "I need to check my train");
  await view.render(panel("2027-01-28"));
  expect(noteOf(view.host).value).toBe("");
  expect(text(view)).toContain("You replied: Can't go");
  await typeNote(view.host, "I will be away");
  await view.render(panel("2027-01-21"));
  expect(noteOf(view.host).value).toBe("I need to check my train");
  expect(radio(view.host, "one").checked).toBe(true);
  expect(view.host.querySelector("[aria-pressed=true]")?.textContent).toBe("Maybe");
  await view.render(panel("2027-01-28"));
  expect(noteOf(view.host).value).toBe("I will be away");
  expect(posted).toEqual([]);
});
it("restores just this guest's unsent reply on reload and forgets it after sending or discarding", async () => {
  store(yes);
  const panel = (url = event.url) =>
    h(RsvpPanel, { event: { ...event, url }, day: "2027-01-21", fetch: web, onReply: vi.fn() });
  const first = await mount(panel());
  await click(radio(first.host, "one"));
  await press(first.host, "Maybe");
  await typeNote(first.host, "Checking the bus");
  expect(window.dispatchEvent(new window.Event("beforeunload", { cancelable: true }))).toBe(false);
  await first.unmount();
  const other = await mount(panel("https://else.example/events/next/index.ttl"));
  expect(noteOf(other.host).value).toBe("");
  await other.unmount();
  const back = await mount(panel());
  expect(noteOf(back.host).value).toBe("Checking the bus");
  expect(radio(back.host, "one").checked).toBe(true);
  expect(text(back)).toContain("You replied: Going");
  expect(text(back)).toContain("haven't been sent");
  expect(posted).toEqual([]);
  await press(back.host, "Discard changes");
  expect(noteOf(back.host).value).toBe("");
  expect(document.activeElement).toBe(noteOf(back.host));
  expect(radio(back.host, "every").checked).toBe(true);
  expect(sessionStorage.length).toBe(0);
  // Returning to the confirmed response leaves nothing waiting to send.
  await press(back.host, "Maybe");
  await press(back.host, "Going");
  expect(sessionStorage.length).toBe(0);
  expect(window.dispatchEvent(new window.Event("beforeunload", { cancelable: true }))).toBe(true);
  await typeNote(back.host, "Taking the train");
  await submit(back.host);
  await vi.waitFor(() => expect(sessionStorage.length).toBe(0));
  expect(posted).toHaveLength(1);
  expect(readAnswers(undefined, event.url).all?.comment).toBe("Taking the train");
  expect(window.dispatchEvent(new window.Event("beforeunload", { cancelable: true }))).toBe(true);
});
it("warns before leaving a reply that this tab could not keep", async () => {
  const blocked = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  const view = await mount(h(RsvpPanel, { event, fetch: web, onReply: vi.fn() }));
  try {
    await typeNote(view.host, "Checking");
    expect(text(view)).toContain("leave this page");
    expect(window.dispatchEvent(new window.Event("beforeunload", { cancelable: true }))).toBe(
      false,
    );
  } finally {
    blocked.mockRestore();
  }
  await typeNote(view.host, "Checking now");
  expect(text(view)).not.toContain("leave this page");
  expect(noteOf(view.host).value).toBe("Checking now");
});
it("distinguishes a delivered reply from one the browser could remember", async () => {
  store(yes);
  store(no, "2027-01-28");
  const onReply = vi.fn();
  const view = await mount(h(RsvpPanel, { event, fetch: web, onReply }));
  await press(view.host, "Maybe");
  await typeNote(view.host, "Only a short visit");
  const full = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  try {
    await submit(view.host);
    await vi.waitFor(() => expect(onReply).toHaveBeenCalledOnce());
    expect(text(view)).toContain("You replied: Maybe");
    expect(noteOf(view.host).value).toBe("Only a short visit");
    expect(notices.warning.mock.lastCall?.[0]).toContain("sent");
    expect(notices.warning.mock.lastCall?.[0]).toContain("remember");
    // It is still known until the page goes, and it is the later answer for every date.
    expect(readAnswers(undefined, event.url).all?.response).toBe(maybe);
    expect(readAnswers(undefined, event.url).dates.size).toBe(0);
  } finally {
    full.mockRestore();
  }
});
it("does not claim a pending answer, or overwrite what the guest typed while waiting", async () => {
  const pending = deferred<Response>();
  const fetch = vi.fn(() => pending.promise);
  const onReply = vi.fn();
  store(yes);
  const panel = (day: string) => h(RsvpPanel, { event, day, fetch, onReply });
  const view = await mount(panel("2027-01-21"));
  await click(radio(view.host, "one"));
  await press(view.host, "Maybe");
  await typeNote(view.host, "First");
  await submit(view.host);
  expect(text(view)).toContain("Sending…");
  expect(text(view)).toContain("You replied: Going");
  expect(text(view)).not.toContain("You replied: Maybe");
  await typeNote(view.host, "I missed the train");
  await view.render(panel("2027-01-28"));
  await act(async () =>
    pending.resolve(
      new Response(null, { status: 201, headers: { location: `${event.url}/../rsvps/b.ttl` } }),
    ),
  );
  await vi.waitFor(() => expect(onReply).toHaveBeenCalled());
  expect(onReply.mock.lastCall?.[0].comment).toBe("First");
  await view.render(panel("2027-01-21"));
  expect(text(view)).toContain("You replied: Maybe");
  expect(noteOf(view.host).value).toBe("I missed the train");
});
it.each([
  "closed",
  "edited",
  "signed out on another page",
  "signed out",
])("handles the host's late reply after the form was %s, without restoring or losing edits", async (state) => {
  const pending = deferred<Response>();
  const fetch = vi.fn(() => pending.promise);
  const onReply = vi.fn();
  let active = true;
  const session = {
    mode: "solid" as const,
    webId: event.organizer,
    displayName: "Jo",
    storageUrl: "https://host.example/",
    fetch,
    publicFetch: web,
    subscribe: () => () => {},
    active: () => active,
  };
  const day = "2027-01-21";
  const form = () => h(RsvpPanel, { event, day, fetch, onReply, own: true, session });
  const view = await mount(form());
  await click(radio(view.host, "one"));
  await typeNote(view.host, "Setting up");
  await submit(view.host);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  await view.unmount();
  if (state === "edited") {
    const second = await mount(form());
    await typeNote(second.host, "Bringing a piano");
  }
  if (state === "signed out on another page") forgetReplies(session.webId);
  if (state === "signed out") active = false;
  await act(async () =>
    pending.resolve(
      new Response(null, { status: 201, headers: { location: `${event.url}/../rsvps/own.ttl` } }),
    ),
  );
  if (state.startsWith("signed out")) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onReply).not.toHaveBeenCalled();
    expect(readAnswers(session.webId, event.url).dates.size).toBe(0);
    return;
  }
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
  expect(onReply.mock.lastCall?.[0]).toMatchObject({ onDate: dayDate(day), comment: "Setting up" });
  const answer = readAnswers(session.webId, event.url).dates.get(day);
  // The host has it, whatever has been typed since.
  expect(answer?.comment).toBe("Setting up");
  if (state === "edited")
    expect(sessionStorage.getItem(sessionStorage.key(0) as string)).toContain("Bringing a piano");
  else expect(sessionStorage.length).toBe(0);
});
it("keeps a failed first reply available to retry after a date switch", async () => {
  const pending = deferred<Response>();
  const fetch = vi.fn(() => pending.promise);
  localStorage.setItem(receiptKey(undefined, event.url), JSON.stringify({ displayName: "Tavi" }));
  const panel = (day: string) => h(RsvpPanel, { event, day, fetch, onReply: vi.fn() });
  const view = await mount(panel("2027-01-21"));
  await click(radio(view.host, "one"));
  await typeNote(view.host, "Almond allergy");
  await submit(view.host);
  expect(text(view)).not.toContain("You replied");
  await view.render(panel("2027-01-28"));
  await act(async () => pending.resolve(new Response(null, { status: 403 })));
  await vi.waitFor(() => expect(notices.error).toHaveBeenCalled());
  await view.render(panel("2027-01-21"));
  expect(text(view)).toContain("Send reply");
  expect(radio(view.host, "one").checked).toBe(true);
  expect(noteOf(view.host).value).toBe("Almond allergy");
});

it("answers for every date, or only for the picked one", async () => {
  const onReply = vi.fn<(reply: Reply) => void>();
  localStorage.setItem(
    receiptKey(undefined, event.url),
    JSON.stringify({ displayName: "Tavi", guestKey: "k" }),
  );
  const panel = (day?: string, patch: Partial<Invitation> = {}) =>
    h(RsvpPanel, { event: { ...event, ...patch }, day, fetch: web, onReply });
  const view = await mount(panel("2027-01-21"));
  expect(text(view)).toContain("Which dates?");
  expect(text(view)).toContain(`Only ${named("2027-01-21")}`);
  expect(radio(view.host, "every").checked).toBe(true);
  // The deadline of that date.
  expect(text(view)).toContain(`Please reply by ${dayText(at("2027-01-20", "12:00:00Z"), now)}`);
  expect(text(view)).toMatch(/Only the host can see your reply\.Send reply$/);
  await submit(view.host);
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
  expect(onReply.mock.lastCall?.[0]).not.toHaveProperty("onDate");
  expect(text(view)).toContain("That is your answer for every date.");
  await click(radio(view.host, "one"));
  await press(view.host, "Can't go");
  await submit(view.host);
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(2));
  expect(onReply.mock.lastCall?.[0]).toMatchObject({
    response: no,
    onDate: dayDate("2027-01-21"),
    // The host sees one guest, whichever dates they answer.
    guestKey: onReply.mock.calls[0]?.[0].guestKey,
  });
  expect(posted[1]).toContain("2027-01-21");
  expect(text(view)).toContain("You replied: Can't go");
  expect(text(view)).toContain(`That is your answer for ${named("2027-01-21")} only.`);
  await view.render(panel("2027-01-28"));
  expect(text(view)).toContain("You replied: Going");
  expect(radio(view.host, "every").checked).toBe(true);
  await view.render(panel("2027-01-21"));
  expect(text(view)).toContain("You replied: Can't go");
  expect(radio(view.host, "one").checked).toBe(true);
  // All dates answered later: that counts for this one too.
  await click(radio(view.host, "every"));
  await press(view.host, "Maybe");
  await submit(view.host);
  await vi.waitFor(() => expect(onReply).toHaveBeenCalledTimes(3));
  await view.render(panel("2027-01-28"));
  expect(text(view)).toContain("You replied: Maybe");
  await view.render(panel("2027-01-21"));
  expect(text(view)).toContain("You replied: Maybe");
  // A date that is over, one it doesn't have, and one that is called off.
  await view.render(panel("2027-01-07"));
  expect(text(view)).toContain("will be marked late");
  await view.render(panel("2027-01-22"));
  expect(text(view)).toContain(`Only ${named("2027-01-14")}`);
  await view.render(panel("2027-01-21", { skippedDates: [dayDate("2027-01-21")] }));
  expect(text(view)).toContain(`${named("2027-01-21")} is called off`);
  expect(view.host.querySelector("form")).toBeNull();
});
it("starts afresh for a date that has no answer, and says when a date is over", async () => {
  store(no, "2027-01-21");
  const panel = (day: string) => h(RsvpPanel, { event, day, fetch: web, onReply: vi.fn() });
  const view = await mount(panel("2027-01-21"));
  expect(text(view)).toContain("You replied: Can't go");
  await view.render(panel("2027-01-28"));
  expect(text(view)).toContain("Will you be there?");
  expect(view.host.querySelector('[aria-pressed="true"]')?.textContent).toBe("Going");
  await view.render(panel("2027-01-07"));
  expect(text(view)).toContain("This date is over");
});
it("keeps an answer with its own date when another is picked while it is sent", async () => {
  const pending = deferred<Response>();
  const fetch = vi.fn(() => pending.promise);
  store(yes);
  const onReply = vi.fn();
  const panel = (day: string) => h(RsvpPanel, { event, day, fetch, onReply });
  const view = await mount(panel("2027-01-21"));
  await click(radio(view.host, "one"));
  await press(view.host, "Can't go");
  await submit(view.host);
  await view.render(panel("2027-01-28"));
  await act(async () =>
    pending.resolve(
      new Response(null, { status: 201, headers: { location: `${event.url}/../rsvps/a.ttl` } }),
    ),
  );
  await vi.waitFor(() => expect(onReply).toHaveBeenCalled());
  expect(text(view)).toContain("You replied: Going");
  await view.render(panel("2027-01-21"));
  expect(text(view)).toContain("You replied: Can't go");
});

it("shows a guest how it repeats, and one date at a time", async () => {
  vi.mocked(readInvitation).mockResolvedValue({
    ...event,
    guestListVisible: true,
    skippedDates: [dayDate("2027-01-28")],
  });
  vi.mocked(readGuestList).mockResolvedValue({
    since: event.created,
    guests: [
      { name: "Bo", response: yes, day: "2027-01-14" },
      { name: "Cleo", response: yes, day: "2027-01-21" },
    ],
  } as never);
  store(yes);
  const view = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
  await vi.waitFor(() => expect(text(view)).toContain("Bo"));
  expect(view.host.querySelector(".ev-head .ev-repeats")?.textContent).toContain("Every week on");
  expect(text(view)).toMatch(/Every week on \w+, 6 dates in all\. Pick a date/);
  expect(text(view)).toContain(`Who's coming on ${named("2027-01-14")}`);
  expect(text(view)).not.toContain("Cleo");
  expect(view.host.querySelector("time")?.getAttribute("datetime")).toBe(
    "2027-01-14T19:00:00.000Z",
  );
  // It was called off after they said yes to every date.
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe(
    `${named("2027-01-28")} is called off.Update your reply if your answer is different now.`,
  );
  await click(radio(view.host, "2027-01-21"));
  expect(view.host.querySelector(".ev-head time")?.getAttribute("datetime")).toBe(
    "2027-01-21T19:00:00.000Z",
  );
  expect(text(view)).toContain("Cleo");
  expect(text(view)).not.toContain("Bo");
  expect(text(view)).toContain(`Only ${named("2027-01-21")}`);
  await click(radio(view.host, "2027-02-04"));
  expect(text(view)).toContain("The host's list covers only the next few dates.");
  await click(radio(view.host, "2027-01-28"));
  expect(text(view)).toContain("Pick another date to reply.");
});
it("shows the guests who may see all replies those that count for the picked date", async () => {
  const listed = { ...event, visibility: "invitees", guestListVisible: true } as Invitation;
  vi.mocked(readInvitation).mockResolvedValue(listed);
  vi.mocked(readReplies).mockResolvedValue({
    replies: [
      { ...reply(yes), url: "https://host.example/a", displayName: "Bo", guestKey: "a" },
      { ...reply(no, "2027-01-21"), url: "https://host.example/b", displayName: "Dee" },
    ],
    invalid: 0,
    missed: 0,
    total: 2,
    nextOffset: null,
    listingLimited: false,
    members: [],
  });
  const view = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
  await vi.waitFor(() => expect(text(view)).toContain("Bo"));
  expect(text(view)).not.toContain("Dee");
  await click(radio(view.host, "2027-01-21"));
  expect(text(view)).toContain("Dee");
});
it("explains why the series cannot be copied while the guest is still on the first date", async () => {
  vi.mocked(readInvitation).mockResolvedValue({
    ...event,
    startDate: new Date("2027-03-13T07:30Z"),
    endDate: new Date("2027-03-13T08:30Z"),
    timeZone: "America/New_York",
    repeats: "FREQ=DAILY;COUNT=3",
  });
  const view = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
  await vi.waitFor(() => expect(text(view)).toContain("Choir"));
  expect(text(view)).toContain("A clock change would give Calendar different dates.");
  expect(text(view)).not.toContain("Add to calendar");
  await click(radio(view.host, "2027-03-14"));
  expect(text(view)).toContain("Calendar skips this date");
  expect(text(view)).not.toContain("Add to calendar");
  expect(saveFile).not.toHaveBeenCalled();
});
it("reports a clock change a calendar file cannot express instead of downloading a different time", async () => {
  vi.mocked(readInvitation).mockResolvedValue({
    ...event,
    timeZone: "Europe/London",
    startDate: new Date("2027-10-31T01:30:00Z"),
    endDate: new Date("2027-10-31T02:30:00Z"),
  });
  const view = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
  await vi.waitFor(() => expect(text(view)).toContain("Add to calendar"));
  await press(view.host, "Add to calendar");
  expect(saveFile).not.toHaveBeenCalled();
  expect(notices.error).toHaveBeenCalledWith(expect.stringContaining("can't represent"));
});
it("reports a file that could not be saved, and lets the guest try again", async () => {
  saveFile.mockRejectedValueOnce(new Error("no space")).mockResolvedValueOnce(true);
  const view = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
  await vi.waitFor(() => expect(text(view)).toContain("Add to calendar"));
  await press(view.host, "Add to calendar");
  expect(notices.error).toHaveBeenCalledWith("Couldn't save the calendar file. Try again.");
  await press(view.host, "Add to calendar");
  expect(saveFile).toHaveBeenCalledTimes(2);
  expect(notices.error).toHaveBeenCalledTimes(1);
});

it("shows an event that doesn't repeat as it always was", async () => {
  const { repeats: _repeats, timeZone: _zone, ...once } = event;
  const plain = { ...once, startDate: at("2027-01-14"), endDate: at("2027-01-14", "21:00:00Z") };
  vi.mocked(readInvitation).mockResolvedValue(plain);
  const view = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
  await vi.waitFor(() => expect(text(view)).toContain("Will you be there?"));
  expect(view.host.querySelector('input[type="radio"]')).toBeNull();
  const plan: Plan = planOf(plain);
  expect(plan).not.toHaveProperty("repeats");
});
