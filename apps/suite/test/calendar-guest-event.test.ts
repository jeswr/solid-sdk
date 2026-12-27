// AUTHORED-BY GPT-6.3 Astra

import { createEventsRepository, EVENT_STATUS } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import { beforeEach, expect, it, vi } from "vitest";
import { type CalendarEvent, calendarIO, type StoredItem } from "../src/apps/calendar/lib/model";
import { entryDocumentName, isEntryDocument } from "../src/apps/calendar/state/add-to-calendar";
import { withSourceCalendar } from "../src/apps/calendar/state/editing";
import { GuestEvent, guestProblem, type Hosting } from "../src/apps/calendar/state/guest-event";
import { hostedInRange, hostedLayer, loadHosted } from "../src/apps/calendar/state/hosted-events";
import { hostedInvitation } from "../src/apps/calendar/state/invitation";
import { createEventOutbox } from "../src/apps/calendar/state/outbox";
import { discoverCalendars, eventMutations } from "../src/apps/calendar/state/repository";
import { createTrash } from "../src/apps/calendar/state/trash";
import type { CalendarInfo } from "../src/apps/calendar/state/view";
import {
  openEmail,
  sendInvitations,
  tellOfChange,
} from "../src/apps/events/components/send-invitations";
import { calendarEntry } from "../src/apps/events/lib/calendar";
import { EventChangedError, EventsController } from "../src/apps/events/state/controller";
import { ownCalendar } from "../src/apps/events/state/own-calendar";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { purgeAccountRecords } from "../src/lib/session/app-draft-cleanup";
import type { PodSession } from "../src/lib/session/pod-session";
import { PUBLIC_SUITE_URL } from "../src/lib/urls";
import "./drive-ui-dom";

vi.mock("../src/apps/events/components/send-invitations", () => ({
  openEmail: vi.fn(),
  sendInvitations: vi.fn(),
  tellOfChange: vi.fn(),
}));
const now = Date.UTC(2026, 10, 1, 12);
const guest = { webId: "https://sam.example/profile/card#me", displayName: "Sam" };
const other = { webId: "https://robin.example/profile/card#me", displayName: "Robin" };
let session: PodSession;
let calendar: CalendarInfo;
let save: GuestEvent;
let repo: ReturnType<typeof createEventsRepository>;
let io: ReturnType<typeof calendarIO>;
let requests: string[];
let refuse: (method: string, url: string) => number | undefined;
const addresses = async () => (await io.listResources(calendar.container)).filter(isEntryDocument);
const appointment = (): CalendarEvent => ({
  name: "Meet at the pier",
  start: new Date("2027-01-01T19:00:00Z"),
  end: new Date("2027-01-01T20:00:00Z"),
  location: "Beach",
  description: "Bring a towel",
  timeZone: "Australia/Sydney",
  reminders: [{ triggerOffset: "-PT15M" }],
  inCalendar: `${calendar.url}#it`,
});
function change(source?: StoredItem<CalendarEvent>) {
  const data = source?.data ?? appointment();
  return {
    source: source ?? { url: "", etag: null, data },
    target: calendar,
    edited: data,
    guests: { people: [guest], emails: [] },
    replacement: { current: undefined },
    mutations: {
      resolve: vi.fn(
        async (url: string, etag: string | null) =>
          etag ?? ((await io.loadEvent(url))?.etag as string),
      ),
      create: vi.fn(async (url: string, data: CalendarEvent) => {
        await io.saveEvent(url, data, { create: true });
      }),
      update: vi.fn(async (url: string, data: CalendarEvent, etag: string) => {
        await io.saveEvent(url, data, { etag });
      }),
      delete: vi.fn(async (url: string, etag: string) => {
        await io.removeEvent(url, etag);
      }),
    },
  };
}

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(now), now: () => now });
  requests = [];
  refuse = () => undefined;
  session = {
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: "Alice",
    mode: "demo",
    subscribe: () => () => {},
    reset: vi.fn(),
    fetch: async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      requests.push(`${method} ${url}`);
      const status = refuse(method, url);
      return status ? new Response(null, { status }) : pod.fetch(input, init);
    },
  };
  calendar = (await discoverCalendars(session)).calendars[0] as CalendarInfo;
  io = calendarIO(session.fetch, DEMO_ROOT);
  repo = createEventsRepository({
    fetch: session.fetch,
    storageRoot: DEMO_ROOT,
    owner: DEMO_WEBID,
    demo: true,
  });
  save = new GuestEvent(session);
});

it("saves one private invitation and one matching entry, then tells the guest once", async () => {
  const input = change();
  input.guests.people.push(guest);
  await save.save(input);
  const [event, ...rest] = await repo.list();
  if (!event) throw new Error("No event");
  expect(rest).toEqual([]);
  expect(event).toMatchObject({
    visibility: "invitees",
    guestListVisible: false,
    publication: "published",
    name: input.edited.name,
    startDate: input.edited.start,
    endDate: input.edited.end,
    description: input.edited.description,
    location: input.edited.location,
  });
  expect(event).not.toHaveProperty("reminders");
  expect(event).not.toHaveProperty("inCalendar");
  expect(await repo.invitees(event)).toMatchObject([guest]);
  expect(sendInvitations).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.objectContaining({ url: event.url }),
    [expect.objectContaining(guest)],
    session,
  );
  const uid = calendarEntry(event).source;
  const url = new URL(entryDocumentName(uid), calendar.container).href;
  expect(await addresses()).toEqual([url]);
  expect(input.mutations.create).toHaveBeenCalledWith(url, expect.objectContaining({ uid }), true);
  expect((await io.loadEvent(url))?.data).toMatchObject({ ...input.edited, uid });
  expect(hostedInvitation({ url, uid }, DEMO_ROOT)).toBe(event.url);
  expect(
    hostedInvitation({ url: `${calendar.container}random.ttl`, uid }, DEMO_ROOT),
  ).toBeUndefined();
  const hosted = await loadHosted(session);
  expect(hosted.items).toHaveLength(1);
  expect(
    hostedInRange(
      { ...hosted, calendar: hostedLayer(DEMO_ROOT) },
      [save.stored as StoredItem<CalendarEvent>],
      [],
      "2027-01-01",
      "2027-01-02",
    ),
  ).toEqual([]);
  const moved = await repo.update(event, { ...event, name: "Swim" });
  await ownCalendar(session)(moved, event);
  expect((await io.loadEvent(url))?.data).toMatchObject({
    name: "Swim",
    reminders: input.edited.reminders,
  });
  expect(await addresses()).toEqual([url]);
});

it("gives an existing appointment its invitation's name only after copying it safely", async () => {
  const url = `${calendar.container}walk.ttl`;
  await io.saveEvent(url, { ...appointment(), uid: "walk" }, { create: true });
  const input = change(await io.loadEvent(url));
  await save.save(input);
  expect(input.mutations.create.mock.invocationCallOrder[0]).toBeLessThan(
    input.mutations.delete.mock.invocationCallOrder[0] as number,
  );
  expect((await session.fetch(url)).status).toBe(404);
  expect(await addresses()).toHaveLength(1);
  expect(await repo.list()).toHaveLength(1);
});

it("does not bring a host record back when the editor finishes publishing after sign-out", async () => {
  refuse = (method, url) => {
    if (method === "PUT" && url.endsWith("/index.ttl") && save.stored)
      purgeAccountRecords(undefined, { ...session, kind: "demo" });
    return undefined;
  };
  await expect(save.save(change())).rejects.toThrow("signed out");
  expect(await repo.list()).toMatchObject([{ publication: "published" }]);
  expect(Object.keys(localStorage).filter((key) => key.startsWith("events:reply:"))).toEqual([]);
  expect(sendInvitations).not.toHaveBeenCalled();
});

it("doesn't tell guests after switching accounts while the new guest is being added", async () => {
  await save.save(change());
  const item = save.stored as StoredItem<CalendarEvent>;
  const [event] = await repo.list();
  if (!event) throw new Error("Missing invitation");
  let active = true;
  const editor = new GuestEvent({ ...session, active: () => active });
  const hosting = await editor.open(event.url, item.data);
  refuse = (method, url) => {
    if (method === "PUT" && url.includes("/invitees/")) active = false;
    return undefined;
  };
  vi.clearAllMocks();
  const input = {
    ...change(item),
    hosting,
    guests: { people: [other], emails: [] },
    edited: { ...item.data, location: "Private venue" },
  };
  await editor.save(input).catch(() => undefined);
  expect(active).toBe(false);
  expect(sendInvitations).not.toHaveBeenCalled();
  expect(tellOfChange).not.toHaveBeenCalled();
});

it("does not open the previous account's email draft", async () => {
  let active = true;
  const editor = new GuestEvent({ ...session, active: () => active });
  const email = await editor.save({
    ...change(),
    guests: { people: [], emails: ["sam@example.org"] },
  });
  if (!email) throw new Error("Missing email draft");
  active = false;
  email.open(email.recipients);
  expect(openEmail).not.toHaveBeenCalled();
});

it.each([
  "lost",
  "offline",
  "edited",
  "refused",
])("checks the journal and the verified copy after an interrupted move (%s)", async (failure) => {
  const url = `${calendar.container}walk.ttl`;
  await io.saveEvent(url, { ...appointment(), uid: "walk" }, { create: true });
  const input = change(await io.loadEvent(url));
  let attempts = 0;
  let offline = false;
  const account: PodSession = {
    ...session,
    fetch: async (input, init) => {
      if (offline) throw new TypeError("Offline");
      if (String(input) === url && init?.method === "DELETE" && ++attempts === 1) {
        if (failure === "refused") return new Response(null, { status: 403 });
        expect((await session.fetch(input, init)).ok).toBe(true);
        offline = failure === "offline";
        throw new TypeError("Lost response");
      }
      return session.fetch(input, init);
    },
  };
  const trash = createTrash(account);
  const send = eventMutations(account, vi.fn(), vi.fn(), vi.fn());
  const box = createEventOutbox(
    DEMO_WEBID,
    localStorage,
    (write) => (write.kind === "delete" ? trash.removing(write, () => send(write)) : send(write)),
    vi.fn(),
    vi.fn(),
    { ...account, notice: vi.fn(), warn: vi.fn() },
  );
  const mutations = { ...input.mutations, compound: box.compound, resolve: box.resolve };
  const editor = new GuestEvent(account);
  await expect(editor.save({ ...input, mutations })).rejects.toThrow();
  expect(attempts).toBe(1);
  expect(await repo.list()).toMatchObject([{ publication: "draft" }]);
  expect(sendInvitations).not.toHaveBeenCalled();
  expect((await session.fetch(url)).status).toBe(failure === "refused" ? 200 : 404);
  const copies = await addresses();
  expect(copies).toHaveLength(failure === "refused" ? 0 : 1);
  if (offline) {
    await expect(editor.confirm()).rejects.toThrow();
    offline = false;
  }
  if (failure === "edited") {
    const copy = await io.loadEvent(copies[0] as string);
    if (!copy?.etag) throw new Error("Missing replacement");
    await io.saveEvent(
      copy.url,
      { ...copy.data, description: "Changed elsewhere" },
      { etag: copy.etag },
    );
    await expect(editor.save({ ...input, mutations })).rejects.toBeInstanceOf(EventChangedError);
    expect((await io.loadEvent(copy.url))?.data.description).toBe("Changed elsewhere");
    expect(await repo.list()).toMatchObject([{ publication: "draft" }]);
    expect(sendInvitations).not.toHaveBeenCalled();
    return;
  }
  const edited = { ...input.edited, name: "Walk on the beach" };
  await editor.save({ ...input, mutations, edited });
  expect(await repo.list()).toMatchObject([{ publication: "published", name: edited.name }]);
  expect(await addresses()).toHaveLength(1);
  expect(editor.stored?.data.name).toBe(edited.name);
  expect(attempts).toBe(failure === "refused" ? 2 : 1);
  expect(sendInvitations).toHaveBeenCalledOnce();
});

it.each([
  "journal",
  "form",
])("keeps the copy when a move times out before the original DELETE lands (%s)", async (path) => {
  const url = `${calendar.container}walk.ttl`;
  await io.saveEvent(url, { ...appointment(), uid: "walk" }, { create: true });
  const input = change(await io.loadEvent(url));
  let delayed: (() => Promise<Response>) | undefined;
  const account: PodSession = {
    ...session,
    fetch: async (input, init) => {
      if (init?.method === "DELETE" && String(input) === url) {
        if (delayed) return new Response(null, { status: 403 });
        delayed = () => session.fetch(input, init);
        return new Response(null, { status: 504 });
      }
      return session.fetch(input, init);
    },
  };
  const box = createEventOutbox(
    DEMO_WEBID,
    localStorage,
    eventMutations(account, vi.fn(), vi.fn(), vi.fn()),
    vi.fn(),
    vi.fn(),
    { ...account, notice: vi.fn(), warn: vi.fn() },
  );
  const mutations =
    path === "journal"
      ? { ...input.mutations, compound: box.compound, resolve: box.resolve }
      : { ...input.mutations, delete: calendarIO(account.fetch, DEMO_ROOT).removeEvent };
  const editor = new GuestEvent(account);
  await expect(editor.save({ ...input, mutations })).rejects.toMatchObject({ status: 504 });
  expect(delayed).toBeDefined();
  expect((await session.fetch(url)).status).toBe(200);
  const copies = await addresses();
  expect(copies).toHaveLength(1);
  // Refusal of a retry tells us nothing about the first request.
  await expect(editor.confirm()).rejects.toMatchObject({ status: 403 });
  expect(await addresses()).toEqual(copies);
  expect((await repo.list())[0]?.publication).toBe("draft");
  expect(sendInvitations).not.toHaveBeenCalled();
  expect((await delayed?.())?.ok).toBe(true);
  expect((await session.fetch(url)).status).toBe(404);
  const copy = await io.loadEvent(copies[0] as string);
  expect(copy?.data.description).toBe(input.edited.description);
  await editor.save({ ...input, mutations, edited: { ...input.edited, name: "My new title" } });
  expect(await addresses()).toEqual(copies);
  expect((await repo.list())[0]).toMatchObject({ publication: "published", name: "My new title" });
  expect(sendInvitations).toHaveBeenCalledOnce();
});

it("leaves the original in place and the draft private on a calendar refusal, then retries that draft", async () => {
  const url = `${calendar.container}walk.ttl`;
  await io.saveEvent(url, { ...appointment(), uid: "walk" }, { create: true });
  const input = change(await io.loadEvent(url));
  refuse = (method, url) => (method === "PUT" && isEntryDocument(url) ? 403 : undefined);
  await expect(save.save(input)).rejects.toMatchObject({ status: 403 });
  expect((await io.loadEvent(url))?.data.name).toBe(input.edited.name);
  expect(await repo.list()).toMatchObject([{ publication: "draft" }]);
  expect(sendInvitations).not.toHaveBeenCalled();
  refuse = () => undefined;
  await save.save({ ...input, edited: { ...input.edited, name: "Sailing" } });
  expect(await repo.list()).toMatchObject([{ publication: "published", name: "Sailing" }]);
  expect(await addresses()).toHaveLength(1);
  expect(sendInvitations).toHaveBeenCalledTimes(1);
});

it("reuses the confirmed calendar entry when sending failed half way and the guest list changed", async () => {
  const input = change();
  refuse = (method, url) =>
    method === "PUT" &&
    url.endsWith("/index.ttl") &&
    requests.some((row) => row.startsWith("PUT ") && isEntryDocument(row))
      ? 503
      : undefined;
  await expect(save.save(input)).rejects.toThrow();
  expect(sendInvitations).not.toHaveBeenCalled();
  expect(await addresses()).toHaveLength(1);
  expect(save.stored?.data.name).toBe(input.edited.name);
  refuse = () => undefined;
  await save.save({
    ...input,
    edited: { ...input.edited, description: "Meet early" },
    guests: { people: [other], emails: [] },
  });
  const [event] = await repo.list();
  if (!event) throw new Error("No event");
  expect(event.description).toBe("Meet early");
  expect(await repo.invitees(event)).toMatchObject([other]);
  expect(await addresses()).toHaveLength(1);
  expect(input.mutations.create).toHaveBeenCalledTimes(1);
  expect(sendInvitations).toHaveBeenCalledTimes(1);
});

it("updates a linked event and tells the existing and new guests about the same invitation", async () => {
  await save.save(change());
  const item = save.stored as StoredItem<CalendarEvent>;
  const [event] = await repo.list();
  if (!event) throw new Error("No event");
  const next = new GuestEvent(session);
  const hosting = await next.open(event.url, item.data);
  expect(hosting?.guests).toMatchObject([guest]);
  const input = change(item);
  const edited = {
    ...item.data,
    start: new Date("2027-01-01T19:30:00Z"),
    location: "",
    description: "",
  };
  await next.save({ ...input, edited, hosting, guests: { people: [guest, other], emails: [] } });
  expect(await repo.list()).toHaveLength(1);
  const latest = await repo.read(event.url);
  expect(latest.startDate).toEqual(edited.start);
  expect(latest.location).toBeUndefined();
  expect(latest.description).toBeUndefined();
  expect(await repo.invitees(latest)).toHaveLength(2);
  expect(tellOfChange).toHaveBeenCalledWith(
    session,
    expect.objectContaining({ guests: [expect.objectContaining(guest)] }),
  );
  expect(sendInvitations).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ url: event.url }),
    [expect.objectContaining(other)],
    session,
  );
  expect(input.mutations.create).not.toHaveBeenCalled();
});

it("doesn't tell guests that the time or place changed for a spelling correction", async () => {
  await save.save(change());
  const item = save.stored as StoredItem<CalendarEvent>;
  const next = new GuestEvent(session);
  const [event] = await repo.list();
  if (!event) throw new Error("Missing invitation");
  const hosting = await next.open(event.url, item.data);
  await next.save({
    ...change(item),
    edited: { ...item.data, name: "Meet at the Pier" },
    guests: { people: [], emails: [] },
    hosting,
  });
  expect((await repo.read(event.url)).name).toBe("Meet at the Pier");
  expect(tellOfChange).not.toHaveBeenCalled();
  expect(sendInvitations).toHaveBeenCalledTimes(1);
});

it("offers an addressed email draft only after the person asked to share by link", async () => {
  const input = change();
  const email = await save.save({
    ...input,
    guests: { people: [], emails: ["sam@example.org", "lee@example.org"] },
  });
  expect(await repo.list()).toMatchObject([{ visibility: "link", guestListVisible: false }]);
  expect(sendInvitations).not.toHaveBeenCalled();
  expect(openEmail).not.toHaveBeenCalled();
  if (!email) throw new Error("No email draft");
  expect(email.label).toBe("Email invitation");
  expect(email.recipients).toBe("sam@example.org, lee@example.org");
  expect(email.open("sam@example.org, unfinished@")).toContain("Check");
  expect(email.open(Array(51).fill("one@example.org").join(","))).toContain("50");
  expect(openEmail).not.toHaveBeenCalled();
  expect(email.open(email.recipients)).toBeUndefined();
  expect(decodeURIComponent(vi.mocked(openEmail).mock.calls[0]?.[0] as string)).toContain(
    "bcc=sam@example.org,lee@example.org",
  );
});

it("the invitation emailed from the installed app opens on the Suite website", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  try {
    const email = await save.save({
      ...change(),
      guests: { people: [], emails: ["sam@example.org"] },
    });
    if (!email) throw new Error("No invitation draft");
    email.open(email.recipients);
    const mail = new URL(vi.mocked(openEmail).mock.calls[0]?.[0] as string);
    const page = new URL(mail.searchParams.get("body")?.split("\n").at(-1) as string);
    expect(page.href.split("?")[0]).toBe(`${PUBLIC_SUITE_URL}/events/view`);
    expect(page.searchParams.get("event")).toBe((await repo.list())[0]?.url);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("refuses to share an all-day event, a repeat, someone else's calendar, or a guest list that needs fixing", async () => {
  const input = change();
  const saveWith = (patch: Partial<Parameters<GuestEvent["save"]>[0]>) =>
    save.save({ ...input, ...patch });
  for (const target of [
    { ...calendar, imported: true },
    { ...calendar, hosted: true },
  ] as const)
    await expect(saveWith({ target })).rejects.toThrow("calendar of your own");
  const repeated = { ...input.edited, recurrence: { frequency: "DAILY" as const } };
  for (const edited of [
    repeated,
    { ...input.edited, start: "2027-01-01" },
    { ...input.edited, end: undefined },
  ])
    await expect(saveWith({ edited })).rejects.toThrow("start and end time");
  await expect(saveWith({ source: { ...input.source, data: repeated } })).rejects.toThrow(
    "one event",
  );
  const guests = (people: { webId: string }[]) => saveWith({ guests: { people, emails: [] } });
  await expect(guests([])).rejects.toThrow("Choose a guest");
  await expect(guests([{ webId: DEMO_WEBID }])).rejects.toThrow("Remove yourself");
  await expect(
    guests(Array.from({ length: 51 }, (_, i) => ({ webId: `https://guest.example/${i}` }))),
  ).rejects.toThrow("50");
  await expect(guests([{ webId: "https://user:password@invalid.example/" }])).rejects.toThrow(
    "Check the guest account IDs",
  );
  expect(input.mutations.create).not.toHaveBeenCalled();
  expect(await repo.list()).toEqual([]);
  expect(sendInvitations).not.toHaveBeenCalled();
});

it("doesn't widen an invitation when someone types an email address, and doesn't publish personal notes", async () => {
  await save.save(change());
  const { url, data } = save.stored as StoredItem<CalendarEvent>;
  const hosted = hostedInvitation({ url, uid: data.uid }, DEMO_ROOT) as string;
  const next = new GuestEvent(session);
  expect(await next.open(hosted, { ...data, description: "Private text" })).toBeUndefined();
  const hosting = (await next.open(hosted, data)) as Hosting;
  const input = change(save.stored);
  await expect(
    next.save({ ...input, hosting, guests: { people: [], emails: ["sam@example.org"] } }),
  ).rejects.toThrow("Only invited accounts");
  expect((await repo.read(hosted)).visibility).toBe("invitees");
  expect(input.mutations.update).not.toHaveBeenCalled();
  await repo.update(hosting.event, { ...hosting.event, eventStatus: EVENT_STATUS.cancelled });
  expect(await next.open(hosted, data)).toBeUndefined();
});

it("refuses to publish a guest added to the draft from a second tab", async () => {
  const input = change();
  refuse = (method, url) => (method === "PUT" && isEntryDocument(url) ? 403 : undefined);
  await expect(save.save(input)).rejects.toThrow();
  refuse = () => undefined;
  const [event] = await repo.list();
  if (!event) throw new Error("Missing draft");
  expect(await save.open(event.url, input.edited)).toBeUndefined();
  await repo.addInvitees(event, [{ ...other, event: `${event.url}#it`, invitedAt: new Date() }]);
  await expect(save.save(input)).rejects.toBeInstanceOf(EventChangedError);
  expect(await repo.list()).toMatchObject([{ publication: "draft" }]);
  expect(sendInvitations).not.toHaveBeenCalled();
});

it.each([
  "failed",
  "replaced",
  "recreated with identical details",
])("doesn't remove another tab's record for the same guest after an addition was %s", async (attempt) => {
  const input = change();
  refuse = (method, url) =>
    save.stored &&
    (method === "PUT" || method === "POST") &&
    (attempt === "failed" ? url.includes("/invitees/") : url.endsWith("/index.ttl"))
      ? 503
      : undefined;
  await expect(save.save(input)).rejects.toThrow();
  refuse = () => undefined;
  const [draft] = await repo.list();
  if (!draft) throw new Error("Missing draft");
  const [saved] = await repo.invitees(draft);
  if (attempt !== "failed") {
    expect(saved).toBeDefined();
    await repo.removeInvitee(draft, guest.webId);
  }
  expect(await repo.invitees(draft)).toEqual([]);
  const theirs =
    attempt === "recreated with identical details" && saved
      ? saved
      : { ...guest, event: `${draft.url}#it`, invitedAt: new Date(now) };
  await repo.addInvitees(draft, [theirs]);
  await expect(
    save.save({ ...input, guests: { people: [other], emails: [] } }),
  ).rejects.toBeInstanceOf(EventChangedError);
  expect(await repo.invitees(draft)).toEqual([theirs]);
  expect((await repo.read(draft.url)).publication).toBe("draft");
  expect(sendInvitations).not.toHaveBeenCalled();
});

it("checks the approved audience again after writing the calendar entry", async () => {
  const input = change();
  input.mutations.create.mockImplementationOnce(async (url, data) => {
    const [draft] = await repo.list();
    if (!draft) throw new Error("Missing draft");
    await repo.addInvitees(draft, [
      { ...other, event: `${draft.url}#it`, invitedAt: new Date(now) },
    ]);
    await io.saveEvent(url, data, { create: true });
  });
  await expect(save.save(input)).rejects.toBeInstanceOf(EventChangedError);
  const [event] = await repo.list();
  if (!event) throw new Error("Missing draft");
  expect(event.publication).toBe("draft");
  expect(await repo.invitees(event)).toMatchObject([other]);
  expect(sendInvitations).not.toHaveBeenCalled();
});

it("refuses a guest added as publication reads the final audience", async () => {
  let joined = false;
  const editor: GuestEvent = new GuestEvent({
    ...session,
    fetch: async (input, init) => {
      if (
        !joined &&
        init?.method === "HEAD" &&
        String(input).endsWith("/index.ttl") &&
        editor.stored
      ) {
        const [event] = await repo.list();
        if (event && (await repo.invitees(event)).length === 1) {
          joined = true;
          await repo.addInvitees(event, [
            { ...other, event: `${event.url}#it`, invitedAt: new Date(now) },
          ]);
        }
      }
      return session.fetch(input, init);
    },
  });
  const result = await editor.save(change()).catch((error: unknown) => error);
  expect(joined).toBe(true);
  const [event] = await repo.list();
  if (!event) throw new Error("No draft");
  expect(event.publication).toBe("draft");
  expect(await repo.invitees(event)).toHaveLength(2);
  expect(result).toBeInstanceOf(EventChangedError);
  expect(sendInvitations).not.toHaveBeenCalled();
});

it("keeps an edit private when a guest joins a published invitation during its version check", async () => {
  await save.save(change());
  const item = save.stored as StoredItem<CalendarEvent>;
  const [event] = await repo.list();
  if (!event) throw new Error("Missing invitation");
  let joined = false;
  const editor = new GuestEvent({
    ...session,
    fetch: async (input, init) => {
      if (!joined && init?.method === "HEAD" && String(input) === event.url && editor.stored) {
        joined = true;
        await repo.addInvitees(event, [
          { ...other, event: `${event.url}#it`, invitedAt: new Date(now) },
        ]);
        expect((await repo.read(event.url)).etag).toBe(event.etag);
      }
      return session.fetch(input, init);
    },
  });
  const hosting = await editor.open(event.url, item.data);
  expect(hosting?.guests).toMatchObject([guest]);
  const edited = { ...item.data, description: "For Sam alone", location: "South pier" };
  const result = await editor.save({ ...change(item), edited, hosting }).catch((error) => error);
  expect(joined).toBe(true);
  expect((await io.loadEvent(item.url))?.data.description).toBe(edited.description);
  expect((await repo.read(event.url)).description).toBe(event.description);
  expect(await repo.invitees(event)).toHaveLength(2);
  expect(result).toBeInstanceOf(EventChangedError);
  expect(tellOfChange).not.toHaveBeenCalled();
  expect(sendInvitations).toHaveBeenCalledOnce();
});

it("serialises a second tab's guest change with the final invitation write", async () => {
  await save.save(change());
  const item = save.stored as StoredItem<CalendarEvent>;
  const [event] = await repo.list();
  if (!event) throw new Error("Missing invitation");
  const failed = vi.fn();
  const tab = new EventsController(repo, failed);
  const editor = new GuestEvent({
    ...session,
    fetch: async (input, init) => {
      if (init?.method === "PUT" && String(input) === event.url) {
        void tab.invite(event, [{ ...other, event: `${event.url}#it`, invitedAt: new Date(now) }]);
        // Let the other tab run while the conditional write is still in flight.
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      return session.fetch(input, init);
    },
  });
  const hosting = await editor.open(event.url, item.data);
  const edited = { ...item.data, description: "For Sam alone" };
  await editor.save({ ...change(item), edited, hosting });
  await tab.settled();
  expect((await repo.read(event.url)).description).toBe(edited.description);
  expect(await repo.invitees(event)).toMatchObject([guest]);
  expect(failed).toHaveBeenCalledWith(expect.any(EventChangedError));
});

it.each([
  true,
  false,
])("says that other apps may not find the event only to the account that saved it (%s)", async (stays) => {
  const warning = vi.spyOn(toast, "warning");
  let active = true;
  session.active = () => active;
  refuse = (method, url) => {
    if (method === "GET" || !/typeindex/i.test(url)) return undefined;
    active = stays;
    return 403;
  };
  const saving = save.save(change());
  if (stays) await saving;
  else await saving.catch(() => undefined);
  const said = warning.mock.calls.map(([message]) => String(message));
  expect(said.some((message) => message.includes("Type Index"))).toBe(stays);
});

it("explains failures without exposing a private address", async () => {
  const secret = "https://private.example/address?secret=123";
  expect(guestProblem({ status: 403 })).toContain("You don't have access");
  expect(guestProblem({ status: 403 }, "open")).toContain("You don't have access");
  expect(guestProblem(new Error(secret), "open")).toBe("Couldn't check the invitation.");
  expect(guestProblem(new Error(secret, { cause: { code: "forbidden" } }))).toContain(
    "You don't have access",
  );
  expect(guestProblem({ status: 412 })).toContain("changed elsewhere");
  expect(guestProblem(new EventChangedError())).toContain("changed elsewhere");
  expect(guestProblem(new Error(secret))).not.toContain(secret);
  await save.save({ ...change(), guests: { people: [], emails: [] } }).catch((error) => {
    expect(guestProblem(error)).toContain("Choose a guest");
  });
});

it("will not re-invite a removed guest, nor replace an invitation edited by someone else", async () => {
  await save.save(change());
  const item = save.stored as StoredItem<CalendarEvent>;
  const [event] = await repo.list();
  if (!event) throw new Error("Missing event");
  const next = new GuestEvent(session);
  const hosting = await next.open(event.url, item.data);
  const input = { ...change(item), hosting, edited: { ...item.data, name: "Meet tomorrow" } };
  await repo.removeInvitee(event, guest.webId);
  await expect(next.save(input)).rejects.toBeInstanceOf(EventChangedError);
  expect(input.mutations.update).not.toHaveBeenCalled();
  await repo.update(event, { ...event, name: "An edit on my phone" });
  await expect(next.save({ ...input, hosting: { event, guests: [] } })).rejects.toBeInstanceOf(
    EventChangedError,
  );
  expect(input.mutations.update).not.toHaveBeenCalled();
  expect(tellOfChange).not.toHaveBeenCalled();
});

it("recovers if the calendar confirms the create but the first read back is unavailable", async () => {
  const input = change();
  refuse = (method, url) => (method === "GET" && isEntryDocument(url) ? 503 : undefined);
  await expect(save.save(input)).rejects.toThrow();
  expect(sendInvitations).not.toHaveBeenCalled();
  refuse = () => undefined;
  await save.save({ ...input, edited: { ...input.edited, name: "Swim" } });
  expect(input.mutations.create).toHaveBeenCalledTimes(1);
  expect(await addresses()).toHaveLength(1);
  expect(await repo.list()).toMatchObject([{ name: "Swim", publication: "published" }]);
});

it("recognises a saved appointment when the reply to its first write never arrives", async () => {
  const input = change();
  input.mutations.create.mockImplementationOnce(async (url, data) => {
    await io.saveEvent(url, data, { create: true });
    throw new TypeError("Connection lost");
  });
  await expect(save.save(input)).rejects.toThrow("Connection lost");
  expect(await addresses()).toHaveLength(1);
  expect(await repo.list()).toMatchObject([{ publication: "draft" }]);
  expect(sendInvitations).not.toHaveBeenCalled();
  await save.save({ ...input, edited: { ...input.edited, name: "Sunset swim" } });
  expect(input.mutations.create).toHaveBeenCalledOnce();
  expect(await addresses()).toHaveLength(1);
  expect(await repo.list()).toMatchObject([{ name: "Sunset swim", publication: "published" }]);
  expect(sendInvitations).toHaveBeenCalledOnce();
});

it("doesn't adopt a lost write if someone else has since edited that appointment", async () => {
  const input = change();
  input.mutations.create.mockImplementationOnce(async (url, data) => {
    const etag = await io.saveEvent(url, data, { create: true });
    await io.saveEvent(
      url,
      { ...data, description: "Notes from my phone" },
      { etag: etag as string },
    );
    throw new TypeError("Connection lost");
  });
  await expect(save.save(input)).rejects.toThrow("Connection lost");
  await expect(save.save(input)).rejects.toBeInstanceOf(EventChangedError);
  expect(input.mutations.create).toHaveBeenCalledOnce();
  expect(input.mutations.update).not.toHaveBeenCalled();
  const [url] = await addresses();
  expect((await io.loadEvent(url as string))?.data.description).toBe("Notes from my phone");
  expect(sendInvitations).not.toHaveBeenCalled();
});

it("can still create the entry when a lost write never reached the calendar", async () => {
  const input = change();
  input.mutations.create.mockRejectedValueOnce(new TypeError("Connection lost"));
  await expect(save.save(input)).rejects.toThrow("Connection lost");
  expect(await addresses()).toEqual([]);
  await save.save(input);
  expect(await addresses()).toHaveLength(1);
  expect(sendInvitations).toHaveBeenCalledOnce();
});

it("recovers a lost reply to a host edit without replacing a later edit", async () => {
  await save.save(change());
  const item = save.stored as StoredItem<CalendarEvent>;
  const [event] = await repo.list();
  if (!event) throw new Error("Missing event");
  const next = new GuestEvent(session);
  const hosting = await next.open(event.url, item.data);
  const input = {
    ...change(item),
    hosting,
    edited: { ...item.data, location: "South pier" },
    guests: { people: [], emails: [] },
  };
  input.mutations.update.mockImplementationOnce(async (url, data, etag) => {
    await io.saveEvent(url, data, { etag });
    throw new TypeError("Connection lost");
  });
  await expect(next.save(input)).rejects.toThrow("Connection lost");
  expect(tellOfChange).not.toHaveBeenCalled();
  await next.save(input);
  expect(await repo.list()).toMatchObject([{ location: "South pier" }]);
  expect(tellOfChange).toHaveBeenCalledOnce();
  expect(await addresses()).toHaveLength(1);
});

it("refuses a shared calendar even when an event in it says it is in a private one", async () => {
  const target = {
    ...calendar,
    shared: { host: "friend.example", canEdit: true, account: session, reader: session },
  };
  const url = `${calendar.container}plan.ttl`;
  const source = withSourceCalendar(
    {
      url,
      etag: '"one"',
      data: { ...appointment(), inCalendar: `${DEMO_ROOT}calendar/private.ttl#it` },
    },
    [target],
  );
  expect(source.data.inCalendar).toBe(`${calendar.url}#it`);
  await expect(save.save({ ...change(source), target })).rejects.toThrow("your own");
  expect(await repo.list()).toEqual([]);
});

it("refuses to turn mail headers or an address list into a single recipient", async () => {
  for (const email of [
    "bad@example.org\r\nBCC:evil@example.org",
    "one@example.org,two@example.org",
    "x".repeat(256),
  ])
    await expect(
      save.save({ ...change(), guests: { people: [], emails: [email] } }),
    ).rejects.toThrow("Check the email addresses");
  expect(await repo.list()).toEqual([]);
});

it("retries a partial publication with the same guest without adding them twice", async () => {
  const input = change();
  refuse = (method, url) =>
    method === "PUT" && url.endsWith("/index.ttl") && save.stored ? 503 : undefined;
  await expect(save.save(input)).rejects.toThrow();
  expect(sendInvitations).not.toHaveBeenCalled();
  refuse = () => undefined;
  await save.save(input);
  const [event] = await repo.list();
  if (!event) throw new Error("Missing event");
  expect(await repo.invitees(event)).toMatchObject([guest]);
  expect(await addresses()).toHaveLength(1);
  expect(sendInvitations).toHaveBeenCalledTimes(1);
});
