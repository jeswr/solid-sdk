// AUTHORED-BY GPT-6.3 Astra
import {
  createEventsRepository,
  EVENT_STATUS,
  type EventData,
  RSVP_RESPONSE,
} from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import { type CalendarEvent, calendarIO } from "../src/apps/calendar/lib/model";
import { EntryChangedError, entryDocumentName } from "../src/apps/calendar/state/add-to-calendar";
import { checkInvitationTime } from "../src/apps/calendar/state/invitation-time";
import type { Occurrence } from "../src/apps/calendar/state/view";
import { readReceipt, writeReceipt } from "../src/apps/events/lib/invitations";
import { forgetReplies } from "../src/apps/events/lib/reply-session";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import "./drive-ui-dom";

// Two in-memory pods. In Node the browser's public transport would require DNS.
vi.mock("../src/apps/events/state/transport", () => ({
  invitationFetch: (session: PodSession) => session.fetch,
}));

const guest = "https://reader.example/";
const owner = "https://inviter.example/";
const organiser = `${owner}profile/card#me`;
const container = `${guest}calendar/personal/`;
const name = "Tea at the pier";
const date = new Date("2026-10-01T10:00Z");
const later = new Date("2026-11-04T16:00Z");
const first = new Date("2026-11-04T14:00Z");
const mine = {
  name: "Tea with Mo",
  location: "Under the clock",
  description: "Meet at the bus stop",
  reminders: [{ triggerOffset: "-PT10M" }],
  timeZone: "Europe/London",
};
beforeEach(() => {
  localStorage.clear();
  forgetReplies();
});

async function fixture(change: Partial<EventData> = {}, personal: Partial<CalendarEvent> = {}) {
  const host = createDemoPod({ root: owner });
  const pod = createDemoPod({ root: guest });
  const repository = createEventsRepository({
    fetch: host.fetch,
    storageRoot: owner,
    owner: organiser,
    demo: true,
  });
  const invitation = await repository.create({
    name,
    startDate: later,
    organizer: organiser,
    eventStatus: EVENT_STATUS.scheduled,
    visibility: "link",
    guestListVisible: false,
    publication: "published",
    created: date,
    modified: date,
    ...change,
  });
  const remote = vi.fn<typeof globalThis.fetch>(host.fetch);
  const session: PodSession = {
    webId: `${guest}card#me`,
    storageUrl: guest,
    mode: "solid",
    displayName: "Mo",
    fetch: (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      return url.startsWith(guest) ? pod.fetch(input, init) : remote(input, init);
    },
    publicFetch: remote,
    subscribe: () => () => undefined,
  };
  const io = calendarIO(session.fetch, guest);
  const uid = `${invitation.url}#it`;
  const url = `${container}${entryDocumentName(uid)}`;
  await io.saveEvent(
    url,
    { ...mine, uid, start: first, end: new Date(+first + 3600000), ...personal },
    { create: true },
  );
  const read = async () => {
    const item = await io.loadEvent(url);
    if (!item?.etag) throw new Error("Missing entry");
    return { ...item, etag: item.etag };
  };
  const item: Occurrence = {
    ...(await read()),
    id: "tea",
    calendar: {
      url: `${guest}calendar/personal.ttl`,
      container,
      title: "Personal",
      colour: "red",
      etag: null,
    },
  };
  let live = true;
  const check = (picked = item) => checkInvitationTime(session, picked, () => live);
  const review = async () => {
    const result = await check();
    if (typeof result === "string") throw new Error(`No change: ${result}`);
    return result;
  };
  return {
    read,
    close: () => {
      live = false;
    },
    check,
    review,
    io,
    repository,
    session,
    invitation,
    remote,
    item,
    url,
    uid,
  };
}
it("compares the time with no receipt and updates just the dates on a second device", async () => {
  const { read, check, review, remote, session, invitation } = await fixture();
  const offer = await review();
  expect(offer.before.start).toEqual(first);
  expect(offer.after.start).toEqual(later);
  expect((await read()).data.start).toEqual(first);
  expect(await offer.update()).toBe(true);
  expect((await read()).data).toMatchObject({
    ...mine,
    start: later,
    end: new Date(+later + 3600000),
  });
  expect(await check()).toBe("same");
  expect(readReceipt(session.webId, invitation.url)).toBeUndefined();
  expect(remote).toHaveBeenCalledTimes(3);
  for (const [input, init] of remote.mock.calls) {
    expect(input instanceof Request ? input.url : String(input)).toBe(invitation.url);
    expect(init?.method ?? "GET").toBe("GET");
    expect(JSON.stringify(init)).not.toContain(mine.description);
  }
});
it("compares the actual series, even from a later occurrence, and shows all the new exceptions", async () => {
  const { item, read, check } = await fixture(
    {
      repeats: "FREQ=WEEKLY;COUNT=5",
      timeZone: "Europe/London",
      skippedDates: [new Date("2026-11-11T00:00Z")],
    },
    { recurrence: { frequency: "WEEKLY", count: 4 } },
  );
  const offer = await check({
    ...item,
    data: { ...item.data, start: new Date("2026-11-18T14:00Z") },
  });
  if (typeof offer === "string") throw new Error(offer);
  expect(offer.before.start).toEqual(first);
  expect(offer.after.recurrence?.exceptDate).toEqual([new Date("2026-11-11T16:00Z")]);
  expect(await offer.update()).toBe(true);
  expect((await read()).data).toMatchObject({
    ...mine,
    start: later,
    recurrence: { count: 5, exceptDate: offer.after.recurrence?.exceptDate },
  });
  expect(await check()).toBe("same");
});
it("rechecks both versions and the reply before applying a decision", async () => {
  const { review, read, repository, session, invitation, io, url, uid } = await fixture();
  const beforeEdit = await review();
  const item = await read();
  await io.saveEvent(url, { ...item.data, description: "New note" }, { etag: item.etag });
  await expect(beforeEdit.update()).rejects.toBeInstanceOf(EntryChangedError);
  const beforeReply = await review();
  writeReceipt(
    session.webId,
    invitation.url,
    {
      event: uid,
      response: RSVP_RESPONSE.no,
      guestKey: "me",
      additionalGuests: 0,
      repliedAt: date,
    },
    invitation,
  );
  expect(await beforeReply.update()).toBe(false);
  const beforeHost = await review();
  await repository.update(invitation, { ...invitation, startDate: new Date("2026-11-04T18:00Z") });
  expect(await beforeHost.update()).toBe(false);
  expect((await read()).data).toMatchObject({ description: "New note", start: first });
});
it("rejects a stale or missing entry, a forged link and any calendar the reader does not own before contacting a host", async () => {
  const { item, check, io, read, url, remote, close } = await fixture();
  for (const flags of [{ imported: true }, { hosted: true }] as const)
    await expect(check({ ...item, calendar: { ...item.calendar, ...flags } })).rejects.toThrow(
      EntryChangedError,
    );
  await expect(check({ ...item, url: `${container}not-linked.ttl` })).rejects.toThrow(
    EntryChangedError,
  );
  const local = "https://127.0.0.1/events/a/index.ttl#it";
  await expect(
    check({
      ...item,
      url: `${container}${entryDocumentName(local)}`,
      data: { ...item.data, uid: local },
    }),
  ).rejects.toThrow(EntryChangedError);
  const old = await read();
  await io.saveEvent(url, { ...old.data, uid: "another" }, { etag: old.etag });
  await expect(check()).rejects.toThrow(EntryChangedError);
  close();
  await expect(check()).rejects.toThrow(EntryChangedError);
  expect(remote).not.toHaveBeenCalled();
});
it("leaves cancelled, unpublished and unsupported schedules untouched", async () => {
  expect(await (await fixture({ eventStatus: EVENT_STATUS.cancelled })).check()).toBe("cancelled");
  expect(await (await fixture({ publication: "draft" })).check()).toBe("unavailable");
  expect(
    await (
      await fixture({
        startDate: new Date("2027-03-13T07:30Z"),
        timeZone: "America/New_York",
        repeats: "FREQ=DAILY;COUNT=3",
      })
    ).check(),
  ).toBe("unavailable");
});
it("distinguishes a private invitation from a network failure and ignores sign-out during a check", async () => {
  const { remote, check, review, session, read } = await fixture();
  for (const status of [401, 403]) {
    remote.mockResolvedValueOnce(new Response(null, { status }));
    expect(await check()).toBe("private");
  }
  remote.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(check()).rejects.toMatchObject({ status: 503 });
  const offer = await review();
  forgetReplies(session.webId);
  expect(await offer.update()).toBe(false);
  expect((await read()).data.start).toEqual(first);
  const original = remote.getMockImplementation();
  if (!original) throw new Error("Missing host");
  remote.mockImplementationOnce((input, init) => {
    forgetReplies(session.webId);
    return original(input, init);
  });
  await expect(check()).rejects.toThrow(EntryChangedError);
});
