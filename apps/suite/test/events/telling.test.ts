// AUTHORED-BY Claude Opus 5.6
import type { NotificationDraft } from "@jeswr/pod-access/notify";
import { EVENT_STATUS, type Invitation, type InviteeData } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import {
  afterCancelling,
  emailGuests,
  offerToTell,
} from "../../src/apps/events/components/send-invitations";
import { tellGuests } from "../../src/apps/events/state/telling";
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
/** The mail drafts that are opened while something runs. */
async function drafts(run: () => unknown): Promise<string[]> {
  const opened: string[] = [];
  const click = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    opened.push(this.href);
  });
  await run();
  await vi.waitFor(() => expect(opened).toHaveLength(1));
  click.mockRestore();
  return opened.map((href) => decodeURIComponent(href));
}
type Offer = [string, { description: string; action: { label: string; onClick(): void } }];
const planned = {
  ...event,
  eventStatus: EVENT_STATUS.scheduled,
  publication: "published",
} as const;
const moved = { ...planned, startDate: new Date("2099-02-08T18:00:00Z"), location: "The barn" };
it("offers to tell guests of a new time or place, and tells nobody before that", async () => {
  mocks.notify.mockImplementation(async (webId: string) => ({ delivered: webId === cleo.webId }));
  mocks.emails.mockResolvedValue(["maya@example.org"]);
  const host = guest("Me", session.webId);
  offerToTell(session, planned, moved, [host, cleo, maya]);
  const [said, offer] = mocks.success.mock.lastCall as Offer;
  expect(said).toBe("The new time and place are saved");
  expect(offer.description).toContain("They haven't been told");
  expect(offer.action.label).toBe("Tell guests");
  expect(mocks.notify).not.toHaveBeenCalled();
  offer.action.onClick();
  await vi.waitFor(() => expect(mocks.warning).toHaveBeenCalled());
  expect(mocks.notify.mock.calls.map(([webId]) => webId)).toEqual([cleo.webId, maya.webId]);
  expect(mocks.notify.mock.lastCall?.[1].summary).toBe(
    "The time or place of an event you were invited to has changed",
  );
  const [missed, instead] = mocks.warning.mock.lastCall as Offer;
  expect(missed).toBe("Sent to the Solid inbox of Cleo. Couldn't reach Maya through their inbox.");
  const [email] = await drafts(instead.action.onClick);
  expect(email).toMatch(/^mailto:maya@example\.org\?subject=Changed: Supper/);
  expect(email).toMatch(/When: .*February 8, 2099.*\(it was .*February 1, 2099/);
  expect(email).toContain("Where: The barn");
  // Everyone reached needs nothing more.
  mocks.success.mockClear();
  offerToTell(session, planned, { ...planned, location: "The barn" }, [cleo]);
  (mocks.success.mock.lastCall as Offer)[1].action.onClick();
  await vi.waitFor(() =>
    expect(mocks.success).toHaveBeenLastCalledWith("Sent to the Solid inbox of Cleo."),
  );
});
it("drafts an email when nobody on the list has an inbox", async () => {
  offerToTell(session, planned, { ...planned, location: "The barn" }, []);
  const [said, offer] = mocks.success.mock.lastCall as Offer;
  expect(said).toBe("The new place is saved");
  expect(offer.action.label).toBe("Email guests");
  const [email] = await drafts(offer.action.onClick);
  expect(email).toContain("mailto:?subject=Changed: Supper");
  expect(email).not.toContain("it was");
});
it("offers nothing for a draft, a cancellation or an edit that moves nothing", () => {
  offerToTell(session, { ...planned, publication: "draft" }, moved, [cleo]);
  offerToTell(session, planned, { ...moved, eventStatus: EVENT_STATUS.cancelled }, [cleo]);
  offerToTell(session, planned, { ...planned, name: "Late supper" }, [cleo]);
  expect(mocks.success).not.toHaveBeenCalled();
});
it("starts a note to the guests, and says whose address it doesn't have", async () => {
  mocks.emails.mockResolvedValue(["cleo@example.org", "maya@example.org"]);
  const [email] = await drafts(() => emailGuests(session, planned, [cleo, maya]));
  expect(email).toMatch(/^mailto:\?bcc=cleo@example\.org,maya@example\.org&subject=Supper&body=/);
  expect(email).toContain("/events/view?event=");
  expect(mocks.info).not.toHaveBeenCalled();
  mocks.emails.mockResolvedValue([]);
  await drafts(() => emailGuests(session, planned, [cleo]));
  expect(mocks.info).toHaveBeenCalledWith(
    "Contacts has no email address for 1 guest, so add it yourself.",
  );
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
  const click = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    opened.push(this.href);
  });
  options.action.onClick();
  click.mockRestore();
  expect(opened).toEqual([
    expect.stringMatching(/^mailto:maya%40example\.org\?subject=Cancelled%3A%20Supper&body=/),
  ]);
});
