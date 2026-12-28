// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  dayDate,
  EVENT_STATUS,
  type EventData,
  type EventDate,
  eventDates,
  type Invitation,
  type Reply,
  RSVP_RESPONSE,
  readReplies,
} from "@jeswr/solid-events";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { EventCard } from "../../src/apps/events/components/event-cards";
import { EventDates, firstDate } from "../../src/apps/events/components/event-dates";
import { OrganiserDetail } from "../../src/apps/events/components/event-detail";
import { EventHeader, statusOf } from "../../src/apps/events/components/event-view";
import { TellGuests } from "../../src/apps/events/components/tell-guests";
import { goingOn } from "../../src/apps/events/lib/overview";
import { setDateLocale } from "../../src/lib/dates";
import { act, click, deferred, h, mount } from "../drive-ui-dom";

vi.mock("@jeswr/solid-events", async (original) => {
  const model = await original<typeof import("@jeswr/solid-events")>();
  return { ...model, eventDates: vi.fn(model.eventDates), readReplies: vi.fn() };
});
const notices = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
// Portals and pointer menus are suite-ui's own; these tests need what they contain.
vi.mock("@jeswr/suite-ui", async (original) => {
  const box = ({ children }: { children: ReactNode }) => h("div", null, children);
  const dialog = ({ open, children }: { open?: boolean; children: ReactNode }) =>
    open ? h("div", { role: "dialog" }, children) : null;
  const button = ({ children, onClick }: { children: ReactNode; onClick?: () => void }) =>
    h("button", { type: "button", onClick }, children);
  return {
    ...(await original<typeof import("@jeswr/suite-ui")>()),
    toast: notices,
    Dialog: dialog,
    DialogContent: box,
    DialogHeader: box,
    DialogFooter: box,
    DialogTitle: box,
    DialogDescription: box,
    AlertDialog: dialog,
    AlertDialogContent: box,
    AlertDialogHeader: box,
    AlertDialogFooter: box,
    AlertDialogTitle: box,
    AlertDialogDescription: box,
    AlertDialogAction: button,
    AlertDialogCancel: button,
    DropdownMenu: box,
    DropdownMenuTrigger: box,
    DropdownMenuContent: box,
    DropdownMenuItem: ({ children, onSelect }: { children: ReactNode; onSelect?: () => void }) =>
      h("button", { type: "button", onClick: onSelect }, children),
  };
});
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: ReactNode }) => h("h1", null, children),
}));
vi.mock("@/apps/calendar/components/add-to-calendar", () => ({ AddToCalendar: () => null }));
const ownPanel = vi.hoisted(() => vi.fn((_props: { onReply(reply: Reply): void }) => null));
vi.mock("../../src/apps/events/components/rsvp-panel", () => ({ RsvpPanel: ownPanel }));
const email = vi.hoisted(() => vi.fn());
const tell = vi.hoisted(() => vi.fn());
vi.mock("../../src/apps/events/components/send-invitations", async (original) => ({
  ...(await original<typeof import("../../src/apps/events/components/send-invitations")>()),
  emailGuests: email,
  tellOfChange: tell,
}));
const context = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../../src/apps/events/state/events-context", () => ({ useEvents: () => context.value }));

const ME = "https://host.example/me";
/** Every Thursday evening from the last one of 2026. */
const event: Invitation = {
  url: "https://host.example/events/e/index.ttl",
  etag: '"one"',
  name: "Choir",
  startDate: new Date("2026-12-31T19:00:00Z"),
  endDate: new Date("2026-12-31T22:00:00Z"),
  repeats: "FREQ=WEEKLY",
  timeZone: "Europe/London",
  organizer: ME,
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "link",
  guestListVisible: false,
  publication: "published",
  created: new Date("2026-12-01T12:00:00Z"),
  modified: new Date("2026-12-01T12:00:00Z"),
};
const { yes, no } = RSVP_RESPONSE;
const reply = (name: string, patch: Partial<Reply> = {}): Reply => ({
  url: `https://host.example/events/e/rsvps/${name}${patch.onDate ? "-one" : ""}.ttl`,
  event: `${event.url}#it`,
  displayName: name,
  guestKey: `sha256:${name}`,
  response: yes,
  additionalGuests: 0,
  repliedAt: new Date("2027-01-02T12:00:00Z"),
  ...patch,
});
/** Bo comes to all of them, Cleo to all but the 14th, and Tavi only then. */
const replies = [
  reply("Bo"),
  reply("Cleo"),
  reply("Cleo", {
    onDate: dayDate("2027-01-14"),
    response: no,
    repliedAt: new Date("2027-01-03T12:00:00Z"),
  }),
  reply("Tavi", { onDate: dayDate("2027-01-14"), additionalGuests: 2 }),
];
const page = {
  replies,
  invalid: 0,
  missed: 0,
  total: replies.length,
  nextOffset: null,
  listingLimited: false,
  members: [],
};
beforeEach(() => {
  setDateLocale("en-GB");
  vi.useFakeTimers({ now: new Date("2027-01-04T12:00:00Z"), toFake: ["Date"] });
  vi.mocked(readReplies).mockReset().mockResolvedValue(page);
  for (const mock of [...Object.values(notices), email, tell]) mock.mockReset();
  return () => {
    vi.useRealTimers();
    setDateLocale(undefined);
  };
});
const buttons = (host: ParentNode, label: string) =>
  [...host.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);
const press = async (host: ParentNode, label: string) => {
  const found = buttons(host, label).at(-1);
  if (!found) throw new Error(`Missing ${label}`);
  await click(found);
};
const radios = (host: ParentNode) => [
  ...host.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
];
const radio = (host: ParentNode, day: string) =>
  radios(host).find(({ value }) => value === day) as HTMLInputElement;
const labels = (host: ParentNode) => radios(host).map((r) => r.closest("label")?.textContent);
const dialog = (host: ParentNode) => host.querySelector('[role="dialog"]') as HTMLElement;

it("shows the coming date and how the event repeats", async () => {
  const view = await mount(h(EventHeader, { event, own: true }));
  const time = view.host.querySelector("time");
  expect(time?.textContent).toBe("Thursday 7 January, 19:00 to 22:00");
  expect(time?.getAttribute("datetime")).toBe("2027-01-07T19:00:00.000Z");
  expect(view.host.querySelector(".ev-repeats")?.textContent).toBe("Every week on Thursday");
  // One that is still going is the date that is on.
  vi.setSystemTime(new Date("2027-01-07T21:00:00Z"));
  await view.render(h(EventHeader, { event: { ...event }, own: true }));
  expect(view.host.querySelector("time")?.textContent).toContain("Thursday 7 January");
  // An ordinary event has nothing more to say.
  const { repeats: _, timeZone: __, ...once } = event;
  await view.render(h(EventHeader, { event: once, own: true }));
  expect(view.host.querySelector(".ev-repeats")).toBeNull();
  expect(view.host.textContent).toContain("Ended");
});
it("explains why the local date is Thursday when the series repeats on Fridays in Tokyo", async () => {
  const abroad = { ...event, timeZone: "Asia/Tokyo" };
  const view = await mount(h(EventHeader, { event: abroad }));
  expect(view.host.querySelector("time")?.textContent).toContain("Thursday 7 January");
  expect(view.host.textContent).toContain("Every week on Friday");
  expect(view.host.textContent).toContain(
    "The schedule follows Tokyo time. Dates are shown in your time zone.",
  );
  await view.render(h(EventHeader, { event }));
  expect(view.host.textContent).not.toContain("Dates are shown in your time zone");
});
it("warns when a date moved by the clocks will be missing from Calendar", async () => {
  const early = {
    ...event,
    startDate: new Date("2027-03-27T01:30Z"),
    endDate: new Date("2027-03-27T02:30Z"),
    repeats: "FREQ=DAILY;COUNT=3",
  };
  const dates = eventDates(early);
  const view = await mount(h(EventHeader, { event: early, picked: dates[1] }));
  expect(view.host.textContent).toContain("Calendar skips this date");
  expect(view.host.textContent).toContain("extra date");
  await view.render(
    h(EventHeader, { event: { ...early, repeats: "FREQ=DAILY" }, picked: dates[1] }),
  );
  expect(view.host.textContent).toContain("Calendar skips this date.");
  expect(view.host.textContent).not.toContain("extra date");
  await view.render(h(EventHeader, { event: early, picked: dates[2] }));
  expect(view.host.textContent).not.toContain("Calendar skips");
  await view.render(
    h(EventHeader, {
      event: early,
      picked: { ...(dates[1] as EventDate), skipped: true },
    }),
  );
  expect(view.host.textContent).not.toContain("Calendar skips");
});

it("has ended only when all its dates are over", () => {
  expect(statusOf(event)).toBeUndefined();
  const twice = { ...event, repeats: "FREQ=WEEKLY;COUNT=2" };
  expect(statusOf(twice, new Date("2027-01-07T21:59:00Z"))).toBeUndefined();
  expect(statusOf(twice, new Date("2027-01-07T22:01:00Z"))).toBe("Ended");
  const off = { ...twice, skippedDates: [dayDate("2027-01-07")] };
  expect(statusOf(off, new Date("2027-01-04T12:00:00Z"))).toBe("Ended");
});
it("knows which date to show first", () => {
  vi.mocked(eventDates).mockClear();
  expect(firstDate(event)?.day).toBe("2027-01-07");
  expect(firstDate({ ...event, skippedDates: [dayDate("2027-01-07")] })?.day).toBe("2027-01-14");
  const twice = { ...event, repeats: "FREQ=WEEKLY;COUNT=2" };
  expect(firstDate(twice, new Date("2028-01-01T12:00:00Z"))?.day).toBe("2027-01-07");
  const none = { ...twice, skippedDates: [dayDate("2026-12-31"), dayDate("2027-01-07")] };
  expect(firstDate(none)?.day).toBe("2027-01-07");
  const { repeats: _, timeZone: __, ...once } = event;
  expect(firstDate(once)).toBeUndefined();
  expect(vi.mocked(eventDates).mock.calls.some(([, options]) => options?.most === Infinity)).toBe(
    false,
  );
});
it("counts who comes to the date on a card", async () => {
  const card = async (now: string) => {
    const props = { event, href: "/", fetch: vi.fn(), now: new Date(now) };
    const view = await mount(h(EventCard, { ...props, controller: { repository: {} } as never }));
    await vi.waitFor(() => expect(view.host.textContent).toContain("going"));
    return view.host.textContent;
  };
  const first = await card("2027-01-04T12:00:00Z");
  expect(first).toContain("Thu 7 Jan, 19:00 to 22:00");
  expect(first).toContain("Every week on Thursday");
  expect(first).toContain("2 going");
  expect(first).not.toContain("can't go");
  const second = await card("2027-01-08T12:00:00Z");
  expect(second).toContain("Thu 14 Jan");
  expect(second).toContain("4 going, 1 can't go");
});
it("counts each date's replies, the dates without their own alike", () => {
  const dates = eventDates(event, { from: new Date(), most: 3 });
  expect([...goingOn(event, replies, dates)]).toEqual([
    ["2027-01-07", "2 going"],
    ["2027-01-14", "4 going"],
    ["2027-01-21", "2 going"],
  ]);
});

it("offers the next eight dates, then more, and says which are called off", async () => {
  const onPick = vi.fn();
  const about = { ...event, skippedDates: [dayDate("2027-01-14")] };
  const counts = new Map([
    ["2027-01-07", "2 going"],
    ["2027-01-14", "4 going"],
  ]);
  const props = { event: about, day: "2027-01-07", onPick, counts };
  const view = await mount(h(EventDates, props));
  document.body.append(view.host);
  expect(labels(view.host)).toHaveLength(8);
  expect(labels(view.host).slice(0, 3)).toEqual([
    "Thu 7 Jan, 19:00 2 going",
    "Thu 14 Jan, 19:00 Called off",
    "Thu 21 Jan, 19:00",
  ]);
  expect(view.host.querySelector("s")?.textContent).toBe("Thu 14 Jan, 19:00");
  // One group with a name, so the arrow keys and a screen reader know that they belong together.
  const group = view.host.querySelector('[role="radiogroup"]');
  const name = document.getElementById(group?.getAttribute("aria-labelledby") ?? "");
  expect(name?.textContent).toBe("Dates");
  expect(new Set(radios(view.host).map((r) => r.name)).size).toBe(1);
  expect(radio(view.host, "2027-01-07").checked).toBe(true);
  await click(radio(view.host, "2027-01-21"));
  expect(onPick).toHaveBeenCalledWith("2027-01-21");
  await press(view.host, "More dates");
  expect(labels(view.host)).toHaveLength(16);
  // The keyboard goes on from the first new one, without picking it.
  expect((document.activeElement as HTMLInputElement).value).toBe("2027-03-04");
  expect(onPick).toHaveBeenCalledOnce();
  view.host.remove();
});
it("keeps the picked date in sight, and has no more dates than the event", async () => {
  const props = { onPick: vi.fn(), event: { ...event, repeats: "FREQ=WEEKLY;COUNT=3" } };
  const view = await mount(h(EventDates, { ...props, day: "2026-12-31" }));
  expect(radios(view.host).map(({ value }) => value)).toEqual([
    "2026-12-31",
    "2027-01-07",
    "2027-01-14",
  ]);
  expect(buttons(view.host, "More dates")).toHaveLength(0);
  await view.render(h(EventDates, { ...props, event, day: "2027-06-03" }));
  expect(radios(view.host).at(-1)?.value).toBe("2027-06-03");
  await view.render(h(EventDates, { ...props, event, day: "2027-06-04" }));
  expect(radios(view.host)).toHaveLength(8);
  const { repeats: _, timeZone: __, ...once } = event;
  await view.render(h(EventDates, { ...props, event: once, day: undefined }));
  expect(view.host.textContent).toBe("");
});

const organise = (patch: Record<string, unknown> = {}) => {
  let stored: EventData | undefined;
  const controller = {
    repository: {
      invitees: vi.fn().mockResolvedValue([]),
      isShared: vi.fn().mockResolvedValue(false),
      updateGuestList: vi.fn(async () => undefined),
    },
    settled: vi.fn().mockResolvedValue(undefined),
    save: vi.fn((data: EventData) => {
      stored = data;
    }),
    saved: vi.fn(() => stored),
    ...patch,
  };
  const session = {
    mode: "solid",
    webId: ME,
    storageUrl: "https://host.example/",
    fetch: vi.fn(),
    publicFetch: vi.fn(),
  };
  context.value = { session, controller, saving: 0 };
  return controller;
};
const detail = (about: Invitation = event) =>
  h(OrganiserDetail, { event: about, onDuplicate: vi.fn(), onDeleted: vi.fn() });
const heading = (host: ParentNode) =>
  [...host.querySelectorAll("h2")].find((h2) => h2.textContent?.startsWith("Replies"))?.textContent;
const opened = async (about?: Invitation) => {
  const view = await mount(detail(about));
  if (about?.publication !== "draft")
    await vi.waitFor(() => expect(view.host.querySelector(".ev-tally")).not.toBeNull());
  return view;
};
const going = (host: ParentNode) => host.querySelector(".ev-tally dd")?.textContent;

it("counts only undated answers on the card, detail and copied list after stopping a series", async () => {
  organise();
  const { repeats: _rule, timeZone: _zone, ...once } = event;
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const { host } = await opened(once);
  expect.soft(going(host)).toBe("2");
  await press(host, "Copy guest list");
  const copied = writeText.mock.lastCall?.[0];
  expect.soft(copied).toContain("Going (2)\n- Bo\n- Cleo");
  expect.soft(copied).not.toContain("Tavi");
  const card = await mount(
    h(EventCard, {
      event: once,
      href: "/",
      fetch: vi.fn(),
      now: new Date(),
      controller: { repository: {} } as never,
    }),
  );
  await vi.waitFor(() => expect(card.host.textContent).toContain("going"));
  expect(card.host.textContent).toContain("2 going");
  expect(card.host.textContent).not.toContain("can't go");
});

it("offers the host the picked date for their own reply", async () => {
  organise();
  const { host } = await opened();
  await click(radio(host, "2027-01-14"));
  expect(host.querySelector(".ev-head time")?.getAttribute("datetime")).toBe(
    "2027-01-14T19:00:00.000Z",
  );
  await press(host, "Add yourself");
  expect(ownPanel.mock.lastCall?.[0]).toMatchObject({ event, day: "2027-01-14", own: true });
});

it("does not let the host's late reply close the guest editor or another reply", async () => {
  organise();
  const { host } = await opened({ ...event, visibility: "invitees" });
  const ownReply = async () => {
    await press(host, "Add yourself");
    expect(dialog(host).textContent).toContain("Your own reply");
    return ownPanel.mock.lastCall?.[0].onReply;
  };
  const first = await ownReply();
  await press(host, "Invite people");
  expect(dialog(host).textContent).not.toContain("Your own reply");
  await act(() => first?.(reply("Host", { agent: ME })));
  expect(dialog(host)).not.toBeNull();
  const second = await ownReply();
  await press(host, "Invite people");
  const third = await ownReply();
  await act(() => second?.(reply("Host", { agent: ME })));
  expect(dialog(host)?.textContent).toContain("Your own reply");
  await act(() => third?.(reply("Host", { agent: ME })));
  expect(dialog(host)).toBeNull();
});

it("shows the host the replies for the date picked, and copies that date's guest list", async () => {
  vi.mocked(eventDates).mockClear();
  organise();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const deadline = { ...event, rsvpDeadline: new Date("2026-12-30T18:00:00Z") };
  const { host } = await opened(deadline);
  expect(heading(host)).toBe("Replies for Thursday 7 January");
  expect(going(host)).toBe("2");
  expect(labels(host).slice(0, 2)).toEqual([
    "Thu 7 Jan, 19:00 2 going",
    "Thu 14 Jan, 19:00 4 going",
  ]);
  expect(host.textContent).toContain("Wednesday 6 January, 18:00");
  await click(radio(host, "2027-01-14"));
  expect(heading(host)).toBe("Replies for Thursday 14 January");
  expect(going(host)).toBe("4");
  expect(host.textContent).toContain("Wednesday 13 January, 18:00");
  await press(host, "Copy guest list");
  const text = writeText.mock.lastCall?.[0];
  expect(text).toContain("Choir\nThursday 14 January, 19:00 to 22:00");
  expect(text).toContain("Going (4, including 2 extra guests)\n- Bo\n- Tavi +2");
  expect(text).toContain("Can't go (1)\n- Cleo");
  await vi.waitFor(() =>
    expect(notices.success).toHaveBeenCalledWith("Guest list for Thursday 14 January copied"),
  );
  expect(vi.mocked(eventDates).mock.calls.some(([, options]) => options?.most === Infinity)).toBe(
    false,
  );
});
it("describes dates, a move and a place change separately in the host's question", async () => {
  const prompt = (patch: Partial<Invitation>) =>
    h(TellGuests, {
      before: event,
      event: { ...event, ...patch },
      guests: [],
      onTell: vi.fn(),
      onEmail: vi.fn(),
      onDismiss: vi.fn(),
    });
  const view = await mount(prompt({ repeats: "FREQ=WEEKLY;INTERVAL=2", location: "Barn" }));
  expect(view.host.textContent).toContain("You changed the dates and place.");
  await view.render(prompt({ skippedDates: [dayDate("2027-01-14")], location: "Barn" }));
  expect(view.host.textContent).toContain(
    "You changed the place. Thursday 14 January is called off.",
  );
  expect(view.host.textContent).not.toContain("You changed the time");
});
it("offers to tell named guests only after a date is saved, including when it comes back", async () => {
  const pending = deferred<void>();
  const controller = organise({ settled: vi.fn(() => pending.promise) });
  const guest = {
    webId: "https://maya.example/me",
    event: `${event.url}#it`,
    invitedAt: new Date(),
  };
  controller.repository.invitees.mockResolvedValue([guest]);
  const view = await opened({ ...event, visibility: "invitees" });
  await press(view.host, "Call off this date");
  await press(dialog(view.host), "Call it off");
  const saved = controller.save.mock.lastCall?.[0] as Invitation;
  await view.render(detail(saved));
  const prompt = () => view.host.querySelector(".ev-tell");
  expect(prompt()).toBeNull();
  await act(async () => pending.resolve());
  expect(prompt()?.textContent).toContain("Thursday 7 January is called off.");
  expect(prompt()?.textContent).not.toContain("You changed the time");
  expect(tell).not.toHaveBeenCalled();
  await press(view.host, "Tell 1 guest");
  expect(tell).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ event: saved, guests: [guest] }),
  );
  expect(prompt()).toBeNull();
  await press(view.host, "Bring it back");
  await view.render(detail(controller.save.mock.lastCall?.[0] as Invitation));
  expect(prompt()?.textContent).toContain("Thursday 7 January is on again.");
  await press(view.host, "Not now");
  expect(tell).toHaveBeenCalledTimes(1);
});
it("calls off the picked date once the host has confirmed, and brings it back", async () => {
  const controller = organise();
  vi.mocked(readReplies).mockResolvedValue({
    ...page,
    replies: [...replies, reply("Maya", { agent: "https://maya.example/me" })],
  });
  const about = { ...event, skippedDates: [dayDate("2027-01-21")] };
  const view = await opened(about);
  await click(radio(view.host, "2027-01-14"));
  await press(view.host, "Call off this date");
  expect(controller.save).not.toHaveBeenCalled();
  expect(dialog(view.host).textContent).toContain("Call off Thursday 14 January?");
  expect(dialog(view.host).textContent).toContain("crossed out and called off");
  expect(dialog(view.host).textContent).toContain("Guests aren't told automatically.");
  await press(dialog(view.host), "Call it off");
  const [saved, invitees, existing] = controller.save.mock.lastCall as unknown as [
    Invitation,
    unknown[],
    Invitation,
  ];
  expect(saved.skippedDates).toEqual([dayDate("2027-01-21"), dayDate("2027-01-14")]);
  expect(saved.startDate).toEqual(event.startDate);
  expect(saved.modified).toEqual(new Date());
  expect(invitees).toEqual([]);
  expect(existing).toBe(about);
  await vi.waitFor(() => expect(notices.success).toHaveBeenCalledOnce());
  const [said, options] = notices.success.mock.lastCall as [
    string,
    { description: string; action: { onClick(): void } },
  ];
  expect(said).toBe("Thursday 14 January is called off");
  expect(options.description).toBe("Your guests haven't been told.");
  options.action.onClick();
  expect(email.mock.lastCall?.[1]).toContain("https://maya.example/me");
  expect(decodeURIComponent(email.mock.lastCall?.[2]([]))).toContain(
    "Thursday 14 January is called off.",
  );
  // It stays picked, and can be put back.
  await view.render(detail(saved));
  expect(view.host.querySelector(".ev-tell")?.textContent).toContain(
    "Thursday 14 January is called off.",
  );
  expect(radio(view.host, "2027-01-14").checked).toBe(true);
  expect(view.host.textContent).toContain("Thursday 14 January is called off.");
  expect(buttons(view.host, "Call off this date")).toHaveLength(0);
  await press(view.host, "Bring it back");
  expect((controller.save.mock.lastCall as unknown as [Invitation])[0].skippedDates).toEqual([
    dayDate("2027-01-21"),
  ]);
  await vi.waitFor(() =>
    expect(notices.success.mock.lastCall?.[0]).toBe("Thursday 14 January is on again"),
  );
  await view.render(detail(controller.save.mock.lastCall?.[0] as Invitation));
  expect(view.host.querySelector(".ev-tell")).toBeNull();
});
it("says nothing to the next account of a date the last one called off", async () => {
  const slow = deferred<void>();
  const controller = organise({ settled: vi.fn(() => slow.promise) });
  let active = true;
  Object.assign(context.value.session as object, { active: () => active });
  const { host } = await opened();
  await press(host, "Call off this date");
  await press(dialog(host), "Call it off");
  expect(controller.save).toHaveBeenCalledOnce();
  active = false;
  await act(async () => slow.resolve());
  expect(notices.success).not.toHaveBeenCalled();
});
it("keeps the next date picked when it is the one called off", async () => {
  const controller = organise();
  const view = await opened();
  await press(view.host, "Call off this date");
  await press(dialog(view.host), "Call it off");
  await view.render(detail(controller.save.mock.lastCall?.[0] as Invitation));
  expect(radio(view.host, "2027-01-07").checked).toBe(true);
  expect(view.host.querySelector("time")?.textContent).toContain("Thursday 14 January");
});
it("says nothing of a date that couldn't be saved, or when the host thinks again", async () => {
  const controller = organise({ saved: vi.fn(() => event) });
  const { host } = await opened();
  await press(host, "Call off this date");
  await press(dialog(host), "Keep this date");
  expect(controller.save).not.toHaveBeenCalled();
  await press(dialog(host), "Call it off");
  await vi.waitFor(() => expect(controller.saved).toHaveBeenCalled());
  expect(notices.success).not.toHaveBeenCalled();
});
it("offers to cancel the event instead of calling off its last date", async () => {
  const controller = organise();
  const { host } = await opened({
    ...event,
    repeats: "FREQ=WEEKLY;COUNT=3",
    skippedDates: [dayDate("2027-01-14")],
  });
  expect(host.textContent).toContain("Thursday 7 January is the only date left.");
  expect(buttons(host, "Call off this date")).toHaveLength(0);
  const section = host.querySelector(".ev-dates") as HTMLElement;
  await press(section, "Cancel event");
  expect(dialog(host).textContent).toContain("Cancel Choir?");
  await press(dialog(host), "Cancel event");
  expect(controller.save.mock.lastCall?.[0]).toMatchObject({
    eventStatus: EVENT_STATUS.cancelled,
  });
  // The one called off can still come back.
  await click(radio(host, "2027-01-14"));
  expect(buttons(host, "Bring it back")).toHaveLength(1);
});
it("only shows the dates of an event that is cancelled or over", async () => {
  organise();
  const cancelled = await opened({ ...event, eventStatus: EVENT_STATUS.cancelled });
  expect(radios(cancelled.host)).toHaveLength(8);
  const over = await opened({ ...event, repeats: "FREQ=WEEKLY;UNTIL=20270101T000000Z" });
  expect(radios(over.host).map(({ value }) => value)).toEqual(["2026-12-31"]);
  expect(over.host.textContent).toContain("Ended");
  for (const { host } of [cancelled, over])
    expect(buttons(host, "Call off this date")).toHaveLength(0);
});
it("lets a draft leave a date out, and has no counts for it", async () => {
  const controller = organise();
  const { host } = await opened({ ...event, publication: "draft" });
  expect(labels(host)[0]).toBe("Thu 7 Jan, 19:00");
  await press(host, "Call off this date");
  expect(dialog(host).textContent).toContain("once you publish the event");
  await press(dialog(host), "Call it off");
  await vi.waitFor(() => expect(controller.saved).toHaveBeenCalled());
  expect(notices.success).toHaveBeenCalledWith("Thursday 7 January is called off", {});
});
it("leaves an event that doesn't repeat as it was", async () => {
  organise();
  const { repeats: _, timeZone: __, ...once } = event;
  const later = new Date("2027-01-07T19:00:00Z");
  const { endDate: ___, ...simple } = { ...once, startDate: later };
  const { host } = await opened(simple);
  expect(heading(host)).toBe("Replies");
  expect(host.querySelector(".ev-dates")).toBeNull();
  expect(buttons(host, "Call off this date")).toHaveLength(0);
});
