// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import {
  EVENT_STATUS,
  type EventData,
  type Invitation,
  type InviteeData,
  InviteesError,
  PublicationError,
  RSVP_RESPONSE,
  readReplies,
} from "@jeswr/solid-events";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { OrganiserDetail } from "../../src/apps/events/components/event-detail";
import { EventForm, type GuestChanges } from "../../src/apps/events/components/event-form";
import { EventHeader } from "../../src/apps/events/components/event-view";
import { GuestInvitation } from "../../src/apps/events/components/guest-invitation";
import { RepliesPanel } from "../../src/apps/events/components/replies-panel";
import { readReceipt, writeReceipt } from "../../src/apps/events/lib/invitations";
import { EventDeletionError } from "../../src/apps/events/state/controller";
import { useReplies } from "../../src/apps/events/state/replies";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, click, deferred, h, mount } from "../drive-ui-dom";

const page = {
  replies: [],
  invalid: 0,
  missed: 0,
  total: 0,
  nextOffset: null,
  listingLimited: false,
  members: [],
};
const read = vi.hoisted(() => ({ invitation: vi.fn(), append: vi.fn() }));
vi.mock("@jeswr/solid-events", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-events")>()),
  readReplies: vi.fn(),
  readInvitation: read.invitation,
  appendRsvp: read.append,
}));
const notices = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}));
// Portals and pointer menus are suite-ui's own; these tests need what they contain.
vi.mock("@jeswr/suite-ui", async (original) => {
  const box =
    (tag: string) =>
    ({ children }: { children: ReactNode }) =>
      h(tag, null, children);
  const dialog = ({ open, children }: { open?: boolean; children: ReactNode }) =>
    open ? h("div", { role: "dialog" }, children) : null;
  const button = ({ children, onClick }: { children: ReactNode; onClick?: () => void }) =>
    h("button", { type: "button", onClick }, children);
  return {
    ...(await original<typeof import("@jeswr/suite-ui")>()),
    toast: notices,
    Dialog: dialog,
    DialogContent: box("div"),
    DialogHeader: box("div"),
    DialogFooter: box("div"),
    DialogTitle: box("h2"),
    DialogDescription: box("p"),
    AlertDialog: dialog,
    AlertDialogContent: box("div"),
    AlertDialogHeader: box("div"),
    AlertDialogFooter: box("div"),
    AlertDialogTitle: box("h2"),
    AlertDialogDescription: box("p"),
    AlertDialogAction: button,
    AlertDialogCancel: ({ children }: { children: ReactNode }) => h("span", null, children),
    DropdownMenu: box("div"),
    DropdownMenuTrigger: box("div"),
    DropdownMenuContent: box("div"),
    DropdownMenuItem: ({
      children,
      onSelect,
      asChild,
    }: {
      children: ReactNode;
      onSelect?: () => void;
      asChild?: boolean;
    }) =>
      asChild
        ? h("div", null, children)
        : h("button", { type: "button", role: "menuitem", onClick: onSelect }, children),
  };
});
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: ReactNode }) => h("h1", null, children),
}));
vi.mock("@/apps/calendar/components/add-to-calendar", () => ({
  AddToCalendar: () => h("button", { type: "button" }, "Add to calendar"),
}));
const after = vi.hoisted(() => ({ cancelling: vi.fn(), changing: vi.fn(), email: vi.fn() }));
vi.mock("../../src/apps/events/components/send-invitations", async (original) => ({
  ...(await original<typeof import("../../src/apps/events/components/send-invitations")>()),
  afterCancelling: after.cancelling,
  tellOfChange: after.changing,
  emailGuests: after.email,
}));
const calendar = vi.hoisted(() => ({ answered: vi.fn(), opened: vi.fn(), hosted: vi.fn() }));
vi.mock("../../src/apps/events/state/own-calendar", () => ({
  invitedCalendar: () => calendar,
  hostedTime: calendar.hosted,
}));
const context = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../../src/apps/events/state/events-context", () => ({ useEvents: () => context.value }));

const event: Invitation = {
  url: "https://host.example/events/e/index.ttl",
  etag: '"one"',
  name: "Supper",
  startDate: new Date("2099-02-01T18:00:00Z"),
  organizer: "https://host.example/me",
  eventStatus: EVENT_STATUS.scheduled,
  visibility: "invitees",
  guestListVisible: true,
  publication: "published",
  created: new Date(),
  modified: new Date(),
  image: "https://images.example/cover.jpg",
};
const guest = (id: string, displayName?: string): InviteeData => ({
  webId: `https://${id}.example/me`,
  ...(displayName ? { displayName } : {}),
  event: `${event.url}#it`,
  invitedAt: new Date(),
});
const reply = (id: string, patch = {}) => ({
  url: `https://host.example/events/e/rsvps/${id}.ttl`,
  event: `${event.url}#it`,
  displayName: id,
  guestKey: `sha256:${id}`,
  response: RSVP_RESPONSE.yes as (typeof RSVP_RESPONSE)[keyof typeof RSVP_RESPONSE],
  additionalGuests: 0,
  repliedAt: new Date(),
  ...patch,
});
const buttonIn = (host: ParentNode, label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const press = async (host: ParentNode, label: string) => {
  const found = buttonIn(host, label);
  if (!found) throw new Error(`Missing ${label}`);
  await click(found);
};
beforeEach(() => {
  vi.mocked(readReplies).mockReset().mockResolvedValue(page);
  read.invitation.mockReset();
  calendar.hosted.mockReset().mockResolvedValue(undefined);
  for (const mock of Object.values(after)) mock.mockReset();
  for (const notice of Object.values(notices)) notice.mockReset();
  localStorage.clear();
});

it("renders validated cover images with private referrers, lazily and on click for guests", async () => {
  const view = await mount(h(EventHeader, { event, own: true }));
  const image = view.host.querySelector("img");
  expect(image?.src).toBe(event.image);
  expect(image?.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(image?.getAttribute("loading")).toBe("lazy");
  // A guest's view waits for a click before contacting the image host (C-9, sst-lxmv).
  const guestView = await mount(h(EventHeader, { event }));
  expect(guestView.host.querySelector("img")).toBeNull();
  await press(guestView.host, "Load cover image from images.example");
  expect(guestView.host.querySelector("img")?.src).toBe(event.image);
  await view.render(
    h(EventHeader, { event: { ...event, image: "javascript:alert(1)" }, own: true }),
  );
  expect(view.host.querySelector("img")).toBeNull();
});

function Replies({
  about = event,
  invitees = [],
  organiser = true,
  fetch,
}: {
  about?: Invitation;
  invitees?: InviteeData[];
  organiser?: boolean;
  fetch: typeof globalThis.fetch;
}) {
  return h(RepliesPanel, {
    event: about,
    replies: useReplies(fetch, about.url),
    invitees,
    organiser,
  });
}
const tally = (host: ParentNode) =>
  [...host.querySelectorAll(".ev-tally > div")].map(
    (row) => `${row.querySelector("dt")?.textContent}: ${row.querySelector("dd")?.textContent}`,
  );
it("leads with counts, names and notes, and says who has not answered", async () => {
  vi.mocked(readReplies).mockResolvedValueOnce({
    ...page,
    total: 2,
    replies: [
      reply("Cleo", {
        agent: "https://cleo.example/me",
        additionalGuests: 2,
        comment: "No nuts, please",
      }),
      reply("Tavi", { response: RSVP_RESPONSE.no }),
    ],
  });
  const view = await mount(
    h(Replies, { fetch: vi.fn(), invitees: [guest("cleo", "Cleo"), guest("maya", "Maya Quill")] }),
  );
  expect(tally(view.host)).toEqual(["Going: 3", "Maybe: 0", "Can't go: 1", "No answer: 1"]);
  expect(view.host.textContent).toContain("Cleo +2");
  expect(view.host.textContent).toContain("No nuts, please");
  expect(view.host.textContent).toContain("cleo.example");
  expect(view.host.textContent).toContain("Maya Quill");
  // A reply proves nothing about who sent it, and the page says so.
  expect(view.host.textContent).toContain("They haven't been checked");
});
it("does not say who is missing when a reply could not be read", async () => {
  vi.mocked(readReplies).mockResolvedValueOnce({
    ...page,
    total: 3,
    invalid: 2,
    replies: [reply("Cleo", { agent: "https://cleo.example/me" })],
  });
  const view = await mount(h(Replies, { fetch: vi.fn(), invitees: [guest("maya", "Maya")] }));
  expect(view.host.textContent).toContain("2 replies couldn't be read");
  expect(tally(view.host)).toHaveLength(3);
  expect(view.host.textContent).not.toContain("Maya");
});
it("keeps checked and unchecked replies apart in every count", async () => {
  vi.mocked(readReplies).mockResolvedValueOnce({
    ...page,
    total: 2,
    replies: [
      reply("Cleo", {
        agent: "https://cleo.example/me",
        verifiedAgent: "https://cleo.example/me",
      }),
      reply("Tavi"),
    ],
  });
  const view = await mount(h(Replies, { fetch: vi.fn() }));
  expect(tally(view.host)[0]).toBe("Going: 1");
  expect(view.host.textContent).toContain(
    "Not counted above, because the accounts aren't checked: 1 going.",
  );
  expect(view.host.textContent).toContain("cleo.example, checked");
});
it("estimates the places left and folds away replies that were changed since", async () => {
  const old = reply("old", {
    displayName: "Tavi",
    guestKey: "sha256:guest",
    additionalGuests: 2,
    receivedAt: new Date("2026-11-10T12:00Z"),
  });
  const latest = {
    ...old,
    url: "https://host.example/events/e/rsvps/latest.ttl",
    response: RSVP_RESPONSE.no,
    repliedAt: new Date("2099-01-01"),
    receivedAt: new Date("2026-11-10T12:01Z"),
  };
  vi.mocked(readReplies).mockResolvedValue({
    ...page,
    replies: [old, latest],
    invalid: 1,
    total: 3,
  });
  const about = { ...event, capacity: 8 };
  const view = await mount(h(Replies, { about, fetch: vi.fn() }));
  expect(view.host.textContent).toContain("1 reply couldn't be read, so it isn't counted");
  expect(tally(view.host)).toEqual(["Going: 0", "Maybe: 0", "Can't go: 1"]);
  expect(view.host.textContent).toContain("8 places left of 8. Places aren't held automatically.");
  expect(view.host.querySelector("details")?.open).toBe(false);
  expect(view.host.querySelector("summary")?.textContent).toBe("1 earlier reply, since changed");
  expect(view.host.querySelector("details")?.textContent).toContain("Going");
  const full = await mount(
    h(Replies, { about: { ...event, capacity: 0 }, fetch: vi.fn(), organiser: false }),
  );
  expect(full.host.textContent).toContain("Who's coming");
  expect(full.host.textContent).not.toContain("places");
});
it("keeps loaded replies visible, announces truncation and retries loading the next bounded page", async () => {
  const snapshot = Array.from({ length: 201 }, (_, i) => `https://host.example/rsvps/${i}.ttl`);
  vi.mocked(readReplies).mockResolvedValueOnce({
    ...page,
    replies: [reply("Cleo")],
    total: 201,
    nextOffset: 200,
    members: snapshot,
  });
  const fetch = vi.fn();
  const view = await mount(h(Replies, { fetch }));
  expect(view.host.textContent).toContain("Showing 200 of 201 replies");
  let fail!: (error: Error) => void;
  vi.mocked(readReplies).mockReturnValueOnce(
    new Promise((_resolve, reject) => {
      fail = reject;
    }),
  );
  await press(view.host, "Load more replies");
  expect(buttonIn(view.host, "Loading more…")?.disabled).toBe(true);
  expect(view.host.textContent).toContain("Cleo");
  await act(async () => fail(new Error("offline")));
  expect(view.host.textContent).toContain("Couldn't load more replies");
  vi.mocked(readReplies).mockResolvedValueOnce({
    ...page,
    replies: [reply("Tavi")],
    total: 201,
    members: snapshot,
  });
  await press(view.host, "Try loading more again");
  // Load more pages the first listing's snapshot rather than re-listing the container.
  expect(readReplies).toHaveBeenLastCalledWith(fetch, event.url, {
    offset: 200,
    members: snapshot,
  });
  expect(view.host.textContent).toContain("Showing 201 of 201 replies");
  expect(view.host.textContent).toContain("Cleo");
  expect(view.host.textContent).toContain("Tavi");
  expect(buttonIn(view.host, "Load more replies")).toBeUndefined();
});
it("renders an oversized listing as a notice instead of an error state", async () => {
  vi.mocked(readReplies).mockResolvedValueOnce({ ...page, total: null, listingLimited: true });
  const view = await mount(h(Replies, { fetch: vi.fn() }));
  expect(view.host.textContent).toContain("There are too many replies to list safely");
  expect(view.host.textContent).not.toContain("Nobody has replied yet");
});

const solid = (patch = {}) =>
  ({
    mode: "solid",
    webId: "https://guest.example/me",
    displayName: "Gia Guest",
    storageUrl: "https://guest.example/",
    fetch: vi.fn(),
    publicFetch: vi.fn(async () => new Response(null, { status: 404 })),
    ...patch,
  }) as unknown as PodSession;
it("never offers other guests a list of raw replies on a link invitation", async () => {
  const link = { ...event, visibility: "link" as const, guestListVisible: true };
  read.invitation.mockResolvedValue(link);
  const view = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
  expect(view.host.textContent).toContain("Will you be there?");
  expect(readReplies).not.toHaveBeenCalled();
  expect(view.host.textContent).toContain("Only the host sees the rest.");
});
it("tells somebody who answered when the plan has changed since", async () => {
  const before = { ...event, visibility: "link" as const, location: "The barn" };
  const answer = { ...reply("gia"), repliedAt: new Date() };
  writeReceipt(undefined, event.url, answer, before);
  const page = async (now: Invitation) => {
    read.invitation.mockResolvedValue(now);
    const view = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
    await vi.waitFor(() => expect(view.host.querySelector("h1")).not.toBeNull());
    return view.host.querySelector(".ev-changed")?.textContent;
  };
  expect(await page(before)).toBeUndefined();
  expect(await page({ ...before, location: "The long room" })).toMatch(
    /place has changed.*The barn.*Update your reply/,
  );
  // Called off says that instead.
  expect(
    await page({ ...before, location: "x", eventStatus: EVENT_STATUS.cancelled }),
  ).toBeUndefined();
});
it("asks before it uses the person's account at the host, naming both addresses", async () => {
  const denied = Object.assign(new Error("no"), { status: 403 });
  read.invitation.mockRejectedValueOnce(denied).mockResolvedValue(event);
  const grantResource = vi.fn().mockResolvedValue({});
  const onOpened = vi.fn();
  const session = solid({ grantResource });
  const view = await mount(h(GuestInvitation, { url: event.url, session, onOpened }));
  expect(view.host.textContent).toContain("only for invited guests");
  expect(view.host.textContent).toContain("host.example/events/e/index.ttl");
  expect(view.host.textContent).toContain("host.example/events/e/rsvps/");
  expect(grantResource).not.toHaveBeenCalled();
  await press(view.host, "Open with your account");
  expect(grantResource.mock.calls).toEqual([[event.url], ["https://host.example/events/e/rsvps/"]]);
  await vi.waitFor(() => expect(onOpened).toHaveBeenCalledWith(event));
  expect(view.host.querySelector("h1")?.textContent).toBe("Supper");
});
it("explains an invitation that cannot be opened, without offering what would not help", async () => {
  read.invitation.mockRejectedValue(Object.assign(new Error("no"), { status: 401 }));
  const signIn = h("a", { href: "/signin" }, "Sign in");
  const view = await mount(h(GuestInvitation, { url: event.url, session: undefined, signIn }));
  expect(view.host.textContent).toContain("Sign in with the account that was invited");
  expect(view.host.querySelector('a[href="/signin"]')).not.toBeNull();
  await view.render(h(GuestInvitation, { url: event.url, session: solid(), signIn }));
  expect(view.host.textContent).toContain("This account can't open it");
  read.invitation.mockRejectedValue(new Error("offline"));
  const lost = await mount(h(GuestInvitation, { url: event.url, session: undefined }));
  expect(lost.host.textContent).toContain("Couldn't open the invitation at host.example");
  const demo = "https://alex.demo.pod/events/a/index.ttl";
  await lost.render(h(GuestInvitation, { url: demo, session: undefined }));
  expect(lost.host.textContent).toContain("part of the demo");
});
it("gives the calendar the event as it is when the answer is sent, and never the host's own", async () => {
  calendar.answered.mockClear();
  calendar.opened.mockClear();
  const answered = { ...reply("gia"), response: RSVP_RESPONSE.yes };
  read.append.mockReset().mockResolvedValue(answered);
  const session = solid();
  const first = { ...event, visibility: "link" as const };
  const now = { ...first, description: "Bring a hat" };
  read.invitation.mockResolvedValueOnce(first).mockResolvedValue(now);
  const view = await mount(h(GuestInvitation, { url: event.url, session }));
  await vi.waitFor(() => expect(calendar.opened).toHaveBeenCalledWith(first));
  const send = (host: ParentNode) =>
    act(async () => {
      const form = host.querySelector(".ev-rsvp form") as HTMLFormElement;
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
  await send(view.host);
  await vi.waitFor(() => expect(calendar.answered).toHaveBeenCalledWith(now, RSVP_RESPONSE.yes));
  expect(readReceipt(session.webId, event.url)?.response).toBe(RSVP_RESPONSE.yes);
  // Somebody who leaves before the host's pod has answered has replied all the same.
  calendar.answered.mockClear();
  localStorage.clear();
  const slow = deferred<typeof answered>();
  read.append.mockReset().mockReturnValueOnce(slow.promise);
  const leaving = await mount(h(GuestInvitation, { url: event.url, session }));
  await vi.waitFor(() => expect(leaving.host.querySelector(".ev-rsvp form")).not.toBeNull());
  await send(leaving.host);
  await vi.waitFor(() => expect(read.append).toHaveBeenCalled());
  expect(leaving.host.textContent).toContain("Sending…");
  expect(leaving.host.textContent).not.toContain("You replied");
  expect(readReceipt(session.webId, event.url)).toBeUndefined();
  await leaving.render(null);
  slow.resolve(answered);
  await vi.waitFor(() => expect(calendar.answered).toHaveBeenCalledOnce());
  expect(calendar.answered).toHaveBeenCalledWith(now, RSVP_RESPONSE.yes);
  expect(readReceipt(session.webId, event.url)?.response).toBe(RSVP_RESPONSE.yes);
  calendar.opened.mockClear();
  read.invitation.mockResolvedValue({ ...first, organizer: session.webId });
  const own = await mount(h(GuestInvitation, { url: event.url, session }));
  await vi.waitFor(() => expect(own.host.querySelector("h1")).not.toBeNull());
  expect(calendar.opened).not.toHaveBeenCalled();
});
it("names the host only from their own pod, and otherwise says whose claim it is", async () => {
  read.invitation.mockResolvedValue({ ...event, organizer: "https://famous.example/me" });
  const session = solid();
  const view = await mount(h(GuestInvitation, { url: event.url, session }));
  expect(view.host.textContent).toContain("From host.example. Says the host is at famous.example.");
  expect((session as { publicFetch: unknown }).publicFetch).not.toHaveBeenCalled();
});

const organise = (patch: Record<string, unknown> = {}, invitees: InviteeData[] = []) => {
  const controller = {
    repository: {
      invitees: vi.fn().mockResolvedValue(invitees),
      isShared: vi.fn().mockResolvedValue(false),
      updateGuestList: vi.fn(async () => undefined),
      notify: vi.fn(async (_event: Invitation, ids: string[]) =>
        ids.map(() => ({ delivered: true })),
      ),
    },
    guestsToKeep: vi.fn().mockResolvedValue(invitees),
    settled: vi.fn().mockResolvedValue(undefined),
    save: vi.fn(),
    saved: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    submit: vi.fn(
      async (
        data: EventData,
        _guests: GuestChanges,
        _existing?: Invitation,
      ): Promise<Invitation> => ({
        ...event,
        ...data,
      }),
    ),
    ...patch,
  };
  context.value = {
    session: solid({ webId: event.organizer, storageUrl: "https://host.example/" }),
    controller,
    saving: 0,
  };
  return controller;
};
const detail = (about = event, patch = {}) =>
  h(OrganiserDetail, {
    key: about.publication + about.eventStatus,
    event: about,
    onDuplicate: vi.fn(),
    onDeleted: vi.fn(),
    ...patch,
  });
it("wraps organiser reads in the guarded transport", async () => {
  organise();
  const raw = (context.value.session as PodSession).fetch;
  await mount(detail());
  const wrapped = vi.mocked(readReplies).mock.calls.at(-1)?.[0];
  expect(wrapped).not.toBe(raw);
  await expect(wrapped?.("http://127.0.0.1/private")).rejects.toThrow();
  expect(raw).not.toHaveBeenCalled();
});
it("offers the organiser to repair guest access on a published event only (sst-9j7g)", async () => {
  const reshare = vi.fn().mockResolvedValue(true);
  organise({ reshare });
  const view = await mount(detail());
  await press(view.host, "Repair guest access");
  expect(reshare).toHaveBeenCalledWith(event);
  expect(notices.success).toHaveBeenCalledOnce();
  reshare.mockResolvedValueOnce(false);
  await press(view.host, "Repair guest access");
  expect(reshare).toHaveBeenCalledTimes(2);
  expect(notices.success).toHaveBeenCalledOnce();
  await view.render(detail({ ...event, publication: "draft" }));
  expect(buttonIn(view.host, "Repair guest access")).toBeUndefined();
});
it("offers the organiser Stop sharing for a published event only, and asks first (sst-4dzw)", async () => {
  const unshare = vi.fn().mockResolvedValue(true);
  organise({ unshare });
  const view = await mount(detail());
  const dialog = () => view.host.querySelector('[role="dialog"]');
  // One click only asks, saying what guests lose (review L8).
  await press(view.host, "Stop sharing");
  expect(unshare).not.toHaveBeenCalled();
  expect(dialog()?.textContent).toContain("Your guests can no longer open it");
  await press(dialog() as Element, "Stop sharing");
  expect(unshare).toHaveBeenCalledWith(event);
  expect(dialog()).toBeNull();
  await view.render(detail({ ...event, publication: "draft" }));
  expect(buttonIn(view.host, "Stop sharing")).toBeUndefined();
});
it("asks before it cancels, and deletes only a draft or a cancelled event", async () => {
  const remove = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const controller = organise({ remove });
  const onDeleted = vi.fn();
  const view = await mount(detail());
  expect(buttonIn(view.host, "Delete")).toBeUndefined();
  await press(view.host, "Cancel event");
  expect(controller.save).not.toHaveBeenCalled();
  await press(view.host.querySelector('[role="dialog"]') as Element, "Cancel event");
  expect(controller.save).toHaveBeenCalledWith(
    expect.objectContaining({ eventStatus: EVENT_STATUS.cancelled }),
    [],
    event,
  );
  const cancelled = { ...event, eventStatus: EVENT_STATUS.cancelled };
  await view.render(detail(cancelled, { onDeleted }));
  for (const expected of [0, 1]) {
    await press(view.host, "Delete");
    expect(remove).toHaveBeenCalledTimes(expected);
    await press(view.host.querySelector('[role="dialog"]') as Element, "Delete");
    expect(onDeleted).toHaveBeenCalledTimes(expected);
  }
});
it("tells guests about a cancellation only when that is ticked, and only once it is saved", async () => {
  const controller = organise({}, [guest("cleo", "Cleo"), guest("maya", "Maya")]);
  vi.mocked(readReplies).mockResolvedValue({
    ...page,
    total: 1,
    replies: [reply("Tavi")],
  });
  const view = await mount(detail({ ...event, visibility: "link" }));
  const dialog = () => view.host.querySelector('[role="dialog"]') as Element;
  const tick = () => dialog().querySelector('input[type="checkbox"]') as HTMLInputElement;
  await press(view.host, "Cancel event");
  expect(tick().checked).toBe(false);
  expect(tick().parentElement?.textContent).toBe("Tell 2 guests in their Solid inboxes");
  // Not saved: nothing is said to anybody.
  await click(tick());
  await press(dialog(), "Cancel event");
  expect(after.cancelling).not.toHaveBeenCalled();
  const saved = { ...event, eventStatus: EVENT_STATUS.cancelled };
  controller.saved.mockReturnValue(saved);
  await press(view.host, "Cancel event");
  // Never still ticked from the last time.
  expect(tick().checked).toBe(false);
  await click(tick());
  await press(dialog(), "Cancel event");
  expect(after.cancelling).toHaveBeenCalledWith(expect.anything(), saved, {
    guests: [expect.objectContaining({ displayName: "Cleo" }), expect.anything()],
    tell: true,
    rest: "Anyone else who replied through the link hasn't been told.",
  });
});
it("offers to tell nobody when no guest has an inbox to write to", async () => {
  const controller = organise();
  controller.saved.mockReturnValue({ ...event, eventStatus: EVENT_STATUS.cancelled });
  const view = await mount(detail());
  await press(view.host, "Cancel event");
  const dialog = view.host.querySelector('[role="dialog"]') as Element;
  expect(dialog.querySelector("input")).toBeNull();
  expect(dialog.textContent).toContain("Guests aren't told automatically");
  await press(dialog, "Cancel event");
  expect(after.cancelling).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
    guests: [],
    tell: false,
    rest: undefined,
  });
});
it("publishes a draft after asking, then tells the guests and names anyone it could not reach", async () => {
  const guests = [guest("cleo", "Cleo"), guest("maya", "Maya")];
  const controller = organise({}, guests);
  controller.repository.notify.mockResolvedValueOnce([{ delivered: true }, { delivered: false }]);
  const draft = { ...event, publication: "draft" as const };
  controller.saved.mockReturnValue(event);
  const view = await mount(detail(draft));
  expect(readReplies).not.toHaveBeenCalled();
  await press(view.host, "Publish");
  const dialog = view.host.querySelector('[role="dialog"]') as Element;
  expect(dialog.textContent).toContain("2 guests will be able to open it");
  await press(dialog, "Publish");
  expect(controller.save).toHaveBeenCalledWith(
    expect.objectContaining({ publication: "published" }),
    [],
    draft,
  );
  await vi.waitFor(() => expect(notices.warning).toHaveBeenCalled());
  expect(controller.repository.notify).toHaveBeenCalledWith(event, [
    "https://cleo.example/me",
    "https://maya.example/me",
  ]);
  expect(notices.warning.mock.lastCall?.[0]).toContain("Couldn't reach Maya");
});
it("takes a guest off only after asking, and adds the ones chosen", async () => {
  const guests = [guest("cleo", "Cleo")];
  const uninvite = vi.fn().mockResolvedValue([]);
  organise({ uninvite }, guests);
  const view = await mount(detail());
  await press(view.host, "Invite people");
  const remove = view.host.querySelector<HTMLButtonElement>('button[aria-label="Remove Cleo"]');
  if (!remove) throw new Error("Missing guest");
  await click(remove);
  expect(uninvite).not.toHaveBeenCalled();
  const dialogs = [...view.host.querySelectorAll('[role="dialog"]')];
  const ask = dialogs.at(-1) as Element;
  expect(ask.textContent).toContain("no longer be able to open the event");
  await press(ask, "Remove");
  expect(uninvite).toHaveBeenCalledWith(event, "https://cleo.example/me");
  await vi.waitFor(() =>
    expect(view.host.querySelector('button[aria-label="Remove Cleo"]')).toBeNull(),
  );
});

const editButton = (host: ParentNode) => buttonIn(host, "Edit") as HTMLButtonElement;
const change = async (input: Element | null, value: string) => {
  if (!(input instanceof window.HTMLInputElement)) throw new Error("Missing field");
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      value,
    );
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
};
// The picker was set from a list that had not arrived, and the save then compared it with the one
// that had: every guest looked taken off, and lost access.
it("keeps every guest when their list arrives late, and lets nobody edit before it does", async () => {
  const controller = organise();
  const list = deferred<InviteeData[]>();
  controller.repository.invitees.mockReturnValueOnce(list.promise);
  const view = await mount(detail());
  expect(editButton(view.host).disabled).toBe(true);
  await act(async () => list.resolve([guest("cleo", "Cleo")]));
  expect(editButton(view.host).disabled).toBe(false);
  await press(view.host, "Edit");
  await change(view.host.querySelector("#ev-name"), "Dinner");
  await submitForm(view.host, "Save changes");
  expect(controller.submit).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Dinner" }),
    { added: [], removed: [], send: true },
    event,
  );
  expect(view.host.querySelector("#ev-name")).toBeNull();
});
it("changes no guests in a form that opened without the list, even if it loads meanwhile", async () => {
  const save = vi.fn();
  const form = (invitees?: InviteeData[]) =>
    h(EventForm, {
      session: solid({ webId: event.organizer }),
      onClose: vi.fn(),
      existing: event,
      invitees,
      onSave: save,
    });
  const view = await mount(form());
  expect(view.host.textContent).toContain("Your guest list couldn't be loaded");
  await view.render(form([guest("cleo", "Cleo")]));
  await submitForm(view.host, "Save changes");
  expect(save).toHaveBeenCalledWith(
    expect.anything(),
    { added: [], removed: [], send: true },
    expect.any(Function),
  );
});
it("says when the guest list couldn't be loaded, won't publish blind, and tries again", async () => {
  const controller = organise({}, [guest("cleo", "Cleo")]);
  controller.repository.invitees.mockRejectedValueOnce(new Error("offline"));
  const view = await mount(detail({ ...event, publication: "draft" }));
  expect(view.host.textContent).toContain("Couldn't load the guest list.");
  // Its confirmation would say that nobody is invited.
  expect(buttonIn(view.host, "Publish")?.disabled).toBe(true);
  expect(editButton(view.host).disabled).toBe(false);
  await press(view.host, "Try again");
  expect(view.host.textContent).toContain("1 person invited");
  expect(buttonIn(view.host, "Publish")?.disabled).toBe(false);
});
const removeInForm = async (host: ParentNode, name: string) => {
  const remove = host.querySelector<HTMLButtonElement>(`button[aria-label^="Remove ${name}"]`);
  if (!remove) throw new Error("Missing guest");
  await click(remove);
};
// The form used to close at once: what was typed was lost whenever the save then failed.
it("keeps the form and says why when taking a guest off a draft failed, publishing nothing", async () => {
  const controller = organise({}, [guest("cleo", "Cleo"), guest("tavi", "Tavi")]);
  const draft = { ...event, publication: "draft" as const };
  const refused = new InviteesError("remove", false, new Error("offline"));
  const saving = deferred<Invitation>();
  controller.submit.mockReturnValueOnce(saving.promise);
  const view = await mount(detail(draft));
  await press(view.host, "Edit");
  await change(view.host.querySelector("#ev-name"), "Dinner");
  await removeInForm(view.host, "Cleo");
  const form = view.host.querySelector("form.ev-form") as HTMLFormElement;
  await submitForm(form.parentElement as Element, "Publish");
  await press(
    view.host.querySelector('[aria-labelledby="ev-publish-title"]') as Element,
    "Publish",
  );
  expect(controller.submit).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Dinner", publication: "published" }),
    { added: [], removed: ["https://cleo.example/me"], send: true },
    draft,
  );
  const status = () => form.parentElement?.querySelector(':scope > [role="status"]')?.textContent;
  expect(status()).toContain("Publishing…");
  expect(form.querySelector("[inert] #ev-name")).not.toBeNull();
  for (const button of form.querySelectorAll<HTMLButtonElement>('button[type="submit"]'))
    expect(button.disabled).toBe(true);
  await act(async () => saving.reject(refused));
  expect(status()).toBe("");
  expect(form.querySelector("[inert]")).toBeNull();
  const alert = form.querySelector('[role="alert"]');
  expect(alert?.textContent).toBe(refused.message);
  expect(document.activeElement).toBe(alert);
  expect(view.host.querySelector<HTMLInputElement>("#ev-name")?.value).toBe("Dinner");
  expect(controller.repository.notify).not.toHaveBeenCalled();
  // Trying again does all of it again.
  await submitForm(form.parentElement as Element, "Publish");
  await press(
    view.host.querySelector('[aria-labelledby="ev-publish-title"]') as Element,
    "Publish",
  );
  expect(controller.submit.mock.calls[1]).toEqual([
    expect.objectContaining({ name: "Dinner" }),
    expect.objectContaining({ removed: ["https://cleo.example/me"] }),
    draft,
  ]);
  expect(view.host.querySelector("form.ev-form")).toBeNull();
});
// Cancel, the X and Escape did nothing while it saved, so a request that never answered kept the
// person there for good.
it("can be closed while it saves, and says afterwards how that ended", async () => {
  const controller = organise();
  const saving = deferred<Invitation>();
  controller.submit.mockReturnValueOnce(saving.promise);
  const view = await mount(detail());
  const leaving = () => {
    const event = new window.Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await press(view.host, "Edit");
  await change(view.host.querySelector("#ev-name"), "Dinner");
  await submitForm(view.host, "Save changes");
  await press(view.host, "Close");
  expect(view.host.querySelector("#ev-name")).toBeNull();
  expect(view.host.textContent).not.toContain("Discard");
  // The page must stay until it has been saved.
  expect(leaving()).toBe(true);
  await act(async () => saving.reject(new Error("offline")));
  expect(leaving()).toBe(false);
  const [message, offer] = notices.error.mock.lastCall as [string, Undo & { description: string }];
  expect(message).toContain("Couldn't save the event");
  expect(offer).toMatchObject({ description: "Dinner", action: { label: "Try again" } });
  expect(offer).toMatchObject({ duration: Number.POSITIVE_INFINITY, closeButton: true });
  await act(async () => offer.action.onClick());
  expect(controller.submit.mock.calls[1]?.[0]).toMatchObject({ name: "Dinner" });
  expect(notices.success).toHaveBeenCalledWith("'Dinner' is saved");
});
it.each([
  "saved",
  "failed",
])("keeps a closed form's title out of a later account (%s)", async (result) => {
  const controller = organise();
  let active = true;
  context.value.session = solid({ webId: event.organizer, active: () => active });
  const saving = deferred<Invitation>();
  controller.submit.mockReturnValueOnce(saving.promise);
  const view = await mount(detail());
  await press(view.host, "Edit");
  await change(view.host.querySelector("#ev-name"), "Private dinner");
  await submitForm(view.host, "Save changes");
  await press(view.host, "Close");
  expect(controller.submit).toHaveBeenCalledOnce();
  active = false;
  await act(async () => {
    if (result === "failed") saving.reject(new Error("offline"));
    else saving.resolve({ ...event, name: "Private dinner" });
  });
  expect(notices.error).not.toHaveBeenCalled();
  expect(notices.success).not.toHaveBeenCalled();
});
it("doesn't close the next form when an earlier one has finished saving", async () => {
  const onClose = vi.fn();
  const saving = deferred<Invitation>();
  const session = solid({ webId: event.organizer });
  const template = { name: "Supper", visibility: "link" as const };
  const view = await mount(
    h(EventForm, { session, template, onClose, onSave: () => saving.promise }),
  );
  await submitForm(view.host, "Publish");
  await press(view.host, "Close");
  expect(onClose).toHaveBeenCalledOnce();
  await view.unmount();
  await act(async () => saving.resolve(event));
  expect(onClose).toHaveBeenCalledOnce();
  expect(notices.success).toHaveBeenCalledWith("'Supper' is published");
});
it.each([
  "saved",
  "failed",
])("doesn't show the event after switching accounts while it %s", async (result) => {
  let active = true;
  const saving = deferred<Invitation>();
  const session = solid({ webId: event.organizer, active: () => active });
  const template = { name: "Private supper", visibility: "link" as const };
  const view = await mount(
    h(EventForm, { session, template, onClose: vi.fn(), onSave: () => saving.promise }),
  );
  await submitForm(view.host, "Publish");
  await press(view.host, "Close");
  await view.unmount();
  active = false;
  if (result === "saved") await act(async () => saving.resolve({ ...event, name: template.name }));
  else await act(async () => saving.reject(new Error("offline")));
  expect(notices.success).not.toHaveBeenCalled();
  expect(notices.error).not.toHaveBeenCalled();
});
it("saves an edit against the version its form opened with, whatever is read meanwhile", async () => {
  const controller = organise();
  const onEditing = vi.fn();
  const view = await mount(detail(event, { onEditing }));
  await press(view.host, "Edit");
  expect(onEditing).toHaveBeenLastCalledWith(event);
  await view.render(detail({ ...event, location: "New hall", etag: '"theirs"' }, { onEditing }));
  await submitForm(view.host, "Save changes");
  expect(controller.submit.mock.lastCall?.[2]).toBe(event);
  expect(onEditing).toHaveBeenLastCalledWith(undefined);
});
it("closes the form when only sharing failed, because the details are saved", async () => {
  const controller = organise({}, [guest("cleo", "Cleo")]);
  const draft = { ...event, publication: "draft" as const };
  const half = new PublicationError(false, new Error("offline"));
  controller.submit.mockRejectedValueOnce(half);
  const view = await mount(detail(draft));
  await press(view.host, "Edit");
  await submitForm(view.host.querySelector("form.ev-form")?.parentElement as Element, "Publish");
  await press(
    view.host.querySelector('[aria-labelledby="ev-publish-title"]') as Element,
    "Publish",
  );
  expect(view.host.querySelector("form.ev-form")).toBeNull();
  expect(notices.error).toHaveBeenCalledWith(half.message);
  expect(controller.repository.notify).not.toHaveBeenCalled();
});
it("tells everyone when an edit publishes, and only the new guests otherwise", async () => {
  const guests = [guest("cleo", "Cleo"), guest("tavi", "Tavi")];
  const controller = organise({}, guests);
  const view = await mount(detail({ ...event, publication: "draft" }));
  await press(view.host, "Edit");
  await submitForm(view.host.querySelector("form.ev-form")?.parentElement as Element, "Publish");
  await press(
    view.host.querySelector('[aria-labelledby="ev-publish-title"]') as Element,
    "Publish",
  );
  await vi.waitFor(() =>
    expect(controller.repository.notify).toHaveBeenLastCalledWith(
      expect.objectContaining({ publication: "published" }),
      guests.map(({ webId }) => webId),
    ),
  );
  await view.render(detail());
  await press(view.host, "Edit");
  await removeInForm(view.host, "Tavi");
  await submitForm(view.host, "Save changes");
  expect(controller.submit.mock.lastCall?.[1]).toMatchObject({
    removed: ["https://tavi.example/me"],
  });
  expect(controller.repository.notify).toHaveBeenCalledOnce();
});
// "Only you can see this" was said of every draft, also when a failed publication had left
// guests able to open it, and nothing offered to take that away.
it("says when others can still open a draft, and withdraws their access", async () => {
  const unshare = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const controller = organise({ unshare });
  const draft = { ...event, publication: "draft" as const };
  controller.repository.isShared.mockResolvedValueOnce(true);
  const view = await mount(detail(draft));
  expect(view.host.textContent).toContain("Some people may still be able to open this");
  expect(view.host.textContent).not.toContain("Only you can see this");
  await press(view.host, "Withdraw access");
  expect(unshare).toHaveBeenCalledWith(draft);
  expect(notices.success).not.toHaveBeenCalled();
  await press(view.host, "Withdraw access");
  expect(notices.success).toHaveBeenCalledWith("Only you can open it now");
  // It is checked again once the change has settled.
  context.value = { ...context.value, saving: 1 };
  await view.render(detail(draft));
  context.value = { ...context.value, saving: 0 };
  await view.render(detail(draft));
  expect(view.host.textContent).toContain("Only you can see this");
  controller.repository.isShared.mockRejectedValueOnce(new Error("offline"));
  const unsure = await mount(detail(draft));
  expect(unsure.host.textContent).toContain("Couldn't check whether anyone else can open it");
});
it("sends invitations to the stored list, not to someone removed in another tab", async () => {
  const controller = organise({}, [guest("cleo", "Cleo"), guest("maya", "Maya")]);
  controller.saved.mockReturnValue(event);
  const view = await mount(detail({ ...event, publication: "draft" }));
  controller.repository.invitees.mockResolvedValueOnce([guest("maya", "Maya")]);
  await press(view.host, "Publish");
  await press(view.host.querySelector('[role="dialog"]') as Element, "Publish");
  await vi.waitFor(() =>
    expect(controller.repository.notify).toHaveBeenCalledWith(event, ["https://maya.example/me"]),
  );
});
it("lets the host of a link invitation show the guest list, and hide it again", async () => {
  const showGuests = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  organise({ showGuests });
  const link = { ...event, visibility: "link" as const, guestListVisible: false };
  const view = await mount(detail(link));
  for (const told of [0, 1]) {
    await press(view.host, "Show to guests");
    await press(view.host.querySelector('[role="dialog"]') as Element, "Show to guests");
    expect(showGuests).toHaveBeenLastCalledWith(link, true);
    expect(notices.success).toHaveBeenCalledTimes(told);
  }
  await view.render(detail({ ...link, guestListVisible: true }));
  await press(view.host, "Hide from guests");
  expect(showGuests).toHaveBeenLastCalledWith({ ...link, guestListVisible: true }, false);
  // People on a guest list are asked in the event's own form.
  const named = await mount(detail(event));
  expect(buttonIn(named.host, "Hide from guests")).toBeUndefined();
});
type Undo = { action: { label: string; onClick: () => void } };
it("deletes a draft at once, and offers Undo until it has worked", async () => {
  const guests = [guest("cleo", "Cleo")];
  const remove = vi.fn().mockResolvedValue(true);
  const restore = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  organise({ remove, restore }, guests);
  const onDeleted = vi.fn();
  const draft = { ...event, publication: "draft" as const };
  const view = await mount(detail(draft, { onDeleted }));
  await press(view.host, "Delete");
  expect(view.host.querySelector('[role="dialog"]')).toBeNull();
  await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  const [message, offer] = notices.success.mock.lastCall as [string, Undo];
  expect(message).toBe("Deleted 'Supper'");
  expect(offer.action.label).toBe("Undo");
  await act(async () => offer.action.onClick());
  expect(notices.success).toHaveBeenCalledOnce();
  const [failed, again] = notices.error.mock.lastCall as [string, Undo];
  expect(failed).toContain("Couldn't bring back 'Supper'");
  expect(again.action.label).toBe("Undo");
  await act(async () => again.action.onClick());
  expect(notices.success).toHaveBeenLastCalledWith("'Supper' is back");
  expect(restore.mock.calls).toEqual([
    [draft, guests],
    [draft, guests],
  ]);
});
// Nothing offered to bring back the guests that a deletion had taken before it failed.
it("offers Undo for an event that was deleted only in part, with the guests it had", async () => {
  const guests = [guest("cleo", "Cleo")];
  const failure = new EventDeletionError(new Error("offline"));
  const remove = vi.fn(async (_event, _guests, onFailure: (error: unknown) => void) => {
    onFailure(failure);
    return false;
  });
  const restore = vi.fn().mockResolvedValue(true);
  const controller = organise({ remove, restore }, guests);
  const draft = { ...event, publication: "draft" as const };
  controller.saved.mockReturnValue(draft);
  const onDeleted = vi.fn();
  const view = await mount(detail(draft, { onDeleted }));
  await press(view.host, "Delete");
  await vi.waitFor(() => expect(notices.error).toHaveBeenCalledOnce());
  expect(remove).toHaveBeenCalledWith(draft, guests, expect.any(Function));
  const [message, offer] = notices.error.mock.lastCall as [string, Undo];
  expect(message).toContain("or only part of it");
  await act(async () => offer.action.onClick());
  expect(restore).toHaveBeenCalledWith(draft, guests);
  expect(notices.success).toHaveBeenCalledWith("'Supper' is back");
  expect(onDeleted).not.toHaveBeenCalled();
  // A refusal took nothing, so there is nothing to undo.
  remove.mockImplementationOnce(async (_event, _guests, onFailure) => {
    onFailure(new Error("changed"));
    return false;
  });
  await press(view.host, "Delete");
  await vi.waitFor(() => expect(notices.error).toHaveBeenCalledTimes(2));
  expect(notices.error.mock.lastCall).toHaveLength(1);
});
it("offers Undo when only the answer to a deletion was lost", async () => {
  const controller = organise({ remove: vi.fn().mockResolvedValue(false) });
  const onDeleted = vi.fn();
  const draft = { ...event, publication: "draft" as const };
  controller.saved.mockReturnValueOnce(draft);
  const view = await mount(detail(draft, { onDeleted }));
  await press(view.host, "Delete");
  await vi.waitFor(() => expect(controller.saved).toHaveBeenCalledOnce());
  expect(controller.refresh).toHaveBeenCalledOnce();
  expect(onDeleted).not.toHaveBeenCalled();
  await press(view.host, "Delete");
  await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  expect(notices.success.mock.lastCall?.[1]).toHaveProperty("action.label", "Undo");
});
it.each([
  ["somebody replied to it", () => Promise.resolve({ ...page, total: 1 })],
  ["its replies can't be read", () => Promise.reject(new Error("offline"))],
])("asks before deleting a draft when %s", async (_why, reading) => {
  const remove = vi.fn().mockResolvedValue(true);
  organise({ remove });
  const view = await mount(detail({ ...event, publication: "draft" }));
  vi.mocked(readReplies).mockImplementationOnce(reading);
  await press(view.host, "Delete");
  const ask = view.host.querySelector('[role="dialog"]') as Element;
  expect(ask.textContent).toContain("can't be undone");
  expect(remove).not.toHaveBeenCalled();
  await press(ask, "Delete");
  expect(remove).toHaveBeenCalledOnce();
});
it("holds a date and time pair for each end, with nothing repeated under them", async () => {
  const save = vi.fn();
  const view = await mount(
    h(EventForm, {
      session: solid({ webId: event.organizer }),
      onClose: vi.fn(),
      existing: { ...event, visibility: "link", endDate: new Date("2099-02-01T21:00:00Z") },
      invitees: [],
      onSave: save,
    }),
  );
  const field = (label: string) =>
    view.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  expect(
    ["Start date", "Start time", "End date", "End time"].map((label) => field(label)?.value),
  ).toEqual(["2099-02-01", "18:00", "2099-02-01", "21:00"]);
  expect(view.host.textContent).not.toContain("tomorrow 5pm");
  const leave = () => {
    const leaving = new window.Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    return leaving.defaultPrevented;
  };
  expect(leave()).toBe(false);
  await change(field("Start date"), "2099-02-03");
  expect(field("End date")?.value).toBe("2099-02-03");
  // Unsaved work asks before the page closes, and only until the form is gone.
  expect(leave()).toBe(true);
  await change(field("End time"), "");
  await submitForm(view.host, "Save changes");
  const wrong = view.host.querySelector('[role="alert"]') as HTMLElement;
  expect(wrong.textContent).toBe("Add a time to the end.");
  // The message belongs to the end's fields, for whoever hears the form.
  expect(document.activeElement).toBe(field("End date"));
  for (const label of ["End date", "End time"]) {
    expect(field(label)?.getAttribute("aria-invalid")).toBe("true");
    expect(field(label)?.getAttribute("aria-describedby")).toBe(wrong.id);
  }
  expect(field("Start date")?.getAttribute("aria-invalid")).not.toBe("true");
  await change(field("End date"), "");
  await submitForm(view.host, "Save changes");
  expect(save.mock.lastCall?.[0]).toMatchObject({ startDate: new Date("2099-02-03T18:00:00Z") });
  expect(save.mock.lastCall?.[0]).not.toHaveProperty("endDate");
  await view.unmount();
  expect(leave()).toBe(false);
});

async function submitForm(host: ParentNode, label: string) {
  vi.stubGlobal("FormData", window.FormData);
  await press(host, label);
  await act(() => {
    host
      .querySelector("form")
      ?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
}
it("requires confirmation to publish a saved private draft", async () => {
  const save = vi.fn();
  const { host } = await mount(
    h(EventForm, {
      session: solid({ webId: event.organizer }),
      onClose: vi.fn(),
      existing: { ...event, publication: "draft" },
      invitees: [guest("cleo", "Cleo")],
      onSave: save,
    }),
  );
  await submitForm(host, "Publish");
  expect(save).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Publish this event?");
  const ask = host.querySelector('[aria-labelledby="ev-publish-title"]') as Element;
  await press(ask, "Publish");
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ publication: "published" }),
    { added: [], removed: [], send: true },
    expect.any(Function),
  );
});
it("needs a guest before it publishes to invited people, but not to save a draft", async () => {
  const save = vi.fn();
  const { host } = await mount(
    h(EventForm, {
      session: solid({ webId: event.organizer }),
      onClose: vi.fn(),
      template: { name: "Supper" },
      onSave: save,
    }),
  );
  await submitForm(host, "Publish");
  expect(save).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Add at least one guest");
  await submitForm(host, "Save draft");
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Supper", publication: "draft", visibility: "invitees" }),
    expect.objectContaining({ added: [] }),
    expect.any(Function),
  );
});

const moved = (patch: Partial<Invitation>) => ({ ...event, etag: '"two"', ...patch });
const telling = (host: ParentNode) => host.querySelector(".ev-tell");
/** Save an edit whose outcome is `saved`, as the list then shows it. */
async function save(
  view: Awaited<ReturnType<typeof mount>>,
  controller: ReturnType<typeof organise>,
  saved: Invitation,
) {
  await press(view.host, "Edit");
  controller.submit.mockResolvedValueOnce(saved);
  await submitForm(view.host, "Save changes");
  await view.render(detail(saved));
}
it("asks whether to tell guests when the time or place changed, and tells nobody until then", async () => {
  const guests = [guest("cleo", "Cleo"), guest("maya", "Maya")];
  const controller = organise({}, guests);
  const view = await mount(detail());
  await save(view, controller, moved({ name: "Dinner" }));
  // A new name doesn't change anybody's plans.
  expect(telling(view.host)).toBeNull();
  const later = moved({ name: "Dinner", startDate: new Date("2099-02-01T19:00:00Z") });
  await save(view, controller, later);
  expect(telling(view.host)?.textContent).toContain("You changed the time.");
  expect(view.host.querySelector('.sr-only[role="status"]')?.textContent).toContain(
    "haven't been told",
  );
  const both = { ...later, location: "The long barn" };
  await save(view, controller, both);
  expect(telling(view.host)?.textContent).toContain("You changed the time and place.");
  expect(after.changing).not.toHaveBeenCalled();
  expect(controller.repository.notify).not.toHaveBeenCalled();
  await press(view.host, "Tell 2 guests");
  expect(after.changing).toHaveBeenCalledWith(expect.anything(), {
    event: both,
    // As it was before the first change that nobody has heard of.
    before: expect.objectContaining({ startDate: event.startDate }),
    guests,
    rest: undefined,
  });
  expect(telling(view.host)).toBeNull();
});
it("stops asking when the guests aren't to be told, or the change was taken back", async () => {
  const controller = organise({}, [guest("cleo", "Cleo")]);
  const view = await mount(detail());
  await save(view, controller, moved({ onlineUrl: "https://meet.example/a" }));
  expect(telling(view.host)?.textContent).toContain("You changed the place.");
  await press(view.host, "Email guests");
  expect(after.email).toHaveBeenCalledOnce();
  expect(telling(view.host)).not.toBeNull();
  await save(view, controller, moved({}));
  expect(telling(view.host)).toBeNull();
  await save(view, controller, moved({ location: "Elsewhere" }));
  await press(view.host, "Not now");
  expect(telling(view.host)).toBeNull();
  expect(after.changing).not.toHaveBeenCalled();
});
it("doesn't ask about a draft, an event that is over, or one that nobody knows of", async () => {
  const controller = organise({}, [guest("cleo", "Cleo")]);
  const view = await mount(detail({ ...event, publication: "draft" }));
  await press(view.host, "Edit");
  const draft = moved({ publication: "draft", location: "Elsewhere" });
  controller.submit.mockResolvedValueOnce(draft);
  await submitForm(view.host.querySelector("form.ev-form")?.parentElement as Element, "Save draft");
  await view.render(detail(draft));
  expect(telling(view.host)).toBeNull();
  const past = { ...event, startDate: new Date("2020-02-01T18:00:00Z") };
  const over = await mount(detail(past));
  await save(over, controller, { ...past, location: "Elsewhere" });
  expect(telling(over.host)).toBeNull();
  const alone = organise();
  const empty = await mount(detail());
  await save(empty, alone, moved({ location: "Elsewhere" }));
  expect(telling(empty.host)).toBeNull();
});
it("lets a published event be opened to its link only after asking", async () => {
  const openToLink = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  organise({ openToLink }, [guest("cleo", "Cleo")]);
  const view = await mount(detail());
  const ask = async () => {
    await press(view.host, "Let anyone with the link open it");
    return view.host.querySelector('[role="dialog"]') as Element;
  };
  expect((await ask()).textContent).toContain("without an account");
  // Raw replies are never listed for everyone, so what guests can see of each other goes.
  expect((await ask()).textContent).toContain("no longer see each other's replies");
  expect(openToLink).not.toHaveBeenCalled();
  await press(await ask(), "Let anyone open it");
  expect(openToLink).toHaveBeenCalledWith(event);
  expect(notices.success).not.toHaveBeenCalled();
  await press(await ask(), "Let anyone open it");
  expect(notices.success.mock.lastCall?.[0]).toBe("Anyone with the link can open it now");
  const link = await mount(detail({ ...event, visibility: "link" }));
  expect(buttonIn(link.host, "Let anyone with the link open it")).toBeUndefined();
});
it("emails everyone who was invited or replied, and copies who is coming", async () => {
  organise({}, [guest("cleo", "Cleo")]);
  vi.mocked(readReplies).mockResolvedValue({
    ...page,
    total: 1,
    replies: [reply("Tavi", { agent: "https://tavi.example/me", additionalGuests: 1 })],
  });
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no"));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const view = await mount(detail({ ...event, visibility: "link" }));
  await press(view.host, "Write to guests");
  expect(after.email.mock.lastCall?.[1]).toEqual([
    "https://cleo.example/me",
    "https://tavi.example/me",
  ]);
  await press(view.host, "Copy guest list");
  expect(writeText.mock.lastCall?.[0]).toContain("- Tavi +1");
  await vi.waitFor(() => expect(notices.success).toHaveBeenCalledWith("Guest list copied"));
  await press(view.host, "Copy guest list");
  await vi.waitFor(() => expect(notices.error).toHaveBeenCalledOnce());
});
it("says how many extra guests are coming, and tells guests how many places are left", async () => {
  const replies = [
    reply("cleo", { agent: "https://cleo.example/me", additionalGuests: 2 }),
    reply("maya", { agent: "https://maya.example/me" }),
  ];
  const guests = [guest("cleo", "Cleo"), guest("maya", "Maya")];
  vi.mocked(readReplies).mockResolvedValue({ ...page, total: 2, replies });
  const about = { ...event, capacity: 7 };
  const host = await mount(h(Replies, { about, fetch: vi.fn(), invitees: guests }));
  expect(host.host.textContent).toContain("4 going, including 2 extra guests.");
  const mine = await mount(h(Replies, { about, fetch: vi.fn(), organiser: false }));
  expect(mine.host.textContent).toContain("3 places left of 7.");
  // One reply that can't be read makes the count a guess, so nothing is said.
  vi.mocked(readReplies).mockResolvedValue({ ...page, total: 3, invalid: 1, replies });
  const unsure = await mount(h(Replies, { about, fetch: vi.fn(), organiser: false }));
  expect(unsure.host.textContent).not.toContain("places left");
});
it("shows ten people who haven't answered, and the rest when asked", async () => {
  const guests = Array.from({ length: 12 }, (_, index) => guest(`g${index}`, `Guest ${index}`));
  const view = await mount(h(Replies, { fetch: vi.fn(), invitees: guests }));
  const names = () => view.host.querySelectorAll(".ev-people li").length;
  expect(names()).toBe(10);
  await press(view.host, "Show all 12");
  expect(names()).toBe(12);
  await press(view.host, "Show fewer");
  expect(names()).toBe(10);
});
it("sends a link draft to the guests on its list when it is published, and says so first", async () => {
  const controller = organise({}, [guest("cleo", "Cleo"), guest("maya", "Maya")]);
  const link = { ...event, visibility: "link" as const };
  controller.saved.mockReturnValue(link);
  const view = await mount(detail({ ...link, publication: "draft" }));
  await press(view.host, "Publish");
  const dialog = view.host.querySelector('[role="dialog"]') as Element;
  expect(dialog.textContent).toContain("inboxes of the 2 guests you added");
  await press(dialog, "Publish");
  await vi.waitFor(() => expect(controller.repository.notify).toHaveBeenCalledOnce());
  // Without guests there is nobody to write to.
  const alone = organise();
  alone.saved.mockReturnValue(link);
  const empty = await mount(detail({ ...link, publication: "draft" }));
  await press(empty.host, "Publish");
  const ask = empty.host.querySelector('[role="dialog"]') as Element;
  expect(ask.textContent).not.toContain("inbox");
  await press(ask, "Publish");
  await vi.waitFor(() => expect(alone.save).toHaveBeenCalled());
  expect(alone.repository.notify).not.toHaveBeenCalled();
});
it("doesn't tell somebody invited after a change, or taken off since, that it changed", async () => {
  const [cleo, maya, sam] = [guest("cleo", "Cleo"), guest("maya", "Maya"), guest("sam", "Sam")];
  const uninvite = vi.fn().mockResolvedValue([cleo, sam]);
  const controller = organise({ uninvite }, [cleo, maya, sam]);
  const view = await mount(detail());
  await save(view, controller, moved({ location: "Elsewhere" }));
  expect(telling(view.host)?.textContent).toContain("Tell 3 guests");
  // Taken off in the form, and the list can't be read again.
  controller.repository.invitees.mockRejectedValue(new Error("offline"));
  await press(view.host, "Edit");
  await removeInForm(view.host, "Sam");
  controller.submit.mockResolvedValueOnce(moved({ location: "Elsewhere" }));
  await submitForm(view.host, "Save changes");
  expect(telling(view.host)?.textContent).toContain("Tell 2 guests");
  // Somebody new never knew anything else.
  uninvite.mockResolvedValue([cleo, guest("dee", "Dee")]);
  await press(view.host, "Invite people");
  const off = view.host.querySelector('button[aria-label="Remove Maya"]') as HTMLButtonElement;
  await click(off);
  await press([...view.host.querySelectorAll('[role="dialog"]')].at(-1) as Element, "Remove");
  await vi.waitFor(() => expect(telling(view.host)?.textContent).toContain("Tell 1 guest"));
});
it("says which dates a deletion affects before the host removes a reply", async () => {
  const removeReply = vi.fn();
  const controller = organise();
  Object.assign(controller.repository, { removeReply });
  const all = reply("Kit");
  const one = reply("Lou", { onDate: new Date("2099-02-01") });
  vi.mocked(readReplies).mockResolvedValue({ ...page, total: 2, replies: [all, one] });
  const view = await mount(
    detail({
      ...event,
      visibility: "link",
      repeats: "FREQ=WEEKLY;COUNT=5",
      timeZone: "Europe/London",
    }),
  );
  const ask = async (name: string) => {
    await click(
      view.host.querySelector(`button[aria-label="Delete the reply from ${name}"]`) as Element,
    );
    return view.host.querySelector('[role="dialog"]')?.textContent;
  };
  expect(await ask("Kit")).toContain("This reply covers every date.");
  expect(await ask("Lou")).toMatch(/This reply is only for [^.]+February/);
  expect(removeReply).not.toHaveBeenCalled();
});
it("lets the host delete a reply after asking, and says when that couldn't be confirmed", async () => {
  const controller = organise();
  const removeReply = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(undefined);
  Object.assign(controller.repository, { removeReply });
  const rude = reply("Rude", { guestKey: "sha256:a" });
  const before = reply("Before", { guestKey: "sha256:a", repliedAt: new Date(Date.now() - 9e6) });
  vi.mocked(readReplies).mockResolvedValue({ ...page, total: 2, replies: [rude, before] });
  const view = await mount(detail({ ...event, visibility: "link" }));
  const ask = async (name: string) => {
    await click(
      view.host.querySelector(`button[aria-label="Delete the reply from ${name}"]`) as Element,
    );
    return view.host.querySelector('[role="dialog"]') as Element;
  };
  expect((await ask("Rude")).textContent).toContain("The one sent before it");
  expect(removeReply).not.toHaveBeenCalled();
  await press(await ask("Rude"), "Delete");
  expect(removeReply).toHaveBeenCalledWith(expect.anything(), rude.url);
  await vi.waitFor(() => expect(notices.error).toHaveBeenCalledOnce());
  await press(await ask("Rude"), "Delete");
  await vi.waitFor(() => expect(notices.success).toHaveBeenCalledWith("Reply deleted"));
  // What is left counts, and is shown.
  expect((await ask("Before")).textContent).toContain("reply again");
});

// AUTHORED-BY GPT-6.3 Astra
it("doesn't show a private invitation that finished loading after an account switch", async () => {
  let active = true;
  const session = solid({ active: () => active });
  const reading = deferred<Invitation>();
  const onOpened = vi.fn();
  read.invitation.mockReturnValueOnce(reading.promise);
  const view = await mount(h(GuestInvitation, { url: event.url, session, onOpened }));
  active = false;
  await act(async () => reading.resolve(event));
  expect(onOpened).not.toHaveBeenCalled();
  expect(view.host.textContent).not.toContain(event.name);
});

it.each([
  "host",
  "guest",
])("hides a late calendar time comparison from the next account (%s)", async (kind) => {
  let active = true;
  const session = solid({
    active: () => active,
    webId: kind === "host" ? event.organizer : "https://guest.example/me",
  });
  const comparison = deferred<unknown>();
  if (kind === "host") {
    organise();
    context.value.session = session;
    calendar.hosted.mockReturnValueOnce(comparison.promise);
  } else {
    read.invitation.mockResolvedValue(event);
    calendar.opened.mockReturnValueOnce(comparison.promise);
  }
  const view = await mount(
    kind === "host" ? detail() : h(GuestInvitation, { url: event.url, session }),
  );
  expect(kind === "host" ? calendar.hosted : calendar.opened).toHaveBeenCalled();
  active = false;
  await act(async () =>
    comparison.resolve({
      before: { start: new Date("2099-02-01T15:00:00Z") },
      after: { start: event.startDate },
      update: vi.fn(),
      href: "/calendar/week",
    }),
  );
  expect(view.host.querySelector('[aria-label="Calendar time"]')).toBeNull();
});

it("shows both times even without a receipt and changes only after a fresh check and a click", async () => {
  const before = { name: "My title", start: new Date("2099-02-01T15:00:00Z") };
  const after = { name: event.name, start: event.startDate };
  const update = vi.fn().mockResolvedValue(true);
  const session = solid();
  const current = { ...event, etag: '"latest"' };
  read.invitation.mockResolvedValueOnce(event).mockResolvedValue(current);
  calendar.opened.mockResolvedValueOnce({
    before,
    after,
    href: "/calendar/week?d=2099-02-01",
    update,
  });
  const view = await mount(h(GuestInvitation, { url: event.url, session }));
  const notice = view.host.querySelector('[aria-label="Calendar time"]');
  expect(notice?.textContent).toContain("Your calendar has a different time");
  expect(notice?.textContent).toMatch(/15:00|3:00/);
  expect(notice?.textContent).toMatch(/18:00|6:00/);
  expect(notice?.querySelector("a")?.getAttribute("href")).toBe("/calendar/week?d=2099-02-01");
  expect(update).not.toHaveBeenCalled();
  await press(view.host, "Update time");
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith(current));
  expect(view.host.textContent).toContain("Time updated in your calendar");
  expect(buttonIn(view.host, "Update time")).toBeUndefined();
  expect(readReceipt(session.webId, event.url)).toBeUndefined();
});

it("explains a refused or stale change of time and lets me keep mine", async () => {
  const update = vi
    .fn()
    .mockRejectedValueOnce({ status: 403 })
    .mockRejectedValueOnce({ status: 412 })
    .mockResolvedValue(false);
  read.invitation.mockResolvedValue(event);
  calendar.opened.mockResolvedValueOnce({
    before: { start: new Date("2099-02-01T15:00:00Z") },
    after: { start: event.startDate },
    update,
    href: "/calendar/week",
  });
  const view = await mount(h(GuestInvitation, { url: event.url, session: solid() }));
  await press(view.host, "Update time");
  expect(view.host.textContent).toContain("You don't have access");
  await press(view.host, "Update time");
  expect(view.host.textContent).toContain("changed");
  await press(view.host, "Keep my time");
  expect(view.host.querySelector('[aria-label="Calendar time"]')).toBeNull();
  expect(update).toHaveBeenCalledTimes(2);
});

it("lets the host compare the time on another device and checks the latest event before updating", async () => {
  const controller = organise();
  const current = { ...event, etag: '"two"' };
  const read = vi.fn().mockResolvedValue(current);
  Object.assign(controller.repository, { read });
  const update = vi.fn().mockResolvedValue(true);
  calendar.hosted.mockResolvedValue({
    before: { start: new Date("2099-02-01T15:00:00Z") },
    after: { start: event.startDate },
    update,
    href: "/calendar/week",
  });
  const view = await mount(detail());
  expect(view.host.textContent).toContain("Your calendar has a different time");
  expect(update).not.toHaveBeenCalled();
  await press(view.host, "Keep my time");
  expect(buttonIn(view.host, "Update time")).toBeUndefined();
  await view.render(detail(current));
  await press(view.host, "Update time");
  expect(read).toHaveBeenCalledWith(event.url);
  expect(update).toHaveBeenCalledWith(current);
  expect(view.host.textContent).toContain("Time updated in your calendar");
});

it("keeps the host's event available if the calendar can't be checked", async () => {
  organise();
  calendar.hosted
    .mockRejectedValueOnce({ status: 403 })
    .mockRejectedValueOnce(new Error("offline"));
  const view = await mount(detail());
  expect(view.host.textContent).toContain("You don't have access to this calendar");
  await view.render(detail({ ...event, etag: '"two"' }));
  expect(view.host.textContent).toContain("Couldn't check the time in your calendar");
  expect(buttonIn(view.host, "Edit")).toBeDefined();
});
