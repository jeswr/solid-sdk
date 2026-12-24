// AUTHORED-BY Claude Opus 5.6
import type { NotificationDraft } from "@jeswr/pod-access/notify";
import { EVENT_STATUS, type Invitation, type InviteeData } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import { afterCancelling } from "../../src/apps/events/components/send-invitations";
import { tellCancelled } from "../../src/apps/events/state/cancellation";
import type { PodSession } from "../../src/lib/session/pod-session";
import "../drive-ui-dom";

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  options: vi.fn(),
  emails: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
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
  await expect(tellCancelled(session, event, [cleo, maya, sam, paper])).resolves.toEqual({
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
