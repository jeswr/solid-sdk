// AUTHORED-BY Claude Opus 5.6
import type { NotificationDraft } from "@jeswr/pod-access/notify";
import { EVENT_STATUS, type Invitation, type InviteeData } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import {
  afterCancelling,
  afterChanging,
  emailGuests,
} from "../../src/apps/events/components/send-invitations";
import { tellGuests } from "../../src/apps/events/state/cancellation";
import type { PodSession } from "../../src/lib/session/pod-session";
import "../drive-ui-dom";

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  options: vi.fn(),
  emails: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}));
vi.mock("@jeswr/pod-access/notify", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access/notify")>()),
  createNotify: (options: unknown) => {
    mocks.options(options);
    return mocks.notify;
  },
}));
vi.mock("../../src/apps/events/state/contacts", () => ({ emailsOf: mocks.emails }));
vi.mock("@jeswr/suite-ui", () => ({ toast: mocks }));

const event = {
  url: "https://host.example/events/e/index.ttl",
  name: "Supper",
  startDate: new Date("2099-02-01T18:00:00Z"),
  eventStatus: EVENT_STATUS.cancelled,
  visibility: "invitees",
} as Invitation;
const session = {
  webId: "https://host.example/me",
  storageUrl: "https://host.example/",
  fetch: vi.fn(),
} as unknown as PodSession;
const guest = (displayName: string, webId?: string) => ({ displayName, webId }) as InviteeData;
const cleo = guest("Cleo", "https://cleo.example/me");
const maya = guest("Maya", "https://maya.example/me");
beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.emails.mockResolvedValue([]);
});
it("tells each guest in their own inbox, naming neither the event nor its date", async () => {
  const sam = guest("Sam", "https://sam.example/me");
  const paper = guest("Paper");
  mocks.notify.mockImplementation(async (webId: string, _draft: NotificationDraft) => {
    if (webId === sam.webId) throw new Error("offline");
    return { delivered: webId === cleo.webId };
  });
  await expect(tellGuests(session, event, [cleo, maya, sam, paper], "cancelled")).resolves.toEqual({
    reached: [cleo],
    missed: [maya, sam, paper],
  });
  expect(mocks.options).toHaveBeenCalledWith({
    fetch: session.fetch,
    webId: session.webId,
    ownStorageRoots: [session.storageUrl],
  });
  expect(mocks.notify).toHaveBeenCalledTimes(3);
  expect(mocks.notify).toHaveBeenCalledWith(cleo.webId, {
    type: "Offer",
    object: event.url,
    summary: "An event you were invited to is cancelled",
    actor: session.webId,
  });
});
it("writes to nobody unless asked, says so, and only offers an email", async () => {
  await afterCancelling(session, event, { guests: [cleo, maya], tell: false });
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.warning.mock.lastCall?.[0]).toBe(
    "Event cancelled. Cleo and Maya haven't been told.",
  );
  await afterCancelling(session, event, { guests: [cleo], tell: false });
  expect(mocks.warning.mock.lastCall?.[0]).toBe("Event cancelled. Cleo hasn't been told.");
  await afterCancelling(session, event, { guests: [], tell: false });
  expect(mocks.success).toHaveBeenCalledWith("Event cancelled.");
});
it("names who was reached and who wasn't, and drafts an email to the rest", async () => {
  mocks.notify.mockImplementation(async (webId: string) => ({ delivered: webId === cleo.webId }));
  await afterCancelling(session, event, { guests: [cleo], tell: true });
  expect(mocks.success).toHaveBeenCalledWith("Event cancelled. Sent to the Solid inbox of Cleo.");
  mocks.emails.mockResolvedValue(["maya@example.org"]);
  await afterCancelling(session, event, {
    guests: [cleo, maya],
    tell: true,
    rest: "Anyone else hasn't been told.",
  });
  expect(mocks.emails).toHaveBeenCalledWith(session, [maya.webId]);
  const [said, options] = mocks.warning.mock.lastCall as [
    string,
    { action: { label: string; onClick(): void } },
  ];
  expect(said).toBe(
    "Event cancelled. Sent to the Solid inbox of Cleo. Couldn't reach Maya through their inbox. Anyone else hasn't been told.",
  );
  const opened: string[] = [];
  const click = vi
    .spyOn(window.window.HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      opened.push(this.href);
    });
  options.action.onClick();
  click.mockRestore();
  expect(opened).toEqual([
    expect.stringMatching(/^mailto:maya%40example\.org\?subject=Cancelled%3A%20Supper&body=/),
  ]);
});
it("says that an event has changed only when asked to, and drafts what is new for the rest", async () => {
  mocks.notify.mockImplementation(async (webId: string) => ({ delivered: webId === cleo.webId }));
  mocks.emails.mockResolvedValue(["maya@example.org"]);
  const now = { ...event, eventStatus: EVENT_STATUS.scheduled, location: "The long barn" };
  await afterChanging(session, now, {
    before: { startDate: event.startDate, location: "The hall" },
    guests: [cleo, maya],
  });
  expect(mocks.notify.mock.lastCall?.[1]).toMatchObject({
    summary: "An event you were invited to has changed",
    object: event.url,
  });
  expect(mocks.warning.mock.lastCall?.[0]).toBe(
    "Sent to the Solid inbox of Cleo. Couldn't reach Maya through their inbox.",
  );
  const opened = await openedBy(() => mocks.warning.mock.lastCall?.[1].action.onClick());
  expect(opened).toContain("mailto:maya%40example.org?");
  expect(decodeURIComponent(opened)).toContain("Where: The long barn\n(It was: The hall)");
});
it("addresses one email to every guest whose address is in Contacts, and says who isn't", async () => {
  mocks.emails.mockResolvedValue(["maya@example.org", "sam@example.org"]);
  const opened = await openedBy(() =>
    emailGuests(
      session,
      [session.webId, cleo.webId, maya.webId, maya.webId, "https://sam.example/me", undefined],
      (to) => `mailto:?bcc=${to.join(",")}`,
    ),
  );
  expect(mocks.emails.mock.lastCall?.[1]).toEqual([
    cleo.webId,
    maya.webId,
    "https://sam.example/me",
  ]);
  expect(opened).toBe("mailto:?bcc=maya@example.org,sam@example.org");
  expect(mocks.info.mock.lastCall?.[0]).toContain("no email address for 1 guest");
});
/** The address of the mail draft that `act` opens. */
async function openedBy(act: () => unknown) {
  let href = "";
  const click = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    href = this.href;
  });
  await act();
  click.mockRestore();
  return href;
}
